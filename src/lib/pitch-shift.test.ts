import { describe, expect, it } from "vitest";
import {
  MAX_SEMITONES,
  MIN_SEMITONES,
  SEMITONE_PRESETS,
  clampSemitones,
  formatPitchFactor,
  formatSemitones,
  pitchFactor,
  pitchFileName,
  pitchLabel,
  pitchShiftChannel,
  renderPitchShift,
} from "./pitch-shift";

function sine(samples: number, freq = 440, rate = 44100, amp = 0.5): Float32Array {
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

/** Zero crossings per second — a rough pitch-rate probe. */
function crossingsPerSecond(ch: Float32Array, rate = 44100): number {
  let crossings = 0;
  for (let i = 1; i < ch.length; i++) {
    if ((ch[i - 1] ?? 0) < 0 !== (ch[i] ?? 0) < 0) crossings++;
  }
  return crossings / (ch.length / rate);
}

function peak(ch: Float32Array): number {
  let p = 0;
  for (const v of ch) p = Math.max(p, Math.abs(v));
  return p;
}

describe("pitch maths", () => {
  it("clamps to -12..+12 in half steps and sanitizes junk to 0", () => {
    expect(clampSemitones(20)).toBe(MAX_SEMITONES);
    expect(clampSemitones(-20)).toBe(MIN_SEMITONES);
    expect(clampSemitones(3)).toBe(3);
    expect(clampSemitones(2.5)).toBe(2.5);
    expect(clampSemitones(2.3)).toBe(2.5);
    expect(clampSemitones(Number.NaN)).toBe(0);
    expect(clampSemitones(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("presets sit inside the supported range and include 0", () => {
    for (const p of SEMITONE_PRESETS) {
      expect(p).toBeGreaterThanOrEqual(MIN_SEMITONES);
      expect(p).toBeLessThanOrEqual(MAX_SEMITONES);
    }
    expect(SEMITONE_PRESETS).toContain(0);
  });

  it("factor is 2^(n/12): octave doubles/halves, 0 is identity", () => {
    expect(pitchFactor(12)).toBe(2);
    expect(pitchFactor(-12)).toBe(0.5);
    expect(pitchFactor(0)).toBe(1);
    expect(pitchFactor(3)).toBeCloseTo(1.1892, 4);
    expect(pitchFactor(-5)).toBeCloseTo(0.7492, 4);
    // Junk clamps before the maths, never NaN.
    expect(pitchFactor(Number.NaN)).toBe(1);
    expect(pitchFactor(99)).toBe(2);
  });

  it("labels and filenames carry the signed shift", () => {
    expect(formatSemitones(3)).toBe("+3 st");
    expect(formatSemitones(-2.5)).toBe("-2.5 st");
    expect(formatSemitones(0)).toBe("0 st");
    expect(pitchLabel(3)).toBe("Pitch +3 st");
    expect(pitchLabel(-5)).toBe("Pitch -5 st");
    expect(formatPitchFactor(12)).toBe("×2.00");
    expect(formatPitchFactor(-12)).toBe("×0.50");
    expect(pitchFileName("take one.mp3", 3, "wav")).toBe("take one - pitch plus3 st.wav");
    expect(pitchFileName("take one.mp3", -2.5, "mp3")).toBe("take one - pitch minus2.5 st.mp3");
    expect(pitchFileName("", 0, "wav")).toBe("recording - pitch 0 st.wav");
  });
});

describe("pitch DSP", () => {
  it("0 semitones is an exact copy, not the same buffer", () => {
    const input = sine(44100);
    const out = pitchShiftChannel(input, 0);
    expect(out).not.toBe(input);
    expect(Array.from(out)).toEqual(Array.from(input));
  });

  it("duration is preserved exactly at the extremes and mid shifts", () => {
    const input = sine(44100 * 2);
    for (const st of [-12, -5, -2.5, 2, 5, 12]) {
      expect(pitchShiftChannel(input, st).length).toBe(input.length);
    }
  });

  it("pitch moves the right way: +12 roughly doubles the crossing rate", () => {
    const input = sine(44100 * 2);
    const base = crossingsPerSecond(input);
    const up = crossingsPerSecond(pitchShiftChannel(input, 12));
    const down = crossingsPerSecond(pitchShiftChannel(input, -12));
    // OLA repeats/skips frames, so allow slack around the true 2x/0.5x.
    expect(up / base).toBeGreaterThan(1.6);
    expect(up / base).toBeLessThan(2.4);
    expect(down / base).toBeGreaterThan(0.35);
    expect(down / base).toBeLessThan(0.7);
  });

  it("a small shift moves pitch a little, in the right direction", () => {
    const input = sine(44100 * 2);
    const base = crossingsPerSecond(input);
    const up = crossingsPerSecond(pitchShiftChannel(input, 5));
    const down = crossingsPerSecond(pitchShiftChannel(input, -5));
    expect(up).toBeGreaterThan(base);
    expect(down).toBeLessThan(base);
  });

  it("no NaN or clipping blowup at the extremes", () => {
    const input = sine(44100, 440, 44100, 0.9);
    for (const st of [-12, 12]) {
      const out = pitchShiftChannel(input, st);
      expect(out.every((v) => Number.isFinite(v))).toBe(true);
      expect(peak(out)).toBeLessThanOrEqual(1.05);
      expect(peak(out)).toBeGreaterThan(0.2);
    }
  });

  it("silence, empty and short inputs stay safe", () => {
    expect(pitchShiftChannel(new Float32Array(0), 5).length).toBe(0);
    const silence = pitchShiftChannel(new Float32Array(4410), -7);
    expect(silence.length).toBe(4410);
    expect(peak(silence)).toBe(0);
    const short = pitchShiftChannel(sine(100), 12);
    expect(short.length).toBe(100);
    expect(short.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("renderPitchShift keeps stereo channels aligned", () => {
    const left = sine(44100, 440);
    const right = sine(44100, 220);
    const [outL, outR] = renderPitchShift([left, right], 7);
    expect(outL?.length).toBe(44100);
    expect(outR?.length).toBe(44100);
    expect(crossingsPerSecond(outL ?? new Float32Array())).toBeGreaterThan(
      crossingsPerSecond(outR ?? new Float32Array()),
    );
  });
});
