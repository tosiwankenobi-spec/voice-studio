import { describe, expect, it } from "vitest";
import {
  CHORUS_DEFAULTS,
  CHORUS_PRESETS,
  chorusLabel,
  chorusSummary,
  matchingChorusPreset,
  renderChorus,
  sanitizeChorus,
} from "./chorus-maker";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Goertzel energy at one frequency. */
function energyAt(channel: Float32Array, freq: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < channel.length; i++) {
    const angle = (2 * Math.PI * freq * i) / SR;
    re += channel[i]! * Math.cos(angle);
    im -= channel[i]! * Math.sin(angle);
  }
  return (re * re + im * im) / (channel.length * channel.length);
}

describe("chorus maker", () => {
  it("mix 0 is exact identity, shape kept", () => {
    const dry = sine(440, 0.5);
    const out = renderChorus([dry], SR, { ...CHORUS_DEFAULTS, mix: 0 });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(dry);
    expect(out[0]).not.toBe(dry);
  });

  it("modulation spreads energy into sidebands around the dry tone", () => {
    const dry = sine(440, 2);
    const [wet] = renderChorus([dry], SR, {
      rateHz: 2,
      depthMs: 8,
      voices: 1,
      mix: 0.8,
      feedback: 0,
    });
    // LFO at 2 Hz puts sidebands at 440 ± 2, ±4…; dry has none there.
    const drySide = energyAt(dry, 438) + energyAt(dry, 442);
    const wetSide = energyAt(wet!, 438) + energyAt(wet!, 442);
    expect(wetSide).toBeGreaterThan(drySide * 10);
    expect(wetSide).toBeGreaterThan(0.0001);
    // And the render is not just the dry tone scaled.
    expect(wet).not.toEqual(dry);
  });

  it("stereo voices decorrelate the channels from a mono source", () => {
    const dry = sine(330, 2);
    const out = renderChorus([dry], SR, {
      rateHz: 0.8,
      depthMs: 6,
      voices: 4,
      mix: 0.6,
      feedback: 0.1,
    });
    expect(out).toHaveLength(2);
    const [l, r] = out as [Float32Array, Float32Array];
    let dot = 0;
    let el = 0;
    let er = 0;
    for (let i = SR / 2; i < l.length; i++) {
      dot += l[i]! * r[i]!;
      el += l[i]! * l[i]!;
      er += r[i]! * r[i]!;
    }
    const correlation = dot / Math.sqrt(el * er);
    expect(correlation).toBeLessThan(0.99);
    expect(el).toBeGreaterThan(0);
    expect(er).toBeGreaterThan(0);
  });

  it("limiter ceiling holds at extreme settings", () => {
    const loud = sine(220, 1, 1);
    const out = renderChorus([loud, loud], SR, {
      rateHz: 5,
      depthMs: 15,
      voices: 4,
      mix: 0.8,
      feedback: 0.5,
    });
    const ceiling = Math.pow(10, -1 / 20) + 1e-4;
    for (const channel of out) {
      for (const sample of channel) expect(Math.abs(sample)).toBeLessThanOrEqual(ceiling);
    }
  });

  it("presets sanitize, clamp junk and label", () => {
    expect(CHORUS_PRESETS.map((p) => p.name)).toEqual([
      "Gentle chorus",
      "80s chorus",
      "Ensemble",
      "Detune widen",
    ]);
    for (const preset of CHORUS_PRESETS) {
      expect(matchingChorusPreset(preset.settings)?.id).toBe(preset.id);
      expect(chorusLabel(preset.settings)).toBe(`Chorus · ${preset.name}`);
    }
    const junk = sanitizeChorus({
      rateHz: 99,
      depthMs: -3,
      voices: 9,
      mix: 2,
      feedback: Number.NaN,
    });
    expect(junk).toEqual({
      rateHz: 5,
      depthMs: 0,
      voices: 4,
      mix: 0.8,
      feedback: CHORUS_DEFAULTS.feedback,
    });
    expect(chorusLabel({ ...CHORUS_DEFAULTS, rateHz: 1.23 })).toBe("Chorus · Custom");
    expect(chorusSummary({ ...CHORUS_DEFAULTS, mix: 0 })).toMatch(/unchanged/);
    expect(chorusSummary(CHORUS_DEFAULTS)).toMatch(/doubler/);
  });

  it("is registered in the tool finder", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "chorus-maker");
    expect(tool?.slug).toBe("chorus-maker");
    expect(tool?.category).toBe("Effects");
    expect(searchTools("chorus effect")[0]?.id).toBe("chorus-maker");
    expect(searchTools("ensemble effect")[0]?.id).toBe("chorus-maker");
  });
});
