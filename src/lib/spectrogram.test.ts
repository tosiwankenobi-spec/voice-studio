import { describe, expect, it } from "vitest";
import {
  computeSpectrogram,
  dbToUnit,
  formatHz,
  fractionToFreq,
  freqToFraction,
  peakFrequencyAt,
  sanitizeSpectrogram,
  spectralStats,
  spectrogramColor,
  spectrogramFileName,
  timeDomainStats,
} from "./spectrogram";

const SR = 48_000;

function sine(hz: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

describe("spectrogram", () => {
  it("sanitizes settings and junk", () => {
    expect(sanitizeSpectrogram({ fftSize: 2048, floorDb: -80, ceilingDb: 0 })).toEqual({
      fftSize: 2048,
      floorDb: -80,
      ceilingDb: 0,
    });
    const junk = sanitizeSpectrogram({
      fftSize: 1234 as never,
      floorDb: Number.NaN,
      ceilingDb: -90,
    });
    expect(junk.fftSize).toBe(2048);
    expect(junk.ceilingDb).toBeGreaterThan(junk.floorDb);
  });

  it("finds the peak bin of a 440 Hz sine near 440 Hz at ~-6 dB for half scale", () => {
    const data = computeSpectrogram([sine(440, 1)], SR, 2048);
    const peak = peakFrequencyAt(data, 0.5);
    expect(peak).not.toBeNull();
    expect(Math.abs(peak!.hz - 440)).toBeLessThanOrEqual(data.binHz);
    expect(peak!.db).toBeGreaterThan(-8);
    expect(peak!.db).toBeLessThan(-4);
  });

  it("centroid and rolloff sit near a pure tone; bandwidth is narrow", () => {
    const data = computeSpectrogram([sine(1000, 1)], SR, 2048);
    const stats = spectralStats(data);
    expect(stats.peakHz).not.toBeNull();
    expect(Math.abs(stats.peakHz! - 1000)).toBeLessThanOrEqual(data.binHz);
    expect(Math.abs(stats.centroidHz! - 1000)).toBeLessThan(120);
    expect(stats.bandwidthHz!).toBeLessThan(250);
    expect(Math.abs(stats.rolloffHz! - 1000)).toBeLessThan(200);
  });

  it("higher tone gives higher centroid", () => {
    const low = spectralStats(computeSpectrogram([sine(200, 0.5)], SR, 2048));
    const high = spectralStats(computeSpectrogram([sine(4000, 0.5)], SR, 2048));
    expect(high.centroidHz!).toBeGreaterThan(low.centroidHz!);
  });

  it("silence and empty input are safe nulls, no NaN", () => {
    const silent = computeSpectrogram([new Float32Array(SR)], SR, 2048);
    expect(spectralStats(silent).peakHz).toBeNull();
    expect(peakFrequencyAt(silent, 0.5)).toBeNull();
    const empty = computeSpectrogram([], SR, 2048);
    expect(empty.frames).toBe(0);
    expect(spectralStats(empty).centroidHz).toBeNull();
    const td = timeDomainStats([new Float32Array(100)], SR);
    expect(td.peakDb).toBe(-Infinity);
    expect(td.clippingCount).toBe(0);
    expect(td.dcOffset).toBe(0);
  });

  it("measures DC offset and clipping", () => {
    const dc = new Float32Array(SR).fill(0.25);
    expect(timeDomainStats([dc], SR).dcOffset).toBeCloseTo(0.25, 5);
    const clipped = sine(440, 0.5, 1.5).map((v) => Math.max(-1, Math.min(1, v)));
    const td = timeDomainStats([clipped], SR);
    expect(td.clippingCount).toBeGreaterThan(0);
    expect(td.clippingPercent).toBeGreaterThan(0);
    expect(td.peakDb).toBeCloseTo(0, 1);
    const clean = timeDomainStats([sine(440, 0.5, 0.5)], SR);
    expect(clean.clippingCount).toBe(0);
    expect(clean.crestDb!).toBeGreaterThan(2.5);
    expect(clean.crestDb!).toBeLessThan(3.5);
    expect(Math.abs(clean.dcOffset)).toBeLessThan(0.01);
  });

  it("zero-crossing rate tracks frequency", () => {
    const low = timeDomainStats([sine(100, 1)], SR);
    const high = timeDomainStats([sine(2000, 1)], SR);
    expect(low.zeroCrossingsPerSecond).toBeGreaterThan(150);
    expect(low.zeroCrossingsPerSecond).toBeLessThan(250);
    expect(high.zeroCrossingsPerSecond).toBeGreaterThan(3500);
  });

  it("dynamic range estimate separates steady tone from loud/quiet mix", () => {
    const steady = timeDomainStats([sine(440, 2, 0.5)], SR);
    const mixed = new Float32Array(SR * 2);
    mixed.set(sine(440, 1, 0.9), 0);
    mixed.set(sine(440, 1, 0.01), SR);
    const dyn = timeDomainStats([mixed], SR);
    expect(steady.dynamicRangeDb!).toBeLessThan(3);
    expect(dyn.dynamicRangeDb!).toBeGreaterThan(15);
  });

  it("colour mapping is bounded and monotonic-ish in brightness", () => {
    for (const t of [-1, 0, 0.25, 0.5, 0.75, 1, 2, Number.NaN]) {
      const [r, g, b] = spectrogramColor(t);
      for (const v of [r, g, b]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(255);
      }
    }
    const dark = spectrogramColor(0);
    const bright = spectrogramColor(1);
    expect(bright[0] + bright[1] + bright[2]).toBeGreaterThan(dark[0] + dark[1] + dark[2]);
    expect(dbToUnit(-Infinity, -80, 0)).toBe(0);
    expect(dbToUnit(-40, -80, 0)).toBeCloseTo(0.5);
    expect(dbToUnit(10, -80, 0)).toBe(1);
    expect(dbToUnit(-100, -80, 0)).toBe(0);
  });

  it("log frequency axis round-trips", () => {
    expect(freqToFraction(20)).toBe(0);
    expect(freqToFraction(20_000)).toBe(1);
    expect(fractionToFreq(0)).toBeCloseTo(20);
    expect(fractionToFreq(1)).toBeCloseTo(20_000);
    expect(fractionToFreq(freqToFraction(1000))).toBeCloseTo(1000, 0);
    // Log axis: 200 Hz sits well below the middle.
    expect(freqToFraction(200)).toBeLessThan(0.4);
  });

  it("caps columns on long clips by growing the hop", () => {
    const data = computeSpectrogram([sine(440, 30)], SR, 2048);
    expect(data.frames).toBeLessThanOrEqual(901);
    expect(data.hop).toBeGreaterThan(512);
    expect(data.duration).toBeCloseTo(30, 1);
  });

  it("formats labels and filename", () => {
    expect(formatHz(440)).toBe("440 Hz");
    expect(formatHz(12_000)).toBe("12.0 kHz");
    expect(formatHz(null)).toBe("—");
    expect(spectrogramFileName("my take.wav")).toBe("my take-spectrogram.png");
    expect(spectrogramFileName("")).toBe("recording-spectrogram.png");
  });
});
