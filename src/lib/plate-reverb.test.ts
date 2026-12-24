import { describe, expect, it } from "vitest";
import {
  PLATE_DEFAULTS,
  PLATE_PRESETS,
  matchingPlatePreset,
  plateFeedback,
  plateFileName,
  plateLabel,
  plateSummary,
  plateTailSeconds,
  renderPlate,
  sanitizePlate,
} from "./plate-reverb";
import { toolById } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;
const impulse = (seconds = 1, amp = 0.5) => {
  const out = new Float32Array(Math.round(SR * seconds));
  out[0] = amp;
  return out;
};
const energy = (x: Float32Array, fromSec: number, toSec: number) => {
  let e = 0;
  for (let i = Math.round(fromSec * SR); i < Math.min(x.length, Math.round(toSec * SR)); i++)
    e += x[i]! ** 2;
  return e;
};

describe("plate reverb maker", () => {
  it("mix 0 is exact identity; empty input safe", () => {
    const src = [impulse(0.2)];
    expect(renderPlate(src, SR, { mix: 0 })[0]).toEqual(src[0]);
    expect(renderPlate([], SR, PLATE_DEFAULTS)).toEqual([]);
  });

  it("tank rings dense after the impulse and decays over time", () => {
    const [out] = renderPlate([impulse(2)], SR, {
      decay: 65,
      preDelayMs: 0,
      tone: 20,
      mix: 100,
      extendTail: false,
    });
    const early = energy(out!, 0.05, 0.4);
    const late = energy(out!, 1.2, 1.8);
    expect(early).toBeGreaterThan(0.0005);
    expect(late).toBeGreaterThan(0);
    expect(late).toBeLessThan(early);
    // Density: the wet tail is continuous, not sparse echoes —
    // most 10 ms windows in the first half-second carry signal.
    let active = 0;
    for (let w = 5; w < 50; w++) {
      if (energy(out!, w / 100, (w + 1) / 100) > 1e-8) active++;
    }
    expect(active).toBeGreaterThan(35);
  });

  it("higher decay rings longer (tail + late energy)", () => {
    expect(plateFeedback(100)).toBeGreaterThan(plateFeedback(0));
    expect(plateTailSeconds({ decay: 90, mix: 50, extendTail: true })).toBeGreaterThan(
      plateTailSeconds({ decay: 20, mix: 50, extendTail: true }),
    );
    const base = { preDelayMs: 0, tone: 20, mix: 100, extendTail: false };
    const [short] = renderPlate([impulse(2)], SR, { ...base, decay: 10 });
    const [long] = renderPlate([impulse(2)], SR, { ...base, decay: 90 });
    expect(energy(long!, 1.0, 1.8)).toBeGreaterThan(energy(short!, 1.0, 1.8) * 2);
  });

  it("pre-delay holds the wash back", () => {
    const base = { decay: 60, tone: 20, mix: 100, extendTail: false };
    const [now] = renderPlate([impulse(1)], SR, { ...base, preDelayMs: 0 });
    const [later] = renderPlate([impulse(1)], SR, { ...base, preDelayMs: 200 });
    // First 100 ms: immediate plate has wet, pre-delayed is dry-only
    // (impulse at 0, then silence until the wash arrives).
    expect(energy(now!, 0.02, 0.1)).toBeGreaterThan(energy(later!, 0.02, 0.1) * 5);
    expect(energy(later!, 0.25, 0.5)).toBeGreaterThan(0);
  });

  it("tail extends when asked, cuts when same-length, and is capped", () => {
    const settings = { decay: 80, mix: 50 };
    expect(plateTailSeconds({ ...settings, extendTail: true })).toBeGreaterThan(0.5);
    expect(plateTailSeconds({ ...settings, extendTail: false })).toBe(0);
    const [extended] = renderPlate([impulse(0.5)], SR, { ...settings, extendTail: true });
    expect(extended!.length).toBeGreaterThan(Math.round(0.5 * SR));
    const [cut] = renderPlate([impulse(0.5)], SR, { ...settings, extendTail: false });
    expect(cut!.length).toBe(Math.round(0.5 * SR));
    expect(plateTailSeconds({ decay: 100, mix: 50, extendTail: true })).toBeLessThanOrEqual(8);
    expect(energy(extended!, 0.55, 1.0)).toBeGreaterThan(0);
  });

  it("dark tone strips high frequency from the wet vs bright", () => {
    const src = new Float32Array(SR);
    let seed = 42;
    for (let i = 0; i < 480; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      src[i] = (seed / 2147483648 - 0.5) * 0.8;
    }
    const hf = (x: Float32Array) => {
      let e = 0;
      for (let i = Math.round(0.15 * SR) + 1; i < Math.round(0.6 * SR); i++)
        e += (x[i]! - x[i - 1]!) ** 2;
      return e;
    };
    const base = { decay: 60, preDelayMs: 0, mix: 100, extendTail: false };
    const [dark] = renderPlate([src], SR, { ...base, tone: -50 });
    const [bright] = renderPlate([src], SR, { ...base, tone: 50 });
    expect(hf(dark!)).toBeLessThan(hf(bright!) * 0.6);
  });

  it("limiter keeps peaks at or under -1 dB; stereo stays stereo", () => {
    const loud = new Float32Array(SR).fill(0.95);
    const out = renderPlate([loud, loud.slice()], SR, {
      decay: 100,
      preDelayMs: 0,
      tone: 50,
      mix: 100,
      extendTail: true,
    });
    expect(out).toHaveLength(2);
    for (const channel of out) {
      let peak = 0;
      for (const v of channel) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 0.001);
    }
  });

  it("presets, sanitize, labels and summary are honest", () => {
    expect(PLATE_PRESETS.map((p) => p.name)).toEqual([
      "Vocal plate",
      "Snare plate",
      "Vintage dark plate",
      "Ambient wash",
    ]);
    for (const p of PLATE_PRESETS) expect(matchingPlatePreset(p.settings)?.id).toBe(p.id);
    expect(sanitizePlate({ decay: 9999, preDelayMs: -5, mix: 500 })).toMatchObject({
      decay: 100,
      preDelayMs: 0,
      mix: 100,
    });
    expect(plateLabel(PLATE_DEFAULTS)).toBe("Plate · Vocal plate");
    expect(plateLabel({ ...PLATE_DEFAULTS, decay: 63 })).toBe("Plate · Custom");
    expect(plateFileName("take 1.wav", "mp3")).toBe("take 1-plate-reverb.mp3");
    expect(plateSummary(PLATE_DEFAULTS)).toMatch(/not a modelled plate/);
    expect(plateSummary({ ...PLATE_DEFAULTS, mix: 0 })).toMatch(/unchanged/);
  });

  it("registered in tool finder and landing pages", () => {
    const tool = toolById("plate-reverb");
    expect(tool?.slug).toBe("plate-reverb");
    expect(tool?.category).toBe("Effects");
    expect(TOOL_PAGES["plate-reverb"]?.heading).toMatch(/Plate/);
  });
});
