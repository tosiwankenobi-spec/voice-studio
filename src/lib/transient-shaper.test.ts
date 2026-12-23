import { describe, expect, it } from "vitest";
import {
  analyzeTransients,
  DEFAULT_TRANSIENT_SHAPER,
  isTransientIdentity,
  renderTransientShaper,
  sanitizeTransientShaper,
  TRANSIENT_PRESETS,
  transientFileName,
  transientLabel,
  transientPresetId,
  transientSummary,
  type TransientShaperSettings,
} from "./transient-shaper";

const SR = 44100;

/** Decaying burst: sharp start, long tail — one clear transient. */
const burst = (seconds = 1, amp = 0.5, freq = 220) => {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amp * Math.exp(-i / SR / 0.15) * Math.sin((2 * Math.PI * freq * i) / SR);
  }
  return out;
};

/** Repeated short bursts separated by silence. */
const bursts = (count = 4) => {
  const out = new Float32Array(Math.round(count * 0.4 * SR));
  for (let b = 0; b < count; b++) {
    const start = Math.round(b * 0.4 * SR);
    for (let i = 0; i < 0.08 * SR; i++) {
      out[start + i] = 0.5 * Math.exp(-i / SR / 0.03) * Math.sin((2 * Math.PI * 300 * i) / SR);
    }
  }
  return out;
};

const peak = (ch: Float32Array, fromSec = 0, toSec = Infinity) => {
  let p = 0;
  const from = Math.round(fromSec * SR);
  const to = Math.min(ch.length, Math.round(toSec * SR));
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(ch[i]!));
  return p;
};

const rms = (ch: Float32Array, fromSec: number, toSec: number) => {
  let sum = 0;
  let count = 0;
  const from = Math.round(fromSec * SR);
  const to = Math.min(ch.length, Math.round(toSec * SR));
  for (let i = from; i < to; i++) {
    sum += ch[i]! * ch[i]!;
    count++;
  }
  return count ? Math.sqrt(sum / count) : 0;
};

/** Transient peak relative to the body that follows it. */
const peakRatio = (ch: Float32Array) => peak(ch, 0, 0.05) / rms(ch, 0.3, 0.6);

const settings = (p: Partial<TransientShaperSettings>): TransientShaperSettings =>
  sanitizeTransientShaper({
    attack: 0,
    sustain: 0,
    sensitivity: 60,
    autoLevel: false,
    ...p,
  });

describe("transient shaper settings", () => {
  it("sanitizes and clamps junk", () => {
    expect(
      sanitizeTransientShaper({
        attack: 500,
        sustain: -500,
        sensitivity: Number.NaN,
      }),
    ).toEqual({ attack: 100, sustain: -100, sensitivity: 50, autoLevel: true });
    expect(sanitizeTransientShaper({}).autoLevel).toBe(true);
    expect(sanitizeTransientShaper({ autoLevel: false }).autoLevel).toBe(false);
  });

  it("presets, labels and filenames agree", () => {
    expect(TRANSIENT_PRESETS.map((p) => p.label)).toEqual([
      "Soften plosives",
      "Speech clarity",
      "Punch",
      "Gentle",
    ]);
    expect(transientPresetId(DEFAULT_TRANSIENT_SHAPER)).toBe("soften-plosives");
    expect(transientLabel(DEFAULT_TRANSIENT_SHAPER)).toBe("Transients · Soften plosives");
    expect(transientLabel(settings({ attack: 10, sustain: -5 }))).toBe(
      "Transients · attack +10 · sustain -5",
    );
    expect(transientLabel(settings({}))).toBe("Transients · unchanged");
    expect(transientFileName("My Take!.wav", DEFAULT_TRANSIENT_SHAPER, "mp3")).toBe(
      "my-take-transients-soften-plosives.mp3",
    );
    expect(transientSummary(DEFAULT_TRANSIENT_SHAPER)).toContain("attack -55");
  });
});

describe("transient shaper DSP", () => {
  it("attack 0 / sustain 0 is an exact identity copy", () => {
    const src = burst();
    const result = renderTransientShaper([src], SR, settings({}));
    expect(result.identity).toBe(true);
    expect(isTransientIdentity(settings({ sensitivity: 100, autoLevel: true }))).toBe(true);
    expect(result.channels[0]).toEqual(src);
    expect(result.channels[0]).not.toBe(src);
  });

  it("attack boost raises the transient peak ratio, soften lowers it", () => {
    const src = burst();
    const before = peakRatio(src);
    const boosted = renderTransientShaper([src], SR, settings({ attack: 100 })).channels[0]!;
    const softened = renderTransientShaper([src], SR, settings({ attack: -100 })).channels[0]!;
    expect(peakRatio(boosted)).toBeGreaterThan(before * 1.3);
    expect(peakRatio(softened)).toBeLessThan(before * 0.75);
  });

  it("sustain moves the tail relative to the peak", () => {
    const src = burst();
    const tailRatio = (ch: Float32Array) => rms(ch, 0.3, 0.7) / peak(ch, 0, 0.05);
    const before = tailRatio(src);
    const fuller = renderTransientShaper([src], SR, settings({ sustain: 100 })).channels[0]!;
    const drier = renderTransientShaper([src], SR, settings({ sustain: -100 })).channels[0]!;
    expect(tailRatio(fuller)).toBeGreaterThan(before * 1.2);
    expect(tailRatio(drier)).toBeLessThan(before * 0.85);
  });

  it("sensitivity gates how much shaping happens", () => {
    const src = burst();
    const low = analyzeTransients([src], SR, settings({ attack: -100, sensitivity: 0 }));
    const high = analyzeTransients([src], SR, settings({ attack: -100, sensitivity: 100 }));
    expect(Math.abs(high.maxAttackGainDb)).toBeGreaterThan(Math.abs(low.maxAttackGainDb));
    expect(high.maxAttackGainDb).toBeLessThan(0);
  });

  it("counts repeated transient starts with strength", () => {
    const analysis = analyzeTransients([bursts(4)], SR, settings({ attack: -50 }));
    expect(analysis.transientCount).toBeGreaterThanOrEqual(3);
    expect(analysis.meanStrengthDb).toBeGreaterThan(3);
    expect(analysis.maxStrengthDb).toBeGreaterThanOrEqual(analysis.meanStrengthDb);
    expect(analysis.points.length).toBeGreaterThan(10);
  });

  it("auto level-match lands near the input LUFS", () => {
    const result = renderTransientShaper(
      [burst()],
      SR,
      settings({ attack: -80, sustain: 40, autoLevel: true }),
    );
    expect(result.identity).toBe(false);
    expect(Math.abs(result.lufsAfter - result.lufsBefore)).toBeLessThan(1.5);
  });

  it("hot attack boost still respects the -1 dB ceiling", () => {
    const loud = burst(1, 0.95);
    const out = renderTransientShaper([loud], SR, settings({ attack: 100 })).channels[0]!;
    expect(peak(out)).toBeLessThanOrEqual(0.892);
  });

  it("silence stays silence and finite", () => {
    const silent = new Float32Array(SR);
    const result = renderTransientShaper(
      [silent, silent],
      SR,
      settings({ attack: 100, sustain: 100, autoLevel: true }),
    );
    expect(result.analysis.transientCount).toBe(0);
    expect(result.channels[0]!.every((v) => v === 0)).toBe(true);
  });

  it("stereo channels share one gain curve (image preserved)", () => {
    const left = burst(1, 0.5);
    const right = burst(1, 0.25);
    const out = renderTransientShaper([left, right], SR, settings({ attack: -80 })).channels;
    // Right stays half of left everywhere the limiter isn't engaged.
    for (let i = 0; i < left.length; i += 997) {
      expect(out[1]![i]!).toBeCloseTo(out[0]![i]! / 2, 5);
    }
  });
});
