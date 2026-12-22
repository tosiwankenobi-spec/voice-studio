import { describe, expect, it } from "vitest";
import {
  convertAudio,
  convertChannelLayout,
  convertResample,
  converterFileName,
  converterSpecLabel,
  converterSummary,
  estimateConverterBytes,
  formatBytes,
  quantizeSample,
  sanitizeConverterSettings,
} from "./audio-converter";
import { encodeWavSamples } from "./audio";
import { encodeMp3Samples } from "./mp3";

const sine = (seconds: number, rate: number, freq = 440, amp = 0.5) => {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
};

describe("audio converter settings", () => {
  it("sanitizes junk to defaults and snaps to offered options", () => {
    expect(sanitizeConverterSettings(null).format).toBe("mp3");
    const s = sanitizeConverterSettings({
      format: "wav",
      bitDepth: 24,
      bitrateKbps: 200,
      sampleRate: 47000,
      channels: "mono",
      normalize: true,
    });
    expect(s).toEqual({
      format: "wav",
      bitDepth: 24,
      bitrateKbps: 192,
      sampleRate: 48000,
      channels: "mono",
      normalize: true,
    });
    expect(sanitizeConverterSettings({ sampleRate: Number.NaN }).sampleRate).toBe(44100);
  });
});

describe("audio converter size estimates", () => {
  it("WAV estimate is exact, including 24-bit", () => {
    const s = sanitizeConverterSettings({ format: "wav", bitDepth: 16, sampleRate: 44100 });
    expect(estimateConverterBytes(10, s)).toBe(44 + 441000 * 2 * 2);
    const s24 = sanitizeConverterSettings({
      format: "wav",
      bitDepth: 24,
      sampleRate: 48000,
      channels: "mono",
    });
    expect(estimateConverterBytes(1, s24)).toBe(44 + 48000 * 3);
  });

  it("MP3 estimate follows bitrate × duration", () => {
    const s = sanitizeConverterSettings({ format: "mp3", bitrateKbps: 320 });
    expect(estimateConverterBytes(60, s)).toBe((320000 * 60) / 8);
    expect(estimateConverterBytes(-5, s)).toBe(0);
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.00 MB");
  });
});

describe("audio converter DSP", () => {
  it("resampling preserves duration both ways", () => {
    const down = convertResample(sine(2, 48000), 48000, 16000);
    expect(Math.abs(down.length / 16000 - 2)).toBeLessThan(0.01);
    const up = convertResample(sine(1, 8000), 8000, 44100);
    expect(Math.abs(up.length / 44100 - 1)).toBeLessThan(0.01);
    expect(convertResample(sine(1, 44100), 44100, 44100)).toHaveLength(44100);
  });

  it("mono mix averages channels; stereo duplicates mono", () => {
    const left = new Float32Array([1, 0.5, -1]);
    const right = new Float32Array([-1, 0.5, 1]);
    expect([...convertChannelLayout([left, right], "mono")[0]!]).toEqual([0, 0.5, 0]);
    const stereo = convertChannelLayout([left], "stereo");
    expect(stereo).toHaveLength(2);
    expect([...stereo[1]!]).toEqual([1, 0.5, -1]);
  });

  it("quantizes to 16/24-bit bounds and clamps", () => {
    expect(quantizeSample(1, 16)).toBe(0x7fff);
    expect(quantizeSample(-1, 16)).toBe(-0x8000);
    expect(quantizeSample(1, 24)).toBe(0x7fffff);
    expect(quantizeSample(-1, 24)).toBe(-0x800000);
    expect(quantizeSample(5, 24)).toBe(0x7fffff);
    expect(quantizeSample(0, 24)).toBe(0);
  });

  it("convertAudio honours layout, rate and normalize", () => {
    const quiet = sine(2, 44100, 440, 0.05);
    const out = convertAudio([quiet, quiet], 44100, {
      format: "wav",
      bitDepth: 24,
      bitrateKbps: 192,
      sampleRate: 22050,
      channels: "mono",
      normalize: true,
    });
    expect(out.channels).toHaveLength(1);
    expect(out.sampleRate).toBe(22050);
    expect(Math.abs(out.seconds - 2)).toBeLessThan(0.01);
    expect(out.appliedGainDb).toBeGreaterThan(0);
    const peak = Math.max(...out.channels[0]!.map(Math.abs));
    expect(peak).toBeLessThanOrEqual(1);
  });

  it("silence and empty input stay safe", () => {
    const out = convertAudio([new Float32Array(44100)], 44100, {
      format: "mp3",
      bitDepth: 16,
      bitrateKbps: 128,
      sampleRate: 44100,
      channels: "stereo",
      normalize: true,
    });
    expect(out.appliedGainDb).toBe(0);
    expect(out.channels[0]!.every((v) => v === 0)).toBe(true);
  });
});

describe("audio converter encoders", () => {
  it("24-bit WAV size matches the estimate exactly", () => {
    const blob = encodeWavSamples([sine(0.1, 48000)], 48000, 24);
    expect(blob.size).toBe(44 + 4800 * 3);
    const s = sanitizeConverterSettings({
      format: "wav",
      bitDepth: 24,
      sampleRate: 48000,
      channels: "mono",
    });
    expect(estimateConverterBytes(0.1, s)).toBe(blob.size);
  });

  it("MP3 bitrate changes output size", () => {
    const clip = [sine(2, 44100)];
    const low = encodeMp3Samples(clip, 44100, 64);
    const high = encodeMp3Samples(clip, 44100, 320);
    expect(high.size).toBeGreaterThan(low.size * 2);
  });
});

describe("audio converter labels", () => {
  it("spec, filename and summary read plainly", () => {
    const s = sanitizeConverterSettings({ format: "wav", bitDepth: 24, sampleRate: 48000 });
    expect(converterSpecLabel(s)).toBe("WAV 24-bit · 48 kHz · stereo");
    expect(converterFileName("My Song!.mp4", s)).toBe("My Song - converted.wav");
    expect(converterSummary("a.wav", 10, s)).toContain("about");
    expect(converterSummary("a.wav", 10, s, 123456)).toContain("estimated");
  });
});
