/** Pure recording-studio logic: support detection, state machine, format picking. */

export type RecordMode = "screen" | "camera" | "mic";

/** Capture cap for every Record studio mode and the mic hook: 30 minutes.
 * Long enough for a podcast take; auto-stop protects tab memory (screen/camera
 * files grow fast). Downstream tools keep their own honest caps (voice
 * changer 5 min provider limit, dubbing/Studio Sound 15 min, uploads 25 MB). */
export const MAX_RECORD_SECONDS = 30 * 60;
/** Warn this many seconds before the auto-stop. */
export const RECORD_WARN_SECONDS = 60;

export function recordLimitReached(elapsedSeconds: number): boolean {
  return elapsedSeconds >= MAX_RECORD_SECONDS;
}
export function recordNearLimit(elapsedSeconds: number): boolean {
  return (
    elapsedSeconds >= MAX_RECORD_SECONDS - RECORD_WARN_SECONDS &&
    !recordLimitReached(elapsedSeconds)
  );
}
export function recordLimitMessage(): string {
  return `Recording stopped at the ${MAX_RECORD_SECONDS / 60}-minute limit — your recording is saved below, nothing was lost. Start a new recording to keep going.`;
}
export function recordSizeWarning(mode: RecordMode): string {
  return mode === "mic"
    ? "Up to 30 minutes per recording. It stays in this tab's memory until you save or send it, so save long takes promptly."
    : "Up to 30 minutes per recording. Screen/camera files get large fast and stay in this tab's memory until you save or send them — save long takes promptly, and note some tools cap uploads at 25 MB.";
}
export type RecordState = "idle" | "countdown" | "recording" | "paused" | "review" | "error";
export type RecordEvent =
  "start" | "countdown-done" | "pause" | "resume" | "stop" | "retake" | "fail" | "reset";

const TRANSITIONS: Record<RecordState, Partial<Record<RecordEvent, RecordState>>> = {
  idle: { start: "countdown", fail: "error" },
  countdown: { "countdown-done": "recording", fail: "error", reset: "idle" },
  recording: { pause: "paused", stop: "review", fail: "error" },
  paused: { resume: "recording", stop: "review", fail: "error" },
  review: { retake: "idle", reset: "idle", start: "countdown" },
  error: { reset: "idle", start: "countdown" },
};

export function nextRecordState(state: RecordState, event: RecordEvent): RecordState {
  return TRANSITIONS[state][event] ?? state;
}

export type RecordCaps = {
  mediaRecorder: boolean;
  getUserMedia: boolean;
  getDisplayMedia: boolean;
  isMobile: boolean;
};

export type ModeSupport = { mode: RecordMode; supported: boolean; note: string };

export function recordSupport(caps: RecordCaps): ModeSupport[] {
  const base = caps.mediaRecorder && caps.getUserMedia;
  return [
    {
      mode: "screen",
      supported: base && caps.getDisplayMedia,
      note:
        base && caps.getDisplayMedia
          ? "Share a tab, window or your whole screen."
          : caps.isMobile
            ? "Screen recording isn't available in mobile browsers — use Camera or Mic here, or record your screen on a computer."
            : "This browser can't capture the screen — try Chrome or Edge on a computer, or use Camera/Mic.",
    },
    {
      mode: "camera",
      supported: base,
      note: base
        ? "Webcam or phone camera, with optional mic."
        : "Camera needs a browser with camera + recording support.",
    },
    {
      mode: "mic",
      supported: base,
      note: base
        ? "Voice only — best for podcasts and narration."
        : "Microphone recording isn't supported in this browser.",
    },
  ];
}

export function capsFromNavigator(
  nav: {
    mediaDevices?: { getUserMedia?: unknown; getDisplayMedia?: unknown };
    userAgent?: string;
  },
  hasRecorder: boolean,
): RecordCaps {
  return {
    mediaRecorder: hasRecorder,
    getUserMedia: typeof nav.mediaDevices?.getUserMedia === "function",
    getDisplayMedia: typeof nav.mediaDevices?.getDisplayMedia === "function",
    isMobile: /android|iphone|ipad|ipod/i.test(nav.userAgent ?? ""),
  };
}

const VIDEO_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];
const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export function pickMimeType(mode: RecordMode, isSupported: (t: string) => boolean): string {
  const list = mode === "mic" ? AUDIO_TYPES : VIDEO_TYPES;
  return list.find((t) => isSupported(t)) ?? "";
}

export function recordingExtension(mime: string, mode: RecordMode): string {
  if (mime.includes("mp4")) return mode === "mic" ? "m4a" : "mp4";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
}

export function recordingFileName(mode: RecordMode, mime: string, date = new Date()): string {
  const label =
    mode === "screen"
      ? "Screen recording"
      : mode === "camera"
        ? "Camera recording"
        : "Microphone recording";
  const stamp = date.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `${label} ${stamp}.${recordingExtension(mime, mode)}`;
}

export function formatRecordTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Plain-language permission/device errors. Never blames the user. */
export function recordErrorMessage(err: unknown, mode: RecordMode): string {
  const name = err instanceof Error ? err.name : "";
  const what = mode === "screen" ? "Screen sharing" : mode === "camera" ? "Camera" : "Microphone";
  if (name === "NotAllowedError" || name === "SecurityError")
    return `${what} access was blocked or cancelled. Allow it in your browser's address bar / permission prompt and try again. Nothing was recorded.`;
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return `No ${mode === "mic" ? "microphone" : mode} was found on this device. Connect one and try again.`;
  if (name === "NotReadableError" || name === "AbortError")
    return `The ${mode === "mic" ? "microphone" : mode} is busy in another app. Close that app and try again.`;
  return err instanceof Error && err.message
    ? `Recording couldn't start: ${err.message}`
    : "Recording couldn't start in this browser.";
}
