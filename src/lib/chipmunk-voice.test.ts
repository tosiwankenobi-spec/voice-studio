import { describe, expect, it } from "vitest";
import {
  CHIPMUNK_PRESETS,
  chipmunkLabel,
  chipmunkOutputSeconds,
  matchingChipmunkPreset,
  renderChipmunk,
  sanitizeChipmunk,
} from "./chipmunk-voice";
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

describe("chipmunk voice maker", () => {
  it("all-zero settings are exact identity, shape kept", () => {
    const mono = tone(0.5);
    const out = renderChipmunk([mono], SR, { semitones: 0, brightness: 0, speedUp: false });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(mono);
    expect(out[0]).not.toBe(mono);
  });

  it("+12 semitones moves a 440 Hz tone's energy near 880 Hz", () => {
    const [out] = renderChipmunk([tone(1, 440)], SR, {
      semitones: 12, brightness: 0, speedUp: false,
    });
    expect(out!.length).toBe(SR);
    expect(bandPower(out!, 800, 960)).toBeGreaterThan(bandPower(out!, 400, 480));
  });

  it("speed-up varispeed shortens the clip and raises pitch", () => {
    const [out] = renderChipmunk([tone(1, 440)], SR, {
      semitones: 12, brightness: 0, speedUp: true,
    });
    expect(out!.length).toBeLessThan(SR * 0.6);
    expect(bandPower(out!, 800, 960)).toBeGreaterThan(bandPower(out!, 400, 480));
    expect(chipmunkOutputSeconds(10, { semitones: 12, speedUp: true })).toBeCloseTo(5);
    expect(chipmunkOutputSeconds(10, { semitones: 12, speedUp: false })).toBe(10);
  });

  it("brightness raises high-band energy", () => {
    const src = tone(1, 6000, 0.2);
    const [plain] = renderChipmunk([src], SR, { semitones: 0, brightness: 0, speedUp: false });
    const [bright] = renderChipmunk([src], SR, { semitones: 0, brightness: 12, speedUp: false });
    expect(bandPower(bright!, 5600, 6400)).toBeGreaterThan(bandPower(plain!, 5600, 6400) * 1.5);
  });

  it("limiter ceiling respected at extreme settings", () => {
    const [out] = renderChipmunk([tone(1, 440, 0.95)], SR, {
      semitones: 12, brightness: 12, speedUp: false,
    });
    expect(peak(out!)).toBeLessThanOrEqual(0.9);
  });

  it("presets sanitize, clamp and label", () => {
    expect(sanitizeChipmunk({ semitones: 99 }).semitones).toBe(12);
    expect(sanitizeChipmunk({ semitones: -5 }).semitones).toBe(0);
    expect(sanitizeChipmunk({ brightness: 99 }).brightness).toBe(12);
    for (const p of CHIPMUNK_PRESETS) {
      expect(matchingChipmunkPreset(p.settings)?.id).toBe(p.id);
      expect(chipmunkLabel(p.settings)).toBe(`Chipmunk · ${p.name}`);
    }
  });

  it("registered in the tool finder", () => {
    expect(STUDIO_TOOLS.some((t) => t.id === "chipmunk-voice")).toBe(true);
    expect(searchTools("chipmunk voice")[0]?.id).toBe("chipmunk-voice");
  });
});
