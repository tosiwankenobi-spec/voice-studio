import { describe, expect, it } from "vitest";
import {
  EIGHT_D_PRESETS,
  eightDFileName,
  eightDLabel,
  eightDOrbitSeconds,
  matchingEightDPreset,
  renderEightD,
  sanitizeEightD,
} from "./eight-d-audio";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function tone(seconds: number, freq = 440, amp = 0.3): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

const energy = (ch: Float32Array, from = 0, to = ch.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += ch[i]! * ch[i]!;
  return sum;
};

describe("8D audio maker", () => {
  it("depth 0 is an exact identity, shape kept", () => {
    const mono = tone(0.5);
    const [out] = renderEightD([mono], SR, { depth: 0 });
    expect(out).toEqual(mono);
    expect(out).not.toBe(mono);
    const stereo = renderEightD([tone(0.5), tone(0.5, 220)], SR, { depth: 0 });
    expect(stereo).toHaveLength(2);
  });

  it("pan energy alternates sides over one orbit", () => {
    // 0.25 Hz = 4s orbit; first half swings right, second half left.
    const [l, r] = renderEightD([tone(4)], SR, { speedHz: 0.25, depth: 100, direction: 1 });
    const half = Math.floor(l!.length / 2);
    expect(energy(r!, 0, half)).toBeGreaterThan(energy(l!, 0, half) * 2);
    expect(energy(l!, half)).toBeGreaterThan(energy(r!, half) * 2);
  });

  it("equal-power panning roughly preserves total energy", () => {
    const src = tone(4);
    const [l, r] = renderEightD([src], SR, { speedHz: 0.25, depth: 100, direction: 1 });
    // Two channels at centre-normalized gains: total ≈ 2x mono energy.
    const total = energy(l!) + energy(r!);
    expect(total).toBeGreaterThan(energy(src) * 2 * 0.8);
    expect(total).toBeLessThan(energy(src) * 2 * 1.05);
  });

  it("direction reverses which side leads", () => {
    const [l, r] = renderEightD([tone(4)], SR, { speedHz: 0.25, depth: 100, direction: -1 });
    const half = Math.floor(l!.length / 2);
    expect(energy(l!, 0, half)).toBeGreaterThan(energy(r!, 0, half) * 2);
  });

  it("mono becomes stereo and the limiter ceiling holds on hot input", () => {
    const out = renderEightD([tone(2, 440, 0.99)], SR, { speedHz: 0.5, depth: 100 });
    expect(out).toHaveLength(2);
    const ceiling = Math.pow(10, -1 / 20) + 1e-4;
    for (const ch of out) {
      let peak = 0;
      for (const v of ch) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(ceiling);
    }
  });

  it("presets, sanitize, orbit maths and labels", () => {
    expect(EIGHT_D_PRESETS.map((p) => p.name)).toEqual([
      "Slow orbit",
      "Classic 8D",
      "Fast spin",
      "Gentle sway",
    ]);
    const clean = sanitizeEightD({ speedHz: 99, depth: -5, direction: -1 });
    expect(clean.speedHz).toBe(2);
    expect(clean.depth).toBe(0);
    expect(clean.direction).toBe(-1);
    expect(sanitizeEightD({ speedHz: Number.NaN }).speedHz).toBeGreaterThan(0);
    expect(eightDOrbitSeconds({ speedHz: 0.25 })).toBeCloseTo(4);
    expect(matchingEightDPreset({ speedHz: 0.15, depth: 100, direction: -1 })?.name).toBe(
      "Classic 8D",
    );
    expect(eightDLabel({ speedHz: 0.15, depth: 100, direction: 1 })).toBe(
      "8D audio · Classic 8D",
    );
    expect(eightDFileName("song.mp3", "wav")).toBe("song-8d-audio.wav");
  });

  it("is registered in the tool finder", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "8d-audio");
    expect(tool?.slug).toBe("8d-audio");
    expect(tool?.category).toBe("Effects");
    expect(searchTools("8d audio")[0]?.id).toBe("8d-audio");
    expect(searchTools("rotating stereo")[0]?.id).toBe("8d-audio");
  });
});
