import { useRef, useState } from "react";
import { Download, FileAudio, Loader2, Repeat, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { encodeWavSamples } from "@/lib/audio";
import {
  CONVERTER_BITRATES,
  CONVERTER_SAMPLE_RATES,
  DEFAULT_CONVERTER_SETTINGS,
  MAX_CONVERTER_FILES,
  convertAudio,
  converterFileName,
  converterSpecLabel,
  estimateConverterBytes,
  formatBytes,
  sanitizeConverterSettings,
  type ConverterSettings,
} from "@/lib/audio-converter";
import { buildZip } from "@/lib/batch";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * Audio converter panel (Studio Sound page, under BPM & key
 * detection). Batch-converts the recording above plus uploaded
 * audio/video files (only the audio track is kept) to WAV 16/24-bit
 * or MP3 64–320 kbps at 8–48 kHz, mono/stereo, optional -14 LUFS
 * normalize. Free and browser-local, works signed out; nothing is
 * uploaded. Honest limits stated in the panel: MP3 is lossy,
 * upsampling adds no quality, no AAC/FLAC/OGG encoder exists here.
 */

type QueueItem = {
  id: string;
  name: string;
  channels: Float32Array[];
  sampleRate: number;
  seconds: number;
  originalBytes: number | null;
  result: { blob: Blob; url: string; fileName: string; appliedGainDb: number } | null;
  error: string | null;
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;

async function decodeFile(file: File): Promise<QueueItem> {
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    return {
      id: crypto.randomUUID(),
      name: file.name,
      channels: Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) =>
        buffer.getChannelData(i).slice(),
      ),
      sampleRate: buffer.sampleRate,
      seconds: buffer.duration,
      originalBytes: file.size,
      result: null,
      error: null,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

const fmtSeconds = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${Math.floor((s % 1) * 10)}`;

export function AudioConverter({ source }: { source: SilenceTrimSource | null }) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [settings, setSettings] = useState<ConverterSettings>(DEFAULT_CONVERTER_SETTINGS);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const clean = sanitizeConverterSettings(settings);
  const totalEstimate = items.reduce((a, i) => a + estimateConverterBytes(i.seconds, clean), 0);
  const done = items.filter((i) => i.result);

  function update(patch: Partial<ConverterSettings>) {
    setSettings((s) => sanitizeConverterSettings({ ...s, ...patch }));
    // Settings changed: previous results no longer match the readout.
    setItems((list) =>
      list.map((i) => {
        if (i.result) URL.revokeObjectURL(i.result.url);
        return { ...i, result: null, error: null };
      }),
    );
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_CONVERTER_FILES - items.length;
    if (room <= 0) {
      toast.error(`Queue is full (${MAX_CONVERTER_FILES} files). Remove some first.`);
      return;
    }
    const picked = [...files].slice(0, room);
    if (files.length > room) toast.info(`Only the first ${room} files were added (queue cap).`);
    setBusy(true);
    const added: QueueItem[] = [];
    for (const file of picked) {
      if (file.size > MAX_FILE_BYTES) {
        toast.error(`${file.name} is over 50 MB and was skipped.`);
        continue;
      }
      try {
        added.push(await decodeFile(file));
      } catch {
        toast.error(`Couldn't decode ${file.name} — your browser may not support that format.`);
      }
    }
    setItems((list) => [...list, ...added]);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  function addSource() {
    if (!source) return;
    if (items.length >= MAX_CONVERTER_FILES) {
      toast.error(`Queue is full (${MAX_CONVERTER_FILES} files). Remove some first.`);
      return;
    }
    setItems((list) => [
      ...list,
      {
        id: crypto.randomUUID(),
        name: source.name,
        channels: source.channels,
        sampleRate: source.sampleRate,
        seconds: source.seconds,
        originalBytes: null,
        result: null,
        error: null,
      },
    ]);
  }

  function remove(id: string) {
    setItems((list) =>
      list.filter((i) => {
        if (i.id === id && i.result) URL.revokeObjectURL(i.result.url);
        return i.id !== id;
      }),
    );
  }

  async function convertAll() {
    setBusy(true);
    for (const item of items) {
      if (item.result) continue;
      // Yield so the queue can paint between files.
      await new Promise((r) => setTimeout(r, 10));
      try {
        const converted = convertAudio(item.channels, item.sampleRate, clean);
        const blob =
          clean.format === "wav"
            ? encodeWavSamples(converted.channels, converted.sampleRate, clean.bitDepth)
            : encodeMp3Samples(converted.channels, converted.sampleRate, clean.bitrateKbps);
        const result = {
          blob,
          url: URL.createObjectURL(blob),
          fileName: converterFileName(item.name, clean),
          appliedGainDb: converted.appliedGainDb,
        };
        setItems((list) => list.map((i) => (i.id === item.id ? { ...i, result, error: null } : i)));
      } catch (e) {
        setItems((list) =>
          list.map((i) =>
            i.id === item.id ? { ...i, error: errorMessage(e, "Conversion failed.") } : i,
          ),
        );
      }
    }
    setBusy(false);
  }

  async function downloadZip() {
    const files = await Promise.all(
      done.map(async (i) => ({
        name: i.result!.fileName,
        data: new Uint8Array(await i.result!.blob.arrayBuffer()),
      })),
    );
    // De-duplicate names inside the zip.
    const seen = new Map<string, number>();
    for (const f of files) {
      const count = seen.get(f.name) ?? 0;
      seen.set(f.name, count + 1);
      if (count) f.name = f.name.replace(/(\.[a-z0-9]+)$/i, ` (${count + 1})$1`);
    }
    const zip = buildZip(files);
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
    download(url, "converted-audio.zip");
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const selectClass =
    "rounded-md border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary";

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Audio converter">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Repeat className="h-5 w-5 text-primary" /> Audio converter
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Convert the recording above, or batch-convert uploaded audio and video files (only the audio
        track is kept), free in your browser — nothing is uploaded, and it works signed out. Output
        is WAV (16/24-bit) or MP3 (64–320 kbps) at 8–48 kHz, mono or stereo. Honest limits: MP3 is
        lossy, upsampling adds no quality that wasn&apos;t there, and AAC/FLAC/OGG aren&apos;t
        offered because there&apos;s no verified encoder for them here. Before-specs show the
        decoded audio your browser hands over, which may already be resampled.
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Format</span>
          <select
            className={selectClass}
            value={clean.format}
            onChange={(e) => update({ format: e.target.value as ConverterSettings["format"] })}
          >
            <option value="mp3">MP3</option>
            <option value="wav">WAV</option>
          </select>
        </label>
        {clean.format === "wav" ? (
          <label className="grid gap-1 text-sm">
            <span className="text-muted-foreground">Bit depth</span>
            <select
              className={selectClass}
              value={clean.bitDepth}
              onChange={(e) => update({ bitDepth: Number(e.target.value) as 16 | 24 })}
            >
              <option value={16}>16-bit</option>
              <option value={24}>24-bit</option>
            </select>
          </label>
        ) : (
          <label className="grid gap-1 text-sm">
            <span className="text-muted-foreground">Bitrate</span>
            <select
              className={selectClass}
              value={clean.bitrateKbps}
              onChange={(e) => update({ bitrateKbps: Number(e.target.value) })}
            >
              {CONVERTER_BITRATES.map((b) => (
                <option key={b} value={b}>
                  {b} kbps
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Sample rate</span>
          <select
            className={selectClass}
            value={clean.sampleRate}
            onChange={(e) => update({ sampleRate: Number(e.target.value) })}
          >
            {CONVERTER_SAMPLE_RATES.map((r) => (
              <option key={r} value={r}>
                {r / 1000} kHz
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Channels</span>
          <select
            className={selectClass}
            value={clean.channels}
            onChange={(e) => update({ channels: e.target.value as ConverterSettings["channels"] })}
          >
            <option value="stereo">Stereo</option>
            <option value="mono">Mono</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <Checkbox
            aria-label="Normalize to -14 LUFS"
            checked={clean.normalize}
            onCheckedChange={(v) => update({ normalize: v === true })}
          />
          Normalize to -14 LUFS
        </label>
      </div>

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
        <Button size="sm" onClick={() => void convertAll()} disabled={!items.length || busy}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
          Convert {items.length ? `${items.length} file${items.length === 1 ? "" : "s"}` : ""}
        </Button>
        {done.length > 1 && (
          <Button size="sm" variant="outline" onClick={() => void downloadZip()}>
            <Download className="mr-1 h-4 w-4" /> Download all as zip
          </Button>
        )}
        <span className="text-sm text-muted-foreground tabular-nums">
          {converterSpecLabel(clean)}
          {items.length ? ` · estimated total ${formatBytes(totalEstimate)}` : ""}
        </span>
      </div>

      {!items.length ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above or upload files and convert them here.
        </p>
      ) : (
        <ul className="mt-4 space-y-2">
          {items.map((item) => (
            <li key={item.id} className="rounded-xl border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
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
                Before: {fmtSeconds(item.seconds)} · {item.sampleRate / 1000} kHz ·{" "}
                {item.channels.length > 1 ? "stereo" : "mono"}
                {item.originalBytes !== null ? ` · ${formatBytes(item.originalBytes)}` : ""}
                {" → "}
                {converterSpecLabel(clean)} · estimated{" "}
                {formatBytes(estimateConverterBytes(item.seconds, clean))}
                {item.result
                  ? ` · actual ${formatBytes(item.result.blob.size)}${
                      clean.normalize
                        ? ` · gain ${item.result.appliedGainDb >= 0 ? "+" : ""}${item.result.appliedGainDb.toFixed(1)} dB`
                        : ""
                    }`
                  : ""}
              </p>
              {item.error && <p className="mt-1 text-sm text-destructive">{item.error}</p>}
              {item.result && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <audio controls src={item.result.url} className="h-9 max-w-full" />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => download(item.result!.url, item.result!.fileName)}
                  >
                    <Download className="mr-1 h-4 w-4" /> {item.result.fileName}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
