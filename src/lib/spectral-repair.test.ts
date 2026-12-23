import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPECTRAL_REPAIR,
  isSpectralRepairIdentity,
  regionWeight,
  renderSpectralRepair,
  sanitizeRegion,
  sanitizeRegions,
  sanitizeSpectralRepair,
  SPECTRAL_GUIDES,
  spectralRepairFileName,
  spectralRepairLabel,
  spectralRepairSummary,
  type RepairRegion,
} from "./spectral-repair";
import { searchTools, toolById } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 44100;

function tone(seconds: number, hz: number, amp: number, burst?: [number, number, number]) {
  const n = Math.round(seconds * SR);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    ch[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
    if (burst) {
      const t = i / SR;
      if (t >= burst[0] && t <= burst[1])
        ch[i]! += burst[2] * Math.sin((2 * Math.PI * 3000 * i) / SR);
    }
  }
  return ch;
}

function rms(ch: Float32Array, fromSec: number, toSec: number) {
  const a = Math.round(fromSec * SR);
  const b = Math.min(ch.length, Math.round(toSec * SR));
  let s = 0;
  for (let i = a; i < b; i++) s += ch[i]! * ch[i]!;
  return Math.sqrt(s / Math.max(1, b - a));
}

/** RMS of the 3 kHz component via Goertzel-ish correlation. */
function bandRms(ch: Float32Array, hz: number, fromSec: number, toSec: number) {
  const a = Math.round(fromSec * SR);
  const b = Math.min(ch.length, Math.round(toSec * SR));
  let re = 0;
  let im = 0;
  for (let i = a; i < b; i++) {
    const phase = (2 * Math.PI * hz * i) / SR;
    re += ch[i]! * Math.cos(phase);
    im += ch[i]! * Math.sin(phase);
  }
  return (2 * Math.hypot(re, im)) / Math.max(1, b - a) / Math.SQRT2;
}

const BEEP: RepairRegion = { startSec: 0.9, endSec: 1.1, lowHz: 2400, highHz: 3800 };

describe("spectral repair sanitize/labels", () => {
  it("clamps settings and regions, drops collapsed regions", () => {
    expect(sanitizeSpectralRepair({ strength: 500, feather: -3 })).toEqual({
      strength: 100,
      feather: 0,
    });
    expect(sanitizeSpectralRepair({ strength: NaN, feather: NaN })).toEqual(
      DEFAULT_SPECTRAL_REPAIR,
    );
    expect(sanitizeRegion({ startSec: 2, endSec: 1, lowHz: 4000, highHz: 1000 })).toEqual({
      startSec: 1,
      endSec: 2,
      lowHz: 1000,
      highHz: 4000,
    });
    expect(sanitizeRegion({ startSec: 1, endSec: 1.005, lowHz: 100, highHz: 200 })).toBeNull();
    expect(
      sanitizeRegions([BEEP, { startSec: 0, endSec: 0, lowHz: 0, highHz: 0 }], 2),
    ).toHaveLength(1);
    expect(sanitizeRegions(Array.from({ length: 30 }, () => BEEP))).toHaveLength(20);
  });

  it("labels, summary, filename and guides", () => {
    expect(spectralRepairLabel([BEEP])).toBe("Spectral repair · 1 region");
    expect(spectralRepairLabel([BEEP, BEEP])).toBe("Spectral repair · 2 regions");
    expect(spectralRepairSummary([BEEP], DEFAULT_SPECTRAL_REPAIR)).toContain("2400–3800 Hz");
    expect(spectralRepairFileName("take.mp3", [BEEP], "wav")).toBe(
      "take-spectral-repair-1regions.wav",
    );
    expect(SPECTRAL_GUIDES.map((g) => g.id)).toEqual(["beep", "phone-ring", "chair-squeak"]);
    expect(isSpectralRepairIdentity([], DEFAULT_SPECTRAL_REPAIR)).toBe(true);
    expect(isSpectralRepairIdentity([BEEP], { strength: 0, feather: 50 })).toBe(true);
    expect(isSpectralRepairIdentity([BEEP], DEFAULT_SPECTRAL_REPAIR)).toBe(false);
  });

  it("feather weight is 1 inside, 0 far outside, smooth at edges", () => {
    expect(regionWeight(BEEP, 1.0, 3000, 50)).toBeGreaterThan(0.9);
    expect(regionWeight(BEEP, 0.2, 3000, 50)).toBe(0);
    expect(regionWeight(BEEP, 1.0, 200, 50)).toBe(0);
    const edge = regionWeight(BEEP, 0.9, 3000, 50);
    expect(edge).toBeGreaterThan(0.2);
    expect(edge).toBeLessThan(0.8);
    expect(regionWeight(BEEP, 1.0, 3000, 0)).toBe(1);
    expect(regionWeight(BEEP, 0.89, 3000, 0)).toBe(0);
  });
});

describe("spectral repair render", () => {
  it("no regions / strength 0 is exact identity with silent residual", () => {
    const ch = tone(1, 440, 0.4);
    for (const [regions, settings] of [
      [[], DEFAULT_SPECTRAL_REPAIR],
      [[BEEP], { strength: 0, feather: 50 }],
    ] as const) {
      const out = renderSpectralRepair([ch], SR, [...regions], settings);
      expect(out.channels[0]).toEqual(ch);
      expect(out.channels[0]).not.toBe(ch);
      expect(Math.max(...out.residual[0]!.map(Math.abs))).toBe(0);
      expect(out.regionsApplied).toBe(0);
    }
  });

  it("attenuates a tone burst inside the region", () => {
    // 300 Hz background + loud 3 kHz beep 0.9–1.1s.
    const ch = tone(2, 300, 0.2, [0.9, 1.1, 0.6]);
    const before = bandRms(ch, 3000, 0.95, 1.05);
    const out = renderSpectralRepair([ch], SR, [BEEP], { strength: 100, feather: 30 });
    const after = bandRms(out.channels[0]!, 3000, 0.95, 1.05);
    expect(after).toBeLessThan(before * 0.35);
    expect(out.regionsApplied).toBe(1);
    expect(out.treatedFraction).toBeGreaterThan(0);
    // Residual carries the beep.
    expect(bandRms(out.residual[0]!, 3000, 0.95, 1.05)).toBeGreaterThan(before * 0.5);
  });

  it("preserves audio outside the region in time and frequency", () => {
    const ch = tone(2, 300, 0.2, [0.9, 1.1, 0.6]);
    const out = renderSpectralRepair([ch], SR, [BEEP], { strength: 100, feather: 30 });
    // Background 300 Hz during the beep survives.
    expect(bandRms(out.channels[0]!, 300, 0.95, 1.05)).toBeGreaterThan(
      bandRms(ch, 300, 0.95, 1.05) * 0.8,
    );
    // Well before/after the region is essentially untouched.
    expect(rms(out.channels[0]!, 0.1, 0.6)).toBeGreaterThan(rms(ch, 0.1, 0.6) * 0.95);
    expect(rms(out.channels[0]!, 1.5, 1.95)).toBeGreaterThan(rms(ch, 1.5, 1.95) * 0.95);
  });

  it("multiple regions apply and silence stays finite", () => {
    const ch = tone(2, 300, 0.2, [0.4, 0.5, 0.6]);
    const regions: RepairRegion[] = [
      { startSec: 0.35, endSec: 0.55, lowHz: 2400, highHz: 3800 },
      { startSec: 1.4, endSec: 1.6, lowHz: 2400, highHz: 3800 },
    ];
    const out = renderSpectralRepair([ch, ch], SR, regions, DEFAULT_SPECTRAL_REPAIR);
    expect(out.regionsApplied).toBe(2);
    expect(bandRms(out.channels[0]!, 3000, 0.42, 0.48)).toBeLessThan(
      bandRms(ch, 3000, 0.42, 0.48) * 0.5,
    );
    const silent = renderSpectralRepair(
      [new Float32Array(SR)],
      SR,
      [BEEP],
      DEFAULT_SPECTRAL_REPAIR,
    );
    expect(silent.channels[0]!.every((v) => Number.isFinite(v) && v === 0)).toBe(true);
  });

  it("registry + landing page data exist", () => {
    expect(toolById("spectral-repair")?.slug).toBe("spectral-repair");
    expect(searchTools("remove a beep")[0]?.id).toBe("spectral-repair");
    expect(TOOL_PAGES["spectral-repair"]?.heading).toBe("Spectral repair");
  });
});
