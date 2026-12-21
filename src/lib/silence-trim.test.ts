import { describe, expect, it } from "vitest";
import {
  JOIN_CROSSFADE_SECONDS,
  planSilenceTrim,
  renderSilenceTrim,
  sanitizeSilenceSettings,
  silencePresetSettings,
  silenceTrimmedFileName,
  silenceTrimmedLabel,
  windowLevelsDb,
  type SilenceSettings,
} from "./silence-trim";

const SR = 1000; // 1 sample = 1ms, keeps maths readable

/** Build mono audio from [seconds, amplitude] parts (constant tone-ish). */
function build(parts: Array<[number, number]>): Float32Array[] {
  const total = parts.reduce((a, [s]) => a + Math.round(s * SR), 0);
  const ch = new Float32Array(total);
  let pos = 0;
  for (const [seconds, amp] of parts) {
    const n = Math.round(seconds * SR);
    // Alternate sign so it behaves like audio, RMS = amp.
    for (let i = 0; i < n; i++) ch[pos + i] = i % 2 ? -amp : amp;
    pos += n;
  }
  return [ch];
}

const standard = silencePresetSettings("standard"); // -45dB, min 0.7, keep 0.25

describe("silence presets", () => {
  it("match the advertised gap rules", () => {
    expect(silencePresetSettings("gentle")).toMatchObject({ minSilence: 1.2, keepGap: 0.4 });
    expect(standard).toMatchObject({ minSilence: 0.7, keepGap: 0.25 });
    expect(silencePresetSettings("tight")).toMatchObject({ minSilence: 0.4, keepGap: 0.12 });
  });

  it("sanitizes junk settings into range", () => {
    const s = sanitizeSilenceSettings({
      preset: "custom",
      thresholdDb: Number.NaN,
      minSilence: 99,
      keepGap: -1,
    } satisfies SilenceSettings);
    expect(s.thresholdDb).toBe(-45);
    expect(s.minSilence).toBe(5);
    expect(s.keepGap).toBe(0.02);
  });
});

describe("gap detection", () => {
  it("finds an interior gap and keeps half the kept-gap as padding each side", () => {
    // 1s speech, 2s silence, 1s speech.
    const plan = planSilenceTrim(
      build([
        [1, 0.5],
        [2, 0],
        [1, 0.5],
      ]),
      SR,
      standard,
    );
    expect(plan.allSilent).toBe(false);
    expect(plan.gaps).toHaveLength(1);
    const gap = plan.gaps[0]!;
    expect(gap.edge).toBe("interior");
    expect(gap.start).toBeCloseTo(1, 2);
    expect(gap.end).toBeCloseTo(3, 2);
    // Padding 0.125s each side of the 0.25s kept gap.
    expect(gap.removeStart).toBeCloseTo(1.125, 2);
    expect(gap.removeEnd).toBeCloseTo(2.875, 2);
    expect(gap.saved).toBeCloseTo(1.75, 2);
    expect(plan.totalSaved).toBeCloseTo(1.75 + JOIN_CROSSFADE_SECONDS, 3);
    expect(plan.trimmedSeconds).toBeCloseTo(4 - plan.totalSaved, 3);
  });

  it("ignores gaps shorter than the minimum", () => {
    const plan = planSilenceTrim(
      build([
        [1, 0.5],
        [0.5, 0],
        [1, 0.5],
      ]),
      SR,
      standard,
    );
    expect(plan.gaps).toHaveLength(0);
    expect(plan.totalSaved).toBe(0);
    // Tight preset (min 0.4s) does catch the same gap.
    const tight = planSilenceTrim(
      build([
        [1, 0.5],
        [0.5, 0],
        [1, 0.5],
      ]),
      SR,
      silencePresetSettings("tight"),
    );
    expect(tight.gaps).toHaveLength(1);
  });

  it("trims leading and trailing silence down to the padding", () => {
    const plan = planSilenceTrim(
      build([
        [2, 0],
        [1, 0.5],
        [2, 0],
      ]),
      SR,
      standard,
    );
    expect(plan.gaps.map((g) => g.edge)).toEqual(["leading", "trailing"]);
    expect(plan.gaps[0]!.removeStart).toBe(0);
    expect(plan.gaps[0]!.removeEnd).toBeCloseTo(1.875, 2);
    expect(plan.gaps[1]!.removeStart).toBeCloseTo(3.125, 2);
    expect(plan.gaps[1]!.removeEnd).toBeCloseTo(5, 2);
    expect(plan.trimmedSeconds).toBeCloseTo(1.25, 2);
  });

  it("respects the threshold: quiet-but-audible audio is not silence at -50", () => {
    // Amplitude 0.01 = -40 dBFS RMS: silent at tight (-40 is not < -40,
    // so use -35 custom), speech at gentle (-50).
    const audio = build([
      [1, 0.5],
      [2, 0.01],
      [1, 0.5],
    ]);
    expect(planSilenceTrim(audio, SR, silencePresetSettings("gentle")).gaps).toHaveLength(0);
    const custom: SilenceSettings = {
      preset: "custom",
      thresholdDb: -35,
      minSilence: 0.7,
      keepGap: 0.25,
    };
    expect(planSilenceTrim(audio, SR, custom).gaps).toHaveLength(1);
  });

  it("all-silence is flagged and identity, never trimmed to nothing", () => {
    const audio = build([[3, 0]]);
    const plan = planSilenceTrim(audio, SR, standard);
    expect(plan.allSilent).toBe(true);
    expect(plan.gaps).toHaveLength(0);
    const out = renderSilenceTrim(audio, SR, plan);
    expect(out[0]!.length).toBe(audio[0]!.length);
  });

  it("no-silence is identity", () => {
    const audio = build([[2, 0.5]]);
    const plan = planSilenceTrim(audio, SR, standard);
    expect(plan.gaps).toHaveLength(0);
    const out = renderSilenceTrim(audio, SR, plan);
    expect(out[0]!.length).toBe(2000);
    expect(Array.from(out[0]!.slice(0, 4))).toEqual(Array.from(audio[0]!.slice(0, 4)));
  });

  it("window levels measure RMS in dBFS", () => {
    const levels = windowLevelsDb(
      build([
        [0.1, 0.5],
        [0.1, 0],
      ]),
      SR,
    );
    expect(levels[0]).toBeCloseTo(-6.02, 1);
    expect(levels[levels.length - 1]!).toBe(-Infinity);
  });
});

describe("rendering", () => {
  it("shortens by the saved amount plus one crossfade per interior join", () => {
    const audio = build([
      [1, 0.5],
      [2, 0],
      [1, 0.5],
      [2, 0],
      [1, 0.5],
    ]);
    const plan = planSilenceTrim(audio, SR, standard);
    expect(plan.gaps).toHaveLength(2);
    const out = renderSilenceTrim(audio, SR, plan);
    const expectedSamples = Math.round(plan.trimmedSeconds * SR);
    expect(Math.abs(out[0]!.length - expectedSamples)).toBeLessThanOrEqual(2);
    // Speech survives at both ends.
    expect(Math.abs(out[0]![10]!)).toBeCloseTo(0.5, 5);
    expect(Math.abs(out[0]![out[0]!.length - 10]!)).toBeCloseTo(0.5, 5);
  });

  it("crossfade joins are click-free: no sample jumps at the join", () => {
    // DC-ish opposite levels either side of the gap would click hard
    // without a fade; with equal-power crossfade the step stays small.
    const ch = new Float32Array(4000);
    ch.fill(0.8, 0, 1000);
    ch.fill(-0.8, 3000, 4000);
    // Hand-built plan removing right up to the speech both sides, so the
    // crossfade itself (not the silent padding) has to smooth the join.
    const plan = {
      gaps: [
        {
          start: 1,
          end: 3,
          seconds: 2,
          removeStart: 1,
          removeEnd: 3,
          saved: 2,
          edge: "interior" as const,
        },
      ],
      originalSeconds: 4,
      trimmedSeconds: 2 - JOIN_CROSSFADE_SECONDS,
      totalSaved: 2 + JOIN_CROSSFADE_SECONDS,
      allSilent: false,
    };
    const out = renderSilenceTrim([ch], SR, plan)[0]!;
    let maxStep = 0;
    for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i]! - out[i - 1]!));
    expect(maxStep).toBeLessThan(0.5);
  });

  it("keeps stereo channels aligned", () => {
    const mono = build([
      [1, 0.5],
      [2, 0],
      [1, 0.5],
    ]);
    const quieter = mono[0]!.map((v) => v / 2);
    const plan = planSilenceTrim([mono[0]!, quieter], SR, standard);
    const out = renderSilenceTrim([mono[0]!, quieter], SR, plan);
    expect(out[0]?.length).toBe(out[1]?.length);
    expect(Math.abs(out[1]?.[10] ?? 0)).toBeCloseTo(0.25, 5);
  });
});

describe("labels", () => {
  it("names the saved clip and file honestly", () => {
    expect(silenceTrimmedLabel("Standard")).toBe("Silence-trimmed · Standard");
    expect(silenceTrimmedFileName("my take.wav", "Tight", "mp3")).toBe(
      "my take - silence-trimmed tight.mp3",
    );
    expect(silenceTrimmedFileName("", "Gentle", "wav")).toBe(
      "recording - silence-trimmed gentle.wav",
    );
  });
});
