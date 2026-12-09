export const EXPRESSIONS = ["neutral", "friendly", "serious", "curious"] as const;
export type Expression = (typeof EXPRESSIONS)[number];
export const GESTURES = ["nod", "shake", "tilt"] as const;
export type Gesture = (typeof GESTURES)[number];
export type GestureCue = { id: string; time: number; gesture: Gesture };
export type AvatarPerformance = {
  expression: Expression;
  intensity: number;
  blinking: boolean;
  blinkEvery: number;
  movement: number;
  cues: GestureCue[];
};
export const DEFAULT_PERFORMANCE: AvatarPerformance = {
  expression: "neutral", intensity: 65, blinking: true, blinkEvery: 4.8, movement: 35, cues: [],
};
const bounded = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;

export function normalizePerformance(value: unknown): AvatarPerformance {
  const v = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const expression = EXPRESSIONS.find((e) => e === v["expression"]) ?? "neutral";
  const cues: GestureCue[] = [];
  if (Array.isArray(v["cues"])) for (const item of v["cues"]) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const gesture = GESTURES.find((g) => g === c["gesture"]);
    if (!gesture || typeof c["id"] !== "string" || typeof c["time"] !== "number" || !Number.isFinite(c["time"]) || c["time"] < 0) continue;
    if (!cues.some((cue) => cue.id === c["id"])) cues.push({ id: c["id"], time: c["time"], gesture });
  }
  return { expression, intensity: bounded(v["intensity"], 65, 0, 100),
    blinking: typeof v["blinking"] === "boolean" ? v["blinking"] : true,
    blinkEvery: bounded(v["blinkEvery"], 4.8, 2, 8),
    movement: bounded(v["movement"], 35, 0, 100), cues: cues.sort((a, b) => a.time - b.time) };
}

export function parsePerformance(json: string | null): AvatarPerformance {
  try { return normalizePerformance(json ? JSON.parse(json) : {}); }
  catch { return normalizePerformance({}); }
}

/** Deterministic secondary motion, separate from mouth shapes and narration timings. */
export function performanceAt(settings: AvatarPerformance, seconds: number, reducedMotion = false) {
  const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const intensity = settings.intensity / 100;
  const friendly = settings.expression === "friendly" ? intensity : 0;
  const serious = settings.expression === "serious" ? intensity : 0;
  const curious = settings.expression === "curious" ? intensity : 0;
  const result = { x: 0, y: 0, rotation: 0, eyeScale: 1 + curious * 0.2 - serious * 0.2,
    browLift: friendly * 5 + curious * 9, browTilt: serious * 7 - friendly * 3,
    smile: friendly, blink: 1 };
  if (reducedMotion) return result;
  const amount = settings.movement / 100;
  if (amount > 0) {
    result.x = Math.sin(t * 0.8) * 3 * amount;
    result.y = Math.sin(t * 1.8) * 4 * amount;
    result.rotation = Math.sin(t * 0.65) * 0.025 * amount;
  }
  const phase = t % settings.blinkEvery;
  if (settings.blinking && phase > settings.blinkEvery - 0.22) {
    result.blink = 1 - 0.95 * Math.sin(Math.PI * (phase - settings.blinkEvery + 0.22) / 0.22);
  }
  for (const cue of settings.cues) {
    const elapsed = t - cue.time;
    if (elapsed <= 0 || elapsed >= 1.2) continue;
    const envelope = Math.sin(Math.PI * elapsed / 1.2);
    if (cue.gesture === "nod") result.y += Math.sin(elapsed / 1.2 * Math.PI * 2) * envelope * 12;
    if (cue.gesture === "shake") result.x += Math.sin(elapsed / 1.2 * Math.PI * 4) * envelope * 10;
    if (cue.gesture === "tilt") result.rotation += envelope * 0.15;
  }
  return result;
}