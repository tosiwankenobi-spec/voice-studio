import { describe, expect, it } from "vitest";
import {
  EQ_BANDS,
  EQ_MAX_DB,
  EQ_MIN_DB,
  EQ_PRESETS,
  bandCoefficients,
  eqCurvePoints,
  eqFileName,
  eqFreqX,
  eqLabel,
  eqPreset,
  eqResponseDb,
  eqSummary,
  formatGainDb,
  isFlatEq,
  matchingEqPreset,
  renderEq,
  sanitizeEqGains,
} from "@/lib/eq";

const SR = 44100;
const sine = (freq: number, seconds: number, amp = 0.5) => {
  const n = Math.round(seconds * SR);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return ch;
};
const rms = (ch: Float32Array, from = 0) => {
  let sum = 0;
  for (let i = from; i < ch.length; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / (ch.length - from));
};

describe("eq bands and presets", () => {
  it("has the five specified bands in order", () => {
    expect(EQ_BANDS.map((b) => b.freq)).toEqual([100, 300, 1000, 3500, 10000]);
    expect(EQ_BANDS.map((b) => b.kind)).toEqual([
      "lowshelf",
      "peaking",
      "peaking",
      "peaking",
      "highshelf",
    ]);
  });

  it("presets are in range with five gains each", () => {
    for (const preset of EQ_PRESETS) {
      expect(preset.gains).toHaveLength(5);
      for (const g of preset.gains) {
        expect(g).toBeGreaterThanOrEqual(EQ_MIN_DB);
        expect(g).toBeLessThanOrEqual(EQ_MAX_DB);
      }
    }
    expect(eqPreset("nope").id).toBe("flat");
    expect(eqPreset("podcast").name).toBe("Podcast");
  });

  it("sanitizes junk, clamps and rounds to half dB", () => {
    expect(sanitizeEqGains([99, -99, Number.NaN, 1.3, 2.26])).toEqual([12, -12, 0, 1.5, 2.5]);
    expect(sanitizeEqGains([])).toEqual([0, 0, 0, 0, 0]);
    expect(isFlatEq([0, 0, 0, 0, 0])).toBe(true);
    expect(isFlatEq([0, 0, 0.5, 0, 0])).toBe(false);
  });

  it("matches presets exactly, otherwise custom", () => {
    expect(matchingEqPreset(eqPreset("voice-clarity").gains)?.id).toBe("voice-clarity");
    expect(matchingEqPreset([1, 0, 0, 0, 0])).toBeNull();
    expect(eqLabel(eqPreset("warm-narrator").gains)).toBe("EQ · Warm narrator");
    expect(eqLabel([1, 0, 0, 0, 0])).toBe("EQ · custom");
    expect(eqLabel([0, 0, 0, 0, 0])).toBe("EQ · Flat");
  });
});

describe("eq coefficients and response", () => {
  it("coefficients are finite at extreme gains and low sample rates", () => {
    for (const band of EQ_BANDS) {
      for (const gain of [-12, 12]) {
        for (const sr of [8000, 22050, 44100, 48000]) {
          const c = bandCoefficients(band, gain, sr);
          for (const v of [c.b0, c.b1, c.b2, c.a1, c.a2]) expect(Number.isFinite(v)).toBe(true);
        }
      }
    }
  });

  it("peaking boost/cut hits about the set gain at band centre", () => {
    // 1 kHz peaking +6 alone.
    expect(eqResponseDb([0, 0, 6, 0, 0], 1000, SR)).toBeCloseTo(6, 0);
    expect(eqResponseDb([0, 0, -6, 0, 0], 1000, SR)).toBeCloseTo(-6, 0);
    // Far from the band the response returns toward 0.
    expect(Math.abs(eqResponseDb([0, 0, 6, 0, 0], 60, SR))).toBeLessThan(0.5);
    expect(Math.abs(eqResponseDb([0, 0, 6, 0, 0], 16000, SR))).toBeLessThan(0.5);
  });

  it("shelves reach about the set gain past their corner", () => {
    // Low shelf +6: full gain well below 100 Hz, ~half at the corner.
    expect(eqResponseDb([6, 0, 0, 0, 0], 25, SR)).toBeCloseTo(6, 0);
    expect(eqResponseDb([6, 0, 0, 0, 0], 100, SR)).toBeGreaterThan(2);
    expect(eqResponseDb([6, 0, 0, 0, 0], 100, SR)).toBeLessThan(4.5);
    expect(Math.abs(eqResponseDb([6, 0, 0, 0, 0], 8000, SR))).toBeLessThan(0.5);
    // High shelf -6: full cut well above 10 kHz.
    expect(eqResponseDb([0, 0, 0, 0, -6], 19000, SR)).toBeCloseTo(-6, 0);
    expect(Math.abs(eqResponseDb([0, 0, 0, 0, -6], 200, SR))).toBeLessThan(0.5);
  });

  it("flat response is 0 dB everywhere", () => {
    for (const freq of [20, 100, 1000, 10000, 20000]) {
      expect(eqResponseDb([0, 0, 0, 0, 0], freq, SR)).toBe(0);
    }
  });

  it("curve points map log frequency and clamp to the box", () => {
    const points = eqCurvePoints([12, 12, 12, 12, 12], SR, 320, 90);
    expect(points).toHaveLength(64);
    expect(points[0]!.freq).toBeCloseTo(20, 0);
    expect(points[63]!.freq).toBeCloseTo(20000, -2);
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(320);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(90);
    }
    const flat = eqCurvePoints([0, 0, 0, 0, 0], SR, 320, 90);
    for (const p of flat) expect(p.y).toBe(45);
    expect(eqFreqX(20)).toBe(0);
    expect(eqFreqX(20000)).toBe(1);
    expect(eqFreqX(1000)).toBeGreaterThan(eqFreqX(100));
  });
});

describe("renderEq", () => {
  it("flat is an exact identity copy", () => {
    const input = [sine(440, 0.2), sine(220, 0.2)];
    const out = renderEq(input, SR, [0, 0, 0, 0, 0]);
    expect(out[0]).toEqual(input[0]);
    expect(out[1]).toEqual(input[1]);
    expect(out[0]).not.toBe(input[0]);
  });

  it("boosting a band raises energy at that frequency, cutting lowers it", () => {
    const input = [sine(1000, 0.5, 0.3)];
    const settle = Math.round(0.1 * SR);
    const base = rms(input[0]!, settle);
    const boosted = renderEq(input, SR, [0, 0, 6, 0, 0]);
    const cut = renderEq(input, SR, [0, 0, -6, 0, 0]);
    // +6 dB is x2, -6 dB is x0.5 (limiter ceiling -1 dB not hit here).
    expect(rms(boosted[0]!, settle) / base).toBeGreaterThan(1.7);
    expect(rms(boosted[0]!, settle) / base).toBeLessThan(2.3);
    expect(rms(cut[0]!, settle) / base).toBeGreaterThan(0.4);
    expect(rms(cut[0]!, settle) / base).toBeLessThan(0.6);
  });

  it("cascade with every band maxed stays finite under the -1 dB ceiling", () => {
    const hot = [sine(300, 0.5, 0.95), sine(3000, 0.5, 0.95)];
    const out = renderEq(hot, SR, [12, 12, 12, 12, 12]);
    const ceiling = Math.pow(10, -1 / 20);
    for (const ch of out) {
      expect(ch.length).toBe(hot[0]!.length);
      for (const v of ch) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Math.abs(v)).toBeLessThanOrEqual(ceiling + 1e-6);
      }
    }
  });

  it("silence and empty input are safe", () => {
    const silent = renderEq([new Float32Array(1000)], SR, [6, 6, 6, 6, 6]);
    for (const v of silent[0]!) expect(v).toBe(0);
    expect(renderEq([], SR, [6, 0, 0, 0, 0])).toEqual([]);
    expect(renderEq([new Float32Array(0)], SR, [6, 0, 0, 0, 0])[0]).toHaveLength(0);
  });
});

describe("eq labels", () => {
  it("formats gains, summary and filenames", () => {
    expect(formatGainDb(3)).toBe("+3 dB");
    expect(formatGainDb(-1.5)).toBe("-1.5 dB");
    expect(formatGainDb(0)).toBe("0 dB");
    expect(eqSummary([-2, -1, 1.5, 3, 2])).toBe(
      "100 Hz -2 dB, 300 Hz -1 dB, 1 kHz +1.5 dB, 3.5 kHz +3 dB, 10 kHz +2 dB",
    );
    expect(eqFileName("My Clip.wav", eqPreset("voice-clarity").gains, "mp3")).toBe(
      "My Clip-eq-voice-clarity.mp3",
    );
    expect(eqFileName("", [1, 0, 0, 0, 0], "wav")).toBe("clip-eq-custom.wav");
  });
});
