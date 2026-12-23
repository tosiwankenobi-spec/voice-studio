import { describe, expect, it } from "vitest";
import {
  DEEP_VOICE_PRESETS,
  deepVoiceLabel,
  matchingDeepVoicePreset,
  renderDeepVoice,
  sanitizeDeepVoice,
} from "./deep-voice";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function tone(seconds: number, freq = 440, amp = 0.3): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

function bandPower(ch: Float32Array, lo: number, hi: number): number {
  let total = 0;
  for (let f = lo; f <= hi; f += 10) {
    const w = (2 * Math.PI * f) / SR;
    const coeff = 2 * Math.cos(w);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < ch.length; i++) {
      const s = ch[i]! + coeff * s1 - s2;
      s2 = s1; s1 = s;
    }
    total += s1 * s1 + s2 * s2 - coeff * s1 * s2;
  }
  return total;
}

const peak = (ch: Float32Array) => {
  let m = 0;
  for (const v of ch) m = Math.max(m, Math.abs(v));
  return m;
};

describe("deep voice maker", () => {
  it("all-zero settings are exact identity, shape kept", () => {
    const mono = tone(0.5);
    const out = renderDeepVoice([mono], SR, {
      semitones: 0, bass: 0, glue: 0, octave: 0, bandpass: 0,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(mono);
    expect(out[0]).not.toBe(mono);
  });

  it("-12 semitones moves a 440 Hz tone's energy near 220 Hz", () => {
    const [out] = renderDeepVoice([tone(1, 440)], SR, {
      semitones: -12, bass: 0, glue: 0, octave: 0, bandpass: 0,
    });
    expect(bandPower(out!, 180, 260)).toBeGreaterThan(bandPower(out!, 400, 480));
  });

  it("bass boost raises low-band energy", () => {
    const src = tone(1, 100, 0.2);
    const [plain] = renderDeepVoice([src], SR, {
      semitones: 0, bass: 0, glue: 0, octave: 0, bandpass: 0,
    });
    const [boosted] = renderDeepVoice([src], SR, {
      semitones: 0, bass: 12, glue: 0, octave: 0, bandpass: 0,
    });
    expect(bandPower(boosted!, 80, 120)).toBeGreaterThan(bandPower(plain!, 80, 120) * 1.5);
  });

  it("limiter ceiling respected at extreme settings", () => {
    const [out] = renderDeepVoice([tone(1, 220, 0.95)], SR, {
      semitones: -12, bass: 12, glue: 100, octave: 100, bandpass: 0,
    });
    expect(peak(out!)).toBeLessThanOrEqual(0.9);
  });

  it("presets sanitize, clamp and label", () => {
    expect(sanitizeDeepVoice({ semitones: -99 }).semitones).toBe(-12);
    expect(sanitizeDeepVoice({ semitones: 5 }).semitones).toBe(0);
    expect(sanitizeDeepVoice({ bass: 99 }).bass).toBe(12);
    for (const p of DEEP_VOICE_PRESETS) {
      expect(matchingDeepVoicePreset(p.settings)?.id).toBe(p.id);
      expect(deepVoiceLabel(p.settings)).toBe(`Deep voice · ${p.name}`);
    }
  });

  it("registered in the tool finder", () => {
    expect(STUDIO_TOOLS.some((t) => t.id === "deep-voice")).toBe(true);
    expect(searchTools("deep voice")[0]?.id).toBe("deep-voice");
  });
});
