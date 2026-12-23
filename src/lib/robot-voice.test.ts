import { describe, expect, it } from "vitest";
import {
  matchingRobotVoicePreset,
  renderRobotVoice,
  robotVoiceFileName,
  robotVoiceLabel,
  sanitizeRobotVoice,
  ROBOT_VOICE_PRESETS,
} from "./robot-voice";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function tone(seconds: number, freq = 440, amp = 0.3): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Goertzel power at a frequency. */
function powerAt(ch: Float32Array, freq: number): number {
  const w = (2 * Math.PI * freq) / SR;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < ch.length; i++) {
    const s = ch[i]! + coeff * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
}

const peak = (ch: Float32Array) => {
  let m = 0;
  for (const v of ch) m = Math.max(m, Math.abs(v));
  return m;
};

describe("robot voice maker", () => {
  it("mix 0 is exact identity, shape kept", () => {
    const mono = tone(0.5);
    const out = renderRobotVoice([mono], SR, { mix: 0 });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(mono);
    expect(out[0]).not.toBe(mono);
  });

  it("ring modulation puts energy at sidebands 340/540 for 440 tone, 100 Hz carrier", () => {
    const src = tone(1, 440);
    const [out] = renderRobotVoice([src], SR, {
      mix: 100,
      carrierHz: 100,
      ring: 100,
      bandpass: 0,
      crush: 0,
      drive: 0,
    });
    const side = powerAt(out!, 340) + powerAt(out!, 540);
    const centre = powerAt(out!, 440);
    expect(side).toBeGreaterThan(centre * 10);
    expect(powerAt(out!, 340)).toBeGreaterThan(powerAt(src, 340) * 100);
  });

  it("bandpass reduces out-of-band energy", () => {
    const low = tone(1, 100);
    const settings = { mix: 100, ring: 0, bandpass: 100, bandpassHz: 1200, crush: 0, drive: 0 };
    const [out] = renderRobotVoice([low], SR, settings);
    // Skip filter settle-in.
    const tail = out!.slice(SR / 2);
    expect(peak(tail)).toBeLessThan(0.08); // input amp 0.3, >11 dB down
    const inBand = tone(1, 1200);
    const [outIn] = renderRobotVoice([inBand], SR, settings);
    expect(peak(outIn!.slice(SR / 2))).toBeGreaterThan(0.15);
  });

  it("limiter ceiling at full settings on hot input", () => {
    const hot = tone(0.5, 220, 0.99);
    const [out] = renderRobotVoice([hot, hot], SR, {
      mix: 100,
      carrierHz: 40,
      ring: 100,
      bandpass: 80,
      crush: 80,
      drive: 100,
    });
    expect(peak(out!)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 0.02);
  });

  it("presets sanitize/clamp and labels", () => {
    expect(sanitizeRobotVoice({ carrierHz: 9999 }).carrierHz).toBe(200);
    expect(sanitizeRobotVoice({ mix: -5 }).mix).toBe(0);
    for (const p of ROBOT_VOICE_PRESETS) {
      expect(matchingRobotVoicePreset(p.settings)?.id).toBe(p.id);
      expect(robotVoiceLabel(p.settings)).toBe(`Robot voice · ${p.name}`);
    }
    expect(robotVoiceFileName("take 1.wav", "mp3")).toBe("take 1-robot-voice.mp3");
  });

  it("registered in tool finder", () => {
    expect(STUDIO_TOOLS.some((t) => t.id === "robot-voice")).toBe(true);
    expect(searchTools("robot voice")[0]?.id).toBe("robot-voice");
  });
});
