import { applyLimiter } from "@/lib/enhance";

/**
 * Tremolo & auto-pan maker (Studio Sound) — one LFO, two
 * classic movement effects. Tremolo pulses the volume up and
 * down (surf guitar, organ swells, chopper gates); auto-pan
 * swings the sound left and right across the stereo field;
 * Both does the two at once. Rate in Hz or synced to a BPM
 * (quarter / eighth / sixteenth), sine, triangle or
 * soft-square LFO, and a left/right phase offset so stereo
 * tremolo can pulse in alternation.
 *
 * Honest limits: classic amplitude/position modulation, not
 * modelled hardware — no tube bias or optical cell was
 * harmed. Deep fast tremolo on speech chops words up (that
 * is the chopper preset, on purpose); auto-pan needs stereo
 * playback to hear. Depth 0% is exact identity. Free,
 * browser-local.
 */

export type TremoloMode = "tremolo" | "autopan" | "both";
export type TremoloWaveform = "sine" | "triangle" | "square";
export type TremoloDivision = "1/4" | "1/8" | "1/16";

export type TremoloSettings = {
  mode: TremoloMode;
  /** LFO rate in Hz, 0.05–16 (ignored when sync is on). */
  rateHz: number;
  /** Sync the rate to bpm + division instead of rateHz. */
  sync: boolean;
  /** Tempo for sync, 40–240 BPM. */
  bpm: number;
  /** Note division for sync: quarter, eighth or sixteenth. */
  division: TremoloDivision;
  /** Modulation depth 0–1. 0 is exact identity. */
  depth: number;
  waveform: TremoloWaveform;
  /** Left/right tremolo phase offset in degrees, 0–180. */
  phaseOffsetDeg: number;
};

export const TREMOLO_DEFAULTS: TremoloSettings = {
  mode: "tremolo",
  rateHz: 4,
  sync: false,
  bpm: 120,
  division: "1/8",
  depth: 0.35,
  waveform: "sine",
  phaseOffsetDeg: 0,
};

export type TremoloPreset = {
  id: string;
  name: string;
  blurb: string;
  settings: TremoloSettings;
};

export const TREMOLO_PRESETS: TremoloPreset[] = [
  {
    id: "gentle-tremolo",
    name: "Gentle tremolo",
    blurb: "Slow sine pulse, shallow — movement you feel more than hear.",
    settings: { ...TREMOLO_DEFAULTS },
  },
  {
    id: "surf-tremolo",
    name: "Surf tremolo",
    blurb: "Deep and fast, the vintage-amp throb behind surf guitar.",
    settings: {
      ...TREMOLO_DEFAULTS,
      rateHz: 5.5,
      depth: 0.85,
      waveform: "triangle",
    },
  },
  {
    id: "chopper",
    name: "Chopper",
    blurb: "Full-depth soft-square gate on sixteenths at 120 BPM — rhythmic chops.",
    settings: {
      ...TREMOLO_DEFAULTS,
      sync: true,
      bpm: 120,
      division: "1/16",
      depth: 1,
      waveform: "square",
    },
  },
  {
    id: "wide-auto-pan",
    name: "Wide auto-pan",
    blurb: "Slow, wide left-right swing — headphones recommended.",
    settings: {
      ...TREMOLO_DEFAULTS,
      mode: "autopan",
      rateHz: 0.4,
      depth: 0.9,
      waveform: "sine",
    },
  },
];

const clamp = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function sanitizeTremolo(settings: Partial<TremoloSettings>): TremoloSettings {
  const d = TREMOLO_DEFAULTS;
  return {
    mode:
      settings.mode === "autopan" || settings.mode === "both" ? settings.mode : "tremolo",
    rateHz: Math.round(clamp(settings.rateHz ?? d.rateHz, 0.05, 16, d.rateHz) * 100) / 100,
    sync: settings.sync === true,
    bpm: Math.round(clamp(settings.bpm ?? d.bpm, 40, 240, d.bpm)),
    division:
      settings.division === "1/4" || settings.division === "1/16"
        ? settings.division
        : "1/8",
    depth: Math.round(clamp(settings.depth ?? d.depth, 0, 1, d.depth) * 100) / 100,
    waveform:
      settings.waveform === "triangle" || settings.waveform === "square"
        ? settings.waveform
        : "sine",
    phaseOffsetDeg: Math.round(
      clamp(settings.phaseOffsetDeg ?? d.phaseOffsetDeg, 0, 180, d.phaseOffsetDeg),
    ),
  };
}

/** Effective LFO rate: BPM sync wins over the Hz slider. */
export function tremoloRateHz(settings: Partial<TremoloSettings>): number {
  const s = sanitizeTremolo(settings);
  if (!s.sync) return s.rateHz;
  const perBeat = s.division === "1/4" ? 1 : s.division === "1/8" ? 2 : 4;
  return (s.bpm / 60) * perBeat;
}

export function matchingTremoloPreset(
  settings: TremoloSettings,
): TremoloPreset | null {
  const clean = sanitizeTremolo(settings);
  return (
    TREMOLO_PRESETS.find((p) => {
      const s = sanitizeTremolo(p.settings);
      return (Object.keys(clean) as (keyof TremoloSettings)[]).every(
        (k) => s[k] === clean[k],
      );
    }) ?? null
  );
}

/** LFO value in -1..1 at a phase in cycles. */
export function tremoloLfo(waveform: TremoloWaveform, phaseCycles: number): number {
  const frac = phaseCycles - Math.floor(phaseCycles);
  if (waveform === "triangle") {
    // Starts at 0, peaks at 1/4 cycle, troughs at 3/4 — like sine.
    return frac < 0.25
      ? frac * 4
      : frac < 0.75
        ? 2 - frac * 4
        : frac * 4 - 4;
  }
  const sine = Math.sin(2 * Math.PI * phaseCycles);
  if (waveform === "square") {
    // Soft square: tanh-shaped sine, steep edges without clicks.
    return Math.tanh(3 * sine) / Math.tanh(3);
  }
  return sine;
}

/**
 * Render tremolo / auto-pan / both, always stereo out when
 * depth is up (mono in: tremolo duplicates with the phase
 * offset on the right, auto-pan swings the mono signal
 * across). Tremolo gain runs 1 down to 1-depth; auto-pan is
 * equal-power, centre-unity. -1 dB limiter. Depth 0 returns
 * an exact copy, shape kept. Same length out as in.
 */
export function renderTremolo(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<TremoloSettings>,
): Float32Array[] {
  const s = sanitizeTremolo(settings);
  const n = channels[0]?.length ?? 0;
  if (n === 0 || channels.length === 0 || s.depth <= 0)
    return channels.map((c) => c.slice());

  const rate = tremoloRateHz(s);
  const left = channels[0]!;
  const right = channels[1] ?? left;
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  const phaseOffset = s.phaseOffsetDeg / 360;
  const doTremolo = s.mode !== "autopan";
  const doPan = s.mode !== "tremolo";

  for (let i = 0; i < n; i++) {
    const phase = rate * (i / sampleRate);
    let gainL = 1;
    let gainR = 1;
    if (doTremolo) {
      const wL = tremoloLfo(s.waveform, phase);
      const wR = tremoloLfo(s.waveform, phase + phaseOffset);
      gainL *= 1 - s.depth * (0.5 - 0.5 * wL);
      gainR *= 1 - s.depth * (0.5 - 0.5 * wR);
    }
    if (doPan) {
      const p = s.depth * tremoloLfo(s.waveform, phase);
      const angle = ((p + 1) * Math.PI) / 4;
      gainL *= Math.SQRT2 * Math.cos(angle);
      gainR *= Math.SQRT2 * Math.sin(angle);
    }
    outL[i] = left[i]! * gainL;
    outR[i] = right[i]! * gainR;
  }
  return applyLimiter([outL, outR], sampleRate);
}

export function tremoloLabel(settings: TremoloSettings): string {
  const preset = matchingTremoloPreset(settings);
  return `Tremolo · ${preset ? preset.name : "Custom"}`;
}

export function tremoloFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-tremolo-autopan.${ext}`;
}

export function tremoloSummary(settings: TremoloSettings): string {
  const s = sanitizeTremolo(settings);
  if (s.depth <= 0) return "Depth at zero — this renders the original unchanged.";
  const preset = matchingTremoloPreset(s);
  const name = preset ? `${preset.name} preset` : "Custom";
  const modeText =
    s.mode === "autopan"
      ? "auto-pan swinging left-right"
      : s.mode === "both"
        ? "tremolo pulse plus auto-pan swing"
        : "tremolo volume pulse";
  const rateText = s.sync
    ? `${s.division} notes at ${s.bpm} BPM (${tremoloRateHz(s).toFixed(2)} Hz)`
    : `${s.rateHz.toFixed(2)} Hz`;
  const phaseText =
    s.mode !== "autopan" && s.phaseOffsetDeg > 0
      ? `, ${s.phaseOffsetDeg}° left/right phase offset`
      : "";
  return `${name}: ${modeText} at ${rateText}, ${Math.round(s.depth * 100)}% depth, ${s.waveform} LFO${phaseText}. Classic modulation, not modelled hardware — deep fast settings chop speech up.`;
}
