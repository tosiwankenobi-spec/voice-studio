import { describe, expect, it } from "vitest";
import {
  ECHO_PRESETS,
  echoDelayMs,
  echoLabel,
  echoOutputSeconds,
  echoTailSeconds,
  matchingEchoPreset,
  renderEcho,
  sanitizeEcho,
} from "./echo-delay";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function impulse(seconds: number, atSec = 0.1, amp = 0.8): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  out[Math.round(atSec * SR)] = amp;
  return out;
}

const peakIn = (ch: Float32Array, fromSec: number, toSec: number) => {
  let m = 0;
  const from = Math.max(0, Math.round(fromSec * SR));
  const to = Math.min(ch.length, Math.round(toSec * SR));
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(ch[i]!));
  return m;
};

const peak = (ch: Float32Array) => peakIn(ch, 0, ch.length / SR);

describe("echo & delay maker", () => {
  it("mix 0 is exact identity, shape kept", () => {
    const mono = impulse(0.5);
    const out = renderEcho([mono], SR, { mix: 0, pingPong: true });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(mono);
    expect(out[0]).not.toBe(mono);
  });

  it("impulse repeats at delay intervals, decaying", () => {
    // 200 ms delay, feedback 0.5: repeats near 0.3, 0.5, 0.7 s
    // (impulse at 0.1 s), each roughly half the last.
    const [out] = renderEcho([impulse(0.2)], SR, {
      mode: "ms",
      delayMs: 200,
      feedback: 0.5,
      mix: 0.5,
      damping: 0,
      pingPong: false,
    });
    const r1 = peakIn(out!, 0.28, 0.32);
    const r2 = peakIn(out!, 0.48, 0.52);
    const r3 = peakIn(out!, 0.68, 0.72);
    expect(r1).toBeGreaterThan(0.1);
    expect(r2).toBeLessThan(r1 * 0.75);
    expect(r2).toBeGreaterThan(r1 * 0.25);
    expect(r3).toBeLessThan(r2 * 0.75);
    // Silence between repeats.
    expect(peakIn(out!, 0.38, 0.44)).toBeLessThan(0.01);
    // Tail extends past the 0.2 s input.
    expect(out!.length).toBeGreaterThan(Math.round(0.9 * SR));
  });

  it("ping-pong alternates channels", () => {
    const [left, right] = renderEcho([impulse(0.2)], SR, {
      mode: "ms",
      delayMs: 200,
      feedback: 0.6,
      mix: 0.5,
      damping: 0,
      pingPong: true,
    });
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    // First repeat (0.3 s) lands left, second (0.5 s) right,
    // third (0.7 s) back left.
    expect(peakIn(left!, 0.28, 0.32)).toBeGreaterThan(peakIn(right!, 0.28, 0.32) * 3);
    expect(peakIn(right!, 0.48, 0.52)).toBeGreaterThan(peakIn(left!, 0.48, 0.52) * 3);
    expect(peakIn(left!, 0.68, 0.72)).toBeGreaterThan(peakIn(right!, 0.68, 0.72) * 3);
  });

  it("BPM divisions resolve to the right milliseconds", () => {
    expect(echoDelayMs({ mode: "bpm", bpm: 120, division: "1/4" })).toBe(500);
    expect(echoDelayMs({ mode: "bpm", bpm: 120, division: "dotted-1/8" })).toBe(375);
    expect(echoDelayMs({ mode: "bpm", bpm: 120, division: "1/8" })).toBe(250);
    expect(echoDelayMs({ mode: "bpm", bpm: 60, division: "1/16" })).toBe(250);
    expect(echoDelayMs({ mode: "ms", delayMs: 333 })).toBe(333);
  });

  it("tail is capped at 10 s and output seconds add up", () => {
    const wild = { mode: "ms" as const, delayMs: 2000, feedback: 0.9, mix: 0.5 };
    expect(echoTailSeconds(wild)).toBe(10);
    expect(echoOutputSeconds(5, wild)).toBe(15);
    expect(echoTailSeconds({ mix: 0 })).toBe(0);
    expect(echoOutputSeconds(0, wild)).toBe(0);
  });

  it("limiter ceiling holds at extreme settings", () => {
    const hot = new Float32Array(SR).fill(0.95);
    const out = renderEcho([hot, hot.slice()], SR, {
      mode: "ms",
      delayMs: 100,
      feedback: 0.9,
      mix: 0.8,
      damping: 0,
      pingPong: true,
    });
    for (const ch of out) expect(peak(ch)).toBeLessThanOrEqual(0.9);
  });

  it("presets sanitize, clamp junk and label", () => {
    for (const p of ECHO_PRESETS) {
      expect(matchingEchoPreset(p.settings)?.id).toBe(p.id);
      expect(echoLabel(p.settings)).toBe(`Echo · ${p.name}`);
    }
    const junk = sanitizeEcho({
      mode: "sideways" as never,
      delayMs: 99999,
      bpm: 3,
      division: "1/3" as never,
      feedback: 5,
      mix: -1,
      damping: Number.NaN,
    });
    expect(junk.delayMs).toBe(2000);
    expect(junk.bpm).toBe(40);
    expect(junk.feedback).toBe(0.9);
    expect(junk.mix).toBe(0);
    expect(echoLabel({ ...ECHO_PRESETS[0]!.settings, mix: 0.31 })).toBe("Echo · Custom");
  });

  it("is registered in the tool finder", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "echo-delay");
    expect(tool?.slug).toBe("echo-delay");
    expect(tool?.paid).toBeFalsy();
    expect(searchTools("ping pong delay")[0]?.id).toBe("echo-delay");
    expect(searchTools("dub echo")[0]?.id).toBe("echo-delay");
  });
});
