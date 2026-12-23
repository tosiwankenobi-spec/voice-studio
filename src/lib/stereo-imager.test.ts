import { describe, expect, it } from "vitest";
import {
  analyzeStereoImager,
  DEFAULT_STEREO_IMAGER,
  isStereoImagerIdentity,
  monoCompatNote,
  renderStereoImager,
  sanitizeStereoImager,
  STEREO_IMAGER_PRESETS,
  stereoImagerFileName,
  stereoImagerLabel,
  stereoImagerPresetId,
  stereoImagerSummary,
  type StereoImagerSettings,
} from "./stereo-imager";

const SR = 44100;

const tone = (freq: number, seconds: number, amp = 0.5, phase = 0) => {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR + phase);
  return out;
};

const rms = (ch: Float32Array, from = 0) => {
  let sum = 0;
  let count = 0;
  for (let i = from; i < ch.length; i++) {
    sum += ch[i]! * ch[i]!;
    count++;
  }
  return count ? Math.sqrt(sum / count) : 0;
};

const sideRms = (channels: Float32Array[], from = 0) => {
  const [l, r] = channels as [Float32Array, Float32Array];
  let sum = 0;
  let count = 0;
  for (let i = from; i < l.length; i++) {
    const side = (l[i]! - r[i]!) / 2;
    sum += side * side;
    count++;
  }
  return count ? Math.sqrt(sum / count) : 0;
};

const settings = (p: Partial<StereoImagerSettings>): StereoImagerSettings =>
  sanitizeStereoImager({
    lowWidth: 100,
    midWidth: 100,
    highWidth: 100,
    monoBass: false,
    centreGainDb: 0,
    sideGainDb: 0,
    haas: false,
    haasMs: 12,
    ...p,
  });

describe("stereo imager settings", () => {
  it("sanitizes and clamps", () => {
    const s = sanitizeStereoImager({
      lowWidth: 999,
      midWidth: -5,
      highWidth: Number.NaN,
      centreGainDb: 99,
      sideGainDb: -99,
      haasMs: 500,
    });
    expect(s.lowWidth).toBe(200);
    expect(s.midWidth).toBe(0);
    expect(s.highWidth).toBe(100);
    expect(s.centreGainDb).toBe(12);
    expect(s.sideGainDb).toBe(-12);
    expect(s.haasMs).toBe(30);
  });

  it("presets, labels and filenames", () => {
    expect(stereoImagerPresetId(DEFAULT_STEREO_IMAGER)).toBe("podcast-safe");
    expect(stereoImagerLabel(DEFAULT_STEREO_IMAGER)).toBe("Imager · Podcast safe");
    for (const preset of STEREO_IMAGER_PRESETS) {
      expect(stereoImagerPresetId(preset.settings)).toBe(preset.id);
    }
    expect(stereoImagerPresetId(settings({ midWidth: 123 }))).toBe("custom");
    expect(stereoImagerLabel(settings({ midWidth: 123 }))).toContain("mid 123%");
    expect(stereoImagerFileName("My Episode.mp3", DEFAULT_STEREO_IMAGER, "wav")).toBe(
      "my-episode-imager-podcast-safe.wav",
    );
    expect(stereoImagerSummary(DEFAULT_STEREO_IMAGER)).toContain("mono bass below 120 Hz");
  });
});

describe("stereo imager render", () => {
  it("identity settings return exact copies", () => {
    const l = tone(440, 0.5);
    const r = tone(440, 0.5, 0.5, 1.2);
    expect(isStereoImagerIdentity(settings({}))).toBe(true);
    const out = renderStereoImager([l, r], SR, settings({}));
    expect(Array.from(out[0]!)).toEqual(Array.from(l));
    expect(Array.from(out[1]!)).toEqual(Array.from(r));
  });

  it("mono bass folds anti-phase sub content to mono", () => {
    // 60 Hz opposite in each ear: pure side, cancels in mono.
    const l = tone(60, 1, 0.5);
    const r = tone(60, 1, 0.5, Math.PI);
    const before = sideRms([l, r], SR / 2);
    const out = renderStereoImager([l, r], SR, settings({ monoBass: true }));
    const after = sideRms(out, SR / 2);
    expect(before).toBeGreaterThan(0.3);
    expect(after).toBeLessThan(before * 0.25);
    // With some in-phase bass present too, correlation recovers.
    const mixed = tone(60, 1, 0.3);
    const ml = Float32Array.from(l, (v, i) => v + mixed[i]!);
    const mr = Float32Array.from(r, (v, i) => v + mixed[i]!);
    const analysis = analyzeStereoImager([ml, mr], SR, settings({ monoBass: true }));
    expect(analysis.correlationAfter!).toBeGreaterThan(analysis.correlationBefore!);
    expect(analysis.monoRetainedAfter!).toBeGreaterThan(analysis.monoRetainedBefore!);
  });

  it("width extremes: 0% mono-folds a band, 200% doubles its side", () => {
    const l = tone(1000, 1, 0.4);
    const r = tone(1000, 1, 0.4, Math.PI / 2);
    const base = sideRms([l, r], SR / 2);
    const mono = renderStereoImager([l, r], SR, settings({ midWidth: 0 }));
    expect(sideRms(mono, SR / 2)).toBeLessThan(base * 0.2);
    const wide = renderStereoImager([l, r], SR, settings({ midWidth: 200 }));
    expect(sideRms(wide, SR / 2)).toBeGreaterThan(base * 1.5);
  });

  it("centre gain lifts mono content, side gain lifts the difference", () => {
    const mono = tone(440, 1, 0.3);
    const centred = renderStereoImager(
      [mono, mono],
      SR,
      settings({ centreGainDb: 6, midWidth: 110 }),
    );
    expect(rms(centred[0]!, SR / 2)).toBeGreaterThan(rms(mono, SR / 2) * 1.7);
    const l = tone(1000, 1, 0.3);
    const r = tone(1000, 1, 0.3, Math.PI);
    const sided = renderStereoImager([l, r], SR, settings({ sideGainDb: 6, midWidth: 110 }));
    expect(sideRms(sided, SR / 2)).toBeGreaterThan(sideRms([l, r], SR / 2) * 1.5);
  });

  it("mono source: width alone does nothing, Haas delays the right channel", () => {
    const mono = tone(440, 1, 0.4);
    const analysis = analyzeStereoImager([mono], SR, settings({ midWidth: 200 }));
    expect(analysis.monoSource).toBe(true);
    expect(analysis.sideShareAfter).toBeLessThan(0.01);
    const haas = renderStereoImager([mono], SR, settings({ haas: true, haasMs: 12 }));
    const delay = Math.round(0.012 * SR);
    // Right channel starts silent for the delay, then matches left.
    expect(rms(haas[1]!.subarray(0, delay - 10))).toBeLessThan(0.01);
    expect(Math.abs(haas[1]![delay + 5000]! - haas[0]![5000]!)).toBeLessThan(0.05);
    const haasAnalysis = analyzeStereoImager([mono], SR, settings({ haas: true }));
    expect(haasAnalysis.sideShareAfter).toBeGreaterThan(0.05);
    // Haas is phasey: mono fold-down loses level.
    expect(haasAnalysis.monoRetainedAfter!).toBeLessThan(95);
  });

  it("mono check preset folds everything to identical channels", () => {
    const l = tone(300, 1, 0.4);
    const r = tone(3000, 1, 0.4, 0.7);
    const preset = STEREO_IMAGER_PRESETS.find((p) => p.id === "mono-check")!;
    const out = renderStereoImager([l, r], SR, preset.settings);
    expect(sideRms(out, SR / 2)).toBeLessThan(0.02);
    const analysis = analyzeStereoImager([l, r], SR, preset.settings);
    expect(analysis.monoRetainedAfter!).toBeGreaterThan(95);
    expect(analysis.scopePoints.length).toBeGreaterThan(100);
  });

  it("silence stays finite and notes are plain", () => {
    const silence = new Float32Array(SR);
    const analysis = analyzeStereoImager([silence, silence], SR, DEFAULT_STEREO_IMAGER);
    expect(analysis.correlationAfter).toBeNull();
    expect(analysis.monoRetainedAfter).toBeNull();
    expect(monoCompatNote(null)).toContain("Silent");
    expect(monoCompatNote(20)).toContain("Poor");
    expect(monoCompatNote(95)).toContain("Excellent");
    const out = renderStereoImager([silence, silence], SR, DEFAULT_STEREO_IMAGER);
    expect(out[0]!.every((v) => v === 0)).toBe(true);
  });
});
