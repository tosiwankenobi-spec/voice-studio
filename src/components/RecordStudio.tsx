import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Circle,
  Monitor,
  Video,
  Mic,
  Pause,
  Play,
  Square,
  RotateCcw,
  Save,
  Send,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { saveRecording } from "@/lib/library";
import {
  capsFromNavigator,
  formatRecordTime,
  MAX_RECORD_SECONDS,
  recordLimitMessage,
  recordLimitReached,
  recordNearLimit,
  recordSizeWarning,
  nextRecordState,
  pickMimeType,
  recordErrorMessage,
  recordSupport,
  recordingFileName,
  type RecordMode,
  type RecordState,
} from "@/lib/recording";

const MODES: { id: RecordMode; label: string; icon: typeof Mic }[] = [
  { id: "screen", label: "Screen", icon: Monitor },
  { id: "camera", label: "Camera", icon: Video },
  { id: "mic", label: "Mic only", icon: Mic },
];

/**
 * Record studio: screen / camera / mic with countdown, pause, preview and
 * retake. Nothing leaves the device until the user saves or sends it on.
 */
export function RecordStudio({
  signedIn,
  onUse,
  useLabel,
}: {
  signedIn: boolean;
  onUse: (file: File, mode: RecordMode) => void;
  useLabel: string;
}) {
  const [mode, setMode] = useState<RecordMode>("mic");
  const [withMic, setWithMic] = useState(true);
  const [state, setState] = useState<RecordState>("idle");
  const [count, setCount] = useState(3);
  const [secs, setSecs] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const support = recordSupport(
    typeof navigator === "undefined"
      ? { mediaRecorder: false, getUserMedia: false, getDisplayMedia: false, isMobile: false }
      : capsFromNavigator(navigator, typeof MediaRecorder !== "undefined"),
  );
  const modeSupport = support.find((s) => s.mode === mode);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const chunksRef = useRef<Blob[]>([]);
  const timersRef = useRef<number[]>([]);
  const liveRef = useRef<HTMLVideoElement | null>(null);
  const elapsedRef = useRef({ base: 0, since: 0 });
  const warnedRef = useRef(false);
  const autoStoppedRef = useRef(false);

  function clearTimers() {
    timersRef.current.forEach((t) => window.clearInterval(t));
    timersRef.current = [];
  }
  function stopStreams() {
    streamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streamsRef.current = [];
    if (liveRef.current) liveRef.current.srcObject = null;
  }
  useEffect(
    () => () => {
      clearTimers();
      stopStreams();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  async function acquire(): Promise<MediaStream> {
    const streams: MediaStream[] = [];
    let main: MediaStream;
    if (mode === "screen") {
      main = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      streams.push(main);
      if (withMic) {
        try {
          const mic = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
          });
          streams.push(mic);
          mic.getAudioTracks().forEach((t) => main.addTrack(t));
        } catch {
          toast.message("Microphone unavailable — recording screen only.");
        }
      }
    } else if (mode === "camera") {
      main = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: withMic ? { echoCancellation: true, noiseSuppression: true } : false,
      });
      streams.push(main);
    } else {
      main = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streams.push(main);
    }
    streamsRef.current = streams;
    return main;
  }

  async function start() {
    if (!modeSupport?.supported) {
      toast.error(modeSupport?.note ?? "Recording isn't supported here.");
      return;
    }
    setBlob(null);
    setSaved(false);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    setBlobUrl(null);
    let stream: MediaStream;
    try {
      stream = await acquire();
    } catch (e) {
      setState((s) => nextRecordState(s, "fail"));
      toast.error(recordErrorMessage(e, mode));
      return;
    }
    setState((s) => nextRecordState(s === "review" || s === "error" ? "idle" : s, "start"));
    setCount(3);
    if (liveRef.current && mode !== "mic") {
      liveRef.current.srcObject = stream;
      void liveRef.current.play().catch(() => undefined);
    }
    let n = 3;
    const cd = window.setInterval(() => {
      n -= 1;
      setCount(n);
      if (n > 0) return;
      window.clearInterval(cd);
      beginRecording(stream);
    }, 700);
    timersRef.current.push(cd);
  }

  function beginRecording(stream: MediaStream) {
    const type = pickMimeType(mode, (t) => MediaRecorder.isTypeSupported(t));
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    } catch (e) {
      stopStreams();
      setState("error");
      toast.error(recordErrorMessage(e, mode));
      return;
    }
    chunksRef.current = [];
    rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
    rec.onstop = () => {
      if (autoStoppedRef.current) toast.message(recordLimitMessage());
      clearTimers();
      stopStreams();
      const mime =
        (rec.mimeType || type || (mode === "mic" ? "audio/webm" : "video/webm")).split(";")[0] ??
        "video/webm";
      const out = new Blob(chunksRef.current, { type: mime });
      if (out.size < 1000) {
        setState("error");
        toast.error("That recording was empty — try again.");
        return;
      }
      setBlob(out);
      setBlobUrl(URL.createObjectURL(out));
      setState("review");
    };
    stream.getVideoTracks().forEach((t) => {
      t.onended = () => {
        if (recRef.current?.state !== "inactive") stop();
      };
    });
    recRef.current = rec;
    rec.start(500);
    elapsedRef.current = { base: 0, since: Date.now() };
    warnedRef.current = false;
    autoStoppedRef.current = false;
    setSecs(0);
    setState((s) => nextRecordState(s, "countdown-done"));
    const tick = window.setInterval(() => {
      const { base, since } = elapsedRef.current;
      const elapsed = base + (since ? (Date.now() - since) / 1000 : 0);
      setSecs(elapsed);
      if (since && recordNearLimit(elapsed) && !warnedRef.current) {
        warnedRef.current = true;
        toast.message(
          `One minute left — recording auto-stops at ${MAX_RECORD_SECONDS / 60} minutes and keeps what you have.`,
        );
      }
      if (since && recordLimitReached(elapsed)) {
        autoStoppedRef.current = true;
        stop();
      }
    }, 250);
    timersRef.current.push(tick);
  }

  function pause() {
    const rec = recRef.current;
    if (!rec || rec.state !== "recording") return;
    if (typeof rec.pause === "function") rec.pause();
    elapsedRef.current.base += (Date.now() - elapsedRef.current.since) / 1000;
    elapsedRef.current.since = 0;
    setState((s) => nextRecordState(s, "pause"));
  }
  function resume() {
    const rec = recRef.current;
    if (!rec || rec.state !== "paused") return;
    rec.resume();
    elapsedRef.current.since = Date.now();
    setState((s) => nextRecordState(s, "resume"));
  }
  function stop() {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    recRef.current = null;
  }
  function retake() {
    setBlob(null);
    setSaved(false);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    setBlobUrl(null);
    setSecs(0);
    setState((s) => nextRecordState(s, "retake"));
  }

  const file = blob
    ? new File([blob], recordingFileName(mode, blob.type), { type: blob.type })
    : null;

  async function save() {
    if (!blob || !file) return;
    if (!signedIn) {
      toast.error("Sign in to save recordings to My Library.");
      return;
    }
    setSaving(true);
    try {
      await saveRecording(blob, file.name);
      setSaved(true);
      toast.success("Recording saved to My Library");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save recording");
    } finally {
      setSaving(false);
    }
  }

  const busy = state === "countdown" || state === "recording" || state === "paused";

  return (
    <section aria-label="Record studio" className="rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold">Record</h2>
        <span className="text-xs text-muted-foreground">
          Nothing leaves this device until you save or send it. Up to {MAX_RECORD_SECONDS / 60}{" "}
          minutes per recording.
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Recording mode">
        {MODES.map(({ id, label, icon: Icon }) => {
          const sup = support.find((s) => s.mode === id);
          return (
            <Button
              key={id}
              size="sm"
              variant={mode === id ? "default" : "outline"}
              disabled={busy}
              onClick={() => setMode(id)}
              title={sup?.note}
            >
              <Icon className="h-4 w-4" /> {label}
              {sup && !sup.supported ? " (unavailable)" : ""}
            </Button>
          );
        })}
        {mode !== "mic" && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              aria-label="Include microphone"
              checked={withMic}
              disabled={busy}
              onCheckedChange={(v) => setWithMic(v === true)}
            />
            Include microphone
          </label>
        )}
      </div>
      {modeSupport && <p className="mt-2 text-sm text-muted-foreground">{modeSupport.note}</p>}
      <p className="mt-1 text-xs text-muted-foreground">{recordSizeWarning(mode)}</p>

      {(busy || state === "review") && mode !== "mic" && (
        <div className="relative mt-3 overflow-hidden rounded-xl bg-black">
          {state === "review" && blobUrl ? (
            <video controls src={blobUrl} className="max-h-80 w-full" />
          ) : (
            <video ref={liveRef} muted playsInline className="max-h-80 w-full" />
          )}
          {state === "countdown" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-6xl font-bold text-white">
              {count}
            </div>
          )}
        </div>
      )}
      {state === "countdown" && mode === "mic" && (
        <p className="mt-3 text-center text-4xl font-bold" aria-live="polite">
          {count}
        </p>
      )}
      {state === "review" && mode === "mic" && blobUrl && (
        <audio controls src={blobUrl} className="mt-3 w-full" />
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!busy && state !== "review" && (
          <Button onClick={start} disabled={!modeSupport?.supported}>
            <Circle className="h-4 w-4 fill-destructive text-destructive" /> Start recording
          </Button>
        )}
        {(state === "recording" || state === "paused") && (
          <>
            <span className="font-mono text-sm tabular-nums" aria-live="off">
              {state === "paused" ? "Paused" : "● Recording"} {formatRecordTime(secs)} /{" "}
              {formatRecordTime(MAX_RECORD_SECONDS)}
            </span>
            {state === "recording" ? (
              <Button size="sm" variant="outline" onClick={pause}>
                <Pause className="h-4 w-4" /> Pause
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={resume}>
                <Play className="h-4 w-4" /> Resume
              </Button>
            )}
            <Button size="sm" variant="destructive" onClick={stop}>
              <Square className="h-4 w-4" /> Stop
            </Button>
          </>
        )}
        {state === "review" && file && (
          <>
            <span className="text-sm text-muted-foreground">
              {formatRecordTime(secs)} · {(file.size / 1024 / 1024).toFixed(1)} MB
            </span>
            <Button size="sm" onClick={() => onUse(file, mode)}>
              <Send className="h-4 w-4" /> {useLabel}
            </Button>
            <Button size="sm" variant="outline" disabled={saving || saved} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saved ? "Saved to My Library" : "Save to My Library"}
            </Button>
            <Button size="sm" variant="ghost" onClick={retake}>
              <RotateCcw className="h-4 w-4" /> Retake
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
