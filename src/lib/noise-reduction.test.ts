import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOISE_REDUCTION,
  analyzeNoiseReduction,
  fft,
  isNoiseIdentity,
  noiseFileName,
  noiseLabel,
  noisePresetId,
  renderNoiseReduction,
  sanitizeNoiseReduction,
} from "./noise-reduction";

const SR = 16000;

/** Deterministic pseudo-noise (LCG) so tests never flake. */
function noise(length: number, amplitude: number, seed = 42): Float32Array {
  const out = new Float32Array(length);
  let state = seed;
  for (let i = 0; i < length; i++) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out[i] = ((state / 2147483648) * 2 - 1) * amplitude;
  }
  return out;
}

function sine(length: number, freq: number, amplitude: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = Math.sin((2 * Math.PI * freq * i) / SR) * amplitude;
  return out;
}

const rms = (ch: Float32Array, from = 0, to = ch.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
};
const db = (v: number) => 20 * Math.log10(v);

describe("fft", () => {
  it("roundtrips exactly", () => {
    const n = 256;
    const re = noise(n, 0.5);
    const original = new Float32Array(re);
    const im = new Float32Array(n);
    fft(re, im);
    fft(re, im, true);
    for (let i = 0; i < n; i++) expect(Math.abs(re[i]! - original[i]!)).toBeLessThan(1e-5);
  });

  it("puts a pure sine's energy in one bin", () => {
    const n = 1024;
    const re = sine(n, (SR / n) * 32, 0.8); // exactly bin 32
    const im = new Float32Array(n);
    fft(re, im);
    const mag = (b: number) => Math.hypot(re[b]!, im[b]!);
    expect(mag(32)).toBeGreaterThan(mag(31) * 50);
    expect(mag(32)).toBeGreaterThan(mag(100) * 50);
  });

  it("rejects non-power-of-two lengths", () => {
    expect(() => fft(new Float32Array(100), new Float32Array(100))).toThrow();
  });
});

describe("settings", () => {
  it("sanitizes junk and clamps", () => {
    const clean = sanitizeNoiseReduction({
      amountDb: Number.NaN,
      sensitivity: 999,
      profileSource: "bogus" as never,
      sampleSeconds: -3,
    });
    expect(clean.amountDb).toBe(DEFAULT_NOISE_REDUCTION.amountDb);
    expect(clean.sensitivity).toBe(100);
    expect(clean.profileSource).toBe("quietest");
    expect(clean.sampleSeconds).toBe(0.5);
  });

  it("detects presets and custom", () => {
    expect(noisePresetId(DEFAULT_NOISE_REDUCTION)).toBe("standard");
    expect(noisePresetId({ ...DEFAULT_NOISE_REDUCTION, amountDb: 8, sensitivity: 40 })).toBe(
      "gentle",
    );
    expect(noisePresetId({ ...DEFAULT_NOISE_REDUCTION, amountDb: 11 })).toBe("custom");
    expect(noiseLabel(DEFAULT_NOISE_REDUCTION)).toBe("Noise reduced · Standard");
    expect(noiseLabel({ ...DEFAULT_NOISE_REDUCTION, amountDb: 0 })).toBe("Noise reduced · off");
    expect(noiseFileName("my take.wav", DEFAULT_NOISE_REDUCTION, "mp3")).toBe(
      "my take-noise-reduced-standard.mp3",
    );
  });

  it("amount 0 is identity", () => {
    expect(isNoiseIdentity({ ...DEFAULT_NOISE_REDUCTION, amountDb: 0 })).toBe(true);
    const ch = noise(SR, 0.2);
    const out = renderNoiseReduction([ch], SR, { ...DEFAULT_NOISE_REDUCTION, amountDb: 0 });
    expect(out.channels[0]).toEqual(ch);
    expect(rms(out.residual[0]!)).toBe(0);
    expect(out.treatedFraction).toBe(0);
  });
});

describe("renderNoiseReduction", () => {
  it("reduces steady noise in quiet stretches", () => {
    // 1s noise-only, 1s loud sine + noise, 1s noise-only.
    const clip = noise(SR * 3, 0.05);
    const tone = sine(SR, 440, 0.5);
    for (let i = 0; i < SR; i++) clip[SR + i]! += tone[i]!;
    const out = renderNoiseReduction([clip], SR, DEFAULT_NOISE_REDUCTION);
    const before = rms(clip, 0, SR);
    const after = rms(out.channels[0]!, Math.round(SR * 0.2), Math.round(SR * 0.8));
    expect(db(after / before)).toBeLessThan(-6);
    expect(out.treatedFraction).toBeGreaterThan(0.3);
  });

  it("preserves a clean loud sine", () => {
    // Pauses of near-silence give the profile nothing to eat; the tone
    // itself is far above the profile and must pass nearly untouched.
    const clip = new Float32Array(SR * 3);
    const tone = sine(SR, 440, 0.5);
    clip.set(tone, SR);
    const out = renderNoiseReduction([clip], SR, DEFAULT_NOISE_REDUCTION);
    const before = rms(clip, SR, SR * 2);
    const after = rms(out.channels[0]!, Math.round(SR * 1.2), Math.round(SR * 1.8));
    expect(Math.abs(db(after / before))).toBeLessThan(1);
  });

  it("residual plus output reconstructs the original (below limiter)", () => {
    const clip = noise(SR * 2, 0.04);
    const tone = sine(SR, 330, 0.3);
    for (let i = 0; i < SR; i++) clip[SR + i]! += tone[i]!;
    const out = renderNoiseReduction([clip], SR, DEFAULT_NOISE_REDUCTION);
    for (let i = 0; i < clip.length; i++) {
      expect(Math.abs(out.channels[0]![i]! + out.residual[0]![i]! - clip[i]!)).toBeLessThan(1e-4);
    }
  });

  it("start-sample profile uses the opening seconds", () => {
    const clip = noise(SR * 3, 0.05);
    const tone = sine(SR, 440, 0.5);
    for (let i = 0; i < SR; i++) clip[SR * 2 + i]! += tone[i]!;
    const out = renderNoiseReduction([clip], SR, {
      ...DEFAULT_NOISE_REDUCTION,
      profileSource: "start",
      sampleSeconds: 1,
    });
    expect(out.profile.framesUsed).toBeGreaterThan(0);
    const after = rms(out.channels[0]!, Math.round(SR * 1.2), Math.round(SR * 1.8));
    expect(db(after / rms(clip, SR, SR * 2))).toBeLessThan(-6);
  });

  it("stays finite and under the -1 dB ceiling on hot input", () => {
    const clip = noise(SR * 2, 0.95);
    const out = renderNoiseReduction([clip, clip], SR, {
      ...DEFAULT_NOISE_REDUCTION,
      amountDb: 24,
      sensitivity: 100,
    });
    for (const ch of out.channels)
      for (const v of ch) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Math.abs(v)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
      }
  });

  it("handles empty and silent clips", () => {
    const empty = renderNoiseReduction([new Float32Array(0)], SR, DEFAULT_NOISE_REDUCTION);
    expect(empty.channels[0]!.length).toBe(0);
    const silent = renderNoiseReduction([new Float32Array(SR)], SR, DEFAULT_NOISE_REDUCTION);
    expect(rms(silent.channels[0]!)).toBe(0);
  });
});

describe("analyzeNoiseReduction", () => {
  it("estimates a lower floor after and a treated share", () => {
    const clip = noise(SR * 3, 0.05);
    const tone = sine(SR, 440, 0.5);
    for (let i = 0; i < SR; i++) clip[SR + i]! += tone[i]!;
    const a = analyzeNoiseReduction([clip], SR, DEFAULT_NOISE_REDUCTION);
    expect(Number.isFinite(a.floorBeforeDb)).toBe(true);
    expect(a.floorAfterDb).toBeLessThan(a.floorBeforeDb - 4);
    expect(a.treatedFraction).toBeGreaterThan(0.2);
    expect(a.treatedFraction).toBeLessThanOrEqual(1);
  });

  it("amount 0 estimates no change", () => {
    const clip = noise(SR, 0.05);
    const a = analyzeNoiseReduction([clip], SR, { ...DEFAULT_NOISE_REDUCTION, amountDb: 0 });
    expect(a.floorAfterDb).toBe(a.floorBeforeDb);
    expect(a.treatedFraction).toBe(0);
  });
});
