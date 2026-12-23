import { describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  FREEZE_DRONE_PRESETS,
  freezeDroneLabel,
  loudestFrameSec,
  matchingFreezeDronePreset,
  renderFreezeDrone,
  sanitizeFreezeDrone,
} from "./freeze-drone";

const SR = 44100;

function tone(freq: number, seconds: number, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Goertzel power at one frequency over a slice. */
function powerAt(ch: Float32Array, freq: number, fromSec: number, toSec: number): number {
  const from = Math.floor(fromSec * SR);
  const to = Math.min(ch.length, Math.floor(toSec * SR));
  let re = 0;
  let im = 0;
  for (let i = from; i < to; i++) {
    const phase = (2 * Math.PI * freq * i) / SR;
    re += ch[i]! * Math.cos(phase);
    im -= ch[i]! * Math.sin(phase);
  }
  return re * re + im * im;
}

function rms(ch: Float32Array, fromSec: number, toSec: number): number {
  const from = Math.floor(fromSec * SR);
  const to = Math.min(ch.length, Math.floor(toSec * SR));
  let sum = 0;
  for (let i = from; i < to; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe("freeze drone", () => {
  it("frozen 220 Hz tone sustains energy at 220 across the output", () => {
    const dry = tone(220, 2);
    const [l] = renderFreezeDrone([dry], SR, {
      freezeAtSec: 1,
      lengthSec: 6,
      fadeInSec: 0.5,
      fadeOutSec: 0.5,
      movement: 30,
    });
    for (const [from, to] of [
      [1, 2],
      [3, 4],
      [4.5, 5.5],
    ] as const) {
      expect(powerAt(l!, 220, from, to)).toBeGreaterThan(powerAt(l!, 330, from, to) * 10);
      expect(rms(l!, from, to)).toBeGreaterThan(0.05);
    }
  });

  it("output length is exact; includeDry extends to a longer original", () => {
    const dry = tone(220, 2);
    const [l, r] = renderFreezeDrone([dry], SR, { freezeAtSec: 1, lengthSec: 5 });
    expect(l!.length).toBe(5 * SR);
    expect(r!.length).toBe(5 * SR);
    const long = tone(220, 8);
    const [withDry] = renderFreezeDrone([long], SR, {
      freezeAtSec: 1,
      lengthSec: 5,
      includeDry: true,
    });
    expect(withDry!.length).toBe(8 * SR);
  });

  it("fades reach near-zero at both ends", () => {
    const dry = tone(220, 2);
    const [l] = renderFreezeDrone([dry], SR, {
      freezeAtSec: 1,
      lengthSec: 6,
      fadeInSec: 2,
      fadeOutSec: 2,
    });
    expect(rms(l!, 0, 0.1)).toBeLessThan(0.01);
    expect(rms(l!, 5.9, 6)).toBeLessThan(0.01);
    expect(rms(l!, 2.5, 3.5)).toBeGreaterThan(0.05);
  });

  it("silent source freezes to a silent drone, honestly", () => {
    const silence = new Float32Array(2 * SR);
    const [l, r] = renderFreezeDrone([silence], SR, { freezeAtSec: 1, lengthSec: 4 });
    expect(l!.length).toBe(4 * SR);
    expect(rms(l!, 0, 4)).toBe(0);
    expect(rms(r!, 0, 4)).toBe(0);
  });

  it("limiter ceiling holds with a hot source and octave layer", () => {
    const hot = tone(220, 2, 0.98);
    const [l, r] = renderFreezeDrone([hot, hot], SR, {
      freezeAtSec: 1,
      lengthSec: 4,
      fadeInSec: 0,
      fadeOutSec: 0,
      layer: "octave-up",
      includeDry: true,
    });
    const ceiling = Math.pow(10, -1 / 20) + 1e-4;
    for (const ch of [l!, r!]) {
      let peak = 0;
      for (const v of ch) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(ceiling);
    }
  });

  it("loudest frame finds the burst; presets sanitize and label", () => {
    const clip = new Float32Array(4 * SR);
    const burst = tone(440, 0.5, 0.8);
    clip.set(burst, Math.round(2.5 * SR));
    expect(loudestFrameSec([clip], SR)).toBeGreaterThan(2.4);
    expect(loudestFrameSec([clip], SR)).toBeLessThan(3.1);
    expect(sanitizeFreezeDrone({ lengthSec: 99, movement: -5, layer: "junk" as never })).toMatchObject({
      lengthSec: 30,
      movement: 0,
      layer: "none",
    });
    for (const preset of FREEZE_DRONE_PRESETS) {
      expect(
        matchingFreezeDronePreset({ ...preset.settings, freezeAtSec: 3.2 })?.id,
      ).toBe(preset.id);
    }
    expect(
      freezeDroneLabel({ ...FREEZE_DRONE_PRESETS[0]!.settings, freezeAtSec: 1 }),
    ).toBe("Freeze drone · 12s");
  });

  it("registration: tool finder + landing page", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "freeze-drone");
    expect(tool?.slug).toBe("freeze-drone");
    expect(TOOL_PAGES["freeze-drone"]).toBeDefined();
  });
});
