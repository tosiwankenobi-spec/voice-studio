import { describe, expect, it } from "vitest";
import {
  MAX_SPEED,
  MIN_SPEED,
  SPEED_PRESETS,
  clampSpeed,
  formatSpeed,
  outputSamples,
  renderSpeedChange,
  resampleChannel,
  speedDuration,
  speedFileName,
  speedForTarget,
  speedLabel,
  timeStretchChannel,
} from "./speed-change";

function sine(samples: number, freq = 440, rate = 44100, amp = 0.5): Float32Array {
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

function peak(ch: Float32Array): number {
  let p = 0;
  for (const v of ch) p = Math.max(p, Math.abs(v));
  return p;
}

describe("speed maths", () => {
  it("clamps speed to 0.5x–2x and sanitizes junk to 1x", () => {
    expect(clampSpeed(3)).toBe(MAX_SPEED);
    expect(clampSpeed(0.1)).toBe(MIN_SPEED);
    expect(clampSpeed(1.25)).toBe(1.25);
    expect(clampSpeed(Number.NaN)).toBe(1);
    expect(clampSpeed(0)).toBe(1);
    expect(clampSpeed(-2)).toBe(1);
  });

  it("presets sit inside the supported range", () => {
    for (const p of SPEED_PRESETS) {
      expect(p).toBeGreaterThanOrEqual(MIN_SPEED);
      expect(p).toBeLessThanOrEqual(MAX_SPEED);
    }
    expect(SPEED_PRESETS).toContain(1);
  });

  it("duration divides by speed", () => {
    expect(speedDuration(60, 1.25)).toBeCloseTo(48);
    expect(speedDuration(60, 0.5)).toBe(120);
    expect(speedDuration(60, 2)).toBe(30);
    expect(speedDuration(0, 1.5)).toBe(0);
    expect(speedDuration(Number.NaN, 1.5)).toBe(0);
  });

  it("target duration computes speed and reports clamping honestly", () => {
    const ok = speedForTarget(60, 48);
    expect(ok.speed).toBeCloseTo(1.25);
    expect(ok.clamped).toBe(false);
    expect(ok.achievedSeconds).toBeCloseTo(48);

    const tooFast = speedForTarget(60, 10); // would need 6x
    expect(tooFast.speed).toBe(MAX_SPEED);
    expect(tooFast.clamped).toBe(true);
    expect(tooFast.achievedSeconds).toBe(30);

    const tooSlow = speedForTarget(60, 300); // would need 0.2x
    expect(tooSlow.speed).toBe(MIN_SPEED);
    expect(tooSlow.clamped).toBe(true);
    expect(tooSlow.achievedSeconds).toBe(120);

    expect(speedForTarget(60, 0).speed).toBe(1);
    expect(speedForTarget(0, 30).speed).toBe(1);
  });

  it("labels and filenames name speed and mode", () => {
    expect(formatSpeed(1.25)).toBe("1.25x");
    expect(formatSpeed(1)).toBe("1x");
    expect(speedLabel(1.25, "keep-pitch")).toBe("Speed 1.25x · keep pitch");
    expect(speedLabel(0.75, "pitch-shift")).toBe("Speed 0.75x · pitch shifts");
    expect(speedFileName("episode.mp3", 1.5, "keep-pitch", "wav")).toBe(
      "episode - speed 1.5x keep-pitch.wav",
    );
    expect(speedFileName("", 2, "pitch-shift", "mp3")).toBe("recording - speed 2x pitch-shift.mp3");
  });
});

describe("resample (pitch shifts)", () => {
  it("output length is input / speed", () => {
    const input = sine(44100);
    expect(resampleChannel(input, 2).length).toBe(22050);
    expect(resampleChannel(input, 0.5).length).toBe(88200);
    expect(outputSamples(1000, 1.25)).toBe(800);
  });

  it("pitch scales by the speed factor (zero crossings double at 2x)", () => {
    const input = sine(44100, 440);
    const crossings = (ch: Float32Array) => {
      let n = 0;
      for (let i = 1; i < ch.length; i++) {
        if ((ch[i - 1] ?? 0) < 0 && (ch[i] ?? 0) >= 0) n++;
      }
      return n;
    };
    const base = crossings(input); // ~440 in one second
    const fast = crossings(resampleChannel(input, 2)); // half the time, same count
    const slow = crossings(resampleChannel(input, 0.5)); // double time, same count
    expect(base).toBeGreaterThan(430);
    expect(Math.abs(fast - base)).toBeLessThanOrEqual(2);
    expect(Math.abs(slow - base)).toBeLessThanOrEqual(2);
    // Same crossings in half/double the duration = pitch x2 / x0.5.
  });

  it("1x is an exact copy, not the same array", () => {
    const input = sine(1000);
    const out = resampleChannel(input, 1);
    expect(out).not.toBe(input);
    expect(Array.from(out)).toEqual(Array.from(input));
  });
});

describe("OLA time-stretch (keep pitch)", () => {
  it("output length is approximately input / speed", () => {
    const input = sine(44100);
    expect(timeStretchChannel(input, 1.25).length).toBe(Math.round(44100 / 1.25));
    expect(timeStretchChannel(input, 0.75).length).toBe(Math.round(44100 / 0.75));
    expect(timeStretchChannel(input, 2).length).toBe(22050);
    expect(timeStretchChannel(input, 0.5).length).toBe(88200);
  });

  it("no NaN and no clipping blowup on a sine at the extremes", () => {
    const input = sine(44100, 440, 44100, 0.9);
    for (const speed of [0.5, 0.75, 1.5, 2]) {
      const out = timeStretchChannel(input, speed);
      expect(out.every((v) => Number.isFinite(v))).toBe(true);
      // WOLA normalization keeps level near the source, never explodes.
      expect(peak(out)).toBeLessThan(1.2);
      expect(peak(out)).toBeGreaterThan(0.3);
    }
  });

  it("keeps pitch: crossings per second stay near the source rate", () => {
    const input = sine(44100, 440);
    const rate = (ch: Float32Array) => {
      let n = 0;
      for (let i = 1; i < ch.length; i++) {
        if ((ch[i - 1] ?? 0) < 0 && (ch[i] ?? 0) >= 0) n++;
      }
      return n / (ch.length / 44100);
    };
    // Middle section only — edges fade in/out by design.
    const middle = (ch: Float32Array) =>
      ch.slice(Math.floor(ch.length / 4), Math.floor((3 * ch.length) / 4));
    expect(rate(middle(timeStretchChannel(input, 1.5)))).toBeGreaterThan(380);
    expect(rate(middle(timeStretchChannel(input, 1.5)))).toBeLessThan(500);
    expect(rate(middle(timeStretchChannel(input, 0.75)))).toBeGreaterThan(380);
    expect(rate(middle(timeStretchChannel(input, 0.75)))).toBeLessThan(500);
  });

  it("silence stays silence and short clips survive", () => {
    const silent = new Float32Array(44100);
    expect(peak(timeStretchChannel(silent, 1.5))).toBe(0);
    const short = sine(500);
    const out = timeStretchChannel(short, 1.25);
    expect(out.length).toBe(400);
    expect(out.every((v) => Number.isFinite(v))).toBe(true);
    expect(timeStretchChannel(new Float32Array(0), 1.5).length).toBe(0);
  });

  it("1x is identity in both modes, stereo channels stay aligned", () => {
    const left = sine(44100, 440);
    const right = sine(44100, 220);
    for (const mode of ["keep-pitch", "pitch-shift"] as const) {
      const [l, r] = renderSpeedChange([left, right], 1, mode);
      expect(Array.from(l ?? [])).toEqual(Array.from(left));
      expect(Array.from(r ?? [])).toEqual(Array.from(right));
      const [fl, fr] = renderSpeedChange([left, right], 1.25, mode);
      expect(fl?.length).toBe(fr?.length);
      expect(fl?.length).toBe(Math.round(44100 / 1.25));
    }
  });
});
