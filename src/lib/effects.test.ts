import { describe, expect, it } from "vitest";
import {
  EFFECT_PRESETS,
  MAX_TAIL_SECONDS,
  combFeedback,
  effectFileName,
  effectLabel,
  effectOutputSeconds,
  effectPreset,
  effectTailSeconds,
  formatWet,
  presetEffectSettings,
  renderEffects,
  reverbRt60,
  sanitizeEffectSettings,
  type EffectSettings,
} from "./effects";

const RATE = 44100;

function sine(samples: number, freq = 440, amp = 0.5): Float32Array {
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

function impulse(samples: number, amp = 0.9): Float32Array {
  const out = new Float32Array(samples);
  out[0] = amp;
  return out;
}

function windowRms(ch: Float32Array, startSec: number, endSec: number): number {
  const start = Math.floor(startSec * RATE);
  const end = Math.min(ch.length, Math.floor(endSec * RATE));
  let sum = 0;
  for (let i = start; i < end; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, end - start));
}

function peak(ch: Float32Array): number {
  let p = 0;
  for (const v of ch) p = Math.max(p, Math.abs(v));
  return p;
}

const settings = (patch: Partial<EffectSettings>): EffectSettings =>
  sanitizeEffectSettings({ presetId: "hall", ...patch });

describe("effects presets and settings", () => {
  it("presets are in range and cover reverb, echo and radio", () => {
    const kinds = new Set(EFFECT_PRESETS.map((p) => p.kind));
    expect(kinds).toEqual(new Set(["reverb", "echo", "radio"]));
    for (const p of EFFECT_PRESETS) {
      const s = sanitizeEffectSettings(presetEffectSettings(p.id));
      expect(s.wet).toBe(p.wet);
      expect(s.decay).toBeGreaterThanOrEqual(0);
      expect(s.decay).toBeLessThanOrEqual(1);
      expect(s.feedback).toBeLessThanOrEqual(0.8);
    }
    expect(effectPreset("nonsense").id).toBe("hall");
  });

  it("sanitizes junk and clamps sliders", () => {
    const s = sanitizeEffectSettings({
      presetId: "cave-echo",
      wet: 5,
      decay: Number.NaN,
      delayMs: 99999,
      feedback: -2,
    });
    expect(s.wet).toBe(0.8);
    expect(s.decay).toBe(effectPreset("cave-echo").decay);
    expect(s.delayMs).toBe(800);
    expect(s.feedback).toBe(0);
    // Radio may blend fully to the filtered sound.
    expect(sanitizeEffectSettings({ presetId: "old-radio", wet: 1 }).wet).toBe(1);
  });

  it("labels and filenames name the preset", () => {
    expect(effectLabel(presetEffectSettings("hall"))).toBe("Reverb · Hall");
    expect(effectLabel(presetEffectSettings("slapback"))).toBe("Echo · Slapback");
    expect(effectFileName("My take.wav", presetEffectSettings("cathedral"), "mp3")).toBe(
      "My take - cathedral.mp3",
    );
    expect(formatWet(0.28)).toBe("28%");
  });
});

describe("tail maths", () => {
  it("reverb tail grows with decay and includes pre-delay", () => {
    const small = effectTailSeconds(presetEffectSettings("small-room"), RATE);
    const hall = effectTailSeconds(presetEffectSettings("hall"), RATE);
    const cathedral = effectTailSeconds(presetEffectSettings("cathedral"), RATE);
    expect(small).toBeGreaterThan(0.3);
    expect(hall).toBeGreaterThan(small);
    expect(cathedral).toBeGreaterThan(hall);
    expect(cathedral).toBeLessThanOrEqual(MAX_TAIL_SECONDS);
    expect(reverbRt60(0, RATE)).toBeLessThan(reverbRt60(1, RATE));
    expect(combFeedback(0)).toBeCloseTo(0.75);
    expect(combFeedback(1)).toBeCloseTo(0.97);
  });

  it("echo tail is repeats to -60 dB, capped; radio and wet 0 have none", () => {
    // 320ms, feedback 0.55: ceil(log(0.001)/log(0.55)) = 12 repeats.
    expect(effectTailSeconds(presetEffectSettings("cave-echo"), RATE)).toBeCloseTo(12 * 0.32, 5);
    const wild = sanitizeEffectSettings({
      presetId: "cave-echo",
      wet: 0.5,
      delayMs: 800,
      feedback: 0.8,
    });
    expect(effectTailSeconds(wild, RATE)).toBe(MAX_TAIL_SECONDS);
    expect(effectTailSeconds(presetEffectSettings("old-radio"), RATE)).toBe(0);
    expect(effectTailSeconds(settings({ wet: 0 }), RATE)).toBe(0);
    expect(effectOutputSeconds(4, presetEffectSettings("hall"), RATE)).toBeCloseTo(
      4 + effectTailSeconds(presetEffectSettings("hall"), RATE),
      5,
    );
  });

  it("render length is input plus tail", () => {
    const input = sine(RATE); // 1s
    const s = presetEffectSettings("hall");
    const [out] = renderEffects([input], RATE, s);
    expect(out!.length).toBe(RATE + Math.round(effectTailSeconds(s, RATE) * RATE));
    const [radio] = renderEffects([input], RATE, presetEffectSettings("old-radio"));
    expect(radio!.length).toBe(RATE);
  });
});

describe("render DSP", () => {
  it("wet 0 is exact identity with no tail", () => {
    const input = sine(RATE, 440, 0.95);
    const [out] = renderEffects([input], RATE, settings({ wet: 0 }));
    expect(out!.length).toBe(input.length);
    expect(Array.from(out!)).toEqual(Array.from(input));
  });

  it("reverb impulse response decays window over window", () => {
    const s = sanitizeEffectSettings({ presetId: "cathedral", wet: 0.8 });
    const [out] = renderEffects([impulse(RATE)], RATE, s);
    // Skip the dry impulse itself; compare successive half-seconds.
    const early = windowRms(out!, 0.05, 0.55);
    const mid = windowRms(out!, 1.05, 1.55);
    const late = windowRms(out!, 2.55, 3.05);
    expect(early).toBeGreaterThan(0);
    expect(mid).toBeLessThan(early);
    expect(late).toBeLessThan(mid);
    // Tail is audible past the 1s input end.
    expect(windowRms(out!, 1.2, 1.7)).toBeGreaterThan(0);
  });

  it("bigger decay rings longer than small decay", () => {
    const small = sanitizeEffectSettings({ presetId: "hall", wet: 0.8, decay: 0 });
    const vast = sanitizeEffectSettings({ presetId: "hall", wet: 0.8, decay: 1 });
    const [a] = renderEffects([impulse(RATE)], RATE, small);
    const [b] = renderEffects([impulse(RATE)], RATE, vast);
    expect(b!.length).toBeGreaterThan(a!.length);
    expect(windowRms(b!, 2.0, 2.5)).toBeGreaterThan(windowRms(a!, 2.0, 2.5));
  });

  it("echo repeats land on the delay interval and decay by feedback", () => {
    const s = sanitizeEffectSettings({
      presetId: "cave-echo",
      wet: 0.8,
      delayMs: 200,
      feedback: 0.5,
    });
    const [out] = renderEffects([impulse(RATE)], RATE, s);
    const at = (sec: number) => Math.abs(out![Math.round(sec * RATE)]!);
    const quiet = (sec: number) => windowRms(out!, sec - 0.05, sec + 0.05);
    // Repeats at 0.2/0.4/0.6s, silence between them.
    expect(at(0.2)).toBeGreaterThan(0.1);
    expect(at(0.4)).toBeGreaterThan(0.03);
    expect(at(0.4)).toBeLessThan(at(0.2));
    expect(at(0.6)).toBeLessThan(at(0.4));
    expect(quiet(0.3)).toBeLessThan(0.01);
    // Feedback ratio roughly halves each repeat (loop damping spreads
    // the impulse a little, so allow a wide band).
    expect(at(0.4) / at(0.2)).toBeGreaterThan(0.25);
    expect(at(0.4) / at(0.2)).toBeLessThan(0.75);
  });

  it("radio strips low rumble and keeps voice-band tone", () => {
    const s = presetEffectSettings("old-radio");
    const [low] = renderEffects([sine(RATE, 60, 0.5)], RATE, s);
    const [voice] = renderEffects([sine(RATE, 1000, 0.5)], RATE, s);
    // Measure after filter settle.
    expect(windowRms(low!, 0.5, 1)).toBeLessThan(0.05);
    expect(windowRms(voice!, 0.5, 1)).toBeGreaterThan(0.15);
  });

  it("never clips past the -1 dB ceiling and never NaNs", () => {
    const hot = sine(RATE * 2, 440, 0.99);
    for (const p of EFFECT_PRESETS) {
      const [out] = renderEffects([hot], RATE, { ...presetEffectSettings(p.id), wet: 0.8 });
      expect(peak(out!)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
      expect(out!.every((v) => Number.isFinite(v))).toBe(true);
    }
  });

  it("silence, empty and stereo inputs are safe and aligned", () => {
    const s = presetEffectSettings("hall");
    const [silent] = renderEffects([new Float32Array(RATE)], RATE, s);
    expect(peak(silent!)).toBe(0);
    expect(renderEffects([], RATE, s)).toEqual([]);
    const [empty] = renderEffects([new Float32Array(0)], RATE, s);
    expect(empty!.length).toBe(0);
    const stereo = renderEffects([sine(RATE), sine(RATE, 330)], RATE, s);
    expect(stereo).toHaveLength(2);
    expect(stereo[0]!.length).toBe(stereo[1]!.length);
    // Stereo spread means the wet tails differ between channels.
    const tailA = windowRms(stereo[0]!, 1.1, 1.4);
    const tailB = windowRms(stereo[1]!, 1.1, 1.4);
    expect(tailA).toBeGreaterThan(0);
    expect(tailB).toBeGreaterThan(0);
  });
});
