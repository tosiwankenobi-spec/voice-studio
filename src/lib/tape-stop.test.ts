import { describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  renderTapeStop,
  sanitizeTape,
  tapeLabel,
  tapeOutputSeconds,
  tapeRampSourceSeconds,
  tapeRateDown,
} from "./tape-stop";

const SR = 44100;

function tone(seconds: number, hz = 440, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

function rms(ch: Float32Array, fromSec: number, toSec: number): number {
  const a = Math.floor(fromSec * SR);
  const b = Math.min(ch.length, Math.floor(toSec * SR));
  let sum = 0;
  for (let i = a; i < b; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, b - a));
}

describe("tape stop & spin-up", () => {
  it("rate curve endpoints and integral match output length", () => {
    expect(tapeRateDown(0, "linear")).toBe(1);
    expect(tapeRateDown(1, "linear")).toBe(0);
    expect(tapeRateDown(1, "exponential")).toBeCloseTo(0, 9);
    // Linear ramp consumes half its duration of source.
    expect(tapeRampSourceSeconds(2, "linear")).toBeCloseTo(1, 3);
    // Exponential dives faster: consumes less source.
    expect(tapeRampSourceSeconds(2, "exponential")).toBeLessThan(0.9);
    const dry = tone(6);
    for (const settings of [
      { mode: "stop" as const, pointSec: 2, rampSec: 1 },
      { mode: "stop-spin" as const, pointSec: 2, rampSec: 1, holdSec: 0.5 },
      { mode: "spin-intro" as const, rampSec: 2, curve: "linear" as const },
    ]) {
      const [out] = renderTapeStop([dry], SR, settings);
      expect(Math.abs(out!.length / SR - tapeOutputSeconds(6, settings))).toBeLessThan(0.01);
    }
    expect(tapeOutputSeconds(6, { mode: "stop", pointSec: 2, rampSec: 1 })).toBeCloseTo(3, 6);
    expect(
      tapeOutputSeconds(6, { mode: "stop-spin", pointSec: 2, rampSec: 1, holdSec: 0.5, curve: "linear" }),
    ).toBeCloseTo(6 + 1 + 0.5, 1);
  });

  it("stop-only: normal before point, pitch dives, ends there", () => {
    const dry = tone(6);
    const [out] = renderTapeStop([dry], SR, {
      mode: "stop",
      pointSec: 2,
      rampSec: 1,
      curve: "linear",
    });
    expect(out!.length / SR).toBeCloseTo(3, 2);
    // Before the point it is the original (limiter aside, amp 0.5 untouched).
    expect(rms(out!, 0.5, 1.5)).toBeCloseTo(rms(dry, 0.5, 1.5), 2);
    // Zero crossings collapse near the end as rate -> 0.
    const crossings = (ch: Float32Array, a: number, b: number) => {
      let n = 0;
      for (let i = Math.floor(a * SR) + 1; i < Math.floor(b * SR); i++)
        if (ch[i - 1]! <= 0 && ch[i]! > 0) n++;
      return n;
    };
    expect(crossings(out!, 1, 2)).toBeGreaterThan(400);
    expect(crossings(out!, 2.8, 3)).toBeLessThan(60);
  });

  it("stop-spin holds silence then resumes the original tail", () => {
    const dry = tone(6, 440);
    // Mark the tail with a different pitch after 4s.
    for (let i = Math.floor(4 * SR); i < dry.length; i++)
      dry[i] = 0.5 * Math.sin((2 * Math.PI * 880 * i) / SR);
    const [out] = renderTapeStop([dry], SR, {
      mode: "stop-spin",
      pointSec: 2,
      rampSec: 1,
      holdSec: 0.5,
      curve: "linear",
    });
    // Hold window 3.0–3.5s is silent.
    expect(rms(out!, 3.05, 3.45)).toBeLessThan(0.001);
    // Tail (880 Hz) present near the end: content resumed, not restarted.
    const tail = out!.slice(Math.floor((out!.length / SR - 1) * SR));
    let crossings = 0;
    for (let i = 1; i < tail.length; i++) if (tail[i - 1]! <= 0 && tail[i]! > 0) crossings++;
    expect(crossings).toBeGreaterThan(700);
  });

  it("spin-intro starts near-stopped and reaches full speed", () => {
    const dry = tone(4);
    const [out] = renderTapeStop([dry], SR, {
      mode: "spin-intro",
      rampSec: 2,
      curve: "linear",
    });
    expect(out!.length / SR).toBeCloseTo(5, 1);
    // Last second is full-speed original material.
    expect(rms(out!, 4, 5)).toBeCloseTo(rms(dry, 3, 4), 2);
  });

  it("stop point past the end is exact identity; limiter ceiling", () => {
    const dry = tone(2, 440, 0.99);
    const [same] = renderTapeStop([dry], SR, { mode: "stop", pointSec: 5 });
    expect(Array.from(same!)).toEqual(Array.from(dry));
    const [hot] = renderTapeStop([dry], SR, { mode: "stop-spin", pointSec: 0.5, rampSec: 0.5 });
    let peak = 0;
    for (const v of hot!) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-4);
  });

  it("sanitize clamps junk, label", () => {
    expect(sanitizeTape({ mode: "nope" as never, rampSec: 99, holdSec: -1 })).toMatchObject({
      mode: "stop-spin",
      rampSec: 3,
      holdSec: 0,
    });
    expect(tapeLabel(sanitizeTape({ mode: "spin-intro" }))).toBe("Tape stop · Spin-up intro");
  });

  it("registration: tool finder + landing page", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "tape-stop");
    expect(tool?.slug).toBe("tape-stop");
    expect(TOOL_PAGES["tape-stop"]).toBeDefined();
  });
});
