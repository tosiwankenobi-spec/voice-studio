import { describe, expect, it } from "vitest";
import {
  WAH_DEFAULTS,
  WAH_PRESETS,
  matchingWahPreset,
  renderWah,
  sanitizeWah,
  wahFileName,
  wahFrequency,
  wahLabel,
  wahPositionAt,
  wahSummary,
} from "@/lib/wah-maker";
import { STUDIO_TOOLS } from "@/lib/tool-finder";
import { TOOL_PAGES } from "@/lib/tool-pages";

const SR = 44100;
const sine = (hz: number, seconds: number, amp = 0.5) => {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
};
const peak = (c: Float32Array) => Math.max(...Array.from(c, Math.abs));
const rms = (c: Float32Array) =>
  Math.sqrt(c.reduce((a, v) => a + v * v, 0) / Math.max(1, c.length));

describe("wah maker", () => {
  it("mix 0 is exact identity, length kept", () => {
    const input = [sine(440, 0.5), sine(220, 0.5)];
    const out = renderWah(input, SR, { ...WAH_DEFAULTS, mix: 0 });
    expect(out[0]).toEqual(input[0]);
    expect(out[1]!.length).toBe(input[1]!.length);
    expect(out[0]).not.toBe(input[0]);
  });

  it("frequency sweep is log and monotonic heel to toe", () => {
    expect(wahFrequency(0)).toBe(180);
    expect(wahFrequency(1)).toBe(4200);
    expect(wahFrequency(0.25)).toBeLessThan(wahFrequency(0.5));
    expect(wahFrequency(0.5)).toBeLessThan(wahFrequency(0.75));
    expect(wahFrequency(-1)).toBe(180);
    expect(wahFrequency(2)).toBe(4200);
  });

  it("envelope follower pushes position up with loudness and sensitivity", () => {
    const quiet = wahPositionAt(WAH_DEFAULTS, 0, 0.02);
    const loud = wahPositionAt(WAH_DEFAULTS, 0, 0.9);
    expect(loud).toBeGreaterThan(quiet + 0.2);
    const deaf = wahPositionAt({ ...WAH_DEFAULTS, sensitivity: 0 }, 0, 0.5);
    const keen = wahPositionAt({ ...WAH_DEFAULTS, sensitivity: 100 }, 0, 0.5);
    expect(keen).toBeGreaterThan(deaf);
    expect(wahPositionAt({ ...WAH_DEFAULTS, mode: "manual" }, 3, 1)).toBeCloseTo(0.35);
  });

  it("LFO position swings around centre by depth", () => {
    const s = { ...WAH_DEFAULTS, mode: "lfo" as const, position: 50, depth: 80, rate: 1 };
    expect(wahPositionAt(s, 0.25, 0)).toBeCloseTo(0.9);
    expect(wahPositionAt(s, 0.75, 0)).toBeCloseTo(0.1);
    expect(wahPositionAt({ ...s, depth: 0 }, 0.25, 0)).toBeCloseTo(0.5);
  });

  it("auto-wah render changes loud audio and stays under limiter", () => {
    const input = sine(300, 1, 0.9);
    const [out] = renderWah([input], SR, WAH_DEFAULTS);
    expect(out!.length).toBe(input.length);
    expect(peak(out!)).toBeLessThanOrEqual(0.8913);
    let diff = 0;
    for (let i = 0; i < input.length; i++) diff += Math.abs(out![i]! - input[i]!);
    expect(diff / input.length).toBeGreaterThan(0.01);
  });

  it("parked telephone bandpass favours mids over lows", () => {
    const preset = WAH_PRESETS.find((p) => p.id === "telephone-ish")!.settings;
    const low = renderWah([sine(90, 1)], SR, preset)[0]!;
    const mid = renderWah([sine(1000, 1)], SR, preset)[0]!;
    expect(rms(mid)).toBeGreaterThan(rms(low) * 2);
  });

  it("presets sanitize, match, label and summarize honestly", () => {
    for (const p of WAH_PRESETS) {
      expect(matchingWahPreset(p.settings)?.id).toBe(p.id);
      expect(wahLabel(p.settings)).toBe(`Wah · ${p.name}`);
    }
    expect(sanitizeWah({ position: 999, rate: 99, mode: "junk" as never })).toMatchObject({
      position: 100,
      rate: 8,
      mode: "auto",
    });
    expect(wahSummary(WAH_DEFAULTS)).toContain("not a vocoder");
    expect(wahFileName("take 1.wav", "mp3")).toBe("take 1-wah.mp3");
  });

  it("registered in finder and landing pages as free", () => {
    const entry = STUDIO_TOOLS.find((t) => t.id === "wah-maker");
    expect(entry?.slug).toBe("wah-maker");
    expect(entry?.paid).toBeUndefined();
    expect(TOOL_PAGES["wah-maker"]?.heading).toContain("Wah");
  });
});
