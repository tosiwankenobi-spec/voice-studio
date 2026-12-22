import { describe, expect, it } from "vitest";
import {
  DEFAULT_JOIN_SETTINGS,
  clipSeconds,
  crossfadeOverlap,
  effectiveJoins,
  joinedFileName,
  joinedLabel,
  joinedSeconds,
  joinSummary,
  loudnessGainDb,
  moveClip,
  renderJoined,
  resampleChannel,
  sanitizeJoinPoint,
  sanitizeJoinSettings,
  type JoinClip,
} from "./audio-joiner";

const SR = 8000;
const tone = (seconds: number, amp = 0.5, freq = 440, rate = SR, channels = 1): JoinClip => ({
  name: `tone-${seconds}`,
  sampleRate: rate,
  channels: Array.from({ length: channels }, () => {
    const data = new Float32Array(Math.round(seconds * rate));
    for (let i = 0; i < data.length; i++) data[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
    return data;
  }),
});
const dc = (seconds: number, value: number, rate = SR): JoinClip => ({
  name: `dc-${value}`,
  sampleRate: rate,
  channels: [new Float32Array(Math.round(seconds * rate)).fill(value)],
});
const peak = (channels: Float32Array[]) =>
  Math.max(...channels.map((ch) => Math.max(...Array.from(ch, Math.abs))));

describe("audio joiner sanitize", () => {
  it("clamps gap/crossfade seconds and junk", () => {
    expect(sanitizeJoinPoint({ mode: "gap", seconds: 99 }).seconds).toBe(10);
    expect(sanitizeJoinPoint({ mode: "crossfade", seconds: 99 }).seconds).toBe(5);
    expect(sanitizeJoinPoint({ mode: "gap", seconds: -3 }).seconds).toBe(0);
    expect(sanitizeJoinPoint(null)).toEqual(DEFAULT_JOIN_SETTINGS.defaultJoin);
    expect(sanitizeJoinPoint({ seconds: Number.NaN }).seconds).toBe(0.5);
  });
  it("clamps target LUFS and defaults match off", () => {
    expect(sanitizeJoinSettings({ targetLufs: 0 }).targetLufs).toBe(-8);
    expect(sanitizeJoinSettings({ targetLufs: -99 }).targetLufs).toBe(-30);
    expect(sanitizeJoinSettings(null).loudnessMatch).toBe(false);
  });
  it("effective joins use overrides over the global default", () => {
    const joins = effectiveJoins(3, DEFAULT_JOIN_SETTINGS, [
      { mode: "crossfade", seconds: 1 },
      null,
    ]);
    expect(joins).toEqual([
      { mode: "crossfade", seconds: 1 },
      { mode: "gap", seconds: 0.5 },
    ]);
    expect(effectiveJoins(1, DEFAULT_JOIN_SETTINGS)).toEqual([]);
  });
});

describe("audio joiner duration maths", () => {
  it("gap adds, crossfade subtracts overlap", () => {
    const clips = [tone(2), tone(3), tone(1)];
    expect(
      joinedSeconds(clips, [
        { mode: "gap", seconds: 0.5 },
        { mode: "gap", seconds: 1 },
      ]),
    ).toBeCloseTo(7.5, 6);
    expect(
      joinedSeconds(clips, [
        { mode: "crossfade", seconds: 1 },
        { mode: "crossfade", seconds: 0.5 },
      ]),
    ).toBeCloseTo(4.5, 6);
  });
  it("crossfade overlap caps at the shorter neighbour", () => {
    expect(crossfadeOverlap({ mode: "crossfade", seconds: 5 }, 2, 3)).toBe(2);
    expect(crossfadeOverlap({ mode: "gap", seconds: 5 }, 2, 3)).toBe(0);
    const clips = [tone(1), tone(1)];
    expect(joinedSeconds(clips, [{ mode: "crossfade", seconds: 5 }])).toBeCloseTo(1, 6);
  });
  it("reorder moves items and ignores junk moves", () => {
    expect(moveClip(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveClip(["a", "b"], 0, 5)).toEqual(["a", "b"]);
    expect(moveClip(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});

describe("audio joiner render", () => {
  it("single untouched clip is an exact identity copy", () => {
    const clip = tone(1);
    const out = renderJoined([clip], [], DEFAULT_JOIN_SETTINGS);
    expect(out.seconds).toBeCloseTo(1, 6);
    expect(Array.from(out.channels[0]!)).toEqual(Array.from(clip.channels[0]!));
    expect(out.channels[0]).not.toBe(clip.channels[0]);
  });
  it("gap render inserts exact silence between clips", () => {
    const out = renderJoined(
      [dc(1, 0.4), dc(1, -0.4)],
      [{ mode: "gap", seconds: 0.5 }],
      DEFAULT_JOIN_SETTINGS,
    );
    expect(out.seconds).toBeCloseTo(2.5, 6);
    const ch = out.channels[0]!;
    expect(ch[Math.round(0.5 * SR)]).toBeCloseTo(0.4, 3);
    expect(ch[Math.round(1.25 * SR)]).toBe(0);
    expect(ch[Math.round(2.25 * SR)]).toBeCloseTo(-0.4, 3);
  });
  it("crossfade blends equal-power at the midpoint", () => {
    const out = renderJoined(
      [dc(2, 0.6), dc(2, 0.6)],
      [{ mode: "crossfade", seconds: 1 }],
      DEFAULT_JOIN_SETTINGS,
    );
    expect(out.seconds).toBeCloseTo(3, 6);
    const ch = out.channels[0]!;
    // Midpoint of the overlap (1.5s in): cos+sin at 45° each ≈ 0.6·√2,
    // then the limiter ceiling -1 dB ≈ 0.891 caps it.
    expect(ch[Math.round(1.5 * SR)]!).toBeGreaterThan(0.6);
    expect(peak(out.channels)).toBeLessThanOrEqual(0.892);
    expect(ch.every(Number.isFinite)).toBe(true);
  });
  it("mixed rates/channels unify to highest rate, stereo", () => {
    const mono = tone(1, 0.3, 440, 8000, 1);
    const stereo = tone(1, 0.3, 440, 16000, 2);
    const out = renderJoined([mono, stereo], [{ mode: "gap", seconds: 0 }], DEFAULT_JOIN_SETTINGS);
    expect(out.sampleRate).toBe(16000);
    expect(out.channels).toHaveLength(2);
    expect(out.seconds).toBeCloseTo(2, 3);
    // Mono duplicated into both channels in the first half.
    expect(out.channels[0]![100]).toBeCloseTo(out.channels[1]![100]!, 6);
  });
  it("resample preserves duration and rough level", () => {
    const src = tone(1, 0.5).channels[0]!;
    const up = resampleChannel(src, 8000, 16000);
    expect(up.length).toBe(16000);
    expect(Math.max(...Array.from(up, Math.abs))).toBeGreaterThan(0.45);
    expect(resampleChannel(src, 8000, 8000)).not.toBe(src);
  });
  it("hot joined signal stays under the -1 dB ceiling, no NaN", () => {
    const out = renderJoined(
      [dc(1, 1), dc(1, 1)],
      [{ mode: "crossfade", seconds: 0.5 }],
      DEFAULT_JOIN_SETTINGS,
    );
    expect(peak(out.channels)).toBeLessThanOrEqual(0.892);
    expect(out.channels[0]!.every(Number.isFinite)).toBe(true);
  });
  it("empty input is safe", () => {
    const out = renderJoined([], [], DEFAULT_JOIN_SETTINGS);
    expect(out.seconds).toBe(0);
  });
});

describe("audio joiner loudness match", () => {
  it("gain maths clamps and leaves silence alone", () => {
    expect(loudnessGainDb(-26, -16)).toBe(10);
    expect(loudnessGainDb(-60, -16)).toBe(24);
    expect(loudnessGainDb(-Infinity, -16)).toBe(0);
  });
  it("quiet clip is gained toward the loud one", () => {
    const loud = tone(2, 0.5);
    const quiet = tone(2, 0.05);
    const out = renderJoined([loud, quiet], [{ mode: "gap", seconds: 0 }], {
      ...DEFAULT_JOIN_SETTINGS,
      loudnessMatch: true,
      targetLufs: -16,
    });
    expect(out.gainsDb[1]!).toBeGreaterThan(out.gainsDb[0]! + 10);
    const ch = out.channels[0]!;
    const secondHalfPeak = Math.max(...Array.from(ch.slice(Math.round(2.2 * SR)), Math.abs));
    expect(secondHalfPeak).toBeGreaterThan(0.2);
  });
});

describe("audio joiner labels", () => {
  it("labels, filenames, summary", () => {
    expect(joinedLabel(3)).toBe("Joined · 3 clips");
    expect(joinedLabel(1)).toBe("Joined · 1 clip");
    expect(joinedFileName(3, "mp3")).toBe("joined-3-clips.mp3");
    const clips = [tone(1), tone(1)];
    expect(clipSeconds(clips[0]!)).toBeCloseTo(1, 6);
    expect(joinSummary(clips, [{ mode: "gap", seconds: 0.5 }], DEFAULT_JOIN_SETTINGS)).toContain(
      "2 clips joined",
    );
    expect(
      joinSummary(clips, [{ mode: "crossfade", seconds: 1 }], {
        ...DEFAULT_JOIN_SETTINGS,
        loudnessMatch: true,
      }),
    ).toContain("loudness matched to -16 LUFS");
  });
});
