import { describe, expect, it } from "vitest";
import {
  DEFAULT_LEVELLER,
  LEVELLER_PRESETS,
  levellerCurve,
  levellerCurvePoints,
  levellerFileName,
  levellerLabel,
  levellerPresetId,
  levellerSlewDbPerSecond,
  levellerSummary,
  measureLeveller,
  renderLeveller,
  sanitizeLeveller,
  type LevellerSettings,
} from "@/lib/voice-leveller";

const SR = 22050;

/** Concatenated sine segments: [seconds, amplitude] pairs at 440 Hz. */
function segments(parts: [number, number][]): Float32Array[] {
  const total = parts.reduce((sum, [sec]) => sum + Math.round(SR * sec), 0);
  const ch = new Float32Array(total);
  let at = 0;
  for (const [sec, amp] of parts) {
    const n = Math.round(SR * sec);
    for (let i = 0; i < n; i++) {
      ch[at + i] = amp * Math.sin((2 * Math.PI * 440 * (at + i)) / SR);
    }
    at += n;
  }
  return [ch];
}

function segmentRmsDb(channels: Float32Array[], startSec: number, endSec: number): number {
  const ch = channels[0]!;
  const start = Math.round(SR * startSec);
  const end = Math.min(ch.length, Math.round(SR * endSec));
  let sum = 0;
  for (let i = start; i < end; i++) sum += ch[i]! * ch[i]!;
  const rms = Math.sqrt(sum / Math.max(1, end - start));
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

const settings = (p: Partial<LevellerSettings> = {}): LevellerSettings => ({
  ...DEFAULT_LEVELLER,
  ...p,
});

describe("voice leveller settings", () => {
  it("sanitizes and clamps junk", () => {
    const s = sanitizeLeveller({
      targetLufs: -999,
      rangeDb: 999,
      speed: Number.NaN,
    });
    expect(s.targetLufs).toBe(-30);
    expect(s.rangeDb).toBe(12);
    expect(s.speed).toBe(DEFAULT_LEVELLER.speed);
    expect(sanitizeLeveller(null)).toEqual(DEFAULT_LEVELLER);
    expect(sanitizeLeveller({ targetLufs: 0, rangeDb: -3, speed: 500 })).toEqual({
      targetLufs: -8,
      rangeDb: 0,
      speed: 100,
    });
  });

  it("presets round-trip and labels name them", () => {
    for (const p of LEVELLER_PRESETS) {
      expect(levellerPresetId(p.settings)).toBe(p.id);
      expect(levellerLabel(p.settings)).toBe(`Levelled · ${p.label}`);
    }
    expect(levellerLabel(settings({ rangeDb: 0 }))).toBe("Levelled · unchanged");
    expect(levellerLabel(settings({ speed: 51 }))).toBe("Levelled · custom");
    expect(levellerFileName("My Interview.WAV", LEVELLER_PRESETS[1]!.settings, "mp3")).toBe(
      "my-interview-levelled-interview.mp3",
    );
    expect(levellerSummary(DEFAULT_LEVELLER)).toContain("not compression");
  });

  it("slew rises with speed", () => {
    expect(levellerSlewDbPerSecond(0)).toBeCloseTo(0.5);
    expect(levellerSlewDbPerSecond(100)).toBeCloseTo(6);
    expect(levellerSlewDbPerSecond(50)).toBeGreaterThan(levellerSlewDbPerSecond(10));
  });
});

describe("voice leveller DSP", () => {
  it("quiet and loud segments converge toward the target", () => {
    // 6 s quiet voice, then 6 s loud voice (~14 dB apart).
    const input = segments([
      [6, 0.04],
      [6, 0.2],
    ]);
    const beforeGap = segmentRmsDb(input, 9, 11.5) - segmentRmsDb(input, 3, 5.5);
    expect(beforeGap).toBeGreaterThan(12);

    const result = renderLeveller(input, SR, settings({ rangeDb: 12, speed: 80 }));
    expect(result.identity).toBe(false);
    const afterGap = segmentRmsDb(result.channels, 9, 11.5) - segmentRmsDb(result.channels, 3, 5.5);
    // The 14 dB gap collapses to a few dB, and the quiet half rose.
    expect(afterGap).toBeLessThan(6);
    expect(segmentRmsDb(result.channels, 3, 5.5)).toBeGreaterThan(segmentRmsDb(input, 3, 5.5) + 6);
    expect(result.curve.maxUpDb).toBeGreaterThan(6);
    expect(result.lraAfter).not.toBeNull();
    expect(result.lraBefore).not.toBeNull();
    expect(result.lraAfter!).toBeLessThan(result.lraBefore!);
  });

  it("silence and room tone are frozen, not ridden up", () => {
    // Loud speech, 3 s of near-silence, loud speech again.
    const input = segments([
      [4, 0.2],
      [3, 0.0004],
      [4, 0.2],
    ]);
    const measurement = measureLeveller(input, SR);
    const curve = levellerCurve(measurement, settings({ rangeDb: 12, speed: 80 }));
    // Middle of the pause (5.5 s = hop 55) is frozen…
    expect(curve.frozen[55]).toBe(true);
    expect(curve.frozenFraction).toBeGreaterThan(0.1);
    // …and its gain stays near the speech either side, nowhere near
    // the +12 dB the noise floor would ask for on its own.
    expect(Math.abs(curve.gainDb[55]!)).toBeLessThan(4);
    const result = renderLeveller(input, SR, settings({ rangeDb: 12, speed: 80 }));
    expect(segmentRmsDb(result.channels, 5, 6)).toBeLessThan(segmentRmsDb(input, 5, 6) + 4);
  });

  it("leading silence holds 0 dB gain", () => {
    const input = segments([
      [3, 0],
      [5, 0.02],
    ]);
    const curve = levellerCurve(measureLeveller(input, SR), settings({ rangeDb: 12 }));
    expect(curve.frozen[0]).toBe(true);
    expect(Math.abs(curve.gainDb[0]!)).toBeLessThan(1);
  });

  it("gain never exceeds the range clamp", () => {
    const input = segments([[8, 0.02]]);
    const curve = levellerCurve(
      measureLeveller(input, SR),
      settings({ targetLufs: -8, rangeDb: 6, speed: 100 }),
    );
    expect(curve.maxUpDb).toBeLessThanOrEqual(6);
    expect(curve.maxUpDb).toBeGreaterThan(3);
    for (const g of curve.gainDb) expect(Math.abs(g)).toBeLessThanOrEqual(6);
  });

  it("range 0 is an exact identity copy", () => {
    const input = segments([
      [2, 0.02],
      [2, 0.2],
    ]);
    const result = renderLeveller(input, SR, settings({ rangeDb: 0 }));
    expect(result.identity).toBe(true);
    expect(result.channels[0]).toEqual(input[0]);
    expect(result.channels[0]).not.toBe(input[0]);
  });

  it("silence stays silence and finite", () => {
    const input = segments([[3, 0]]);
    const result = renderLeveller(input, SR, DEFAULT_LEVELLER);
    expect(result.identity).toBe(true);
    for (const v of result.channels[0]!) expect(Math.abs(v)).toBe(0);
    expect(result.curve.frozenFraction).toBe(1);
  });

  it("curve points downsample and keep the ends", () => {
    const input = segments([[30, 0.05]]);
    const measurement = measureLeveller(input, SR);
    const curve = levellerCurve(measurement, DEFAULT_LEVELLER);
    const points = levellerCurvePoints(measurement, curve, 100);
    expect(points.length).toBeLessThanOrEqual(101);
    expect(points[0]!.time).toBe(0);
    expect(points[points.length - 1]!.time).toBeCloseTo(29.9, 1);
  });

  it("summary reports measured stats", () => {
    const input = segments([
      [4, 0.02],
      [4, 0.2],
    ]);
    const result = renderLeveller(input, SR, DEFAULT_LEVELLER);
    const summary = levellerSummary(DEFAULT_LEVELLER, result);
    expect(summary).toContain("LUFS");
    expect(summary).toContain("frozen as pause/noise");
  });
});
