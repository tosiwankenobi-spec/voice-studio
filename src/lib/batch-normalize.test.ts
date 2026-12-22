import { describe, expect, it } from "vitest";
import {
  BATCH_NORMALIZE_PRESETS,
  batchNormalizeFileName,
  batchNormalizeLabel,
  batchNormalizeSummary,
  consistencySummary,
  dedupeFileNames,
  loudnessSpread,
  measureBatchFile,
  normalizeBatchFile,
  resolveBatchTarget,
  sanitizeBatchNormalizeSettings,
} from "./batch-normalize";

const SR = 44100;

function sine(amp: number, seconds = 2, freq = 220): Float32Array[] {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return [out];
}

/** Quiet body with dense full-scale impulses: high crest, limiter-bound. */
function spiky(): Float32Array[] {
  const n = 2 * SR;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = 0.01 * Math.sin((2 * Math.PI * 220 * i) / SR);
    if (i % 441 === 0) out[i] = 1;
  }
  return [out];
}

describe("batch-normalize", () => {
  it("presets resolve to their targets and ceilings", () => {
    expect(resolveBatchTarget({ preset: "podcast", customLufs: -16 })).toMatchObject({
      mode: "lufs",
      target: -16,
      ceilingDb: -1,
    });
    expect(resolveBatchTarget({ preset: "youtube", customLufs: -16 }).target).toBe(-14);
    expect(resolveBatchTarget({ preset: "broadcast", customLufs: -16 }).target).toBe(-23);
    expect(resolveBatchTarget({ preset: "acx", customLufs: -16 })).toMatchObject({
      mode: "rms",
      target: -20.5,
      ceilingDb: -3,
    });
    expect(BATCH_NORMALIZE_PRESETS).toHaveLength(5);
  });

  it("sanitize clamps custom LUFS and rejects junk presets", () => {
    expect(sanitizeBatchNormalizeSettings({ preset: "custom", customLufs: -40 }).customLufs).toBe(
      -30,
    );
    expect(sanitizeBatchNormalizeSettings({ preset: "custom", customLufs: 0 }).customLufs).toBe(-8);
    expect(sanitizeBatchNormalizeSettings({ preset: "nope" as never, customLufs: NaN })).toEqual({
      preset: "podcast",
      customLufs: -16,
    });
    expect(resolveBatchTarget({ preset: "custom", customLufs: -18 }).label).toBe("Custom -18 LUFS");
  });

  it("quiet file gains up to the podcast target, peak under ceiling", () => {
    const result = normalizeBatchFile(sine(0.02), SR, { preset: "podcast", customLufs: -16 });
    expect(result.before.loudnessLufs).toBeLessThan(-26);
    expect(result.appliedGainDb).toBeGreaterThan(8);
    expect(Math.abs(result.after.loudnessLufs - -16)).toBeLessThanOrEqual(0.5);
    expect(result.after.peakDb).toBeLessThanOrEqual(-0.95);
    expect(result.reachedTarget).toBe(true);
    expect(result.limitedBy).toBeNull();
  });

  it("loud file gains down to the YouTube target", () => {
    const result = normalizeBatchFile(sine(0.7), SR, { preset: "youtube", customLufs: -16 });
    expect(result.appliedGainDb).toBeLessThan(0);
    expect(Math.abs(result.after.loudnessLufs - -14)).toBeLessThanOrEqual(0.5);
    expect(result.reachedTarget).toBe(true);
  });

  it("already-on-target file gets near-zero gain", () => {
    const once = normalizeBatchFile(sine(0.05), SR, { preset: "podcast", customLufs: -16 });
    const twice = normalizeBatchFile(once.channels, SR, { preset: "podcast", customLufs: -16 });
    expect(Math.abs(twice.appliedGainDb)).toBeLessThan(0.5);
    expect(twice.reachedTarget).toBe(true);
  });

  it("ceiling-bound spiky file is flagged when it cannot reach target", () => {
    const result = normalizeBatchFile(spiky(), SR, { preset: "youtube", customLufs: -16 });
    expect(result.after.peakDb).toBeLessThanOrEqual(-0.95);
    expect(result.limiterEngaged).toBe(true);
    if (!result.reachedTarget) {
      expect(result.limitedBy).toBe("ceiling");
      expect(result.note).toContain("ceiling");
    } else {
      // Even if top-up passes drag it onto target, the ceiling did the work.
      expect(result.note).toContain("ceiling");
    }
  });

  it("gain cap flags a file needing more than +24 dB", () => {
    const result = normalizeBatchFile(sine(0.0002), SR, { preset: "youtube", customLufs: -16 });
    expect(result.appliedGainDb).toBeLessThanOrEqual(24);
    expect(result.reachedTarget).toBe(false);
    expect(result.limitedBy).toBe("gain-cap");
  });

  it("silence is copied unchanged and flagged, no invented gain", () => {
    const silence = [new Float32Array(SR)];
    const result = normalizeBatchFile(silence, SR, { preset: "podcast", customLufs: -16 });
    expect(result.appliedGainDb).toBe(0);
    expect(result.limitedBy).toBe("silence");
    expect(result.channels[0]).toEqual(silence[0]);
    expect(result.channels[0]).not.toBe(silence[0]);
  });

  it("ACX mode targets RMS with a -3 dB ceiling", () => {
    const result = normalizeBatchFile(sine(0.02), SR, { preset: "acx", customLufs: -16 });
    expect(result.mode).toBe("rms");
    expect(Math.abs(result.after.rmsDb - -20.5)).toBeLessThanOrEqual(0.5);
    expect(result.after.peakDb).toBeLessThanOrEqual(-2.95);
    expect(result.reachedTarget).toBe(true);
    expect(batchNormalizeLabel({ preset: "acx", customLufs: -16 })).toBe(
      "Normalized · ACX -20.5 dB RMS",
    );
  });

  it("spread and consistency summary", () => {
    expect(loudnessSpread([-25, -16, -20])).toBe(9);
    expect(loudnessSpread([-16])).toBeNull();
    expect(loudnessSpread([-16, -Infinity])).toBeNull();
    expect(consistencySummary([-25, -16], [-16.2, -15.9], "lufs")).toBe(
      "Level spread 9.0 LU → 0.3 LU across 2 files.",
    );
    expect(consistencySummary([-25, -16], null, "rms")).toBe("Level spread 9.0 dB across 2 files.");
  });

  it("labels, filenames, dedupe and summary", () => {
    expect(batchNormalizeLabel({ preset: "podcast", customLufs: -16 })).toBe(
      "Normalized · Podcast -16 LUFS",
    );
    expect(
      batchNormalizeFileName("Episode 12.mp3", { preset: "podcast", customLufs: -16 }, "wav"),
    ).toBe("Episode 12 - normalized podcast-16-lufs.wav");
    expect(batchNormalizeFileName("chapter.wav", { preset: "acx", customLufs: -16 }, "mp3")).toBe(
      "chapter - normalized acx-20-5-db-rms.mp3",
    );
    expect(dedupeFileNames(["a.wav", "b.wav", "a.wav", "a.wav"])).toEqual([
      "a.wav",
      "b.wav",
      "a (2).wav",
      "a (3).wav",
    ]);
    const result = normalizeBatchFile(sine(0.02), SR, { preset: "podcast", customLufs: -16 });
    expect(batchNormalizeSummary(result)).toMatch(/LUFS → -16\.\d LUFS \(\+\d+\.\d dB\)/);
    const stats = measureBatchFile(sine(0.1), SR);
    expect(stats.peakDb).toBeCloseTo(-20, 0);
    expect(stats.rmsDb).toBeCloseTo(-23, 0);
  });
});
