import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  FlipHorizontal2,
  FlipVertical2,
  Maximize,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Save,
  Square,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/hooks/useAuth";
import { useMicRecorder } from "@/hooks/useMicRecorder";
import { supabase } from "@/integrations/supabase/client";
import { saveRecording } from "@/lib/library";
import { errorMessage } from "@/lib/timeline";
import {
  MAX_FONT_PX,
  MAX_MARGIN_PCT,
  MAX_WPM,
  MIN_FONT_PX,
  MIN_MARGIN_PCT,
  MIN_WPM,
  clampWpm,
  countSpokenWords,
  elapsedSeconds,
  formatPrompterClock,
  readingSeconds,
  remainingSeconds,
  sanitizeTeleprompter,
  scrollProgress,
  scrollPxPerSecond,
  takeLabel,
  teleprompterSummary,
  type TeleprompterSettings,
} from "@/lib/teleprompter";

type SavedScript = { id: string; title: string; content: string };

const SAMPLE =
  "Welcome to Vocalis. This is your teleprompter.\n\nPaste your own script on the left, set a comfortable reading speed, then press play. The words scroll at exactly your pace, and the highlighted band keeps your eyes where the camera is.\n\nFlip it mirrored if you use a beam-splitter rig, go fullscreen, and record the take without leaving this page.";

/**
 * Teleprompter (/teleprompter) — smooth WPM-paced auto-scroll with
 * mirror modes for beam-splitter rigs, focus band, countdown, keyboard
 * control and an integrated mic recorder (30-minute cap via
 * useMicRecorder). Free, no credits; signed-out works with paste,
 * My Scripts + Library save need sign-in.
 */
export function Teleprompter() {
  const { user } = useAuth();
  const [script, setScript] = useState(SAMPLE);
  const [title, setTitle] = useState("");
  const [settings, setSettings] = useState<TeleprompterSettings>(() => sanitizeTeleprompter(null));
  const [playing, setPlaying] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [scripts, setScripts] = useState<SavedScript[]>([]);
  const [take, setTake] = useState<File | null>(null);
  const [takeUrl, setTakeUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const countdownTimers = useRef<number[]>([]);

  const words = useMemo(() => countSpokenWords(script), [script]);
  const totalSeconds = readingSeconds(words, settings.wpm);

  const scrollable = useCallback(() => {
    const stage = stageRef.current;
    const content = contentRef.current;
    if (!stage || !content) return 0;
    return Math.max(0, content.scrollHeight - stage.clientHeight);
  }, []);

  const progress = scrollProgress(offset, scrollable() || 1);

  const stopScroll = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    lastTsRef.current = null;
    setPlaying(false);
  }, []);

  const restart = useCallback(() => {
    stopScroll();
    countdownTimers.current.forEach((t) => window.clearTimeout(t));
    countdownTimers.current = [];
    setCountdown(null);
    offsetRef.current = 0;
    setOffset(0);
  }, [stopScroll]);

  // Script/font/margin changes re-measure; keep the reader's place by
  // progress fraction rather than raw pixels.
  const layoutKey = `${script.length}:${settings.fontPx}:${settings.marginPct}`;
  const lastLayout = useRef(layoutKey);
  useEffect(() => {
    if (lastLayout.current === layoutKey) return;
    const wasProgress = progress;
    lastLayout.current = layoutKey;
    requestAnimationFrame(() => {
      const next = wasProgress * scrollable();
      offsetRef.current = next;
      setOffset(next);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);

  useEffect(() => {
    if (!playing) return;
    const tick = (ts: number) => {
      if (lastTsRef.current === null) lastTsRef.current = ts;
      const dt = Math.min(0.1, (ts - lastTsRef.current) / 1000);
      lastTsRef.current = ts;
      const max = scrollable();
      const speed = scrollPxPerSecond(max, words, settings.wpm);
      const next = Math.min(max, offsetRef.current + speed * dt);
      offsetRef.current = next;
      setOffset(next);
      if (next >= max && max > 0) {
        stopScroll();
        toast.message("End of script — nice take.");
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTsRef.current = null;
    };
  }, [playing, words, settings.wpm, scrollable, stopScroll]);

  const play = useCallback(() => {
    if (words === 0) {
      toast.error("Paste a script first.");
      return;
    }
    if (offsetRef.current >= scrollable() && scrollable() > 0) restart();
    if (settings.countdown && offsetRef.current === 0) {
      setCountdown(3);
      countdownTimers.current = [
        window.setTimeout(() => setCountdown(2), 750),
        window.setTimeout(() => setCountdown(1), 1500),
        window.setTimeout(() => {
          setCountdown(null);
          setPlaying(true);
        }, 2250),
      ];
      return;
    }
    setPlaying(true);
  }, [words, settings.countdown, scrollable, restart]);

  const toggle = useCallback(() => {
    if (playing || countdown !== null) {
      countdownTimers.current.forEach((t) => window.clearTimeout(t));
      countdownTimers.current = [];
      setCountdown(null);
      stopScroll();
    } else {
      play();
    }
  }, [playing, countdown, play, stopScroll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "TEXTAREA" ||
          target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowUp" || e.key === "ArrowRight") {
        e.preventDefault();
        setSettings((s) => ({ ...s, wpm: clampWpm(s.wpm + 5) }));
      } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
        e.preventDefault();
        setSettings((s) => ({ ...s, wpm: clampWpm(s.wpm - 5) }));
      } else if (e.key === "r" || e.key === "R") {
        restart();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, restart]);

  useEffect(() => {
    if (!user) {
      setScripts([]);
      return;
    }
    let live = true;
    supabase
      .from("scripts")
      .select("id,title,content")
      .order("updated_at", { ascending: false })
      .limit(20)
      .then(({ data }) => {
        if (live) setScripts((data ?? []) as SavedScript[]);
      });
    return () => {
      live = false;
    };
  }, [user]);

  const mic = useMicRecorder((file) => {
    setTake(file);
    setTakeUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
    toast.success("Take recorded — play it back or save it to My Library.");
  });

  async function saveTake() {
    if (!take) return;
    if (!user) {
      toast.error("Sign in to save takes to My Library.");
      return;
    }
    setSaving(true);
    try {
      const ext = take.name.split(".").pop() || "webm";
      await saveRecording(take, `${takeLabel(title)}.${ext}`);
      toast.success("Saved to My Library.");
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't save the take."));
    } finally {
      setSaving(false);
    }
  }

  function fullscreen() {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.requestFullscreen?.();
  }

  const patch = (p: Partial<TeleprompterSettings>) =>
    setSettings((s) => sanitizeTeleprompter({ ...s, ...p }));

  const mirror = `scaleX(${settings.mirrorX ? -1 : 1}) scaleY(${settings.mirrorY ? -1 : 1})`;

  return (
    <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
      <section
        className="space-y-4 rounded-2xl border bg-surface p-4"
        aria-label="Script and settings"
      >
        <div>
          <label
            htmlFor="prompter-script"
            className="text-xs font-bold uppercase tracking-wide text-muted-foreground"
          >
            Script
          </label>
          <textarea
            id="prompter-script"
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={9}
            className="mt-1 w-full rounded-xl border bg-background p-3 text-sm"
            placeholder="Paste your script here…"
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {teleprompterSummary(words, settings.wpm)}
          </p>
        </div>

        {user ? (
          <div>
            <label
              htmlFor="prompter-saved"
              className="text-xs font-bold uppercase tracking-wide text-muted-foreground"
            >
              Load from My Scripts
            </label>
            <select
              id="prompter-saved"
              className="mt-1 w-full rounded-xl border bg-background p-2 text-sm"
              defaultValue=""
              onChange={(e) => {
                const found = scripts.find((s) => s.id === e.target.value);
                if (found) {
                  setScript(found.content);
                  setTitle(found.title);
                  restart();
                }
              }}
            >
              <option value="">Choose a saved script…</option>
              {scripts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title || "Untitled script"}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            <Link to="/auth" className="font-semibold text-primary">
              Sign in
            </Link>{" "}
            to load My Scripts and save recorded takes. Pasting works signed out.
          </p>
        )}

        <div className="space-y-3 text-sm">
          <label className="block">
            <span className="flex justify-between text-xs font-semibold">
              <span>Reading speed</span>
              <span>{settings.wpm} wpm</span>
            </span>
            <input
              type="range"
              min={MIN_WPM}
              max={MAX_WPM}
              step={5}
              value={settings.wpm}
              onChange={(e) => patch({ wpm: Number(e.target.value) })}
              className="w-full"
              aria-label="Reading speed in words per minute"
            />
          </label>
          <label className="block">
            <span className="flex justify-between text-xs font-semibold">
              <span>Font size</span>
              <span>{settings.fontPx}px</span>
            </span>
            <input
              type="range"
              min={MIN_FONT_PX}
              max={MAX_FONT_PX}
              step={2}
              value={settings.fontPx}
              onChange={(e) => patch({ fontPx: Number(e.target.value) })}
              className="w-full"
              aria-label="Font size"
            />
          </label>
          <label className="block">
            <span className="flex justify-between text-xs font-semibold">
              <span>Side margins (line width)</span>
              <span>{settings.marginPct}%</span>
            </span>
            <input
              type="range"
              min={MIN_MARGIN_PCT}
              max={MAX_MARGIN_PCT}
              step={1}
              value={settings.marginPct}
              onChange={(e) => patch({ marginPct: Number(e.target.value) })}
              className="w-full"
              aria-label="Side margins"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2 text-sm">
          {(
            [
              ["countdown", "3-2-1 countdown"],
              ["focusBand", "Focus line band"],
              ["dark", "Dark background"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2">
              <Checkbox
                checked={settings[key]}
                onCheckedChange={(v) => patch({ [key]: v === true })}
                aria-label={label}
              />
              {label}
            </label>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={settings.mirrorX ? "default" : "outline"}
            size="sm"
            onClick={() => patch({ mirrorX: !settings.mirrorX })}
          >
            <FlipHorizontal2 className="mr-1 h-4 w-4" /> Mirror horizontal
          </Button>
          <Button
            type="button"
            variant={settings.mirrorY ? "default" : "outline"}
            size="sm"
            onClick={() => patch({ mirrorY: !settings.mirrorY })}
          >
            <FlipVertical2 className="mr-1 h-4 w-4" /> Mirror vertical
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Mirror modes are for beam-splitter teleprompter rigs — the text reads correctly in the
          glass. Keyboard: Space play/pause, arrow keys speed, R restart.
        </p>

        <div className="rounded-xl border p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Record while prompting
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {mic.recording ? (
              <Button type="button" size="sm" variant="destructive" onClick={mic.stop}>
                <Square className="mr-1 h-4 w-4" /> Stop · {mic.clock}
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" onClick={() => void mic.start()}>
                <Mic className="mr-1 h-4 w-4" /> Record take
              </Button>
            )}
            {take && (
              <Button type="button" size="sm" onClick={() => void saveTake()} disabled={saving}>
                <Save className="mr-1 h-4 w-4" /> {saving ? "Saving…" : "Save to Library"}
              </Button>
            )}
          </div>
          {takeUrl && <audio controls src={takeUrl} className="mt-2 w-full" />}
          <p className="mt-1 text-xs text-muted-foreground">
            Mic only, up to 30 minutes. Nothing leaves this device until you save.
          </p>
        </div>
      </section>

      <section aria-label="Teleprompter stage">
        <div
          ref={stageRef}
          className={`relative h-[70vh] min-h-[420px] overflow-hidden rounded-2xl border ${
            settings.dark ? "bg-black text-white" : "bg-white text-black"
          }`}
        >
          {settings.focusBand && (
            <div
              aria-hidden
              className={`pointer-events-none absolute inset-x-0 top-[38%] z-10 h-[24%] border-y-2 ${
                settings.dark
                  ? "border-primary/70 bg-primary/10"
                  : "border-primary/70 bg-primary/10"
              }`}
            />
          )}
          <div style={{ transform: mirror }} className="h-full">
            <div
              ref={contentRef}
              style={{
                transform: `translateY(${-offset}px)`,
                paddingLeft: `${settings.marginPct}%`,
                paddingRight: `${settings.marginPct}%`,
                fontSize: settings.fontPx,
                lineHeight: 1.45,
              }}
              className="whitespace-pre-wrap pt-[38vh] pb-[62vh] font-semibold"
            >
              {script || "Paste a script to begin."}
            </div>
          </div>
          {countdown !== null && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60">
              <span className="font-display text-8xl font-bold text-white">{countdown}</span>
            </div>
          )}
        </div>

        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-secondary" aria-hidden>
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${progress * 100}%` }}
            />
          </div>
          <p className="mt-1 flex justify-between text-xs text-muted-foreground">
            <span>
              {formatPrompterClock(elapsedSeconds(progress, words, settings.wpm))} elapsed
            </span>
            <span>
              {Math.round(progress * 100)}% · {formatPrompterClock(totalSeconds)} total
            </span>
            <span>{formatPrompterClock(remainingSeconds(progress, words, settings.wpm))} left</span>
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" onClick={toggle}>
            {playing || countdown !== null ? (
              <>
                <Pause className="mr-1 h-4 w-4" /> Pause
              </>
            ) : (
              <>
                <Play className="mr-1 h-4 w-4" /> Play
              </>
            )}
          </Button>
          <Button type="button" variant="outline" onClick={restart}>
            <RotateCcw className="mr-1 h-4 w-4" /> Restart
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => patch({ wpm: settings.wpm - 5 })}
            aria-label="Slower"
          >
            − Speed
          </Button>
          <span className="text-sm font-semibold">{settings.wpm} wpm</span>
          <Button
            type="button"
            variant="outline"
            onClick={() => patch({ wpm: settings.wpm + 5 })}
            aria-label="Faster"
          >
            + Speed
          </Button>
          <Button type="button" variant="outline" onClick={fullscreen}>
            <Maximize className="mr-1 h-4 w-4" /> Fullscreen
          </Button>
        </div>
      </section>
    </div>
  );
}
