import { describe, expect, it } from "vitest";
import {
  VINYL_PRESETS,
  matchingVinylPreset,
  renderVinyl,
  sanitizeVinyl,
  vinylLabel,
} from "./vinyl-lofi";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;
const tone = (freq: number, sec: number, amp = 0.5) => {
  const out = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
};
const rms = (ch: Float32Array) =>
  Math.sqrt(ch.reduce((a, x) => a + x * x, 0) / Math.max(1, ch.length));
const ZERO = { crackle: 0, wow: 0, warmth: 0, saturation: 0, mono: 0, mix: 100, seed: 7 };

describe("vinyl-lofi", () => {
  it("all-zero ingredients and mix 0 are exact identity", () => {
    const dry = tone(440, 0.5);
    const [a] = renderVinyl([dry], SR, ZERO);
    expect(Array.from(a!)).toEqual(Array.from(dry));
    const [b] = renderVinyl([dry], SR, { ...ZERO, crackle: 80, mix: 0 });
    expect(Array.from(b!)).toEqual(Array.from(dry));
  });

  it("crackle adds transients to silence, seeded reproducibly", () => {
    const silence = new Float32Array(SR);
    const [a] = renderVinyl([silence], SR, { ...ZERO, crackle: 90, seed: 42 });
    const [b] = renderVinyl([silence], SR, { ...ZERO, crackle: 90, seed: 42 });
    const [c] = renderVinyl([silence], SR, { ...ZERO, crackle: 90, seed: 43 });
    expect(rms(a!)).toBeGreaterThan(0.001);
    // HF transients: sample-to-sample jumps well above the hiss floor.
    let jumps = 0;
    for (let i = 1; i < a!.length; i++) if (Math.abs(a![i]! - a![i - 1]!) > 0.05) jumps++;
    expect(jumps).toBeGreaterThan(3);
    expect(Array.from(a!)).toEqual(Array.from(b!));
    expect(Array.from(a!)).not.toEqual(Array.from(c!));
  });

  it("warmth low-pass reduces high-frequency energy", () => {
    const bright = tone(9000, 0.5);
    const [out] = renderVinyl([bright], SR, { ...ZERO, warmth: 100 });
    expect(rms(out!)).toBeLessThan(rms(bright) * 0.5);
    const low = tone(200, 0.5);
    const [lowOut] = renderVinyl([low], SR, { ...ZERO, warmth: 100 });
    expect(rms(lowOut!)).toBeGreaterThan(rms(low) * 0.6);
  });

  it("mono-ize 100% makes channels equal", () => {
    const l = tone(440, 0.3, 0.6);
    const r = tone(660, 0.3, 0.2);
    const [ol, orr] = renderVinyl([l, r], SR, { ...ZERO, mono: 100 });
    expect(Array.from(ol!)).toEqual(Array.from(orr!));
  });

  it("limiter ceiling respected on hot input at full settings", () => {
    const hot = tone(220, 0.5, 0.99);
    const [out] = renderVinyl([hot, hot], SR, {
      crackle: 100, wow: 100, warmth: 50, saturation: 100, mono: 50, mix: 100, seed: 1,
    });
    let peak = 0;
    for (const x of out!) peak = Math.max(peak, Math.abs(x));
    expect(peak).toBeLessThanOrEqual(0.9);
  });

  it("presets sanitize, match and label", () => {
    for (const p of VINYL_PRESETS) {
      expect(matchingVinylPreset({ ...p.settings, seed: 999 })?.id).toBe(p.id);
    }
    expect(vinylLabel({ ...VINYL_PRESETS[0]!.settings, seed: 1 })).toBe("Vinyl · Dusty vinyl");
    expect(sanitizeVinyl({ crackle: 500, seed: -3 }).crackle).toBe(100);
    expect(sanitizeVinyl({ crackle: Number.NaN }).crackle).toBeGreaterThan(0);
  });

  it("registered in tool finder and landing pages", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "vinyl-lofi");
    expect(tool?.slug).toBe("vinyl-lofi");
    expect(TOOL_PAGES["vinyl-lofi"]).toBeDefined();
  });
});
