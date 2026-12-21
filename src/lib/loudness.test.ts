import { describe, expect, it } from "vitest";
import {
  isLoudnessPresetId,
  largeGainWarning,
  loudnessPreset,
  loudnessSummary,
  normalizeChannels,
  LOUDNESS_PRESETS,
  MAX_LOUDNESS_GAIN_DB,
} from "./loudness";
import { analyzeAudio, LIMITER_CEILING_DB } from "./enhance";

const SR = 44100;

/** Sine at a given peak amplitude, stereo. */
function sine(peak: number, seconds = 1, freq = 440): Float32Array[] {
  const n = Math.round(seconds * SR);
  const make = () => {
    const ch = new Float32Array(n);
    for (let i = 0; i < n; i++) ch[i] = peak * Math.sin((2 * Math.PI * freq * i) / SR);
    return ch;
  };
  return [make(), make()];
}

const ceiling = Math.pow(10, LIMITER_CEILING_DB / 20);

describe("loudness presets", () => {
  it("targets match the platform levels, off has no target", () => {
    expect(loudnessPreset("off").target).toBeNull();
    expect(loudnessPreset("streaming").target).toBe(-14);
    expect(loudnessPreset("podcast").target).toBe(-16);
    expect(loudnessPreset("broadcast").target).toBe(-23);
    expect(LOUDNESS_PRESETS[0]!.id).toBe("off");
  });

  it("validates preset ids and falls back to off", () => {
    expect(isLoudnessPresetId("podcast")).toBe(true);
    expect(isLoudnessPresetId("loud")).toBe(false);
    expect(isLoudnessPresetId(undefined)).toBe(false);
    expect(loudnessPreset("nope" as never).id).toBe("off");
  });
});

describe("normalizeChannels", () => {
  it("off is the identity, even for hot material", () => {
    const input = sine(0.99);
    const result = normalizeChannels(input, SR, "off");
    expect(result.appliedGainDb).toBe(0);
    expect(result.warning).toBe(false);
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < input[c]!.length; i += 997)
        expect(result.channels[c]![i]).toBeCloseTo(input[c]![i]!, 7);
    expect(result.after.loudnessLufs).toBeCloseTo(result.before.loudnessLufs, 6);
  });

  it("brings a quiet sine up to the podcast target", () => {
    // Peak 0.02 sine at 440 Hz, two channels: about -34.7 LUFS.
    const result = normalizeChannels(sine(0.02), SR, "podcast");
    expect(result.before.loudnessLufs).toBeLessThan(-34);
    expect(Math.abs(result.after.loudnessLufs - -16)).toBeLessThan(0.1);
    expect(result.appliedGainDb).toBeGreaterThan(12);
    expect(result.warning).toBe(true);
  });

  it("turns loud material down to broadcast level without a warning", () => {
    const result = normalizeChannels(sine(0.9), SR, "broadcast");
    expect(Math.abs(result.after.loudnessLufs - -23)).toBeLessThan(0.1);
    expect(result.appliedGainDb).toBeLessThan(0);
    expect(result.warning).toBe(false);
  });

  it("never lets a normalized sample past the -1 dB ceiling", () => {
    // Peaky: quiet body (needs a big boost) with full-scale spikes.
    const channels = sine(0.03, 1);
    for (const ch of channels)
      for (let i = 0; i < ch.length; i += 4410) ch[i] = i % 8820 === 0 ? 1 : -1;
    const result = normalizeChannels(channels, SR, "streaming");
    for (const ch of result.channels)
      for (let i = 0; i < ch.length; i++)
        expect(Math.abs(ch[i]!)).toBeLessThanOrEqual(ceiling + 1e-6);
    expect(result.after.peakDb).toBeLessThanOrEqual(LIMITER_CEILING_DB + 0.01);
  });

  it("clamps the boost for near-silent material", () => {
    const result = normalizeChannels(sine(0.0001), SR, "streaming");
    expect(result.appliedGainDb).toBe(MAX_LOUDNESS_GAIN_DB);
    expect(result.warning).toBe(true);
  });

  it("silence passes through unboosted", () => {
    const silence = [new Float32Array(SR), new Float32Array(SR)];
    const result = normalizeChannels(silence, SR, "podcast");
    expect(result.appliedGainDb).toBe(0);
    expect(result.after.loudnessLufs).toBe(-Infinity);
    expect(result.channels[0]!.every((v) => v === 0)).toBe(true);
  });

  it("measurement: integrated LUFS sums both channels per BS.1770", () => {
    const stereo = analyzeAudio(sine(0.5), SR);
    const mono = analyzeAudio([sine(0.5)[0]!], SR);
    expect(stereo.rmsDb).toBeCloseTo(-9.03, 1);
    expect(stereo.peakDb).toBeCloseTo(-6.02, 1);
    // Two identical channels read 3 LU louder than one.
    expect(stereo.loudnessLufs - mono.loudnessLufs).toBeCloseTo(3.01, 1);
  });
});

describe("large-gain warning + summary", () => {
  it("warns only above +12 dB", () => {
    expect(largeGainWarning(12)).toBe(false);
    expect(largeGainWarning(12.1)).toBe(true);
    expect(largeGainWarning(-20)).toBe(false);
  });

  it("summary states before/after LUFS, target and ceiling", () => {
    const result = normalizeChannels(sine(0.2), SR, "podcast");
    const text = loudnessSummary(result);
    expect(text).toContain("LUFS");
    expect(text).not.toContain("approx");
    expect(text).toContain("target -16");
    expect(text).toContain("-1 dB");
    expect(loudnessSummary(normalizeChannels(sine(0.2), SR, "off"))).toContain("original level");
  });
});
