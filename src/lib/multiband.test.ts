import { describe, expect, it } from "vitest";
import {
  analyzeMultiband,
  DEFAULT_MULTIBAND,
  isMultibandIdentity,
  multibandFileName,
  multibandLabel,
  multibandPresetId,
  multibandSummary,
  renderMultiband,
  sanitizeMultiband,
  splitBands,
  type MultibandSettings,
} from "@/lib/multiband";

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.8): Float32Array[] {
  const n = Math.round(SR * seconds);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return [ch];
}

function rms(channels: Float32Array[]): number {
  let sum = 0;
  let count = 0;
  for (const ch of channels)
    for (const v of ch) {
      sum += v * v;
      count++;
    }
  return count ? Math.sqrt(sum / count) : 0;
}

const neutral = (): MultibandSettings => ({
  bands: [
    { thresholdDb: -20, ratio: 1, gainDb: 0, bypass: false, solo: false },
    { thresholdDb: -20, ratio: 1, gainDb: 0, bypass: false, solo: false },
    { thresholdDb: -20, ratio: 1, gainDb: 0, bypass: false, solo: false },
  ],
  makeupDb: 0,
  autoLevel: true,
});

describe("multiband settings", () => {
  it("sanitizes and clamps junk", () => {
    const s = sanitizeMultiband({
      bands: [
        { thresholdDb: -999, ratio: 999, gainDb: 999, bypass: false, solo: false },
        // @ts-expect-error junk input
        null,
        // @ts-expect-error junk input
        { thresholdDb: Number.NaN },
      ],
      makeupDb: -5,
    });
    expect(s.bands[0]!.thresholdDb).toBe(-48);
    expect(s.bands[0]!.ratio).toBe(20);
    expect(s.bands[0]!.gainDb).toBe(12);
    expect(s.bands[1]).toEqual(DEFAULT_MULTIBAND.bands[1]);
    expect(s.makeupDb).toBe(0);
    expect(sanitizeMultiband(null)).toEqual(DEFAULT_MULTIBAND);
  });

  it("recognizes presets and custom", () => {
    expect(multibandPresetId(DEFAULT_MULTIBAND)).toBe("podcast");
    const tweaked = structuredClone(DEFAULT_MULTIBAND);
    tweaked.bands[0]!.ratio = 5;
    expect(multibandPresetId(tweaked)).toBe("custom");
    expect(multibandLabel(DEFAULT_MULTIBAND)).toBe("Multiband · Podcast voice");
    expect(multibandLabel(tweaked)).toBe("Multiband · custom");
  });
});

describe("multiband DSP", () => {
  it("ratio 1 everywhere is an exact identity copy", () => {
    const input = sine(440, 0.5);
    expect(isMultibandIdentity(neutral())).toBe(true);
    const out = renderMultiband(input, SR, neutral());
    expect(out.identity).toBe(true);
    expect(Array.from(out.channels[0]!)).toEqual(Array.from(input[0]!));
    expect(multibandLabel(neutral())).toBe("Multiband · unchanged");
  });

  it("crossover split isolates bands", () => {
    const lowTone = sine(80, 1);
    const [low, mid, high] = splitBands(lowTone, SR);
    expect(rms(low)).toBeGreaterThan(rms(mid) * 4);
    expect(rms(low)).toBeGreaterThan(rms(high) * 10);

    const highTone = sine(9000, 1);
    const [low2, mid2, high2] = splitBands(highTone, SR);
    expect(rms(high2)).toBeGreaterThan(rms(mid2) * 4);
    expect(rms(high2)).toBeGreaterThan(rms(low2) * 10);
  });

  it("solo outputs only the soloed band", () => {
    const input = sine(80, 1);
    const soloLow = neutral();
    soloLow.bands[0]!.solo = true;
    soloLow.autoLevel = false;
    const soloHigh = neutral();
    soloHigh.bands[2]!.solo = true;
    soloHigh.autoLevel = false;
    expect(rms(renderMultiband(input, SR, soloLow).channels)).toBeGreaterThan(0.3);
    expect(rms(renderMultiband(input, SR, soloHigh).channels)).toBeLessThan(0.05);
    expect(multibandLabel(soloLow)).toBe("Multiband · Low solo");
  });

  it("loud lows produce low-band GR, not mid/high", () => {
    const input = sine(80, 1, 0.9);
    const stats = analyzeMultiband(input, SR, DEFAULT_MULTIBAND);
    expect(stats[0]!.maxGrDb).toBeGreaterThan(2);
    expect(stats[0]!.maxGrDb).toBeGreaterThan(stats[1]!.maxGrDb + 1);
    expect(stats[2]!.maxGrDb).toBeLessThan(0.5);
  });

  it("bypassed band reports zero GR and passes through", () => {
    const s = structuredClone(DEFAULT_MULTIBAND);
    s.bands[0]!.bypass = true;
    const stats = analyzeMultiband(sine(80, 1, 0.9), SR, s);
    expect(stats[0]!.maxGrDb).toBe(0);
  });

  it("compression reduces level; auto level-match restores LUFS", () => {
    const input = sine(440, 2, 0.9);
    const hard: MultibandSettings = {
      bands: [
        { thresholdDb: -24, ratio: 4, gainDb: 0, bypass: false, solo: false },
        { thresholdDb: -24, ratio: 4, gainDb: 0, bypass: false, solo: false },
        { thresholdDb: -24, ratio: 4, gainDb: 0, bypass: false, solo: false },
      ],
      makeupDb: 0,
      autoLevel: false,
    };
    const squashed = renderMultiband(input, SR, hard);
    expect(squashed.lufsAfter).toBeLessThan(squashed.lufsBefore - 3);

    const matched = renderMultiband(input, SR, { ...hard, autoLevel: true });
    expect(Math.abs(matched.lufsAfter - matched.lufsBefore)).toBeLessThan(1.5);
    expect(matched.matchGainDb).toBeGreaterThan(0);
  });

  it("silence stays silence and finite", () => {
    const out = renderMultiband([new Float32Array(SR)], SR, DEFAULT_MULTIBAND);
    expect(rms(out.channels)).toBe(0);
    expect(out.channels[0]!.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("peak stays under the -1 dB ceiling with hot makeup", () => {
    const s = structuredClone(DEFAULT_MULTIBAND);
    s.makeupDb = 24;
    s.autoLevel = false;
    const out = renderMultiband(sine(440, 1, 0.9), SR, s);
    let peak = 0;
    for (const v of out.channels[0]!) peak = Math.max(peak, Math.abs(v));
    expect(20 * Math.log10(peak)).toBeLessThanOrEqual(-0.9);
  });
});

describe("multiband labels", () => {
  it("summary and filename name the preset and bands", () => {
    const summary = multibandSummary(DEFAULT_MULTIBAND);
    expect(summary).toContain("Low (below 250 Hz)");
    expect(summary).toContain("auto level-matched");
    expect(multibandFileName("My Episode!.wav", DEFAULT_MULTIBAND, "mp3")).toBe(
      "my-episode-multiband-podcast.mp3",
    );
  });
});
