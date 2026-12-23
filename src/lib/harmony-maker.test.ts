import { describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  HARMONY_INTERVALS,
  HARMONY_PRESETS,
  MAX_HARMONIES,
  harmonyLabel,
  harmonyPan,
  harmonySummary,
  matchingHarmonyPreset,
  panGains,
  renderHarmony,
  sanitizeHarmony,
  selectedIntervals,
} from "./harmony-maker";

const SR = 44100;

function tone(freq: number, seconds = 1, amp = 0.4): Float32Array {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Goertzel power at one frequency over the middle of the clip. */
function powerAt(channel: Float32Array, freq: number): number {
  const start = Math.floor(channel.length * 0.25);
  const end = Math.floor(channel.length * 0.75);
  let re = 0;
  let im = 0;
  for (let i = start; i < end; i++) {
    const phase = (2 * Math.PI * freq * i) / SR;
    re += channel[i]! * Math.cos(phase);
    im -= channel[i]! * Math.sin(phase);
  }
  const count = end - start;
  return (re * re + im * im) / (count * count);
}

/** Band power around a centre — OLA phase wobble spreads a pure tone. */
function bandPower(channel: Float32Array, centre: number, width = 80): number {
  let total = 0;
  for (let f = centre - width / 2; f <= centre + width / 2; f += 4) total += powerAt(channel, f);
  return total;
}

describe("harmony maker", () => {
  it("level 0 or no interval is the dry signal exactly", () => {
    const dry = tone(220);
    const [l, r] = renderHarmony([dry], SR, { intervals: ["octave-up"], level: 0, spread: 60 });
    expect(l).toEqual(dry);
    expect(r).toEqual(dry);
    const none = renderHarmony([dry, tone(330)], SR, { intervals: [], level: 80, spread: 60 });
    expect(none[0]).toEqual(dry);
    expect(none[1]).toEqual(tone(330));
  });

  it("octave-up harmony of a 220 Hz tone puts energy at 440 Hz", () => {
    const dry = tone(220);
    const [l] = renderHarmony([dry], SR, { intervals: ["octave-up"], level: 80, spread: 0 });
    expect(powerAt(l!, 440)).toBeGreaterThan(powerAt(dry, 440) * 20);
    // Dry fundamental still present and dominant.
    expect(powerAt(l!, 220)).toBeGreaterThan(powerAt(l!, 440));
    // A frequency nobody asked for stays quiet.
    expect(powerAt(l!, 660)).toBeLessThan(powerAt(l!, 440) * 0.2);
  });

  it("interval semitone maths", () => {
    const byId = Object.fromEntries(HARMONY_INTERVALS.map((i) => [i.id, i.semitones]));
    expect(byId).toEqual({
      "octave-down": -12,
      "fifth-below": -7,
      "third-below": -4,
      "third-above": 4,
      "fifth-above": 7,
      "octave-up": 12,
    });
    // Third above 220 Hz ≈ 277 Hz (C#), fifth above ≈ 330 Hz (E).
    const [l] = renderHarmony([tone(220)], SR, {
      intervals: ["third-above", "fifth-above"],
      level: 80,
      spread: 0,
    });
    expect(bandPower(l!, 277.2)).toBeGreaterThan(bandPower(l!, 660) * 5);
    expect(bandPower(l!, 329.6)).toBeGreaterThan(bandPower(l!, 660) * 5);
  });

  it("at most three harmonies, canonical order, junk dropped", () => {
    const clean = sanitizeHarmony({
      intervals: ["octave-up", "third-above", "nope", "octave-down", "fifth-above", "third-above"],
      level: 900,
      spread: Number.NaN,
    });
    expect(clean.intervals).toHaveLength(MAX_HARMONIES);
    expect(clean.intervals).toEqual(["octave-down", "third-above", "fifth-above"]);
    expect(clean.level).toBe(100);
    expect(clean.spread).toBe(60);
    expect(sanitizeHarmony({})).toEqual({ intervals: [], level: 55, spread: 60 });
    expect(selectedIntervals(clean).map((i) => i.semitones)).toEqual([-12, 4, 7]);
  });

  it("spread pans harmonies apart; centre keeps both sides", () => {
    expect(harmonyPan(0, 2, 100)).toBe(-1);
    expect(harmonyPan(1, 2, 100)).toBe(1);
    expect(harmonyPan(0, 1, 0)).toBe(0);
    expect(panGains(0)).toEqual({ left: 1, right: 1 });
    expect(panGains(-1)).toEqual({ left: 1, right: 0 });
    expect(panGains(1)).toEqual({ left: 0, right: 1 });
    // One harmony at full spread sits right of centre: the right
    // channel's residual (render minus dry) carries more of it.
    const dry = tone(220);
    const [l, r] = renderHarmony([dry], SR, {
      intervals: ["third-above"],
      level: 50,
      spread: 100,
    });
    const residualRms = (ch: Float32Array) =>
      Math.sqrt(ch.reduce((acc, v, i) => acc + (v - dry[i]!) ** 2, 0) / ch.length);
    expect(residualRms(r!)).toBeGreaterThan(residualRms(l!) * 1.8);
    // At zero spread both sides carry it equally.
    const [cl, cr] = renderHarmony([dry], SR, {
      intervals: ["third-above"],
      level: 50,
      spread: 0,
    });
    expect(residualRms(cr!)).toBeCloseTo(residualRms(cl!), 5);
  });

  it("the -1 dB limiter ceiling holds with three hot harmonies", () => {
    const hot = tone(220, 0.5, 0.95);
    const out = renderHarmony([hot, hot], SR, {
      intervals: ["octave-down", "third-above", "octave-up"],
      level: 100,
      spread: 90,
    });
    const ceiling = Math.pow(10, -1 / 20);
    for (const ch of out) for (const v of ch) expect(Math.abs(v)).toBeLessThanOrEqual(ceiling + 1e-6);
  });

  it("presets, labels, summary and registration", () => {
    for (const p of HARMONY_PRESETS) {
      expect(matchingHarmonyPreset(p.settings)?.id).toBe(p.id);
      expect(sanitizeHarmony(p.settings)).toEqual(p.settings);
    }
    expect(harmonyLabel({ intervals: ["third-above", "fifth-above"], level: 50, spread: 80 })).toBe(
      "Harmony · +3rd + +5th",
    );
    expect(harmonyLabel({ intervals: [], level: 50, spread: 80 })).toBe("Harmony · dry");
    expect(harmonySummary({ intervals: [], level: 50, spread: 80 }, true)).toMatch(/dry voice unchanged/i);
    expect(harmonySummary(HARMONY_PRESETS[3]!.settings, true)).toMatch(/mono in, stereo out/i);
    const tool = STUDIO_TOOLS.find((t) => t.id === "harmony-maker");
    expect(tool?.slug).toBe("harmony-maker");
    expect(TOOL_PAGES["harmony-maker"]).toBeDefined();
  });
});
