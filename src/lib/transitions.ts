/**
 * Timeline video transitions — pure, tested, shared by preview + export.
 *
 * A transition is stored on the incoming Video/B-roll clip and plays over
 * the first `duration` seconds of that clip, blending from whatever visual
 * came before it (another clip, a black gap, or black at project start).
 * Free and browser-local like the rest of Timeline editing: no credits.
 */

export type TransitionType = "crossfade" | "dip-black" | "dip-white" | "slide" | "zoom";

export type ClipTransition = {
  type: TransitionType;
  /** Seconds, clamped to 0.2–2 and never longer than the clips it joins. */
  duration: number;
};

export const TRANSITION_TYPES: { type: TransitionType; label: string }[] = [
  { type: "crossfade", label: "Crossfade" },
  { type: "dip-black", label: "Dip to black" },
  { type: "dip-white", label: "Dip to white" },
  { type: "slide", label: "Slide" },
  { type: "zoom", label: "Zoom" },
];

export const MIN_TRANSITION_SECONDS = 0.2;
export const MAX_TRANSITION_SECONDS = 2;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function isTransitionType(value: unknown): value is TransitionType {
  return TRANSITION_TYPES.some((t) => t.type === value);
}

/** Validate an unknown stored value; junk (bad type, NaN duration) is dropped. */
export function parseTransition(raw: unknown): ClipTransition | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const t = raw as Partial<ClipTransition>;
  if (!isTransitionType(t.type)) return undefined;
  if (typeof t.duration !== "number" || !Number.isFinite(t.duration) || t.duration <= 0)
    return undefined;
  return { type: t.type, duration: round3(t.duration) };
}

/**
 * Clamp a transition to the clips it joins: 0.2–2s, never longer than the
 * incoming clip, and never longer than the previous clip when there is one.
 * Returns undefined when there is no usable transition.
 */
export function clampTransition(
  raw: unknown,
  incomingSeconds: number,
  previousSeconds?: number,
): ClipTransition | undefined {
  const parsed = parseTransition(raw);
  if (!parsed || !(incomingSeconds > 0)) return undefined;
  let cap = Math.min(MAX_TRANSITION_SECONDS, incomingSeconds);
  if (previousSeconds !== undefined && previousSeconds > 0) cap = Math.min(cap, previousSeconds);
  const duration = Math.min(cap, Math.max(Math.min(MIN_TRANSITION_SECONDS, cap), parsed.duration));
  return { type: parsed.type, duration: round3(duration) };
}

/** Eased 0→1 progress through the transition window (smoothstep). */
export function transitionProgress(localSeconds: number, duration: number): number {
  if (!(duration > 0)) return 1;
  const t = Math.max(0, Math.min(1, localSeconds / duration));
  return t * t * (3 - 2 * t);
}

export type TransitionFrame = {
  /** Opacity of the outgoing visual. */
  prevAlpha: number;
  /** Horizontal shift of the outgoing visual, as a fraction of frame width. */
  prevOffsetX: number;
  /** Opacity of the incoming visual. */
  currentAlpha: number;
  /** Horizontal shift of the incoming visual, as a fraction of frame width. */
  currentOffsetX: number;
  /** Scale of the incoming visual (1 = normal). */
  currentScale: number;
  /** Dip overlay painted over both visuals (captions still go on top). */
  dipAlpha: number;
  dipColor: "#000" | "#fff";
};

/**
 * Layer maths for one instant of a transition. Draw order: outgoing visual,
 * incoming visual, dip overlay, then captions/brand. Endpoints are exact:
 * progress 0 shows only the outgoing visual, progress 1 only the incoming.
 */
export function transitionFrame(type: TransitionType, progress: number): TransitionFrame {
  const p = Math.max(0, Math.min(1, progress));
  const base: TransitionFrame = {
    prevAlpha: 1,
    prevOffsetX: 0,
    currentAlpha: p,
    currentOffsetX: 0,
    currentScale: 1,
    dipAlpha: 0,
    dipColor: "#000",
  };
  switch (type) {
    case "crossfade":
      return base;
    case "dip-black":
    case "dip-white":
      // Outgoing fades into the dip colour, incoming rises out of it; the
      // swap happens at the midpoint while the dip fully covers the frame.
      return {
        ...base,
        currentAlpha: p < 0.5 ? 0 : 1,
        dipAlpha: p < 0.5 ? p * 2 : (1 - p) * 2,
        dipColor: type === "dip-white" ? "#fff" : "#000",
      };
    case "slide":
      // Incoming slides in from the right over a gently parallaxing outgoing.
      return { ...base, currentAlpha: 1, currentOffsetX: 1 - p, prevOffsetX: -0.25 * p };
    case "zoom":
      // Incoming settles from a slight zoom-in while fading up.
      return { ...base, currentScale: 1.3 - 0.3 * p };
  }
}

export function transitionLabel(type: TransitionType): string {
  return TRANSITION_TYPES.find((t) => t.type === type)?.label ?? type;
}
