import { describe, expect, it } from "vitest";
import {
  balanceGains,
  balanceLabel,
  correlationNote,
  isStereoIdentity,
  measureStereo,
  renderStereo,
  sanitizeStereo,
  stereoFileName,
  stereoLabel,
  stereoSummary,
  transformStereoSample,
  DEFAULT_STEREO,
} from "./stereo-tools";

const SR = 48000;
const sine = (amp: number, freq: number, n = SR) =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / SR));

describe("sanitizeStereo", () => {
  it("clamps width/balance and rejects junk modes", () => {
    expect(sanitizeStereo({ widthPercent: 999, balance: -999, mode: "keep" })).toEqual({
      widthPercent: 200,
      balance: -100,
      mode: "keep",
    });
    expect(sanitizeStereo({ widthPercent: NaN, balance: Infinity })).toEqual(DEFAULT_STEREO);
    expect(sanitizeStereo({ mode: "bogus" as never }).mode).toBe("keep");
  });
});

describe("mid/side width maths", () => {
  it("width 100 is identity, width 0 is mono, width 200 doubles side", () => {
    const id = transformStereoSample(0.8, 0.2, DEFAULT_STEREO);
    expect(id[0]).toBeCloseTo(0.8);
    expect(id[1]).toBeCloseTo(0.2);
    const mono = transformStereoSample(0.8, 0.2, { ...DEFAULT_STEREO, widthPercent: 0 });
    expect(mono[0]).toBeCloseTo(0.5);
    expect(mono[1]).toBeCloseTo(0.5);
    // mid 0.5, side 0.3 -> 0.5±0.6
    const wide = transformStereoSample(0.8, 0.2, { ...DEFAULT_STEREO, widthPercent: 200 });
    expect(wide[0]).toBeCloseTo(1.1);
    expect(wide[1]).toBeCloseTo(-0.1);
  });

  it("width does nothing to a mono (dual-mono) signal", () => {
    const dual = transformStereoSample(0.6, 0.6, { ...DEFAULT_STEREO, widthPercent: 200 });
    expect(dual[0]).toBeCloseTo(0.6);
    expect(dual[1]).toBeCloseTo(0.6);
  });
});

describe("balance law", () => {
  it("centre is unity, full left silences right with no boost", () => {
    expect(balanceGains(0)).toEqual({ left: 1, right: 1 });
    expect(balanceGains(-100)).toEqual({ left: 1, right: 0 });
    expect(balanceGains(100)).toEqual({ left: 0, right: 1 });
    expect(balanceGains(-50)).toEqual({ left: 1, right: 0.5 });
    expect(balanceLabel(0)).toBe("Centre");
    expect(balanceLabel(-30)).toBe("L30");
    expect(balanceLabel(45)).toBe("R45");
  });
});

describe("channel modes", () => {
  it("swap, left only, right only, mono mix", () => {
    const swap = transformStereoSample(0.8, 0.2, { ...DEFAULT_STEREO, mode: "swap" });
    expect(swap[0]).toBeCloseTo(0.2);
    expect(swap[1]).toBeCloseTo(0.8);
    const left = transformStereoSample(0.8, 0.2, { ...DEFAULT_STEREO, mode: "left" });
    expect(left[0]).toBeCloseTo(0.8);
    expect(left[1]).toBeCloseTo(0.8);
    const right = transformStereoSample(0.8, 0.2, { ...DEFAULT_STEREO, mode: "right" });
    expect(right[0]).toBeCloseTo(0.2);
    expect(right[1]).toBeCloseTo(0.2);
    const mono = transformStereoSample(0.8, 0.2, { ...DEFAULT_STEREO, mode: "mono" });
    expect(mono[0]).toBeCloseTo(0.5);
    expect(mono[1]).toBeCloseTo(0.5);
  });
});

describe("renderStereo", () => {
  it("identity settings return exact copies of a stereo source", () => {
    const l = sine(0.9, 440, 1000);
    const r = sine(0.5, 220, 1000);
    const [ol, or] = renderStereo([l, r], SR, DEFAULT_STEREO);
    expect(ol).toEqual(l);
    expect(or).toEqual(r);
    expect(ol).not.toBe(l);
    expect(isStereoIdentity(DEFAULT_STEREO)).toBe(true);
  });

  it("mono source renders dual mono; balance positions it", () => {
    const m = sine(0.5, 440, 1000);
    const [ol, or] = renderStereo([m], SR, DEFAULT_STEREO);
    expect(ol).toEqual(m);
    expect(or).toEqual(m);
    const [bl, br] = renderStereo([m], SR, { ...DEFAULT_STEREO, balance: -100 });
    expect(Math.max(...bl!.map(Math.abs))).toBeGreaterThan(0.4);
    expect(br!.every((v) => v === 0)).toBe(true);
  });

  it("extra-wide hot signal stays under the -1 dB ceiling, no NaN", () => {
    const l = sine(0.99, 440, 4800);
    const r = sine(0.99, 441, 4800);
    const out = renderStereo([l, r], SR, { widthPercent: 200, balance: 0, mode: "keep" });
    const ceiling = Math.pow(10, -1 / 20);
    let peak = 0;
    let allFinite = true;
    for (const ch of out)
      for (const v of ch) {
        if (!Number.isFinite(v)) allFinite = false;
        peak = Math.max(peak, Math.abs(v));
      }
    expect(allFinite).toBe(true);
    expect(peak).toBeLessThanOrEqual(ceiling + 1e-6);
  });

  it("empty input is safe", () => {
    const out = renderStereo([], SR, { ...DEFAULT_STEREO, widthPercent: 150 });
    expect(out).toHaveLength(2);
    expect(out[0]).toHaveLength(0);
  });
});

describe("measureStereo / correlation", () => {
  it("identical channels correlate +1, opposite -1, silence null", () => {
    const l = sine(0.5, 440, 4800);
    expect(measureStereo([l, l]).correlation).toBeCloseTo(1);
    const neg = Float32Array.from(l, (v) => -v);
    expect(measureStereo([l, neg]).correlation).toBeCloseTo(-1);
    expect(measureStereo([new Float32Array(100), new Float32Array(100)]).correlation).toBeNull();
  });

  it("peak/RMS in dB and width 0 forces correlation +1", () => {
    const l = sine(0.5, 440);
    const r = sine(0.25, 440);
    const stats = measureStereo([l, r]);
    expect(stats.leftPeakDb).toBeCloseTo(-6.02, 1);
    expect(stats.rightPeakDb).toBeCloseTo(-12.04, 1);
    expect(stats.leftRmsDb).toBeCloseTo(-9.03, 1);
    const after = measureStereo([l, sine(0.5, 1234)], { ...DEFAULT_STEREO, widthPercent: 0 });
    expect(after.correlation).toBeCloseTo(1);
  });

  it("correlation notes warn on negative values", () => {
    expect(correlationNote(-0.9)).toMatch(/cancel/);
    expect(correlationNote(-0.2)).toMatch(/cancel/);
    expect(correlationNote(0.6)).toMatch(/Healthy/);
    expect(correlationNote(null)).toMatch(/Silent/);
  });
});

describe("labels", () => {
  it("label/summary/filename reflect settings truthfully", () => {
    expect(stereoLabel(DEFAULT_STEREO)).toBe("Stereo · unchanged");
    expect(stereoLabel({ widthPercent: 150, balance: -30, mode: "keep" })).toBe(
      "Stereo · width 150% · balance L30",
    );
    expect(stereoLabel({ ...DEFAULT_STEREO, mode: "swap" })).toBe("Stereo · swap l/r");
    expect(stereoSummary({ ...DEFAULT_STEREO, widthPercent: 0 })).toMatch(/mono/);
    expect(
      stereoFileName("My Clip.wav", { widthPercent: 150, balance: 0, mode: "keep" }, "mp3"),
    ).toBe("my-clip-stereo-width-150.mp3");
    expect(stereoFileName("", DEFAULT_STEREO, "wav")).toBe("clip-stereo.wav");
  });
});
