export const MAX_TAKES = 3;
export const PAUSES = [0, 0.25, 0.5, 1] as const;
export const EMOTIONS = [
  "natural",
  "warm",
  "excited",
  "calm",
  "serious",
  "whisper",
  "cheerful",
  "sad",
  "angry",
  "soft",
  "energetic",
] as const;
export type Emotion = (typeof EMOTIONS)[number];
export type Delivery = {
  pace: "slower" | "normal" | "faster";
  emotion: Emotion;
  emphasis: string;
  pause: number;
};
export const DEFAULT_DELIVERY: Delivery = {
  pace: "normal",
  emotion: "natural",
  emphasis: "",
  pause: 0,
};
export function sentences(text: string): string[] {
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  return text
    .split(/\n+/)
    .flatMap((line) => [...segmenter.segment(line)].map((s) => s.segment.trim()))
    .filter(Boolean);
}

/**
 * Lines & takes renders one card (4 selects + buttons) per script line.
 * Rendering every line of a long script put ~24.7k DOM elements on the
 * voice page and made each keystroke re-render them all (~3s/keystroke
 * at 49k chars). The list is windowed instead: at most this many line
 * cards exist in the DOM at once, however long the script gets; a pager
 * moves the window. Export/join still use the full line list.
 */
export const LINE_WINDOW_SIZE = 25;

export type LineWindow = {
  /** First rendered line index (0-based), clamped to a valid page. */
  start: number;
  /** One past the last rendered line index. */
  end: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
};

/** Clamp a requested window start to a valid page for `total` lines. */
export function lineWindow(total: number, requestedStart: number): LineWindow {
  const safeTotal = Math.max(0, Math.floor(total) || 0);
  const lastPageStart =
    safeTotal === 0 ? 0 : Math.floor((safeTotal - 1) / LINE_WINDOW_SIZE) * LINE_WINDOW_SIZE;
  const start = Math.min(Math.max(0, Math.floor(requestedStart) || 0), lastPageStart);
  const end = Math.min(start + LINE_WINDOW_SIZE, safeTotal);
  return {
    start,
    end,
    total: safeTotal,
    hasPrevious: start > 0,
    hasNext: end < safeTotal,
  };
}
export function deliverySettings(input?: Partial<Delivery>): Delivery {
  const pace = input?.pace ?? "normal";
  const pause = input?.pause ?? 0;
  if (!["slower", "normal", "faster"].includes(pace)) throw new Error("Choose a valid pace.");
  if (!(PAUSES as readonly number[]).includes(pause)) throw new Error("Choose a valid pause.");
  const emotion = input?.emotion ?? "natural";
  if (!(EMOTIONS as readonly string[]).includes(emotion))
    throw new Error("Choose a valid emotion.");
  return { pace, emotion, pause, emphasis: String(input?.emphasis ?? "").slice(0, 80) };
}
export const deliverySpeed = (settings: Delivery) =>
  settings.pace === "slower" ? 0.85 : settings.pace === "faster" ? 1.15 : 1;
const EMOTION_PROMPT: Record<Emotion, string> = {
  natural: "",
  warm: "warmly and kindly",
  excited: "with bright excitement",
  calm: "calmly and reassuringly",
  serious: "seriously and with gravity",
  whisper: "in a soft whisper",
  cheerful: "cheerfully, with a smile in the voice",
  sad: "sadly and quietly",
  angry: "angrily, sharp and heated",
  soft: "softly and gently, at low volume",
  energetic: "with high energy and punch",
};
export function deliveryPrompt(settings: Delivery) {
  const emotion = EMOTION_PROMPT[settings.emotion];
  return `Speak ${emotion ? `${emotion}, ` : ""}${settings.pace === "normal" ? "at a natural pace" : settings.pace === "slower" ? "slowly" : "briskly"}${settings.emphasis ? `, stressing the word "${settings.emphasis}"` : ""}. End with ${settings.pause} seconds of pause.`;
}
/** ElevenLabs v2 has no emotion tags, so direction maps to voice settings instead. */
export function elevenVoiceSettings(settings: Delivery) {
  const byEmotion: Record<Emotion, { stability: number; style: number }> = {
    natural: { stability: 0.5, style: 0 },
    warm: { stability: 0.55, style: 0.25 },
    excited: { stability: 0.35, style: 0.6 },
    calm: { stability: 0.7, style: 0.1 },
    serious: { stability: 0.65, style: 0.2 },
    whisper: { stability: 0.6, style: 0.35 },
    cheerful: { stability: 0.4, style: 0.5 },
    sad: { stability: 0.65, style: 0.3 },
    angry: { stability: 0.3, style: 0.7 },
    soft: { stability: 0.7, style: 0.15 },
    energetic: { stability: 0.3, style: 0.65 },
  };
  return byEmotion[settings.emotion];
}
export function elevenText(text: string, settings: Delivery) {
  // ElevenLabs v2 supports break tags, not generic SSML emphasis. Uppercase is its supported stress cue.
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const emphasized = settings.emphasis
    ? escaped
        .split(/(\s+)/)
        .map((w) =>
          w.replace(/[^\p{L}\p{N}']/gu, "").toLowerCase() ===
          settings.emphasis.replace(/[^\p{L}\p{N}']/gu, "").toLowerCase()
            ? w.toUpperCase()
            : w,
        )
        .join("")
    : escaped;
  return settings.pause ? `${emphasized}<break time="${settings.pause}s"/>` : emphasized;
}
export function assertTakeCapacity(count: number) {
  if (count >= MAX_TAKES) throw new Error("Each line can have up to 3 takes.");
}
/** Join already-trimmed takes, inserting an exact silent pause after every chosen line. */
export function joinTakeSamples(
  takes: { channels: Float32Array[]; pause: number }[],
  sampleRate: number,
) {
  const count = Math.max(1, ...takes.map((t) => t.channels.length));
  const length = takes.reduce(
    (n, t) => n + (t.channels[0]?.length ?? 0) + Math.round(t.pause * sampleRate),
    0,
  );
  const channels = Array.from({ length: count }, () => new Float32Array(length));
  let offset = 0;
  for (const take of takes) {
    channels.forEach((c, i) =>
      c.set(take.channels[Math.min(i, take.channels.length - 1)] ?? [], offset),
    );
    offset += (take.channels[0]?.length ?? 0) + Math.round(take.pause * sampleRate);
  }
  return channels;
}
