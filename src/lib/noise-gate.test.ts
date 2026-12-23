import { describe, expect, it } from "vitest";
import {
  analyzeNoiseGate,
  DEFAULT_NOISE_GATE,
  isNoiseGateIdentity,
  NOISE_GATE_PRESETS,
  noiseGateFileName,
  noiseGateGainDb,
  noiseGateLabel,
  noiseGatePresetId,
  noiseGateSummary,
  renderNoiseGate,
  sanitizeNoiseGate,
  suggestGateThresholdDb,
  type NoiseGateSettings,
} from "@/lib/noise-gate";

const SR = 44100;

/** Segments of [seconds, amplitude] sine at 440 Hz. */
function segments(parts: [number, number][]): Float32Array[] {
  const total = parts.reduce((a, [s]) => a + Math.round(s * SR), 0);
  const ch = new Float32Array(total);
  let at = 0;
  for (const [seconds, amp] of parts) {
    const count = Math.round(seconds * SR);
    for (let i = 0; i < count; i++) {
      ch[at + i] = amp * Math.sin((2 * Math.PI * 440 * (at + i)) / SR);
    }
    at += count;
  }
  return [ch];
}

function rms(ch: Float32Array): number {
  let sum = 0;
  for (const v of ch) sum += v * v;
  return Math.sqrt(sum / Math.max(1, ch.length));
}

const settings = (p: Partial<NoiseGateSettings>): NoiseGateSettings => ({
  ...DEFAULT_NOISE_GATE,
  lookaheadMs: 0,
  ...p,
});

describe("noise-gate sanitize/presets/labels", () => {
  it("clamps junk to sane ranges", () => {
    const s = sanitizeNoiseGate({
      mode: "expander",
      thresholdDb: -999,
      rangeDb: 999,
      ratio: Number.NaN,
      attackMs: 0,
      holdMs: -50,
      releaseMs: 99999,
      hysteresisDb: 99,
      lookaheadMs: 999,
    });
    expect(s.mode).toBe("expander");
    expect(s.thresholdDb).toBe(-80);
    expect(s.rangeDb).toBe(60);
    expect(s.ratio).toBe(DEFAULT_NOISE_GATE.ratio);
    expect(s.attackMs).toBe(0.1);
    expect(s.holdMs).toBe(0);
    expect(s.releaseMs).toBe(2000);
    expect(s.hysteresisDb).toBe(12);
    expect(s.lookaheadMs).toBe(20);
    // @ts-expect-error junk mode
    expect(sanitizeNoiseGate({ mode: "banana" }).mode).toBe(DEFAULT_NOISE_GATE.mode);
  });

  it("presets match exactly, tweaks become custom", () => {
    for (const p of NOISE_GATE_PRESETS) {
      expect(noiseGatePresetId({ ...p.settings })).toBe(p.id);
      expect(noiseGateLabel({ ...p.settings })).toBe(`Gated · ${p.label}`);
    }
    const tweaked = { ...DEFAULT_NOISE_GATE, thresholdDb: -40 };
    expect(noiseGatePresetId(tweaked)).toBe("custom");
    expect(noiseGateLabel(tweaked)).toBe("Gated · custom");
    expect(noiseGateFileName("My Clip.WAV", DEFAULT_NOISE_GATE, "mp3")).toBe(
      "my-clip-gated-podcast-gate.mp3",
    );
    expect(noiseGateSummary(DEFAULT_NOISE_GATE)).toContain("threshold -42 dB");
  });
});

describe("noise-gate render", () => {
  it("range 0 is an exact identity copy", () => {
    const input = segments([[1, 0.5]]);
    const s = settings({ rangeDb: 0 });
    expect(isNoiseGateIdentity(s)).toBe(true);
    const out = renderNoiseGate(input, SR, s);
    expect(out.identity).toBe(true);
    expect(out.channels[0]).toEqual(input[0]);
    expect(out.residual[0]!.every((v) => v === 0)).toBe(true);
    expect(noiseGateLabel(s)).toBe("Gated · unchanged");
  });

  it("expander ratio 1 is identity too", () => {
    const input = segments([[0.5, 0.01]]);
    const out = renderNoiseGate(input, SR, settings({ mode: "expander", ratio: 1 }));
    expect(out.identity).toBe(true);
    expect(out.channels[0]).toEqual(input[0]);
  });

  it("quiet gaps are reduced by about the range, loud speech untouched", () => {
    // Loud speech, then quiet room tone well under threshold.
    const input = segments([
      [1, 0.5],
      [1, 0.002],
    ]);
    const out = renderNoiseGate(input, SR, settings({ rangeDb: 18, releaseMs: 100 }));
    const loudRatio =
      rms(out.channels[0]!.subarray(SR / 2, SR)) / rms(input[0]!.subarray(SR / 2, SR));
    expect(loudRatio).toBeGreaterThan(0.99);
    // Steady-state quiet tail: ~18 dB down (ratio ~0.126).
    const quietRatio =
      rms(out.channels[0]!.subarray(Math.round(1.7 * SR))) /
      rms(input[0]!.subarray(Math.round(1.7 * SR)));
    expect(quietRatio).toBeLessThan(0.2);
    expect(out.maxReductionDb).toBeGreaterThan(17);
    expect(out.gatedFraction).toBeGreaterThan(0.3);
    expect(out.noiseFloorAfterDb).toBeLessThan(out.noiseFloorBeforeDb - 5);
  });

  it("expander reduces gradually, less than a hard gate at the same range", () => {
    // Level ~10 dB under threshold: 2:1 expander cuts ~10 dB, gate cuts full range.
    const amp = Math.pow(10, -52 / 20) * Math.SQRT2; // RMS about -52 dBFS
    const input = segments([[1, amp]]);
    const gate = renderNoiseGate(input, SR, settings({ mode: "gate", rangeDb: 24 }));
    const expander = renderNoiseGate(
      input,
      SR,
      settings({ mode: "expander", rangeDb: 24, ratio: 2 }),
    );
    expect(gate.maxReductionDb).toBeGreaterThan(23);
    expect(expander.maxReductionDb).toBeGreaterThan(5);
    expect(expander.maxReductionDb).toBeLessThan(gate.maxReductionDb - 5);
  });

  it("hold keeps the gate open through a short gap (no chatter)", () => {
    const input = segments([
      [0.5, 0.5],
      [0.1, 0.002],
      [0.5, 0.5],
    ]);
    const gapGain = (s: NoiseGateSettings) => {
      const gain = noiseGateGainDb(input, SR, s);
      // Late in the 100 ms gap, after detector + release have acted.
      return gain[Math.round(0.58 * SR)]!;
    };
    const held = gapGain(settings({ holdMs: 300, releaseMs: 20, hysteresisDb: 0 }));
    const unheld = gapGain(settings({ holdMs: 0, releaseMs: 20, hysteresisDb: 0 }));
    expect(held).toBeGreaterThan(-1);
    expect(unheld).toBeLessThan(-10);
  });

  it("hysteresis keeps the gate open inside the band", () => {
    // Opens loud, then settles between threshold and close threshold.
    const amp = Math.pow(10, -44 / 20) * Math.SQRT2; // RMS about -44, peak about -41
    const input = segments([
      [0.5, 0.5],
      [1, amp],
    ]);
    const gain = noiseGateGainDb(
      input,
      SR,
      settings({ thresholdDb: -42, hysteresisDb: 6, holdMs: 0, releaseMs: 50 }),
    );
    // Detector peak ~-41 dB is above close (-48): still open late in the tail.
    expect(gain[Math.round(1.4 * SR)]!).toBeGreaterThan(-1);
    const noHyst = noiseGateGainDb(
      input,
      SR,
      settings({ thresholdDb: -40, hysteresisDb: 0, holdMs: 0, releaseMs: 50 }),
    );
    expect(noHyst[Math.round(1.4 * SR)]!).toBeLessThan(-10);
  });

  it("lookahead opens the gate before the transient", () => {
    const input = segments([
      [0.5, 0.002],
      [0.5, 0.5],
    ]);
    const at = Math.round(0.5 * SR) - Math.round(0.004 * SR); // 4 ms before the burst
    const withLa = noiseGateGainDb(input, SR, settings({ lookaheadMs: 10, attackMs: 20 }));
    const without = noiseGateGainDb(input, SR, settings({ lookaheadMs: 0, attackMs: 20 }));
    expect(withLa[at]!).toBeGreaterThan(without[at]! + 3);
  });

  it("residual is what was removed: quiet in the loud part, present in gaps", () => {
    const input = segments([
      [1, 0.5],
      [1, 0.002],
    ]);
    const out = renderNoiseGate(input, SR, settings({ rangeDb: 18 }));
    expect(rms(out.residual[0]!.subarray(SR / 2, SR))).toBeLessThan(0.001);
    expect(rms(out.residual[0]!.subarray(Math.round(1.7 * SR)))).toBeGreaterThan(0.0005);
  });

  it("auto-threshold suggestion sits above the floor, below speech", () => {
    const input = segments([
      [2, 0.5],
      [2, 0.002],
    ]);
    const suggested = suggestGateThresholdDb(input, SR);
    expect(suggested).not.toBeNull();
    // Floor RMS about -57 dBFS; suggestion a few dB above, well under speech.
    expect(suggested!).toBeGreaterThan(-58);
    expect(suggested!).toBeLessThan(-45);
    expect(suggestGateThresholdDb([new Float32Array(SR)], SR)).toBeNull();
  });

  it("analysis curve and stats agree with the render", () => {
    const input = segments([
      [1, 0.5],
      [1, 0.002],
    ]);
    const analysis = analyzeNoiseGate(input, SR, settings({}));
    expect(analysis.curve.length).toBeGreaterThan(10);
    expect(Math.min(...analysis.curve.map((p) => p.gainDb))).toBeLessThan(-10);
    expect(analysis.gatedFraction).toBeGreaterThan(0.2);
    expect(analysis.suggestedThresholdDb).not.toBeNull();
  });

  it("silence stays finite silence", () => {
    const out = renderNoiseGate([new Float32Array(SR)], SR, DEFAULT_NOISE_GATE);
    expect(out.channels[0]!.every((v) => v === 0)).toBe(true);
    expect(Number.isFinite(out.maxReductionDb)).toBe(true);
  });
});
