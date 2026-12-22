import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Download,
  FileAudio,
  Library,
  Loader2,
  Save,
  Scale,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { encodeWavSamples } from "@/lib/audio";
import { buildZip } from "@/lib/batch";
import {
  BATCH_NORMALIZE_PRESETS,
  CUSTOM_LUFS_MAX,
  CUSTOM_LUFS_MIN,
  DEFAULT_BATCH_NORMALIZE_SETTINGS,
  MAX_BATCH_NORMALIZE_FILES,
  batchNormalizeFileName,
  batchNormalizeLabel,
  batchNormalizeSummary,
  consistencySummary,
  dedupeFileNames,
  formatGainDb,
  formatMetric,
  measureBatchFile,
  metricOf,
  normalizeBatchFile,
  resolveBatchTarget,
  sanitizeBatchNormalizeSettings,
  type BatchNormalizeResult,
  type BatchNormalizeSettings,
} from "@/lib/batch-normalize";
import { formatDb, type AudioStats } from "@/lib/enhance";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Batch loudness normalizer (Studio Sound page, under the ACX checker).
 * Queue up to 20 files — multi-upload, the recording above, or My
 * Library picks — measure each (LUFS/peak/RMS), then normalize all to
 * one target (Podcast -16 / YouTube -14 / Broadcast -23 LUFS, ACX
 * -20.5 dB RMS with -3 dB ceiling, or custom LUFS). Pure logic in
 * src/lib/batch-normalize over the shared BS.1770 meter + limiter;
 * free and browser-local, signed-out works, originals never
 * overwritten. Honest: one static gain per file, so dynamics inside a
 * file don't change; peak-bound files that land short are flagged.
 */

type QueueItem = {
  id: string;
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  before: AudioStats;
  result: (BatchNormalizeResult & { url: string }) | null;
  error: string | null;
  saved: boolean;
};
type LibraryClip = { id: string; voice: string; text: string; storage_path: string };

const MAX_FILE_BYTES = 50 * 1024 * 1024;

async function decodeBlob(blob: Blob, name: string): Promise<QueueItem> {
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) =>
      buffer.getChannelData(i).slice(),
    );
    return {
      id: crypto.randomUUID(),
      name,
      channels,
      sampleRate: buffer.sampleRate,
      seconds: buffer.duration,
      before: measureBatchFile(channels, buffer.sampleRate),
      result: null,
      error: null,
      saved: false,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

const fmtSeconds = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${Math.floor((s % 1) * 10)}`;

export function BatchNormalize({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [settings, setSettings] = useState<BatchNormalizeSettings>(
    DEFAULT_BATCH_NORMALIZE_SETTINGS,
  );
  const [zipFormat, setZipFormat] = useState<"wav" | "mp3">("mp3");
  const [busy, setBusy] = useState(false);
  const [libraryClips, setLibraryClips] = useState<LibraryClip[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [loadingClip, setLoadingClip] = useState<string | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const clean = sanitizeBatchNormalizeSettings(settings);
  const target = resolveBatchTarget(clean);
  const done = items.filter((i) => i.result);
  const spreadLine = consistencySummary(
    items.map((i) => metricOf(i.before, target.mode)),
    done.length === items.length && done.length
      ? done.map((i) => metricOf(i.result!.after, target.mode))
      : null,
    target.mode,
  );

  useEffect(() => {
    if (!user) return;
    let live = true;
    void supabase
      .from("clips")
      .select("id, voice, text, storage_path")
      .order("created_at", { ascending: false })
      .limit(30)
      .then(({ data }) => {
        if (live && data) setLibraryClips(data);
      });
    return () => {
      live = false;
    };
  }, [user]);

  function update(patch: Partial<BatchNormalizeSettings>) {
    setSettings((s) => sanitizeBatchNormalizeSettings({ ...s, ...patch }));
    // Target changed: previous results no longer match the readout.
    setItems((list) =>
      list.map((i) => {
        if (i.result) URL.revokeObjectURL(i.result.url);
        return { ...i, result: null, error: null, saved: false };
      }),
    );
  }

  function addItems(next: QueueItem[]) {
    setItems((prev) => {
      const room = MAX_BATCH_NORMALIZE_FILES - prev.length;
      if (room <= 0) {
        toast.error(`Queue is full (${MAX_BATCH_NORMALIZE_FILES} files). Remove some first.`);
        return prev;
      }
      if (next.length > room) toast.info(`Only the first ${room} files were added (queue cap).`);
      return [...prev, ...next.slice(0, room)];
    });
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    const added: QueueItem[] = [];
    for (const file of [...files]) {
      if (file.size > MAX_FILE_BYTES) {
        toast.error(`${file.name} is over 50 MB and was skipped.`);
        continue;
      }
      try {
        added.push(await decodeBlob(file, file.name));
      } catch {
        toast.error(`Couldn't decode ${file.name} — your browser may not support that format.`);
      }
    }
    if (added.length) addItems(added);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  function addSource() {
    if (!source) return;
    const channels = source.channels.map((ch) => ch.slice());
    addItems([
      {
        id: crypto.randomUUID(),
        name: source.name,
        channels,
        sampleRate: source.sampleRate,
        seconds: source.seconds,
        before: measureBatchFile(channels, source.sampleRate),
        result: null,
        error: null,
        saved: false,
      },
    ]);
  }

  async function addLibraryClip(clip: LibraryClip) {
    setLoadingClip(clip.id);
    try {
      const { data, error } = await supabase.storage
        .from("clips")
        .createSignedUrl(clip.storage_path, 600);
      if (error || !data) throw new Error("Couldn't load that clip.");
      const blob = await (await fetch(data.signedUrl)).blob();
      addItems([await decodeBlob(blob, (clip.text || clip.voice || "Library clip").slice(0, 60))]);
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't load that clip."));
    } finally {
      setLoadingClip(null);
    }
  }

  function remove(id: string) {
    setItems((list) =>
      list.filter((i) => {
        if (i.id === id && i.result) URL.revokeObjectURL(i.result.url);
        return i.id !== id;
      }),
    );
  }

  async function normalizeAll() {
    setBusy(true);
    for (const item of items) {
      if (item.result) continue;
      // Yield so the queue can paint between files.
      await new Promise((r) => setTimeout(r, 10));
      try {
        const result = normalizeBatchFile(item.channels, item.sampleRate, clean);
        const blob = encodeWavSamples(result.channels, item.sampleRate);
        const withUrl = { ...result, url: URL.createObjectURL(blob) };
        setItems((list) =>
          list.map((i) => (i.id === item.id ? { ...i, result: withUrl, error: null } : i)),
        );
      } catch (e) {
        setItems((list) =>
          list.map((i) =>
            i.id === item.id ? { ...i, error: errorMessage(e, "Normalize failed.") } : i,
          ),
        );
      }
    }
    setBusy(false);
  }

  function downloadOne(item: QueueItem, format: "wav" | "mp3") {
    if (!item.result) return;
    const blob =
      format === "wav"
        ? encodeWavSamples(item.result.channels, item.sampleRate)
        : encodeMp3Samples(
            item.result.channels,
            item.sampleRate,
            clean.preset === "acx" ? 192 : 128,
          );
    const url = URL.createObjectURL(blob);
    download(url, batchNormalizeFileName(item.name, clean, format));
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function downloadZip() {
    const names = dedupeFileNames(
      done.map((i) => batchNormalizeFileName(i.name, clean, zipFormat)),
    );
    const files = await Promise.all(
      done.map(async (item, idx) => {
        const blob =
          zipFormat === "wav"
            ? encodeWavSamples(item.result!.channels, item.sampleRate)
            : encodeMp3Samples(
                item.result!.channels,
                item.sampleRate,
                clean.preset === "acx" ? 192 : 128,
              );
        return { name: names[idx]!, data: new Uint8Array(await blob.arrayBuffer()) };
      }),
    );
    const zip = buildZip(files);
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
    download(url, `normalized-${target.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.zip`);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function saveAllToLibrary() {
    if (!user || saving || !done.length) return;
    setSaving(true);
    setSaveProgress(0);
    let saved = 0;
    let failed = 0;
    for (const item of done) {
      if (item.saved) {
        saved++;
        setSaveProgress(saved + failed);
        continue;
      }
      try {
        const blob = encodeWavSamples(item.result!.channels, item.sampleRate);
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("Couldn't read the normalized audio."));
          reader.readAsDataURL(blob);
        });
        await saveClip({
          dataUrl,
          voice: batchNormalizeLabel(clean),
          text: `${item.name} — ${batchNormalizeSummary(item.result!)}; ${item.result!.note}`,
        });
        saved++;
        setItems((list) => list.map((i) => (i.id === item.id ? { ...i, saved: true } : i)));
      } catch {
        failed++;
      }
      setSaveProgress(saved + failed);
    }
    setSaving(false);
    setConfirmSave(false);
    if (failed)
      toast.error(
        `Saved ${saved} of ${done.length} files — ${failed} failed. The rest are still here to download.`,
      );
    else toast.success(`Saved ${saved} normalized file${saved === 1 ? "" : "s"} to My Library.`);
  }

  const selectClass =
    "rounded-md border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary";

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Batch loudness normalizer">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Scale className="h-5 w-5 text-primary" /> Batch loudness normalizer
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Bring up to {MAX_BATCH_NORMALIZE_FILES} files to one loudness target — podcast episodes,
        audiobook chapters, a season of uploads — free in your browser, nothing uploaded, works
        signed out. Each file is measured (LUFS, peak, RMS), given one static gain toward the target
        through a peak ceiling, then re-measured so the table shows before → after honestly. Static
        gain means dynamics inside a file don&apos;t change; a peak-bound file that can&apos;t reach
        the target without squashing is flagged, not hidden.
      </p>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Loudness target">
        {BATCH_NORMALIZE_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            size="sm"
            variant={clean.preset === preset.id ? "default" : "outline"}
            onClick={() => update({ preset: preset.id })}
            aria-pressed={clean.preset === preset.id}
          >
            {preset.label}
          </Button>
        ))}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {target.preset.blurb} Peak ceiling {target.ceilingDb} dB.
      </p>
      {clean.preset === "custom" && (
        <label className="mt-3 grid max-w-md gap-1 text-sm">
          <span className="text-muted-foreground">Custom target: {clean.customLufs} LUFS</span>
          <input
            type="range"
            min={CUSTOM_LUFS_MIN}
            max={CUSTOM_LUFS_MAX}
            step={0.5}
            value={clean.customLufs}
            onChange={(e) => update({ customLufs: Number(e.target.value) })}
            aria-label="Custom LUFS target"
          />
        </label>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          <Upload className="mr-1 h-4 w-4" /> Add files
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,video/*"
          multiple
          className="hidden"
          onChange={(e) => void addFiles(e.target.files)}
        />
        <Button size="sm" variant="outline" onClick={addSource} disabled={!source || busy}>
          <FileAudio className="mr-1 h-4 w-4" /> Add recording above
        </Button>
        {user && (
          <Button size="sm" variant="outline" onClick={() => setShowLibrary((v) => !v)}>
            <Library className="mr-1 h-4 w-4" /> Add from My Library
          </Button>
        )}
        <Button size="sm" onClick={() => void normalizeAll()} disabled={!items.length || busy}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
          Normalize {items.length
            ? `${items.length} file${items.length === 1 ? "" : "s"}`
            : ""} to {target.label}
        </Button>
        {done.length > 1 && (
          <>
            <select
              className={selectClass}
              value={zipFormat}
              onChange={(e) => setZipFormat(e.target.value as "wav" | "mp3")}
              aria-label="Zip format"
            >
              <option value="mp3">MP3{clean.preset === "acx" ? " 192 kbps" : ""}</option>
              <option value="wav">WAV</option>
            </select>
            <Button size="sm" variant="outline" onClick={() => void downloadZip()}>
              <Download className="mr-1 h-4 w-4" /> Download all as zip
            </Button>
          </>
        )}
        {done.length > 0 &&
          (user ? (
            <Button
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => setConfirmSave(true)}
            >
              <Save className="mr-1 h-4 w-4" /> Save all to Library
            </Button>
          ) : (
            <Button size="sm" variant="outline" asChild>
              <Link to="/auth">Sign in to save all</Link>
            </Button>
          ))}
      </div>

      {showLibrary && user && (
        <div className="mt-3 max-h-48 overflow-y-auto rounded-xl border p-2">
          {libraryClips.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">No Library clips yet.</p>
          ) : (
            libraryClips.map((clip) => (
              <button
                key={clip.id}
                type="button"
                disabled={loadingClip === clip.id}
                onClick={() => void addLibraryClip(clip)}
                className="block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"
              >
                {loadingClip === clip.id ? "Loading… " : ""}
                {(clip.text || clip.voice || "Library clip").slice(0, 80)}
              </button>
            ))
          )}
        </div>
      )}

      {!items.length ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add files and each one is measured here before anything is changed.
        </p>
      ) : (
        <>
          <p className="mt-4 text-sm font-medium tabular-nums">{spreadLine}</p>
          <ul className="mt-2 space-y-2">
            {items.map((item) => (
              <li key={item.id} className="rounded-xl border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
                  {item.saved && (
                    <span className="text-xs font-medium text-muted-foreground">In My Library</span>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => remove(item.id)}
                    aria-label={`Remove ${item.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                  {fmtSeconds(item.seconds)} · before{" "}
                  {formatMetric(item.before.loudnessLufs, "lufs")} · peak{" "}
                  {formatDb(item.before.peakDb)} · RMS {formatDb(item.before.rmsDb)}
                  {item.result
                    ? ` → after ${formatMetric(item.result.after.loudnessLufs, "lufs")} · peak ${formatDb(item.result.after.peakDb)} · RMS ${formatDb(item.result.after.rmsDb)} · gain ${formatGainDb(item.result.appliedGainDb)}`
                    : ""}
                </p>
                {item.result && (
                  <p
                    className={`mt-1 flex items-start gap-1 text-sm ${
                      item.result.reachedTarget ? "text-muted-foreground" : "text-destructive"
                    }`}
                  >
                    {!item.result.reachedTarget && (
                      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <span>{item.result.note}</span>
                  </p>
                )}
                {item.error && <p className="mt-1 text-sm text-destructive">{item.error}</p>}
                {item.result && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <audio controls src={item.result.url} className="h-9 max-w-full" />
                    <Button size="sm" variant="outline" onClick={() => downloadOne(item, "wav")}>
                      <Download className="mr-1 h-4 w-4" /> WAV
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => downloadOne(item, "mp3")}>
                      <Download className="mr-1 h-4 w-4" /> MP3
                      {clean.preset === "acx" ? " 192 kbps" : ""}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={confirmSave}
        onOpenChange={setConfirmSave}
        title={`Save ${done.length} normalized file${done.length === 1 ? "" : "s"} to My Library?`}
        description={`Each file saves as "${batchNormalizeLabel(clean)}" with its before → after levels. Originals are never overwritten.${saving ? ` Saving ${saveProgress} of ${done.length}…` : ""}`}
        confirmLabel={saving ? `Saving ${saveProgress}/${done.length}…` : "Save all"}
        busy={saving}
        onConfirm={() => void saveAllToLibrary()}
      />
    </section>
  );
}
