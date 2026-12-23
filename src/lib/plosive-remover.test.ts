import { describe, expect, it } from "vitest";
import { searchTools } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  analyzePlosives,
  DEFAULT_PLOSIVE,
  isPlosiveIdentity,
  PLOSIVE_PRESETS,
  plosiveFileName,
  plosiveLabel,
  plosivePresetId,
  plosiveSummary,
  renderPlosiveRemoval,
  sanitizePlosive,
} from "./plosive-remover";

const SR = 16000;

/** Voice-band tone throughout, with two short 60 Hz pop bursts. */
function poppy(seconds = 3): Float32Array {
  const out = new Float32Array(SR * seconds);
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    out[i] = 0.2 * Math.sin(2 * Math.PI * 300 * t);
    for (const at of [1.0, 2.0]) {
      if (t >= at && t < at + 0.12) {
        const env = Math.sin((Math.PI * (t - at)) / 0.12) ** 2;
        out[i]! += 0.85 * env * Math.sin(2 * Math.PI * 60 * t);
      }
    }
  }
  return out;
}

function goertzel(ch: Float32Array, freq: number, startSec: number, endSec: number): number {
  const start = Math.floor(startSec * SR);
  const end = Math.min(ch.length, Math.floor(endSec * SR));
  let re = 0;
  let im = 0;
  for (let i = start; i < end; i++) {
    const phase = (2 * Math.PI * freq * i) / SR;
    re += ch[i]! * Math.cos(phase);
    im -= ch[i]! * Math.sin(phase);
  }
  return (2 * Math.hypot(re, im)) / Math.max(1, end - start);
}

describe("plosive settings", () => {
  it("sanitizes and clamps", () => {
    expect(sanitizePlosive({ strength: 999, sensitivity: -5, cutoffHz: Number.NaN })).toEqual({
      strength: 100,
      sensitivity: 0,
      cutoffHz: 170,
    });
    expect(sanitizePlosive(DEFAULT_PLOSIVE)).toEqual(DEFAULT_PLOSIVE);
  });

  it("labels presets, custom and off", () => {
    expect(plosivePresetId(DEFAULT_PLOSIVE)).toBe("standard");
    expect(plosiveLabel(DEFAULT_PLOSIVE)).toBe("Pops removed · Standard");
    expect(plosiveLabel(PLOSIVE_PRESETS[2]!.settings)).toBe("Pops removed · Strong pops");
    const custom = { ...DEFAULT_PLOSIVE, strength: 55 };
    expect(plosivePresetId(custom)).toBe("custom");
    expect(plosiveLabel(custom)).toContain("170 Hz");
    const off = { ...DEFAULT_PLOSIVE, strength: 0 };
    expect(isPlosiveIdentity(off)).toBe(true);
    expect(plosiveLabel(off)).toBe("Pops removed · off");
    expect(plosiveFileName("podcast take.wav", DEFAULT_PLOSIVE, "mp3")).toBe(
      "podcast take-pops-removed-standard.mp3",
    );
    expect(plosiveSummary(DEFAULT_PLOSIVE)).toContain("Standard");
  });
});

describe("analyzePlosives", () => {
  it("finds the two short pop bursts with timestamps", () => {
    const analysis = analyzePlosives([poppy()], SR, DEFAULT_PLOSIVE);
    expect(analysis.events.length).toBe(2);
    expect(analysis.events[0]!.startSeconds).toBeGreaterThan(0.85);
    expect(analysis.events[0]!.startSeconds).toBeLessThan(1.1);
    expect(analysis.events[1]!.startSeconds).toBeGreaterThan(1.85);
    expect(analysis.events[1]!.startSeconds).toBeLessThan(2.1);
    expect(analysis.popFraction).toBeGreaterThan(0);
    expect(analysis.popFraction).toBeLessThan(0.3);
  });

  it("ignores sustained low energy (wind / deep voice, not a pop)", () => {
    const out = new Float32Array(SR * 3);
    for (let i = 0; i < out.length; i++) {
      const t = i / SR;
      out[i] = 0.2 * Math.sin(2 * Math.PI * 300 * t);
      if (t >= 1 && t < 2.2) out[i]! += 0.8 * Math.sin(2 * Math.PI * 60 * t);
    }
    expect(analyzePlosives([out], SR, DEFAULT_PLOSIVE).events).toHaveLength(0);
  });

  it("silence and empty input are safe", () => {
    expect(analyzePlosives([new Float32Array(SR)], SR, DEFAULT_PLOSIVE).events).toHaveLength(0);
    expect(analyzePlosives([], SR, DEFAULT_PLOSIVE).events).toHaveLength(0);
    expect(analyzePlosives([new Float32Array(10)], SR, DEFAULT_PLOSIVE).events).toHaveLength(0);
  });
});

describe("renderPlosiveRemoval", () => {
  it("strength 0 is an exact identity with silent residual", () => {
    const input = poppy();
    const result = renderPlosiveRemoval([input], SR, { ...DEFAULT_PLOSIVE, strength: 0 });
    expect(result.channels[0]).toEqual(input);
    expect(result.residual[0]!.every((v) => v === 0)).toBe(true);
  });

  it("attenuates the low band hard during pops", () => {
    const input = poppy();
    const before = goertzel(input, 60, 1.0, 1.12);
    const result = renderPlosiveRemoval([input], SR, PLOSIVE_PRESETS[2]!.settings);
    const after = goertzel(result.channels[0]!, 60, 1.0, 1.12);
    expect(after).toBeLessThan(before * 0.35);
    expect(result.lfAfterDb).toBeLessThan(result.analysis.lfLevelDb);
  });

  it("leaves non-pop audio essentially unchanged", () => {
    const input = poppy();
    const result = renderPlosiveRemoval([input], SR, DEFAULT_PLOSIVE);
    // Calm stretch between the pops: voice tone intact, tiny diff.
    const voiceBefore = goertzel(input, 300, 1.4, 1.8);
    const voiceAfter = goertzel(result.channels[0]!, 300, 1.4, 1.8);
    expect(Math.abs(voiceAfter - voiceBefore)).toBeLessThan(voiceBefore * 0.05);
    let maxDiff = 0;
    for (let i = Math.floor(1.4 * SR); i < Math.floor(1.8 * SR); i++) {
      maxDiff = Math.max(maxDiff, Math.abs(result.channels[0]![i]! - input[i]!));
    }
    expect(maxDiff).toBeLessThan(0.01);
  });

  it("residual is mostly the removed low thump", () => {
    const input = poppy();
    const result = renderPlosiveRemoval([input], SR, DEFAULT_PLOSIVE);
    const residualLow = goertzel(result.residual[0]!, 60, 1.0, 1.12);
    const residualVoice = goertzel(result.residual[0]!, 300, 1.0, 1.12);
    expect(residualLow).toBeGreaterThan(residualVoice * 1.5);
  });

  it("clean voice-band audio passes through near-identical", () => {
    const input = new Float32Array(SR * 2);
    for (let i = 0; i < input.length; i++) {
      input[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR);
    }
    const result = renderPlosiveRemoval([input], SR, DEFAULT_PLOSIVE);
    expect(result.analysis.events).toHaveLength(0);
    let maxDiff = 0;
    for (let i = 0; i < input.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(result.channels[0]![i]! - input[i]!));
    }
    expect(maxDiff).toBeLessThan(0.005);
  });
});

describe("plosive registration", () => {
  it("is findable in the tool finder and has a landing page", () => {
    expect(searchTools("plosive").map((t) => t.id)).toContain("plosive-remover");
    expect(searchTools("p pop").map((t) => t.id)).toContain("plosive-remover");
    expect(TOOL_PAGES["plosive-remover"]).toBeDefined();
  });
});
