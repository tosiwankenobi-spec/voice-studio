import { describe, expect, it } from "vitest";
import {
  COMPRESSOR_PRESETS,
  DEFAULT_COMPRESSOR,
  analyzeCompressor,
  appliedMakeupDb,
  autoMakeupDb,
  compressorFileName,
  compressorLabel,
  compressorOutputDb,
  compressorPresetId,
  gainReductionEnvelope,
  isCompressorIdentity,
  renderCompressor,
  sanitizeCompressor,
  staticGainReductionDb,
  type CompressorSettings,
} from "./compressor";

const SR = 48000;
const base: CompressorSettings = {
  thresholdDb: -18,
  ratio: 4,
  attackMs: 10,
  releaseMs: 180,
  kneeDb: 0,
  makeupDb: 0,
  autoMakeup: false,
};
const sine = (amp: number, seconds = 0.5, freq = 440) => {
  const out = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
};
const peak = (ch: Float32Array) => Math.max(...Array.from(ch, Math.abs));

describe("sanitize + presets", () => {
  it("clamps junk into range", () => {
    const s = sanitizeCompressor({
      thresholdDb: -999,
      ratio: 999,
      attackMs: Number.NaN,
      releaseMs: 1,
      kneeDb: 999,
      makeupDb: -5,
      autoMakeup: "yes" as unknown as boolean,
    });
    expect(s.thresholdDb).toBe(-48);
    expect(s.ratio).toBe(20);
    expect(s.attackMs).toBe(DEFAULT_COMPRESSOR.attackMs);
    expect(s.releaseMs).toBe(10);
    expect(s.kneeDb).toBe(24);
    expect(s.makeupDb).toBe(0);
    expect(s.autoMakeup).toBe(false);
  });
  it("presets are in range and detected exactly", () => {
    for (const p of COMPRESSOR_PRESETS) {
      expect(sanitizeCompressor(p.settings)).toEqual(p.settings);
      expect(compressorPresetId(p.settings)).toBe(p.id);
    }
    expect(compressorPresetId({ ...DEFAULT_COMPRESSOR, ratio: 3.6 })).toBe("custom");
    expect(compressorLabel(DEFAULT_COMPRESSOR)).toBe("Compressed · Podcast voice");
  });
});

describe("static curve", () => {
  it("unity below threshold, ratio above (hard knee)", () => {
    expect(compressorOutputDb(-30, base)).toBe(-30);
    expect(compressorOutputDb(-18, base)).toBe(-18);
    // 12 dB over at 4:1 -> 3 dB over
    expect(compressorOutputDb(-6, base)).toBeCloseTo(-15, 6);
    expect(staticGainReductionDb(-6, base)).toBeCloseTo(9, 6);
    expect(staticGainReductionDb(-30, base)).toBe(0);
  });
  it("soft knee starts reducing before threshold and meets the ratio line", () => {
    const soft = { ...base, kneeDb: 12 };
    const atThreshold = staticGainReductionDb(-18, soft);
    // (1 - 1/4) * (knee/2)^2 / (2*knee) = 0.75 * 36 / 24
    expect(atThreshold).toBeCloseTo(1.125, 6);
    // well above knee -> same as hard knee
    expect(compressorOutputDb(-2, soft)).toBeCloseTo(compressorOutputDb(-2, base), 6);
    // well below knee -> unity
    expect(compressorOutputDb(-40, soft)).toBe(-40);
    // monotonic
    let prev = -Infinity;
    for (let db = -48; db <= 0; db += 2) {
      const out = compressorOutputDb(db, soft);
      expect(out).toBeGreaterThanOrEqual(prev);
      prev = out;
    }
  });
  it("ratio 1:1 never reduces", () => {
    expect(staticGainReductionDb(0, { ...base, ratio: 1 })).toBe(0);
    expect(isCompressorIdentity({ ...base, ratio: 1 })).toBe(true);
    expect(isCompressorIdentity({ ...base, ratio: 1, makeupDb: 3 })).toBe(false);
  });
});

describe("makeup", () => {
  it("auto is half the full-scale reduction, capped", () => {
    // thr -18, 4:1: GR@0 = 13.5, half = 6.75 -> 7 (0.5 steps)
    expect(autoMakeupDb(base)).toBeCloseTo(7, 6);
    expect(autoMakeupDb({ ...base, thresholdDb: -48, ratio: 20 })).toBe(12);
    expect(appliedMakeupDb({ ...base, autoMakeup: true })).toBe(autoMakeupDb(base));
    expect(appliedMakeupDb({ ...base, makeupDb: 4 })).toBe(4);
  });
});

describe("envelope", () => {
  it("attack: reduction builds over time, faster attack reaches more sooner", () => {
    const loud = [new Float32Array(SR).fill(0.9)]; // constant ~-0.9 dB
    const slow = gainReductionEnvelope(loud, SR, { ...base, attackMs: 100 });
    const fast = gainReductionEnvelope(loud, SR, { ...base, attackMs: 1 });
    const at10ms = Math.round(SR * 0.01);
    expect(fast[at10ms]!).toBeGreaterThan(slow[at10ms]!);
    // both settle near static GR for -0.9 dB: over 17.1, GR = 17.1*0.75
    expect(slow[SR - 1]!).toBeCloseTo(12.8, 0);
    expect(fast[SR - 1]!).toBeCloseTo(12.8, 0);
  });
  it("release: reduction recovers after signal stops, slower release holds longer", () => {
    const sig = new Float32Array(SR);
    sig.fill(0.9, 0, SR / 2);
    const fast = gainReductionEnvelope([sig], SR, { ...base, attackMs: 1, releaseMs: 20 });
    const slow = gainReductionEnvelope([sig], SR, { ...base, attackMs: 1, releaseMs: 500 });
    const at = Math.round(SR * 0.6); // 100 ms after stop
    expect(slow[at]!).toBeGreaterThan(fast[at]!);
    expect(fast[SR - 1]!).toBeLessThan(0.1);
  });
  it("stereo-linked: quiet channel gets the loud channel's reduction", () => {
    const loud = new Float32Array(SR / 2).fill(0.9);
    const quiet = new Float32Array(SR / 2).fill(0.01);
    const gr = gainReductionEnvelope([loud, quiet], SR, { ...base, attackMs: 1 });
    expect(gr[gr.length - 1]!).toBeGreaterThan(10);
    const out = renderCompressor([loud, quiet], SR, { ...base, attackMs: 1 });
    // quiet channel scaled by same gain (~-12.8 dB -> x0.23), not left alone
    expect(out[1]![out[1]!.length - 1]!).toBeLessThan(0.005);
    expect(out[1]![out[1]!.length - 1]!).toBeGreaterThan(0);
  });
});

describe("render + analysis", () => {
  it("identity is an exact copy", () => {
    const input = [sine(0.5)];
    const out = renderCompressor(input, SR, { ...base, ratio: 1 });
    expect(out[0]).toEqual(input[0]);
    expect(out[0]).not.toBe(input[0]);
  });
  it("loud signal is pulled toward threshold + excess/ratio", () => {
    const input = [sine(0.9, 1)];
    const out = renderCompressor(input, SR, { ...base, attackMs: 1 });
    // steady-state peak near -18 + 17.1/4 = -13.7 dB -> 0.206, attack lets some through early
    const tailPeak = peak(out[0]!.slice(SR / 2));
    expect(tailPeak).toBeGreaterThan(0.15);
    expect(tailPeak).toBeLessThan(0.3);
  });
  it("makeup raises level but limiter holds -1 dB ceiling, no NaN", () => {
    const input = [sine(0.99, 0.5), sine(0.99, 0.5)];
    const out = renderCompressor(input, SR, {
      ...base,
      thresholdDb: -40,
      ratio: 20,
      attackMs: 0.1,
      makeupDb: 24,
    });
    for (const ch of out) {
      expect(peak(ch)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
      expect(ch.every(Number.isFinite)).toBe(true);
    }
  });
  it("analysis reports max/avg/active and buckets", () => {
    const sig = new Float32Array(SR);
    sig.fill(0.9, 0, SR / 2);
    const a = analyzeCompressor([sig], SR, { ...base, attackMs: 1, releaseMs: 50 });
    expect(a.maxGrDb).toBeGreaterThan(12);
    expect(a.avgGrDb).toBeGreaterThan(0);
    expect(a.avgGrDb).toBeLessThan(a.maxGrDb);
    expect(a.activeAvgGrDb).toBeGreaterThan(a.avgGrDb);
    expect(a.activeFraction).toBeGreaterThan(0.4);
    expect(a.activeFraction).toBeLessThan(0.9);
    expect(a.grBuckets.length).toBe(240);
    expect(Math.max(...a.grBuckets)).toBeCloseTo(a.maxGrDb, 5);
    const silent = analyzeCompressor([new Float32Array(1000)], SR, base);
    expect(silent.maxGrDb).toBe(0);
    expect(silent.activeFraction).toBe(0);
  });
  it("labels and filenames", () => {
    expect(compressorLabel({ ...base, ratio: 1 })).toBe("Compressed · unchanged");
    expect(compressorLabel({ ...base, ratio: 5 })).toBe("Compressed · custom");
    expect(compressorFileName("My Clip.wav", DEFAULT_COMPRESSOR, "mp3")).toBe(
      "my-clip-compressed-podcast.mp3",
    );
    expect(compressorFileName("", { ...base, ratio: 5 }, "wav")).toBe("clip-compressed-custom.wav");
  });
});
