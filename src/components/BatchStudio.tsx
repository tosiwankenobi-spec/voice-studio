import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Download,
  FileArchive,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmotionTagPicker } from "@/components/EmotionTagPicker";
import { useAuth } from "@/hooks/useAuth";
import { usePronunciationDictionary } from "@/hooks/usePronunciation";
import {
  applyPronunciations,
  applyPronunciationsDetailed,
  dictionaryAppliedNote,
} from "@/lib/pronunciation";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import { supabase } from "@/integrations/supabase/client";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { joinAudio } from "@/lib/join-audio";
import { LoudnessSelect } from "@/components/LoudnessSelect";
import type { LoudnessPresetId, LoudnessReport } from "@/lib/loudness";
import {
  generateSpeech,
  listVoiceLibrary,
  speakWithLibraryVoice,
  speakWithMyVoice,
} from "@/lib/studio.functions";
import { listVoices } from "@/lib/voices";
import { STOCK_VOICE_PROFILES } from "@/lib/voice-design";
import { errorMessage } from "@/lib/timeline";
import { readVeraSetup, veraSetupKey } from "@/lib/vera-actions";
import { readTemplateSetup, templateSetupKey } from "@/lib/templates";
import {
  MAX_BATCH_ITEMS,
  batchFileNames,
  batchTimelineKey,
  buildZip,
  cancelQueue,
  chaptersText,
  checkBudget,
  estimateBatch,
  estimateItem,
  formatTimestamp,
  isQueueStoppingError,
  nextQueued,
  queueProgress,
  requeue,
  restoreQueue,
  setStatus,
  splitBatchText,
  trimToPrefix,
  type BatchItem,
  type BatchVoice,
  type SplitMode,
} from "@/lib/batch";

/**
 * Batch studio: queue many chapters/scripts, generate sequentially with the
 * existing speech paths, save each to My Library, download a numbered zip
 * or one combined MP3 + chapters.txt. The queue runs in this browser tab —
 * there is no server job queue, so the UI says keep-the-tab-open plainly.
 * Nothing spends before the explicit Approve & generate tap, and an
 * over-budget batch is blocked with a trim option, never partial-spent.
 */

const SAMPLE = `Chapter 1: The Beginning
[calm] Every story starts somewhere. This one starts with a single chapter, read aloud exactly as written.

Chapter 2: The Middle
[excited] Then things pick up. Emotion tags direct the delivery and are never spoken or charged.

Chapter 3: The End
[warm] And that is the whole book — three chapters, one queue, one zip.`;

function voiceValue(v: BatchVoice): string {
  return v.kind === "stock" ? `stock:${v.voice}` : `${v.kind}:${v.voiceId}`;
}

function probeSeconds(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => resolve(Number.isFinite(audio.duration) ? audio.duration : 0);
    audio.onerror = () => resolve(0);
    audio.src = url;
  });
}

export function BatchStudio() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const usage = useMonthUsage();
  const speakStock = useServerFn(generateSpeech);
  const speakPremium = useServerFn(speakWithLibraryVoice);
  const speakCloned = useServerFn(speakWithMyVoice);
  const loadLibrary = useServerFn(listVoiceLibrary);

  const [items, setItems] = useState<BatchItem[]>([]);
  const [source, setSource] = useState("");
  const [splitMode, setSplitMode] = useState<SplitMode>("auto");
  const [defaultVoice, setDefaultVoice] = useState<BatchVoice>({
    kind: "stock",
    voice: "Kore",
    name: "Kore",
  });
  const [premiumVoices, setPremiumVoices] = useState<{ id: string; name: string }[]>([]);
  const [clonedVoices, setClonedVoices] = useState<{ id: string; name: string }[]>([]);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [exportBusy, setExportBusy] = useState("");
  const [loudness, setLoudness] = useState<LoudnessPresetId>("off");
  const [loudnessReport, setLoudnessReport] = useState<LoudnessReport | null>(null);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const itemsRef = useRef<BatchItem[]>([]);
  const controlRef = useRef({ paused: false, cancelled: false });
  const restoredFor = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRefs = useRef(new Map<string, HTMLTextAreaElement>());

  const update = useCallback((next: BatchItem[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  /* ---------- session persistence (state survives navigation; the run
     itself does not pretend to be a background job) ---------- */
  const storageKey = `vocalis:batch:v1:${user?.id ?? "anon"}`;
  useEffect(() => {
    if (restoredFor.current === storageKey) return;
    restoredFor.current = storageKey;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as BatchItem[];
        if (Array.isArray(parsed)) update(restoreQueue(parsed).slice(0, MAX_BATCH_ITEMS));
      }
      // Template handoff: audiobook template lands pre-split into chapters.
      if (user) {
        const setup = readTemplateSetup(sessionStorage.getItem(templateSetupKey(user.id)), "batch");
        if (setup?.batchText) {
          sessionStorage.removeItem(templateSetupKey(user.id));
          const pieces = splitBatchText(setup.batchText, "auto");
          if (pieces.length) {
            update(
              pieces.map((p) => ({
                id: crypto.randomUUID(),
                title: p.title,
                text: p.text,
                voice: { kind: "stock", voice: "Kore", name: "Kore" },
                included: true,
                status: "queued" as const,
              })),
            );
            toast.success(
              `${setup.name} template is split into chapters — replace the sample text, check the estimate, then approve.`,
            );
          }
        }
      }
      // Vera handoff: an approved audiobook plan lands here as chapters.
      if (user) {
        const seed = readVeraSetup(sessionStorage.getItem(veraSetupKey(user.id)), "batch");
        if (seed?.script.trim()) {
          sessionStorage.removeItem(veraSetupKey(user.id));
          const pieces = splitBatchText(seed.script, "auto");
          if (pieces.length) {
            update(
              pieces.map((p) => ({
                id: crypto.randomUUID(),
                title: p.title,
                text: p.text,
                voice: { kind: "stock", voice: seed.voice, name: seed.voice },
                included: true,
                status: "queued" as const,
              })),
            );
            toast.success(
              "Vera's script is split into chapters — check the estimate, then approve.",
            );
          }
        }
      }
    } catch {
      /* session restore is best-effort */
    }
  }, [storageKey, user, update]);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      /* quota — queue still works for this view */
    }
  }, [items, storageKey]);

  /* ---------- voices ---------- */
  useEffect(() => {
    if (!user) return;
    loadLibrary()
      .then((r) => {
        if (r.available) setPremiumVoices(r.voices.map((v) => ({ id: v.id, name: v.name })));
      })
      .catch(() => undefined);
    listVoices()
      .then((voices) =>
        setClonedVoices(voices.map((v) => ({ id: v.eleven_voice_id, name: v.name }))),
      )
      .catch(() => undefined);
  }, [user, loadLibrary]);

  const voiceFromValue = useCallback(
    (value: string): BatchVoice => {
      const [kind, id] = value.split(/:(.+)/);
      if (kind === "premium") {
        const found = premiumVoices.find((v) => v.id === id);
        return { kind: "premium", voiceId: id ?? "", name: found?.name ?? "Premium voice" };
      }
      if (kind === "cloned") {
        const found = clonedVoices.find((v) => v.id === id);
        return { kind: "cloned", voiceId: id ?? "", name: found?.name ?? "My voice" };
      }
      return { kind: "stock", voice: id || "Kore", name: id || "Kore" };
    },
    [premiumVoices, clonedVoices],
  );

  const voiceOptions = (
    <>
      <optgroup label="Stock voices — 4 credits / 1,000 chars">
        {STOCK_VOICE_PROFILES.map((p) => (
          <option key={p.name} value={`stock:${p.name}`}>
            {p.name} — {p.blurb}
          </option>
        ))}
      </optgroup>
      {premiumVoices.length > 0 && (
        <optgroup label="Premium voices — 12 credits / 1,000 chars">
          {premiumVoices.map((v) => (
            <option key={v.id} value={`premium:${v.id}`}>
              {v.name}
            </option>
          ))}
        </optgroup>
      )}
      {clonedVoices.length > 0 && (
        <optgroup label="Your copied voices — 12 credits / 1,000 chars">
          {clonedVoices.map((v) => (
            <option key={v.id} value={`cloned:${v.id}`}>
              {v.name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );

  /* ---------- building the batch ---------- */
  function addPieces(pieces: { title: string; text: string }[]) {
    if (!pieces.length) {
      toast.error("Nothing to add — paste some text first.");
      return;
    }
    const room = MAX_BATCH_ITEMS - itemsRef.current.length;
    if (room <= 0) {
      toast.error(`A batch holds up to ${MAX_BATCH_ITEMS} chapters.`);
      return;
    }
    const added = pieces.slice(0, room).map((p) => ({
      id: crypto.randomUUID(),
      title: p.title,
      text: p.text,
      voice: defaultVoice,
      included: true,
      status: "queued" as const,
    }));
    update([...itemsRef.current, ...added]);
    toast.success(
      `Added ${added.length} chapter${added.length === 1 ? "" : "s"}${pieces.length > room ? ` (batch cap ${MAX_BATCH_ITEMS})` : ""}.`,
    );
  }

  async function importFiles(files: FileList) {
    const pieces: { title: string; text: string }[] = [];
    for (const file of Array.from(files)) {
      if (!/\.(txt|md|markdown)$/i.test(file.name)) {
        toast.error(`${file.name}: only .txt / .md files import here.`);
        continue;
      }
      const text = await file.text();
      const split = splitBatchText(text, splitMode);
      if (split.length > 1) pieces.push(...split);
      else
        pieces.push({
          title: file.name.replace(/\.(txt|md|markdown)$/i, ""),
          text: text.trim(),
        });
    }
    addPieces(pieces.filter((p) => p.text));
  }

  function patchItem(id: string, patch: Partial<BatchItem>) {
    update(itemsRef.current.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  function moveItem(id: string, dir: -1 | 1) {
    const list = [...itemsRef.current];
    const at = list.findIndex((i) => i.id === id);
    const to = at + dir;
    if (at < 0 || to < 0 || to >= list.length) return;
    [list[at], list[to]] = [list[to]!, list[at]!];
    update(list);
  }

  /* ---------- estimate + budget ---------- */
  // Dictionary substitution happens server-side; price the substituted text
  // so the estimate matches the ledger. Chapter text itself is unchanged.
  const dictionary = usePronunciationDictionary();
  const pricedItems = useMemo(
    () =>
      dictionary.entries.length
        ? items.map((i) => ({ ...i, text: applyPronunciations(i.text, dictionary.entries) }))
        : items,
    [items, dictionary.entries],
  );
  const dictionaryNote = useMemo(() => {
    if (!dictionary.entries.length) return "";
    const total = items
      .filter((i) => i.included)
      .reduce(
        (acc, i) => {
          const r = applyPronunciationsDetailed(i.text, dictionary.entries);
          return { count: acc.count + r.count, terms: [...new Set([...acc.terms, ...r.terms])] };
        },
        { count: 0, terms: [] as string[] },
      );
    return dictionaryAppliedNote({ text: "", ...total });
  }, [items, dictionary.entries]);
  const estimate = useMemo(() => estimateBatch(pricedItems), [pricedItems]);
  const creditsLeft = user ? usage.left : null;
  const premiumLeft = user ? (usage.eleven?.remaining ?? null) : null;
  const budget = useMemo(
    () => checkBudget(pricedItems, creditsLeft, premiumLeft),
    [pricedItems, creditsLeft, premiumLeft],
  );
  const progress = queueProgress(items);
  const doneItems = items.filter((i) => i.status === "done" && i.path);
  const canRun = !!user && !running && estimate.items > 0 && estimate.problems === 0 && budget.fits;

  /* ---------- queue runner ---------- */
  async function generateOne(item: BatchItem) {
    const result =
      item.voice.kind === "stock"
        ? await speakStock({ data: { text: item.text, voice: item.voice.voice } })
        : item.voice.kind === "premium"
          ? await speakPremium({ data: { text: item.text, voiceId: item.voice.voiceId } })
          : await speakCloned({ data: { text: item.text, voiceId: item.voice.voiceId } });
    const dataUrl = `data:${result.mime};base64,${result.audio}`;
    const blob = await (await fetch(dataUrl)).blob();
    const url = URL.createObjectURL(blob);
    const seconds = await probeSeconds(url);
    const saved = await saveClip({
      dataUrl,
      voice: `${item.title} · ${item.voice.name}`,
      text: item.text,
      alignment: result.alignment ?? null,
    });
    setAudioUrls((prev) => ({ ...prev, [item.id]: url }));
    return { path: saved.path, ext: saved.ext, seconds };
  }

  async function runQueue() {
    if (!canRun) return;
    controlRef.current = { paused: false, cancelled: false };
    setPaused(false);
    setRunning(true);
    try {
      for (;;) {
        while (controlRef.current.paused && !controlRef.current.cancelled)
          await new Promise((r) => setTimeout(r, 300));
        if (controlRef.current.cancelled) {
          update(cancelQueue(itemsRef.current));
          toast(
            "Queue cancelled — finished chapters stay in My Library (no refunds for completed work).",
          );
          break;
        }
        const next = nextQueued(itemsRef.current);
        if (!next) break;
        update(setStatus(itemsRef.current, next.id, "generating", { error: undefined }));
        try {
          const done = await generateOne(next);
          update(setStatus(itemsRef.current, next.id, "done", done));
        } catch (e) {
          const message = errorMessage(e, "Generation failed.");
          update(setStatus(itemsRef.current, next.id, "failed", { error: message }));
          if (isQueueStoppingError(message)) {
            update(cancelQueue(itemsRef.current));
            toast.error(`Queue stopped: ${message}`);
            break;
          }
          toast.error(`“${next.title}” failed — continuing with the rest. Retry it any time.`);
        }
      }
    } finally {
      setRunning(false);
      setPaused(false);
      void queryClient.invalidateQueries({ queryKey: ["usage", "month", user?.id] });
    }
  }

  /* ---------- outputs ---------- */
  async function itemBlob(item: BatchItem): Promise<Blob> {
    const local = audioUrls[item.id];
    if (local) return (await fetch(local)).blob();
    if (!item.path) throw new Error("That chapter isn't saved yet.");
    const { data, error } = await supabase.storage.from("clips").createSignedUrl(item.path, 600);
    if (error || !data) throw new Error("Couldn't fetch that chapter from your library.");
    setAudioUrls((prev) => ({ ...prev, [item.id]: data.signedUrl }));
    return (await fetch(data.signedUrl)).blob();
  }

  async function downloadOne(item: BatchItem) {
    try {
      const blob = await itemBlob(item);
      const [name] = batchFileNames([{ title: item.title, ext: item.ext }]);
      download(URL.createObjectURL(blob), name!.replace(/^\d+-/, ""));
    } catch (e) {
      toast.error(errorMessage(e, "Download failed."));
    }
  }

  async function downloadZip() {
    setExportBusy("zip");
    try {
      const names = batchFileNames(doneItems);
      const files = [];
      for (const [i, item] of doneItems.entries())
        files.push({
          name: names[i]!,
          data: new Uint8Array(await (await itemBlob(item)).arrayBuffer()),
        });
      files.push({
        name: "chapters.txt",
        data: new TextEncoder().encode(
          chaptersText(
            doneItems.map((i) => ({ title: i.title, seconds: i.seconds ?? 0 })),
            1,
          ),
        ),
      });
      const zip = buildZip(files);
      download(
        URL.createObjectURL(new Blob([zip.buffer as ArrayBuffer], { type: "application/zip" })),
        "vocalis-audiobook.zip",
      );
      toast.success(`Zip ready — ${doneItems.length} numbered chapters + chapters.txt.`);
    } catch (e) {
      toast.error(errorMessage(e, "Zip export failed."));
    } finally {
      setExportBusy("");
    }
  }

  async function downloadCombined() {
    setExportBusy("combined");
    try {
      const urls: { url: string; pause: number }[] = [];
      for (const [i, item] of doneItems.entries()) {
        const blob = await itemBlob(item);
        urls.push({ url: URL.createObjectURL(blob), pause: i === doneItems.length - 1 ? 0 : 1 });
      }
      const mp3 = await joinAudio(urls, "mp3", loudness, setLoudnessReport);
      download(URL.createObjectURL(mp3), "vocalis-audiobook.mp3");
      download(
        URL.createObjectURL(
          new Blob(
            [
              chaptersText(
                doneItems.map((i) => ({ title: i.title, seconds: i.seconds ?? 0 })),
                1,
              ),
            ],
            { type: "text/plain" },
          ),
        ),
        "chapters.txt",
      );
      toast.success(
        loudness === "off"
          ? "Combined MP3 + chapters.txt downloaded (timestamps approximate — edge silence is trimmed)."
          : "Combined MP3 (loudness-normalized) + chapters.txt downloaded (timestamps approximate — edge silence is trimmed).",
      );
    } catch (e) {
      toast.error(errorMessage(e, "Combined export failed."));
    } finally {
      setExportBusy("");
    }
  }

  function sendToTimeline() {
    if (!user || !doneItems.length) return;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify(
        doneItems.map((i) => ({
          title: i.title,
          path: i.path,
          seconds: Math.max(0.5, i.seconds ?? estimateItem(i).estSeconds),
          text: i.text,
        })),
      ),
    );
    void navigate({ to: "/timeline" });
  }

  /* ---------- render ---------- */
  return (
    <div className="space-y-5">
      <section className="rounded-2xl border bg-card p-5">
        <h2 className="flex items-center gap-2 font-display text-lg font-bold">
          <BookOpen className="h-5 w-5 text-primary" /> Add chapters or scripts
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Paste a whole book, a stack of scripts, or import .txt/.md files. Headings like “Chapter
          1: …” or “# Title” split automatically; emotion tags like [calm] direct the delivery and
          are never spoken or charged.
        </p>
        <textarea
          aria-label="Paste text to split into chapters"
          className="mt-3 min-h-36 w-full rounded-xl border bg-background p-3 text-sm"
          placeholder={
            "Chapter 1: The Beginning\nIt was a quiet morning…\n\nChapter 2: The Middle\nThen everything changed."
          }
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="text-xs font-semibold text-muted-foreground">
            Split by{" "}
            <select
              aria-label="Split mode"
              className="rounded-lg border bg-background px-2 py-1.5 text-sm text-foreground"
              value={splitMode}
              onChange={(e) => setSplitMode(e.target.value as SplitMode)}
            >
              <option value="auto">Auto-detect</option>
              <option value="chapters">Chapter / # headings</option>
              <option value="sections">Blank-line sections</option>
              <option value="separators">--- separators</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-muted-foreground">
            Voice for new chapters{" "}
            <select
              aria-label="Default voice"
              className="max-w-56 rounded-lg border bg-background px-2 py-1.5 text-sm text-foreground"
              value={voiceValue(defaultVoice)}
              onChange={(e) => setDefaultVoice(voiceFromValue(e.target.value))}
            >
              {voiceOptions}
            </select>
          </label>
          <Button
            type="button"
            onClick={() => {
              addPieces(splitBatchText(source, splitMode));
              setSource("");
            }}
          >
            <Scissors className="h-4 w-4" /> Split &amp; add
          </Button>
          <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
            <Upload className="h-4 w-4" /> Import .txt / .md
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.markdown,text/plain,text/markdown"
            multiple
            className="hidden"
            aria-label="Import text files"
            onChange={(e) => {
              if (e.target.files?.length) void importFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="ghost"
            onClick={() => addPieces([{ title: `Chapter ${items.length + 1}`, text: "" }])}
          >
            <Plus className="h-4 w-4" /> Add one manually
          </Button>
          {items.length === 0 && (
            <Button type="button" variant="ghost" onClick={() => setSource(SAMPLE)}>
              Try a 3-chapter sample
            </Button>
          )}
        </div>
      </section>

      {items.length > 0 && (
        <>
          <section className="rounded-2xl border bg-card p-5" aria-label="Batch estimate">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Exact estimate — nothing runs until you approve
                </p>
                <p className="mt-1 font-display text-3xl font-bold">
                  {estimate.credits.toLocaleString()}{" "}
                  <span className="text-base font-normal text-muted-foreground">
                    credits for {estimate.items} chapter{estimate.items === 1 ? "" : "s"} · ~
                    {formatTimestamp(estimate.estSeconds)} of speech
                    {estimate.premiumChars > 0 &&
                      ` · ${estimate.premiumChars.toLocaleString()} premium characters`}
                  </span>
                </p>
                {user && creditsLeft !== null && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    You have {creditsLeft.toLocaleString()} credits left
                    {premiumLeft !== null &&
                      ` and ${premiumLeft.toLocaleString()} premium characters`}{" "}
                    — this batch would leave {(creditsLeft - estimate.credits).toLocaleString()}.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {!running ? (
                  <Button type="button" disabled={!canRun} onClick={() => void runQueue()}>
                    <Play className="h-4 w-4" />
                    {user
                      ? `Approve & generate — ${estimate.credits} credit${estimate.credits === 1 ? "" : "s"}`
                      : "Sign in to generate"}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        controlRef.current.paused = !controlRef.current.paused;
                        setPaused(controlRef.current.paused);
                      }}
                    >
                      {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                      {paused ? "Resume queue" : "Pause after this chapter"}
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => {
                        controlRef.current.cancelled = true;
                        controlRef.current.paused = false;
                        setPaused(false);
                      }}
                    >
                      <XCircle className="h-4 w-4" /> Cancel queue
                    </Button>
                  </>
                )}
              </div>
            </div>
            {(progress.done > 0 || running) && (
              <div className="mt-3">
                <div
                  className="h-2 overflow-hidden rounded-full bg-secondary"
                  role="progressbar"
                  aria-valuenow={progress.done}
                  aria-valuemax={Math.max(1, progress.total)}
                  aria-label="Batch progress"
                >
                  <div
                    className="h-full bg-primary transition-[width]"
                    style={{
                      width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
                    }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {progress.done} of {progress.total} done
                  {progress.failed > 0 && ` · ${progress.failed} failed`}
                  {progress.queued > 0 && ` · ${progress.queued} queued`}
                  {paused && " · paused"}
                </p>
              </div>
            )}
            {!budget.fits && budget.reason && (
              <div className="mt-3 rounded-xl border border-destructive/50 bg-destructive/5 p-3 text-sm">
                <p className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  {budget.reason}
                </p>
                {budget.fittingPrefix > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => update(trimToPrefix(itemsRef.current, budget.fittingPrefix))}
                  >
                    Trim to the first {budget.fittingPrefix} chapter
                    {budget.fittingPrefix === 1 ? "" : "s"} that fit
                  </Button>
                )}
              </div>
            )}
            {estimate.problems > 0 && (
              <p className="mt-2 text-sm text-destructive">
                {estimate.problems} chapter{estimate.problems === 1 ? " has" : "s have"} a problem
                (see below) — fix or uncheck before generating.
              </p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              The queue runs in this tab, one chapter at a time — keep it open while generating.
              Leaving or closing the tab stops the queue; finished chapters are already saved to My
              Library and are never re-charged. Cancelling stops future chapters; completed ones are
              not refunded.
            </p>
          </section>

          {doneItems.length > 0 && (
            <section className="rounded-2xl border bg-card p-5" aria-label="Batch downloads">
              <h2 className="font-display text-lg font-bold">
                Finished — {doneItems.length} chapter{doneItems.length === 1 ? "" : "s"} in My
                Library
              </h2>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" disabled={!!exportBusy} onClick={() => void downloadZip()}>
                  {exportBusy === "zip" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileArchive className="h-4 w-4" />
                  )}
                  Download all (.zip, numbered)
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!!exportBusy}
                  onClick={() => void downloadCombined()}
                >
                  {exportBusy === "combined" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  One MP3 + chapters.txt
                </Button>
                <Button type="button" variant="outline" onClick={sendToTimeline}>
                  <Layers className="h-4 w-4" /> Send to Timeline
                </Button>
              </div>
              <div className="mt-3 max-w-sm text-sm">
                <LoudnessSelect
                  value={loudness}
                  onChange={(v) => {
                    setLoudness(v);
                    setLoudnessReport(null);
                  }}
                  report={loudnessReport}
                  label="Combined MP3 loudness"
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                The zip names files 01-title, 02-title… in queue order and includes chapters.txt
                with start times for the combined MP3. Loudness applies to the combined MP3 only —
                zip chapters keep their original level.
              </p>
            </section>
          )}

          <ol className="space-y-3">
            {items.map((item, index) => {
              const est = estimateItem(item);
              return (
                <li key={item.id} className="rounded-2xl border bg-card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <Input
                      aria-label={`Chapter ${index + 1} title`}
                      className="max-w-72 font-semibold"
                      value={item.title}
                      disabled={running}
                      onChange={(e) => patchItem(item.id, { title: e.target.value })}
                    />
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={item.included}
                        disabled={running || item.status === "done"}
                        onChange={(e) => patchItem(item.id, { included: e.target.checked })}
                      />
                      Include
                    </label>
                    <select
                      aria-label={`Voice for ${item.title}`}
                      className="max-w-52 rounded-lg border bg-background px-2 py-1.5 text-sm"
                      value={voiceValue(item.voice)}
                      disabled={running || item.status === "done"}
                      onChange={(e) =>
                        patchItem(item.id, { voice: voiceFromValue(e.target.value) })
                      }
                    >
                      {voiceOptions}
                    </select>
                    <span className="ml-auto flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Move ${item.title} up`}
                        disabled={running || index === 0}
                        onClick={() => moveItem(item.id, -1)}
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Move ${item.title} down`}
                        disabled={running || index === items.length - 1}
                        onClick={() => moveItem(item.id, 1)}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${item.title}`}
                        disabled={running}
                        onClick={() => update(itemsRef.current.filter((i) => i.id !== item.id))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </span>
                  </div>
                  <textarea
                    ref={(el) => {
                      if (el) textRefs.current.set(item.id, el);
                      else textRefs.current.delete(item.id);
                    }}
                    aria-label={`Text for ${item.title}`}
                    className="mt-2 min-h-24 w-full rounded-xl border bg-background p-3 text-sm"
                    value={item.text}
                    disabled={running || item.status === "done"}
                    onChange={(e) =>
                      patchItem(item.id, {
                        text: e.target.value,
                        ...(item.status === "failed" || item.status === "cancelled"
                          ? { status: "queued" as const, error: undefined }
                          : {}),
                      })
                    }
                  />
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">
                      Emotion tags
                    </summary>
                    <EmotionTagPicker
                      disabled={running || item.status === "done"}
                      onInsert={(tag) => {
                        const el = textRefs.current.get(item.id);
                        const at = el?.selectionStart ?? item.text.length;
                        patchItem(item.id, {
                          text: `${item.text.slice(0, at)}[${tag}] ${item.text.slice(at)}`,
                        });
                      }}
                    />
                  </details>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>
                      {est.spokenChars.toLocaleString()} spoken chars
                      {dictionaryNote ? ` · ${dictionaryNote.toLowerCase()}` : ""} · {est.credits}{" "}
                      credit
                      {est.credits === 1 ? "" : "s"}
                      {est.premiumChars > 0 &&
                        ` · ${est.premiumChars.toLocaleString()} premium chars`}{" "}
                      · ~{formatTimestamp(est.estSeconds)}
                    </span>
                    {item.status === "generating" && (
                      <span className="flex items-center gap-1 font-semibold text-primary">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Generating…
                      </span>
                    )}
                    {item.status === "done" && (
                      <span className="flex items-center gap-1 font-semibold text-primary">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Done — in My Library
                        {item.seconds ? ` · ${formatTimestamp(item.seconds)}` : ""}
                      </span>
                    )}
                    {item.status === "cancelled" && <span>Cancelled — not charged</span>}
                    {(item.status === "failed" || item.status === "cancelled") && !running && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => update(requeue(itemsRef.current, item.id))}
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Re-queue
                      </Button>
                    )}
                  </div>
                  {est.problem && item.included && item.status !== "done" && (
                    <p className="mt-1 text-xs font-semibold text-destructive">{est.problem}</p>
                  )}
                  {item.status === "failed" && item.error && (
                    <p className="mt-1 text-xs font-semibold text-destructive">
                      Failed: {item.error}
                    </p>
                  )}
                  {item.status === "done" && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {audioUrls[item.id] ? (
                        <audio controls src={audioUrls[item.id]} className="h-9 max-w-full" />
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void itemBlob(item).catch((e) =>
                              toast.error(errorMessage(e, "Couldn't load audio.")),
                            )
                          }
                        >
                          <Play className="h-3.5 w-3.5" /> Load player
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => void downloadOne(item)}
                      >
                        <Download className="h-3.5 w-3.5" /> Download
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
