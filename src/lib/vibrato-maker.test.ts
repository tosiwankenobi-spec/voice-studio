import { describe, expect, it } from "vitest";
import {
  VIBRATO_DEFAULTS,
  VIBRATO_PRESETS,
  matchingVibratoPreset,
  renderVibrato,
  sanitizeVibrato,
  vibratoDelayAmplitude,
  vibratoFileName,
  vibratoLabel,
  vibratoSummary,
} from "./vibrato-maker";
import { toolById } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;
const sine = (hz: number, seconds = 1, amp = 0.5) => {
  const n = Math.round(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
};
/** Min/max instantaneous frequency from upward zero-crossing periods. */
const pitchRange = (x: Float32Array) => {
  const freqs: number[] = [];
  let last = -1;
  for (let i = Math.floor(0.05 * SR) + 1; i < x.length; i++) {
    if (x[i - 1]! < 0 && x[i]! >= 0) {
      if (last >= 0) freqs.push(SR / (i - last));
      last = i;
    }
  }
  freqs.sort((a, b) => a - b);
  // 2nd/98th percentile dodges interpolation outliers.
  return {
    low: freqs[Math.floor(freqs.length * 0.02)]!,
    high: freqs[Math.floor(freqs.length * 0.98)]!,
  };
};

describe("vibrato maker", () => {
  it("mix 0 and depth 0 are exact identity; empty input safe", () => {
    const src = [sine(440, 0.2)];
    expect(renderVibrato(src, SR, { mix: 0 })[0]).toEqual(src[0]);
    expect(renderVibrato(src, SR, { depth: 0, mix: 100 })[0]).toEqual(src[0]);
    expect(renderVibrato([], SR, VIBRATO_DEFAULTS)).toEqual([]);
  });

  it("depth wobbles instantaneous pitch around the carrier", () => {
    // 2 Hz LFO, ±200 cents: quarter-period windows should read
    // clearly sharp then flat of 440 Hz.
    const [out] = renderVibrato([sine(440, 2)], SR, {
      rate: 2,
      depth: 200,
      shape: "sine",
      mix: 100,
    });
    const range = pitchRange(out!);
    // ±200 cents around 440 Hz is roughly 392–494 Hz.
    expect(range.high).toBeGreaterThan(470);
    expect(range.low).toBeLessThan(415);
    expect(out!.length).toBe(2 * SR);
  });

  it("deeper depth wobbles further; delay amplitude follows cents", () => {
    expect(vibratoDelayAmplitude(100, 5)).toBeGreaterThan(
      vibratoDelayAmplitude(25, 5),
    );
    expect(vibratoDelayAmplitude(0, 5)).toBe(0);
    // ±100 cents at 5 Hz: A = (2^(100/1200)-1)/(2π·5) ≈ 1.9 ms.
    expect(vibratoDelayAmplitude(100, 5)).toBeCloseTo(0.0019, 3);
    const shallow = renderVibrato([sine(440, 2)], SR, {
      rate: 2,
      depth: 20,
      mix: 100,
    })[0]!;
    const deep = renderVibrato([sine(440, 2)], SR, {
      rate: 2,
      depth: 200,
      mix: 100,
    })[0]!;
    const spread = (x: Float32Array) => {
      const r = pitchRange(x);
      return r.high - r.low;
    };
    expect(spread(deep)).toBeGreaterThan(spread(shallow) * 2);
  });

  it("partial mix keeps dry signal; triangle shape renders", () => {
    const src = sine(440, 0.5);
    const [half] = renderVibrato([src], SR, { rate: 5, depth: 100, mix: 50 });
    const [wet] = renderVibrato([src], SR, { rate: 5, depth: 100, mix: 100 });
    const diff = (x: Float32Array) => {
      let d = 0;
      for (let i = 0; i < x.length; i++) d += Math.abs(x[i]! - src[i]!);
      return d / x.length;
    };
    expect(diff(half!)).toBeLessThan(diff(wet!));
    expect(diff(half!)).toBeGreaterThan(0.001);
    const [tri] = renderVibrato([src], SR, {
      rate: 6.5,
      depth: 80,
      shape: "triangle",
      mix: 70,
    });
    expect(tri!.length).toBe(src.length);
    expect(diff(tri!)).toBeGreaterThan(0.001);
  });

  it("limiter keeps peak at or under -1 dB", () => {
    const [out] = renderVibrato([sine(440, 0.5, 1)], SR, {
      rate: 5,
      depth: 200,
      mix: 100,
    });
    const peak = Math.max(...Array.from(out!, Math.abs));
    expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
  });

  it("presets, sanitize, labels, summary", () => {
    expect(VIBRATO_PRESETS.map((p) => p.name)).toEqual([
      "Gentle vocal",
      "Wide chorus-vibrato",
      "Seasick",
      "Leslie-ish",
    ]);
    expect(sanitizeVibrato({ rate: 99, depth: 999, mix: -5 })).toEqual({
      rate: 12,
      depth: 200,
      shape: "sine",
      mix: 0,
    });
    expect(sanitizeVibrato({ rate: Number.NaN })).toEqual(VIBRATO_DEFAULTS);
    expect(sanitizeVibrato({ shape: "triangle" }).shape).toBe("triangle");
    expect(matchingVibratoPreset(VIBRATO_DEFAULTS)?.id).toBe("gentle-vocal");
    expect(vibratoLabel(VIBRATO_DEFAULTS)).toBe("Vibrato · Gentle vocal");
    expect(vibratoLabel({ rate: 3, depth: 40, shape: "sine", mix: 90 })).toBe(
      "Vibrato · Custom",
    );
    expect(vibratoFileName("take 1.wav", "mp3")).toBe("take 1-vibrato.mp3");
    expect(vibratoSummary(VIBRATO_DEFAULTS)).toContain("true vibrato");
    expect(vibratoSummary({ ...VIBRATO_DEFAULTS, depth: 0 })).toContain("unchanged");
  });

  it("registered in tool finder and tool pages", () => {
    const tool = toolById("vibrato-maker");
    expect(tool?.slug).toBe("vibrato-maker");
    expect(tool?.category).toBe("Effects");
    expect(TOOL_PAGES["vibrato-maker"]?.heading).toBe("Vibrato maker");
  });
});
