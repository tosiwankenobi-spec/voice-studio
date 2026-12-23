import { describe, expect, it } from "vitest";
import {
  analyzeDynamicEq,
  DEFAULT_DYNAMIC_EQ,
  DYNAMIC_EQ_PRESETS,
  dynamicEqFileName,
  dynamicEqLabel,
  dynamicEqPresetId,
  dynamicEqSummary,
  isDynamicEqIdentity,
  renderDynamicEq,
  sanitizeDynamicEq,
  type DynamicEqSettings,
} from "@/lib/dynamic-eq";

const SR = 44100;

function sine(freq: number, amp: number, seconds = 1): Float32Array[] {
  const n = Math.round(SR * seconds);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return [ch];
}

function rms(ch: Float32Array): number {
  let sum = 0;
  for (const v of ch) sum += v * v;
  return Math.sqrt(sum / ch.length);
}

const only = (index: number, thresholdDb: number, amountDb: number): DynamicEqSettings => ({
  bands: [0, 1, 2].map((i) => ({
    enabled: i === index,
    thresholdDb,
    amountDb,
  })) as DynamicEqSettings["bands"],
  autoLevel: false,
});

describe("dynamic-eq sanitize/presets/labels", () => {
  it("clamps junk to sane ranges", () => {
    const s = sanitizeDynamicEq({
      bands: [
        { enabled: true, thresholdDb: -999, amountDb: 999 },
        { enabled: false, thresholdDb: Number.NaN, amountDb: -999 },
        // @ts-expect-error junk band
        null,
      ],
      autoLevel: false,
    });
    expect(s.bands[0]).toEqual({ enabled: true, thresholdDb: -48, amountDb: 12 });
    expect(s.bands[1]!.amountDb).toBe(-12);
    expect(s.bands[2]).toEqual(DEFAULT_DYNAMIC_EQ.bands[2]);
    expect(s.autoLevel).toBe(false);
  });

  it("presets match exactly, tweaks become custom", () => {
    for (const p of DYNAMIC_EQ_PRESETS) {
      expect(dynamicEqPresetId(structuredClone(p.settings))).toBe(p.id);
      expect(dynamicEqLabel(structuredClone(p.settings))).toBe(`Dynamic EQ · ${p.label}`);
    }
    const tweaked = structuredClone(DEFAULT_DYNAMIC_EQ);
    tweaked.bands[2]!.amountDb = -7;
    expect(dynamicEqPresetId(tweaked)).toBe("custom");
    expect(dynamicEqLabel(tweaked)).toBe("Dynamic EQ · custom");
    expect(dynamicEqFileName("My Clip.WAV", DEFAULT_DYNAMIC_EQ, "mp3")).toBe(
      "my-clip-dynamic-eq-de-harsh.mp3",
    );
    expect(dynamicEqSummary(DEFAULT_DYNAMIC_EQ)).toContain("Harshness (around 3.5 kHz)");
  });
});

describe("dynamic-eq render", () => {
  it("all bands disabled is an exact identity copy", () => {
    const input = sine(3500, 0.8);
    const settings: DynamicEqSettings = {
      bands: DEFAULT_DYNAMIC_EQ.bands.map((b) => ({
        ...b,
        enabled: false,
      })) as DynamicEqSettings["bands"],
      autoLevel: true,
    };
    expect(isDynamicEqIdentity(settings)).toBe(true);
    const out = renderDynamicEq(input, SR, settings);
    expect(out.identity).toBe(true);
    expect(out.channels[0]).toEqual(input[0]);
    expect(dynamicEqLabel(settings)).toBe("Dynamic EQ · unchanged");
  });

  it("zero amount is identity too", () => {
    const input = sine(100, 0.8);
    const out = renderDynamicEq(input, SR, only(0, -20, 0));
    expect(out.identity).toBe(true);
    expect(out.channels[0]).toEqual(input[0]);
  });

  it("harsh band cuts a loud 3.5 kHz tone", () => {
    const input = sine(3500, 0.8);
    const out = renderDynamicEq(input, SR, only(2, -20, -6));
    expect(out.identity).toBe(false);
    expect(out.bands[2]!.maxMoveDb).toBeGreaterThan(5);
    // Steady-state second half is clearly quieter than the input.
    const tailIn = rms(input[0]!.subarray(SR / 2));
    const tailOut = rms(out.channels[0]!.subarray(SR / 2));
    expect(tailOut).toBeLessThan(tailIn * 0.75);
  });

  it("quiet 3.5 kHz content is untouched", () => {
    const input = sine(3500, 0.01); // about -40 dBFS, under threshold
    const out = renderDynamicEq(input, SR, only(2, -20, -6));
    expect(out.bands[2]!.maxMoveDb).toBeLessThan(0.1);
    const ratio = rms(out.channels[0]!) / rms(input[0]!);
    expect(ratio).toBeGreaterThan(0.99);
    expect(ratio).toBeLessThan(1.01);
  });

  it("boom band leaves a loud 3.5 kHz tone alone", () => {
    const input = sine(3500, 0.8);
    const stats = analyzeDynamicEq(input, SR, only(0, -20, -8));
    expect(stats[0]!.maxMoveDb).toBeLessThan(0.5);
    const out = renderDynamicEq(input, SR, only(0, -20, -8));
    const ratio = rms(out.channels[0]!.subarray(SR / 2)) / rms(input[0]!.subarray(SR / 2));
    expect(ratio).toBeGreaterThan(0.95);
  });

  it("positive amount boosts only when loud", () => {
    const loud = renderDynamicEq(sine(300, 0.5), SR, only(1, -20, 6));
    expect(rms(loud.channels[0]!.subarray(SR / 2))).toBeGreaterThan(
      rms(sine(300, 0.5)[0]!.subarray(SR / 2)) * 1.2,
    );
    const quiet = renderDynamicEq(sine(300, 0.01), SR, only(1, -20, 6));
    expect(quiet.bands[1]!.maxMoveDb).toBeLessThan(0.1);
  });

  it("auto level-match restores LUFS and ceiling holds", () => {
    const input = sine(3500, 0.8);
    const settings = { ...only(2, -20, -9), autoLevel: true };
    const out = renderDynamicEq(input, SR, settings);
    expect(Math.abs(out.lufsAfter - out.lufsBefore)).toBeLessThan(1.5);
    let peak = 0;
    for (const v of out.channels[0]!) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
  });

  it("silence stays finite silence", () => {
    const out = renderDynamicEq([new Float32Array(SR)], SR, DEFAULT_DYNAMIC_EQ);
    expect(out.channels[0]!.every((v) => v === 0)).toBe(true);
    expect(out.bands.every((b) => b.maxMoveDb === 0)).toBe(true);
  });
});
