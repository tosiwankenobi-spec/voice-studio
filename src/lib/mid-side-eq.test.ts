import { describe, expect, it } from "vitest";
import {
  decodeMidSide,
  encodeMidSide,
  isFlatMidSide,
  matchingMsPreset,
  midSideLabel,
  midSideLevels,
  MS_PRESETS,
  renderMidSideEq,
  sanitizeMidSide,
} from "./mid-side-eq";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 44100;

function tone(amp: number, freq: number, seconds = 1, phase = 0): Float32Array {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR + phase);
  return out;
}

const rms = (ch: Float32Array) => {
  let sum = 0;
  for (const v of ch) sum += v * v;
  return Math.sqrt(sum / Math.max(1, ch.length));
};

/** RMS over the second half, past biquad settle-in. */
const tailRms = (ch: Float32Array) => rms(ch.subarray(Math.floor(ch.length / 2)));

const flat = { mid: [0, 0, 0], side: [0, 0, 0] };

describe("Mid/side EQ", () => {
  it("flat is an exact identity copy", () => {
    const left = tone(0.4, 440);
    const right = tone(0.3, 660);
    const out = renderMidSideEq([left, right], SR, flat);
    expect(out[0]).toEqual(left);
    expect(out[1]).toEqual(right);
    expect(out[0]).not.toBe(left);
    expect(isFlatMidSide(flat)).toBe(true);
  });

  it("encode/decode round-trips exactly", () => {
    const left = tone(0.4, 440);
    const right = tone(0.25, 880, 1, 0.7);
    const { mid, side } = encodeMidSide(left, right);
    const back = decodeMidSide(mid, side);
    for (let i = 0; i < left.length; i += 997) {
      expect(back.left[i]).toBeCloseTo(left[i]!, 6);
      expect(back.right[i]).toBeCloseTo(right[i]!, 6);
    }
  });

  it("centre-only signal is unaffected by side EQ", () => {
    const centre = tone(0.4, 440);
    const out = renderMidSideEq([centre, new Float32Array(centre)], SR, {
      mid: [0, 0, 0],
      side: [12, -12, 12],
    });
    // Side is identically zero, so only the limiter sees the signal,
    // and 0.4 amplitude is below its ceiling: output = input.
    expect(tailRms(out[0]!)).toBeCloseTo(tailRms(centre), 4);
    expect(tailRms(out[1]!)).toBeCloseTo(tailRms(centre), 4);
    const levels = midSideLevels([centre, new Float32Array(centre)]);
    expect(levels!.sideRelDb).toBeLessThan(-60);
  });

  it("side-only signal is unaffected by mid EQ", () => {
    const left = tone(0.4, 440);
    const right = tone(0.4, 440, 1, Math.PI); // inverted: pure side
    const out = renderMidSideEq([left, right], SR, {
      mid: [12, -12, 12],
      side: [0, 0, 0],
    });
    expect(tailRms(out[0]!)).toBeCloseTo(tailRms(left), 3);
    expect(tailRms(out[1]!)).toBeCloseTo(tailRms(right), 3);
  });

  it("mono-safe bass preset reduces side lows, centre lows stay", () => {
    // Centre bass + wide (inverted) bass at the same frequency.
    const centreBass = tone(0.25, 60);
    const wideBass = tone(0.25, 60);
    const left = centreBass.map((v, i) => v + wideBass[i]!);
    const right = centreBass.map((v, i) => v - wideBass[i]!);
    const preset = MS_PRESETS.find((p) => p.id === "mono-safe-bass")!;
    const out = renderMidSideEq([left, right], SR, preset.settings);
    const before = encodeMidSide(left, right);
    const after = encodeMidSide(out[0]!, out[1]!);
    // Side lows cut hard (shelf -12 dB at 150 Hz, 60 Hz well inside).
    expect(tailRms(after.side)).toBeLessThan(tailRms(before.side) * 0.4);
    // Centre bass essentially untouched.
    expect(tailRms(after.mid)).toBeCloseTo(tailRms(before.mid), 2);
    expect(midSideLabel(preset.settings)).toBe("Mid/side EQ · Mono-safe bass");
    expect(matchingMsPreset(preset.settings)?.id).toBe("mono-safe-bass");
  });

  it("solo mid and solo side isolate the components", () => {
    const centre = tone(0.3, 440);
    const wide = tone(0.2, 1320);
    const left = centre.map((v, i) => v + wide[i]!);
    const right = centre.map((v, i) => v - wide[i]!);
    const midSolo = renderMidSideEq([left, right], SR, flat, "mid");
    expect(tailRms(midSolo[0]!)).toBeCloseTo(tailRms(centre), 3);
    expect(midSolo[0]).toEqual(midSolo[1]);
    const sideSolo = renderMidSideEq([left, right], SR, flat, "side");
    expect(tailRms(sideSolo[0]!)).toBeCloseTo(tailRms(wide), 3);
    // Side solo is anti-phase between channels.
    expect(sideSolo[0]![1000]).toBeCloseTo(-sideSolo[1]![1000]!, 6);
  });

  it("mono input is an exact copy and levels are not applicable", () => {
    const mono = tone(0.4, 440);
    const out = renderMidSideEq([mono], SR, { mid: [6, 6, 6], side: [6, 6, 6] });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(mono);
    expect(midSideLevels([mono])).toBeNull();
    // Sanitizing clamps junk and out-of-range gains.
    expect(sanitizeMidSide({ mid: [99, Number.NaN, 1.3], side: [-99] })).toEqual({
      mid: [12, 0, 1.5],
      side: [-12, 0, 0],
    });
  });

  it("is registered in the tool finder with a landing page", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "mid-side-eq");
    expect(tool).toBeDefined();
    expect(tool!.slug).toBe("mid-side-eq");
    expect(TOOL_PAGES["mid-side-eq"]).toBeDefined();
  });
});
