import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEESSER,
  analyzeDeesser,
  breathGain,
  deessReductionDb,
  deesserFileName,
  deesserLabel,
  deesserPresetId,
  deesserSummary,
  detectBreaths,
  isDeesserIdentity,
  renderDeesser,
  sanitizeDeesser,
  type DeesserSettings,
} from "./deesser";

const SR = 44100;
const sine = (freq: number, seconds: number, amp = 0.5) => {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
};
const rms = (ch: Float32Array, from = 0, to = ch.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
};
// Deterministic white noise (LCG) so tests never flake.
const noise = (seconds: number, amp: number, seed = 12345) => {
  const out = new Float32Array(Math.round(seconds * SR));
  let state = seed;
  for (let i = 0; i < out.length; i++) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out[i] = amp * (state / 1073741824 - 1);
  }
  return out;
};
const join = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
};
const settings = (p: Partial<DeesserSettings>): DeesserSettings => ({
  ...DEFAULT_DEESSER,
  ...p,
});

describe("sanitize + presets + labels", () => {
  it("clamps junk to range", () => {
    const s = sanitizeDeesser(
      settings({
        amountDb: 99,
        thresholdDb: Number.NaN,
        frequencyHz: 100,
        breathReductionDb: -5,
      }),
    );
    expect(s.amountDb).toBe(12);
    expect(s.thresholdDb).toBe(DEFAULT_DEESSER.thresholdDb);
    expect(s.frequencyHz).toBe(3000);
    expect(s.breathReductionDb).toBe(0);
  });
  it("preset exact match else custom", () => {
    expect(deesserPresetId(DEFAULT_DEESSER)).toBe("standard");
    expect(deesserPresetId(settings({ amountDb: 3, thresholdDb: -24, frequencyHz: 5500 }))).toBe(
      "gentle",
    );
    expect(deesserPresetId(settings({ amountDb: 5 }))).toBe("custom");
  });
  it("labels follow toggles", () => {
    expect(deesserLabel(DEFAULT_DEESSER)).toBe("De-essed · Breaths -6dB");
    expect(deesserLabel(settings({ breathEnabled: false }))).toBe("De-essed");
    expect(deesserLabel(settings({ deessEnabled: false, breathReductionDb: 9 }))).toBe(
      "Breaths -9dB",
    );
    expect(deesserLabel(settings({ amountDb: 0, breathReductionDb: 0 }))).toBe(
      "De-esser · unchanged",
    );
    expect(isDeesserIdentity(settings({ amountDb: 0, breathReductionDb: 0 }))).toBe(true);
    expect(deesserSummary(DEFAULT_DEESSER)).toContain("5000 Hz");
    expect(deesserFileName("take 1.wav", DEFAULT_DEESSER, "mp3")).toBe(
      "take 1 - de-essed-breaths-6db.mp3",
    );
  });
});

describe("split-band de-esser", () => {
  it("reduces a loud sibilant burst by about the amount", () => {
    const clip = [sine(8000, 0.5, 0.5)];
    const gr = deessReductionDb(clip, SR, settings({ breathEnabled: false }));
    expect(Math.max(...gr)).toBeGreaterThan(5);
    expect(Math.max(...gr)).toBeLessThanOrEqual(6);
    const out = renderDeesser(clip, SR, settings({ breathEnabled: false }))[0]!;
    // Steady-state second half: ~6 dB down = half the RMS.
    const ratio = rms(out, out.length / 2) / rms(clip[0]!, clip[0]!.length / 2);
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(0.62);
  });
  it("leaves low-frequency voice body essentially untouched", () => {
    const clip = [sine(200, 0.5, 0.5)];
    const gr = deessReductionDb(clip, SR, settings({ breathEnabled: false }));
    expect(Math.max(...gr)).toBeLessThan(0.5);
    const out = renderDeesser(clip, SR, settings({ breathEnabled: false }))[0]!;
    expect(rms(out) / rms(clip[0]!)).toBeGreaterThan(0.97);
    expect(rms(out) / rms(clip[0]!)).toBeLessThan(1.03);
  });
  it("quiet sibilance below threshold is not reduced", () => {
    const clip = [sine(8000, 0.5, 0.005)]; // about -46 dBFS peak
    const gr = deessReductionDb(clip, SR, settings({ breathEnabled: false }));
    expect(Math.max(...gr)).toBeLessThan(0.5);
  });
  it("analysis reports max/avg/active on a burst in speech", () => {
    const clip = [join(sine(200, 0.5, 0.5), sine(8000, 0.3, 0.5), sine(200, 0.5, 0.5))];
    const a = analyzeDeesser(clip, SR, settings({ breathEnabled: false }));
    expect(a.maxGrDb).toBeGreaterThan(5);
    expect(a.activeAvgGrDb).toBeGreaterThan(0.5);
    expect(a.activeFraction).toBeGreaterThan(0.1);
    expect(a.activeFraction).toBeLessThan(0.6);
  });
});

describe("breath detection + reduction", () => {
  const speechBreathSpeech = () => join(sine(200, 1, 0.6), noise(0.4, 0.05), sine(200, 1, 0.6));

  it("finds the quiet broadband burst between speech", () => {
    const breaths = detectBreaths([speechBreathSpeech()], SR);
    expect(breaths.length).toBe(1);
    expect(breaths[0]!.start).toBeGreaterThan(0.85);
    expect(breaths[0]!.start).toBeLessThan(1.15);
    expect(breaths[0]!.end).toBeGreaterThan(1.25);
    expect(breaths[0]!.end).toBeLessThan(1.55);
  });
  it("silence between speech is not a breath", () => {
    const clip = join(sine(200, 1, 0.6), new Float32Array(SR / 2), sine(200, 1, 0.6));
    expect(detectBreaths([clip], SR)).toEqual([]);
  });
  it("reduction maths: -6 dB halves amplitude", () => {
    expect(breathGain(6)).toBeCloseTo(0.501, 2);
    expect(breathGain(0)).toBe(1);
    expect(breathGain(99)).toBeCloseTo(breathGain(18), 6);
  });
  it("render turns the breath down, speech untouched", () => {
    const clip = speechBreathSpeech();
    const out = renderDeesser([clip], SR, settings({ deessEnabled: false }))[0]!;
    const breathIn = rms(clip, Math.round(1.1 * SR), Math.round(1.3 * SR));
    const breathOut = rms(out, Math.round(1.1 * SR), Math.round(1.3 * SR));
    expect(breathOut / breathIn).toBeGreaterThan(0.4);
    expect(breathOut / breathIn).toBeLessThan(0.62);
    const speechIn = rms(clip, Math.round(0.2 * SR), Math.round(0.8 * SR));
    const speechOut = rms(out, Math.round(0.2 * SR), Math.round(0.8 * SR));
    expect(speechOut / speechIn).toBeGreaterThan(0.98);
  });
});

describe("identity + safety", () => {
  it("amount 0 + breath 0 is an exact copy", () => {
    const clip = [sine(8000, 0.2, 0.9), sine(200, 0.2, 0.9)];
    const out = renderDeesser(clip, SR, settings({ amountDb: 0, breathReductionDb: 0 }));
    expect(out[0]).toEqual(clip[0]);
    expect(out[1]).toEqual(clip[1]);
    expect(out[0]).not.toBe(clip[0]);
  });
  it("hot signal stays under the -1 dB ceiling, no NaN", () => {
    const clip = [
      join(sine(8000, 0.3, 1.2), noise(0.3, 1.2)),
      join(sine(8000, 0.3, 1.2), noise(0.3, 1.2)),
    ];
    const out = renderDeesser(clip, SR, settings({ amountDb: 12, thresholdDb: -48 }));
    for (const ch of out)
      for (const v of ch) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Math.abs(v)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
      }
  });
  it("empty/silent input is safe", () => {
    expect(renderDeesser([], SR, DEFAULT_DEESSER)).toEqual([]);
    expect(detectBreaths([new Float32Array(SR)], SR)).toEqual([]);
    const a = analyzeDeesser([new Float32Array(SR)], SR, DEFAULT_DEESSER);
    expect(a.maxGrDb).toBe(0);
    expect(a.breaths).toEqual([]);
  });
});
