import { describe, expect, it } from "vitest";
import {
  LOUDNESS_TARGETS,
  analyzeLoudnessTimeline,
  estimateTruePeak,
  loudnessCsv,
  loudnessFileName,
  loudnessRange,
  loudnessSummary,
  targetVerdict,
} from "./loudness-timeline";

const SR = 48000;
const tone = (seconds: number, freq: number, amp: number, phase = 0) => {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++)
    out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR + phase);
  return out;
};

describe("loudness timeline", () => {
  it("steady tone: short-term stable and near integrated", () => {
    const t = analyzeLoudnessTimeline([tone(6, 1000, 0.5), tone(6, 1000, 0.5)], SR)!;
    const sts = t.points.map((p) => p.shortTerm).filter(Number.isFinite);
    expect(sts.length).toBeGreaterThan(10);
    expect(Math.max(...sts) - Math.min(...sts)).toBeLessThan(0.5);
    expect(Math.abs(t.shortTermMax - t.integrated)).toBeLessThan(1);
    // Full-scale-ish 1 kHz stereo sine at 0.5 amplitude ≈ -9 LUFS.
    expect(t.integrated).toBeGreaterThan(-12);
    expect(t.integrated).toBeLessThan(-6);
    expect(t.lra).not.toBeNull();
    expect(t.lra!).toBeLessThan(1);
  });

  it("loud then quiet sections show in short-term and widen LRA", () => {
    const loud = tone(5, 1000, 0.8);
    const quiet = tone(5, 1000, 0.02);
    const joined = new Float32Array(loud.length + quiet.length);
    joined.set(loud);
    joined.set(quiet, loud.length);
    const mixed = analyzeLoudnessTimeline([joined, joined.slice()], SR)!;
    const steady = analyzeLoudnessTimeline([tone(10, 1000, 0.8), tone(10, 1000, 0.8)], SR)!;
    const early = mixed.points.find((p) => p.time > 2 && p.time < 3)!;
    const late = mixed.points[mixed.points.length - 1]!;
    expect(early.shortTerm - late.shortTerm).toBeGreaterThan(15);
    expect(mixed.lra!).toBeGreaterThan(steady.lra! + 5);
  });

  it("true peak estimate catches intersample overshoot", () => {
    // Sine at fs/4, phase 45°: samples sit at ±0.707, true peak is 1.
    const ch = tone(0.1, SR / 4, 1, Math.PI / 4);
    const samplePeak = Math.max(...Array.from(ch, Math.abs));
    expect(samplePeak).toBeCloseTo(Math.SQRT1_2, 2);
    const tp = estimateTruePeak([ch]);
    expect(tp).toBeGreaterThan(samplePeak + 0.15);
    expect(tp).toBeLessThanOrEqual(1.05);
    const t = analyzeLoudnessTimeline([ch], SR)!;
    expect(t.truePeakDb).toBeGreaterThan(t.samplePeakDb + 1.5);
  });

  it("true peak is never below sample peak and silence is safe", () => {
    expect(estimateTruePeak([new Float32Array(1000)])).toBe(0);
    const t = analyzeLoudnessTimeline([new Float32Array(SR)], SR)!;
    expect(t.integrated).toBe(-Infinity);
    expect(t.lra).toBeNull();
    expect(t.crestDb).toBeNull();
    expect(targetVerdict(t, LOUDNESS_TARGETS[0]!).status).toBe("silent");
    expect(analyzeLoudnessTimeline([], SR)).toBeNull();
    expect(analyzeLoudnessTimeline([new Float32Array(0)], SR)).toBeNull();
  });

  it("LRA ordering: wider spread, larger range; gates drop silence", () => {
    const narrow = loudnessRange([-16, -15.5, -16.5, -16, -15.8], -16)!;
    const wide = loudnessRange([-30, -25, -16, -10, -8, -20], -16)!;
    expect(wide).toBeGreaterThan(narrow + 5);
    expect(loudnessRange([-80, -90], -Infinity)).toBeNull();
    expect(loudnessRange([], -16)).toBeNull();
  });

  it("verdicts: pass near target, quiet, loud, peak over ceiling", () => {
    const base = analyzeLoudnessTimeline([tone(4, 1000, 0.25), tone(4, 1000, 0.25)], SR)!;
    const podcast = LOUDNESS_TARGETS.find((x) => x.id === "podcast")!;
    const onTarget = { ...base, integrated: -16.4, truePeakDb: -2 };
    expect(targetVerdict(onTarget, podcast).status).toBe("pass");
    expect(targetVerdict({ ...onTarget, integrated: -24 }, podcast).status).toBe("quiet");
    expect(targetVerdict({ ...onTarget, integrated: -9 }, podcast).status).toBe("loud");
    expect(targetVerdict({ ...onTarget, truePeakDb: -0.2 }, podcast).status).toBe("peak");
    expect(targetVerdict(onTarget, podcast).message).toContain("-16");
  });

  it("CSV format and filenames", () => {
    const t = analyzeLoudnessTimeline([tone(4, 1000, 0.5)], SR)!;
    const csv = loudnessCsv(t);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("time_s,momentary_lufs,short_term_lufs");
    expect(lines.length).toBe(t.points.length + 1);
    expect(lines[1]).toMatch(/^\d+\.\d{2},-?\d+\.\d{2},-?\d+\.\d{2}$/);
    expect(loudnessFileName("My Episode.mp3", "csv")).toBe("My Episode-loudness.csv");
    expect(loudnessFileName("", "png")).toBe("recording-loudness.png");
    expect(loudnessSummary(t)).toContain("Integrated");
    expect(loudnessSummary(t)).toContain("true peak");
  });

  it("short clip under the short-term window still measures", () => {
    const t = analyzeLoudnessTimeline([tone(0.5, 1000, 0.5)], SR)!;
    expect(t.points.length).toBe(1);
    expect(Number.isFinite(t.points[0]!.shortTerm)).toBe(true);
    expect(Number.isFinite(t.integrated)).toBe(true);
  });
});
