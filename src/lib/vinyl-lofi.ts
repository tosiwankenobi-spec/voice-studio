import { applyLimiter } from "@/lib/enhance";

/**
 * Vinyl & lo-fi maker (Studio Sound) — age a clip with seeded
 * crackle/pop surface noise, wow/flutter varispeed wobble,
 * low-pass warmth + rumble cut, soft saturation glue and
 * mono-ize amount. Free, browser-local, same length out.
 *
 * Honest limits: the crackle is synthesized (seeded, so the
 * same seed gives the same pops), not a real pressing; wow/
 * flutter is varispeed, so pitch wobbles with speed; warmth
 * dulls detail by design. It ages a recording, it cannot add
 * the performance or room a real old record had.
 */

export type VinylSettings = {
  /** Surface crackle/pops + hiss, 0–100. */
  crackle: number;
  /** Wow/flutter pitch wobble, 0–100. */
  wow: number;
  /** Low-pass warmth + rumble cut, 0–100. */
  warmth: number;
  /** Soft saturation glue, 0–100. */
  saturation: number;
  /** Blend toward mono, 0–100. */
  mono: number;
  /** Wet mix, 0–100. */
  mix: number;
  /** Crackle seed — same seed, same pops. */
  seed: number;
};

export type VinylPreset = { id: string; name: string; settings: Omit<VinylSettings, "seed"> };

export const VINYL_PRESETS: VinylPreset[] = [
  {
    id: "dusty-vinyl",
    name: "Dusty vinyl",
    settings: { crackle: 55, wow: 35, warmth: 45, saturation: 25, mono: 30, mix: 100 },
  },
  {
    id: "cassette",
    name: "Cassette tape",
    settings: { crackle: 15, wow: 60, warmth: 60, saturation: 45, mono: 15, mix: 100 },
  },
  {
    id: "old-radio",
    name: "Old radio",
    settings: { crackle: 30, wow: 10, warmth: 85, saturation: 55, mono: 100, mix: 100 },
  },
  {
    id: "lofi-chill",
    name: "Lo-fi chill",
    settings: { crackle: 40, wow: 45, warmth: 55, saturation: 35, mono: 20, mix: 85 },
  },
];

export const VINYL_DEFAULTS: VinylSettings = { ...VINYL_PRESETS[0]!.settings, seed: 1977 };

const clamp100 = (v: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback;

export function sanitizeVinyl(settings: Partial<VinylSettings>): VinylSettings {
  const d = VINYL_DEFAULTS;
  return {
    crackle: clamp100(settings.crackle ?? d.crackle, d.crackle),
    wow: clamp100(settings.wow ?? d.wow, d.wow),
    warmth: clamp100(settings.warmth ?? d.warmth, d.warmth),
    saturation: clamp100(settings.saturation ?? d.saturation, d.saturation),
    mono: clamp100(settings.mono ?? d.mono, d.mono),
    mix: clamp100(settings.mix ?? d.mix, d.mix),
    seed: Number.isFinite(settings.seed) ? Math.floor(Math.abs(settings.seed!)) % 100000 : d.seed,
  };
}

export function matchingVinylPreset(settings: VinylSettings): VinylPreset | null {
  const clean = sanitizeVinyl(settings);
  return (
    VINYL_PRESETS.find((p) =>
      (Object.keys(p.settings) as (keyof typeof p.settings)[]).every(
        (k) => p.settings[k] === clean[k],
      ),
    ) ?? null
  );
}

/** Deterministic RNG so a seed always crackles the same way. */
export function vinylRng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wowResample(src: Float32Array, sampleRate: number, wow: number): Float32Array {
  const depth = (wow / 100) * 0.012; // up to ±1.2% rate
  const out = new Float32Array(src.length);
  let pos = 0;
  for (let i = 0; i < src.length; i++) {
    const t = i / sampleRate;
    const rate =
      1 + depth * (0.7 * Math.sin(2 * Math.PI * 0.55 * t) + 0.3 * Math.sin(2 * Math.PI * 5.3 * t + 1.7));
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = idx >= 0 && idx < src.length ? src[idx]! : 0;
    const b = idx + 1 >= 0 && idx + 1 < src.length ? src[idx + 1]! : 0;
    out[i] = a + (b - a) * frac;
    pos += rate;
  }
  return out;
}

function warmthFilter(src: Float32Array, sampleRate: number, warmth: number): Float32Array {
  const w = warmth / 100;
  // Low-pass cutoff sweeps 18 kHz → 2.2 kHz; rumble high-pass 25 → 160 Hz.
  const lpCut = 18000 * Math.pow(2200 / 18000, w);
  const hpCut = 25 + w * 135;
  const lpA = 1 - Math.exp((-2 * Math.PI * lpCut) / sampleRate);
  const hpA = Math.exp((-2 * Math.PI * hpCut) / sampleRate);
  const out = new Float32Array(src.length);
  let lp = 0;
  let hpPrevIn = 0;
  let hpPrevOut = 0;
  for (let i = 0; i < src.length; i++) {
    lp += lpA * (src[i]! - lp);
    const hp = hpA * (hpPrevOut + lp - hpPrevIn);
    hpPrevIn = lp;
    hpPrevOut = hp;
    out[i] = hp;
  }
  return out;
}

function addCrackle(
  out: Float32Array,
  sampleRate: number,
  crackle: number,
  seed: number,
): void {
  const amount = crackle / 100;
  const rng = vinylRng(seed);
  // Continuous surface hiss, darkened by a one-pole.
  let hiss = 0;
  const hissLevel = amount * 0.012;
  // Pops: up to ~28/sec at full crackle, short decaying bursts.
  const popProb = (amount * 28) / sampleRate;
  let popEnv = 0;
  let popSign = 1;
  const decay = Math.exp(-1 / (0.0018 * sampleRate));
  for (let i = 0; i < out.length; i++) {
    hiss += 0.18 * (rng() * 2 - 1 - hiss);
    if (rng() < popProb) {
      popEnv = 0.25 + rng() * 0.75;
      popSign = rng() < 0.5 ? -1 : 1;
    }
    const pop = popSign * popEnv * amount * 0.5 * (rng() * 0.6 + 0.7);
    popEnv *= decay;
    out[i] = out[i]! + hiss * hissLevel * 3 + pop;
  }
}

/**
 * Render the aged clip. All ingredients zero (or mix 0) is an
 * exact copy. Otherwise same length, channel count preserved,
 * through the -1 dB limiter.
 */
export function renderVinyl(
  channels: Float32Array[],
  sampleRate: number,
  settings: Partial<VinylSettings>,
): Float32Array[] {
  const clean = sanitizeVinyl(settings);
  const left = channels[0] ?? new Float32Array(0);
  const ingredients = clean.crackle + clean.wow + clean.warmth + clean.saturation + clean.mono;
  if (left.length === 0 || clean.mix === 0 || ingredients === 0) {
    return channels.map((ch) => new Float32Array(ch));
  }
  let wet: Float32Array[] = channels.map((ch) => new Float32Array(ch));
  if (clean.wow > 0) wet = wet.map((ch) => wowResample(ch, sampleRate, clean.wow));
  if (clean.warmth > 0) wet = wet.map((ch) => warmthFilter(ch, sampleRate, clean.warmth));
  if (clean.saturation > 0) {
    const k = 1 + (clean.saturation / 100) * 2.5;
    const makeup = 1 / Math.sqrt(k);
    wet = wet.map((ch) => {
      const saturated = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) saturated[i] = Math.tanh(k * ch[i]!) * makeup;
      return saturated;
    });
  }
  if (clean.mono > 0 && wet.length > 1) {
    const m = clean.mono / 100;
    const [l, r] = [wet[0]!, wet[1]!];
    for (let i = 0; i < l.length; i++) {
      const mid = (l[i]! + r[i]!) / 2;
      l[i] = l[i]! + (mid - l[i]!) * m;
      r[i] = r[i]! + (mid - r[i]!) * m;
    }
  }
  if (clean.crackle > 0) {
    wet.forEach((ch, i) => addCrackle(ch, sampleRate, clean.crackle, clean.seed + i * 7919));
  }
  const mix = clean.mix / 100;
  const out = wet.map((ch, c) => {
    const mixed = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) {
      mixed[i] = channels[c]![i]! * (1 - mix) + ch[i]! * mix;
    }
    return mixed;
  });
  return applyLimiter(out, sampleRate);
}

export function vinylLabel(settings: VinylSettings): string {
  const preset = matchingVinylPreset(settings);
  return `Vinyl · ${preset ? preset.name : "Custom"}`;
}

export function vinylFileName(sourceName: string, ext: string): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "clip";
  return `${base}-vinyl-lofi.${ext}`;
}

export function vinylSummary(settings: VinylSettings): string {
  const clean = sanitizeVinyl(settings);
  const preset = matchingVinylPreset(clean);
  return `${preset ? preset.name : "Custom blend"}: crackle ${clean.crackle}%, wow/flutter ${clean.wow}%, warmth ${clean.warmth}%, saturation ${clean.saturation}%, mono ${clean.mono}%, mix ${clean.mix}% (seed ${clean.seed} — same seed, same pops). Synthesized surface noise, not a real pressing; pitch wobbles with the wow.`;
}
