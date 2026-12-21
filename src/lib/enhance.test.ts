import { describe, expect, it } from "vitest";
import {
  analyzeAudio,
  applyLimiter,
  compressorGain,
  deEssGain,
  enhanceBlock,
  enhanceChannels,
  enhancedFileName,
  enhancedLabel,
  gateGain,
  LIMITER_CEILING_DB,
  presetSettings,
  waveformPeaks,
} from "./enhance";

const SR = 44100;

function sine(freq: number, seconds: number, amp: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Speech-like bursts over a constant noise floor. */
function noisySpeech(): Float32Array {
  const out = new Float32Array(SR * 2);
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648 - 0.5;
  };
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    const speech = t > 0.5 && t < 1.5 ? 0.4 * Math.sin(2 * Math.PI * 220 * t) : 0;
    out[i] = speech + rand() * 0.02; // ~-40 dB noise floor
  }
  return out;
}

const rmsOf = (ch: Float32Array, from = 0, to = ch.length) => {
  const a = Math.floor(from);
  const b = Math.floor(to);
  let sum = 0;
  for (let i = a; i < b; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, b - a));
};

describe("analyzeAudio", () => {
  it("measures peak, RMS, integrated LUFS and noise floor", () => {
    const stats = analyzeAudio([noisySpeech()], SR);
    expect(stats.seconds).toBeCloseTo(2, 1);
    expect(stats.peakDb).toBeGreaterThan(-10);
    expect(stats.peakDb).toBeLessThan(-5);
    expect(stats.noiseFloorDb).toBeLessThan(-30);
    // Gating ignores the quiet gaps, so integrated loudness sits above plain RMS.
    expect(stats.loudnessLufs).toBeGreaterThan(stats.rmsDb);
  });

  it("handles silence without NaN", () => {
    const stats = analyzeAudio([new Float32Array(SR)], SR);
    expect(stats.peakDb).toBe(-Infinity);
    expect(Number.isNaN(stats.rmsDb)).toBe(false);
  });
});

describe("gate", () => {
  it("reduces noise in silent gaps far more than speech", () => {
    const src = noisySpeech();
    const stats = analyzeAudio([src], SR);
    const gain = gateGain([src], SR, 0.8, stats.noiseFloorDb);
    const gated = src.map((v, i) => v * gain[i]!);
    const gapBefore = rmsOf(src, 0, SR * 0.4);
    const gapAfter = rmsOf(gated, 0, SR * 0.4);
    const speechBefore = rmsOf(src, SR * 0.7, SR * 1.3);
    const speechAfter = rmsOf(gated, SR * 0.7, SR * 1.3);
    expect(gapAfter).toBeLessThan(gapBefore * 0.35);
    expect(speechAfter).toBeGreaterThan(speechBefore * 0.8);
  });
});

describe("compressor and de-ess", () => {
  it("compressor reduces loud passages, leaves quiet ones", () => {
    const loud = sine(220, 1, 0.9);
    const gain = compressorGain([loud], SR, 4);
    expect(Math.min(...gain.slice(SR / 2))).toBeLessThan(0.75);
    const quiet = sine(220, 1, 0.01);
    const qGain = compressorGain([quiet], SR, 4);
    expect(Math.min(...qGain)).toBeGreaterThan(0.98);
  });

  it("de-ess pulls down HF-dominant bursts only", () => {
    const hiss = sine(9000, 0.5, 0.5);
    const gain = deEssGain([hiss], SR);
    expect(Math.min(...gain.slice(SR / 4))).toBeLessThan(0.85);
    const voice = sine(220, 0.5, 0.5);
    const vGain = deEssGain([voice], SR);
    expect(Math.min(...vGain)).toBeGreaterThan(0.95);
  });
});

describe("limiter", () => {
  it("never exceeds the ceiling, even on hot transients", () => {
    const hot = sine(440, 1, 1.8);
    hot[SR / 2] = 3;
    const [out] = applyLimiter([hot], SR);
    const ceiling = Math.pow(10, LIMITER_CEILING_DB / 20);
    expect(Math.max(...out!.map(Math.abs))).toBeLessThanOrEqual(ceiling + 1e-6);
  });

  it("leaves quiet audio untouched", () => {
    const quiet = sine(440, 0.5, 0.2);
    const [out] = applyLimiter([quiet], SR);
    expect(rmsOf(out!)).toBeCloseTo(rmsOf(quiet), 4);
  });
});

describe("enhanceChannels", () => {
  it("normalizes toward the loudness target and respects the ceiling", () => {
    const quiet = sine(220, 2, 0.03); // very quiet, about -36 LUFS
    const result = enhanceChannels([quiet], SR, presetSettings("podcast"));
    expect(result.after.loudnessLufs).toBeGreaterThan(-16.3);
    expect(result.after.loudnessLufs).toBeLessThan(-15.7);
    expect(result.after.peakDb).toBeLessThanOrEqual(LIMITER_CEILING_DB + 0.01);
    expect(result.appliedGainDb).toBeGreaterThan(5);
  });

  it("lands on the target for speech with pauses, where plain RMS overshoots", () => {
    // Talk 2 of every 3 beats with near-silent gaps, like a real episode.
    const src = new Float32Array(SR * 12);
    for (let i = 0; i < src.length; i++) {
      const t = i / SR;
      const talking = Math.floor(t / 1.3) % 3 !== 2;
      const env = talking ? 0.5 + 0.5 * Math.abs(Math.sin(2 * Math.PI * 3 * t)) : 0;
      src[i] =
        0.2 * env * (0.6 * Math.sin(2 * Math.PI * 180 * t) + 0.3 * Math.sin(2 * Math.PI * 900 * t));
    }
    for (const id of ["podcast", "voiceover"] as const) {
      const settings = presetSettings(id);
      const result = enhanceChannels([src], SR, settings);
      expect(Math.abs(result.after.loudnessLufs - settings.loudnessTarget)).toBeLessThan(0.3);
      expect(result.after.peakDb).toBeLessThanOrEqual(LIMITER_CEILING_DB + 0.01);
    }
  });

  it("keeps hitting the target when the limiter has to work hard", () => {
    // A hot, peaky source forces heavy limiting after the normalize gain.
    const src = sine(220, 3, 0.05);
    for (let i = 0; i < src.length; i += SR / 10) src[i] = 0.95;
    const settings = { ...presetSettings("voiceover"), loudnessTarget: -12 };
    const result = enhanceChannels([src], SR, settings);
    expect(Math.abs(result.after.loudnessLufs - -12)).toBeLessThan(0.3);
    expect(result.after.peakDb).toBeLessThanOrEqual(LIMITER_CEILING_DB + 0.01);
  });

  it("still applies the capped boost below the meter's -70 LUFS gate", () => {
    const faint = sine(220, 2, 0.0001); // about -80 LUFS, gated out of the meter
    const result = enhanceChannels([faint], SR, presetSettings("podcast"));
    expect(result.appliedGainDb).toBe(24);
    expect(rmsOf(result.channels[0]!)).toBeGreaterThan(rmsOf(faint) * 15);
  });

  it("cleanup preset lowers the measured noise floor", () => {
    const result = enhanceChannels([noisySpeech()], SR, presetSettings("cleanup"));
    // Normalize raises everything; compare floor relative to peak instead.
    const relBefore = result.before.noiseFloorDb - result.before.peakDb;
    const relAfter = result.after.noiseFloorDb - result.after.peakDb;
    expect(relAfter).toBeLessThan(relBefore - 6);
  });

  it("bypassed stages pass audio through (limiter aside)", () => {
    const src = sine(220, 1, 0.3);
    const settings = presetSettings("gentle");
    settings.bypass = {
      highPass: true,
      gate: true,
      eq: true,
      deEss: true,
      compressor: true,
      normalize: true,
      limiter: true,
    };
    const result = enhanceChannels([src], SR, settings);
    expect(rmsOf(result.channels[0]!)).toBeCloseTo(rmsOf(src), 5);
    expect(result.appliedGainDb).toBe(0);
  });

  it("preserves stereo channels and length", () => {
    const l = sine(220, 1, 0.3);
    const r = sine(330, 1, 0.3);
    const result = enhanceChannels([l, r], SR, presetSettings("voiceover"));
    expect(result.channels).toHaveLength(2);
    expect(result.channels[0]!.length).toBe(l.length);
  });
});

describe("helpers", () => {
  it("blocks oversize / non-audio sources plainly", () => {
    expect(enhanceBlock({ seconds: 60, bytes: 1000, type: "audio/mpeg" })).toBeNull();
    expect(enhanceBlock({ seconds: 60, bytes: 1000, type: "video/mp4" })).toBeNull();
    expect(enhanceBlock({ seconds: 60, bytes: 1000, type: "text/plain" })).toMatch(/isn't audio/);
    expect(enhanceBlock({ seconds: 20 * 60, bytes: 1000, type: "audio/wav" })).toMatch(
      /15 minutes/,
    );
    expect(enhanceBlock({ seconds: 60, bytes: 60 * 1024 * 1024, type: "audio/wav" })).toMatch(
      /50 MB/,
    );
  });

  it("labels and filenames are honest and safe", () => {
    expect(enhancedLabel("Podcast")).toBe("Enhanced · Podcast");
    expect(enhancedFileName("my take!.mp3", "Podcast", "wav")).toBe(
      "my take - enhanced podcast.wav",
    );
  });

  it("waveform peaks are bucketed maxima", () => {
    const peaks = waveformPeaks([sine(220, 1, 0.5)], 50);
    expect(peaks).toHaveLength(50);
    expect(Math.max(...peaks)).toBeGreaterThan(0.45);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(0.5);
  });
});
