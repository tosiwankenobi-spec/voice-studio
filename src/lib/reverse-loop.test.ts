import { describe, expect, it } from "vitest";
import {
  crossfadeSamples,
  loopUnit,
  renderReverseLoop,
  reverseChannel,
  reverseLoopFileName,
  reverseLoopLabel,
  reverseLoopOutputSamples,
  sanitizeReverseLoop,
  silenceTrimBounds,
} from "./reverse-loop";

const SR = 1000; // 1 sample = 1 ms, keeps maths readable
const ramp = (n: number) => Float32Array.from({ length: n }, (_, i) => i / n);

describe("sanitizeReverseLoop", () => {
  it("clamps junk to safe values", () => {
    const s = sanitizeReverseLoop({
      mode: "bogus" as never,
      repeats: 999,
      crossfadeMs: -50,
      fadeInSeconds: Number.NaN,
      fadeOutSeconds: 99,
    });
    expect(s.mode).toBe("loop");
    expect(s.repeats).toBe(20);
    expect(s.crossfadeMs).toBe(0);
    expect(s.fadeInSeconds).toBe(0);
    expect(s.fadeOutSeconds).toBe(5);
    expect(sanitizeReverseLoop(null).repeats).toBe(4);
    expect(sanitizeReverseLoop({ repeats: 0 }).repeats).toBe(1);
  });
});

describe("reverse", () => {
  it("reverses exactly and leaves the input untouched", () => {
    const input = Float32Array.from([0.125, -0.25, 0.375, 0.875]);
    expect([...reverseChannel(input)]).toEqual([0.875, 0.375, -0.25, 0.125]);
    expect([...input]).toEqual([0.125, -0.25, 0.375, 0.875]);
    const [out] = renderReverseLoop([input], SR, { mode: "reverse" });
    expect([...out!]).toEqual([0.875, 0.375, -0.25, 0.125]);
  });

  it("keeps stereo channels aligned", () => {
    const [l, r] = renderReverseLoop(
      [Float32Array.from([1, 2, 3]), Float32Array.from([4, 5, 6])],
      SR,
      { mode: "reverse" },
    );
    expect([...l!]).toEqual([3, 2, 1]);
    expect([...r!]).toEqual([6, 5, 4]);
  });
});

describe("loop length maths", () => {
  it("no crossfade: repeats × unit", () => {
    const s = sanitizeReverseLoop({ repeats: 4, crossfadeMs: 0 });
    expect(reverseLoopOutputSamples(s, 1000, SR)).toBe(4000);
    const [out] = renderReverseLoop([ramp(1000)], SR, s);
    expect(out!.length).toBe(4000);
  });

  it("crossfade shortens by one fade per join", () => {
    const s = sanitizeReverseLoop({ repeats: 4, crossfadeMs: 100 });
    expect(crossfadeSamples(s, 1000, SR)).toBe(100);
    expect(reverseLoopOutputSamples(s, 1000, SR)).toBe(4000 - 3 * 100);
    const [out] = renderReverseLoop([ramp(1000)], SR, s);
    expect(out!.length).toBe(3700);
  });

  it("crossfade is capped at half the unit", () => {
    const s = sanitizeReverseLoop({ repeats: 2, crossfadeMs: 500 });
    expect(crossfadeSamples(s, 200, SR)).toBe(100);
    expect(reverseLoopOutputSamples(s, 200, SR)).toBe(300);
  });

  it("x1 with no crossfade is identity", () => {
    const input = ramp(500);
    const [out] = renderReverseLoop([input], SR, { repeats: 1, crossfadeMs: 0 });
    expect([...out!]).toEqual([...input]);
  });
});

describe("ping-pong", () => {
  it("x2 is forward then reversed", () => {
    const input = Float32Array.from([0, 0.25, 0.5, 0.75]);
    const [out] = renderReverseLoop([input], SR, {
      repeats: 2,
      crossfadeMs: 0,
      pingPong: true,
    });
    expect([...out!]).toEqual([0, 0.25, 0.5, 0.75, 0.75, 0.5, 0.25, 0]);
  });

  it("x3 alternates forward, reversed, forward", () => {
    const input = Float32Array.from([0, 1]);
    const [out] = renderReverseLoop([input], SR, {
      repeats: 3,
      crossfadeMs: 0,
      pingPong: true,
    });
    expect([...out!]).toEqual([0, 1, 1, 0, 0, 1]);
  });
});

describe("join click reduction", () => {
  it("crossfade shrinks the boundary sample jump vs a hard join", () => {
    // Unit starts at 0 and ends near 1: a hard join jumps ~1.
    const unit = ramp(1000);
    const [hard] = renderReverseLoop([unit], SR, { repeats: 2, crossfadeMs: 0 });
    const hardJump = Math.abs(hard![1000]! - hard![999]!);
    const [soft] = renderReverseLoop([unit], SR, { repeats: 2, crossfadeMs: 200 });
    let softJump = 0;
    for (let i = 801; i < 1000; i++) {
      softJump = Math.max(softJump, Math.abs(soft![i]! - soft![i - 1]!));
    }
    expect(hardJump).toBeGreaterThan(0.99);
    expect(softJump).toBeLessThan(hardJump / 5);
  });
});

describe("auto-trim silence", () => {
  it("finds the non-silent bounds with padding", () => {
    const channel = new Float32Array(1000);
    channel.fill(0.5, 300, 700);
    const { start, end } = silenceTrimBounds([channel], SR);
    expect(start).toBe(290); // 10 ms pad at SR=1000
    expect(end).toBe(710);
    expect(loopUnit([channel], SR, true)[0]!.length).toBe(420);
    expect(loopUnit([channel], SR, false)[0]!.length).toBe(1000);
  });

  it("all-silent clip is never trimmed away", () => {
    const channel = new Float32Array(500);
    expect(silenceTrimBounds([channel], SR)).toEqual({ start: 0, end: 500 });
    const [out] = renderReverseLoop([channel], SR, { repeats: 3, autoTrim: true });
    expect(out!.length).toBe(1500);
  });

  it("loop render uses the trimmed unit length", () => {
    const channel = new Float32Array(1000);
    channel.fill(0.5, 300, 700);
    const [out] = renderReverseLoop([channel], SR, {
      repeats: 2,
      crossfadeMs: 0,
      autoTrim: true,
    });
    expect(out!.length).toBe(840);
  });
});

describe("edge fades", () => {
  it("fade in/out reach silence at the edges, middle untouched", () => {
    const input = new Float32Array(1000).fill(0.8);
    const [out] = renderReverseLoop([input], SR, {
      repeats: 1,
      crossfadeMs: 0,
      fadeInSeconds: 0.1,
      fadeOutSeconds: 0.1,
    });
    expect(out![0]).toBe(0);
    expect(out![999]).toBe(0);
    expect(out![500]).toBeCloseTo(0.8, 6);
    expect(out![50]!).toBeGreaterThan(0.4);
    expect(out![50]!).toBeLessThan(0.8);
  });
});

describe("labels and filenames", () => {
  it("labels each mode", () => {
    expect(reverseLoopLabel(sanitizeReverseLoop({ mode: "reverse" }))).toBe("Reversed");
    expect(reverseLoopLabel(sanitizeReverseLoop({ repeats: 4 }))).toBe("Loop x4");
    expect(reverseLoopLabel(sanitizeReverseLoop({ repeats: 2, pingPong: true }))).toBe(
      "Ping-pong x2",
    );
  });

  it("builds safe filenames", () => {
    expect(reverseLoopFileName("My Clip!.wav", sanitizeReverseLoop({ repeats: 4 }), "mp3")).toBe(
      "my-clip-loop-x4.mp3",
    );
    expect(reverseLoopFileName("", sanitizeReverseLoop({ mode: "reverse" }), "wav")).toBe(
      "clip-reversed.wav",
    );
  });
});

describe("safety", () => {
  it("empty input renders empty", () => {
    expect(renderReverseLoop([], SR, {})).toEqual([]);
    expect(renderReverseLoop([new Float32Array(0)], SR, {})[0]!.length).toBe(0);
  });

  it("no NaN or clipping blowup at extremes", () => {
    const input = Float32Array.from({ length: 2000 }, (_, i) => 0.95 * Math.sin(i / 10));
    const [out] = renderReverseLoop([input], SR, {
      repeats: 20,
      crossfadeMs: 500,
      pingPong: true,
      fadeInSeconds: 5,
      fadeOutSeconds: 5,
    });
    for (const v of out!) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(1.35); // equal-power overlap bound
    }
  });
});
