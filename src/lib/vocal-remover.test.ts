import { describe, expect, it } from "vitest";
import {
  DEFAULT_VOCAL_REMOVER,
  isVocalRemoverIdentity,
  measureCentreEnergy,
  midSide,
  predictedCentreFraction,
  renderVocalRemover,
  sanitizeVocalRemover,
  transformVocalSample,
  vocalRemoverFileName,
  vocalRemoverLabel,
  vocalRemoverSummary,
} from "./vocal-remover";

const SR = 48000;
const sine = (amp: number, freq: number, n = SR) =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / SR));
const rms = (ch: Float32Array) =>
  Math.sqrt(ch.reduce((sum, v) => sum + v * v, 0) / Math.max(1, ch.length));
const peak = (ch: Float32Array) => ch.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Centred vocal (440 Hz, both channels) + stereo backing (220 L / 330 R). */
function mix() {
  const vocal = sine(0.5, 440);
  const backL = sine(0.3, 220);
  const backR = sine(0.3, 330);
  const left = Float32Array.from(vocal, (v, i) => v + backL[i]!);
  const right = Float32Array.from(vocal, (v, i) => v + backR[i]!);
  return { left, right, vocal, backL, backR };
}

describe("sanitizeVocalRemover", () => {
  it("clamps blend and rejects junk modes", () => {
    expect(sanitizeVocalRemover({ mode: "remove", blendPercent: 999 })).toEqual({
      mode: "remove",
      blendPercent: 100,
      bandLimit: true,
    });
    expect(sanitizeVocalRemover({ blendPercent: NaN })).toEqual(DEFAULT_VOCAL_REMOVER);
    expect(sanitizeVocalRemover({ mode: "bogus" as never }).mode).toBe("remove");
    expect(sanitizeVocalRemover({ mode: "extract", bandLimit: false }).bandLimit).toBe(false);
  });
});

describe("mid/side maths", () => {
  it("splits centre and side", () => {
    expect(midSide(0.8, 0.2).mid).toBeCloseTo(0.5);
    expect(midSide(0.8, 0.2).side).toBeCloseTo(0.3);
    expect(midSide(0.6, 0.6)).toEqual({ mid: 0.6, side: 0 });
  });

  it("remove at 0% keeps only the side signal, anti-phase", () => {
    const [l, r] = transformVocalSample(0.8, 0.2, DEFAULT_VOCAL_REMOVER);
    expect(l).toBeCloseTo(0.3);
    expect(r).toBeCloseTo(-0.3);
  });

  it("remove at 100% is identity; blend scales the centre", () => {
    const id = transformVocalSample(0.8, 0.2, { ...DEFAULT_VOCAL_REMOVER, blendPercent: 100 });
    expect(id[0]).toBeCloseTo(0.8);
    expect(id[1]).toBeCloseTo(0.2);
    // mid 0.5 at 50% = 0.25, side 0.3
    const half = transformVocalSample(0.8, 0.2, { ...DEFAULT_VOCAL_REMOVER, blendPercent: 50 });
    expect(half[0]).toBeCloseTo(0.55);
    expect(half[1]).toBeCloseTo(-0.05);
    expect(isVocalRemoverIdentity({ ...DEFAULT_VOCAL_REMOVER, blendPercent: 100 })).toBe(true);
    expect(isVocalRemoverIdentity(DEFAULT_VOCAL_REMOVER)).toBe(false);
  });

  it("extract at 0% blend is pure centre dual mono; blend mixes side back", () => {
    const pure = transformVocalSample(0.8, 0.2, {
      mode: "extract",
      blendPercent: 0,
      bandLimit: false,
    });
    expect(pure[0]).toBeCloseTo(0.5);
    expect(pure[1]).toBeCloseTo(0.5);
    const full = transformVocalSample(0.8, 0.2, {
      mode: "extract",
      blendPercent: 100,
      bandLimit: false,
    });
    expect(full[0]).toBeCloseTo(0.8);
    expect(full[1]).toBeCloseTo(0.2);
  });
});

describe("renderVocalRemover", () => {
  it("removes a centred sine and keeps the stereo backing", () => {
    const { left, right } = mix();
    const out = renderVocalRemover([left, right], SR, DEFAULT_VOCAL_REMOVER)!;
    // Backing side signal survives; the 440 Hz centre is gone, so
    // output energy is far below the input's.
    expect(rms(out[0]!)).toBeGreaterThan(0.05);
    expect(rms(out[0]!)).toBeLessThan(rms(left) * 0.75);
    // Pure side output is anti-phase: L = -R sample for sample.
    for (let i = 0; i < SR; i += 997) expect(out[0]![i]!).toBeCloseTo(-out[1]![i]!, 5);
  });

  it("extracts the centred vocal as dual mono", () => {
    const { left, right, vocal } = mix();
    const out = renderVocalRemover([left, right], SR, {
      mode: "extract",
      blendPercent: 0,
      bandLimit: false,
    })!;
    for (let i = 0; i < SR; i += 997) {
      expect(out[0]![i]!).toBeCloseTo(out[1]![i]!, 6);
      // mid = vocal + (backL+backR)/2 — closer to the vocal than either input.
      expect(Math.abs(out[0]![i]! - vocal[i]!)).toBeLessThanOrEqual(0.3);
    }
    expect(rms(out[0]!)).toBeGreaterThan(rms(vocal) * 0.8);
  });

  it("band-limit drops centred bass from the extract", () => {
    const bass = sine(0.6, 60);
    const voice = sine(0.4, 1000);
    const both = Float32Array.from(bass, (v, i) => v + voice[i]!);
    const wide = renderVocalRemover([both, both], SR, {
      mode: "extract",
      blendPercent: 0,
      bandLimit: false,
    })!;
    const banded = renderVocalRemover([both, both], SR, {
      mode: "extract",
      blendPercent: 0,
      bandLimit: true,
    })!;
    // 60 Hz is well under the 200 Hz high-pass: most energy goes.
    expect(rms(banded[0]!.subarray(SR / 2))).toBeLessThan(rms(wide[0]!.subarray(SR / 2)) * 0.75);
    expect(rms(banded[0]!.subarray(SR / 2))).toBeGreaterThan(0.1);
  });

  it("guards mono: remove refuses, extract still works, identity copies", () => {
    const mono = sine(0.5, 440);
    expect(renderVocalRemover([mono], SR, DEFAULT_VOCAL_REMOVER)).toBeNull();
    // Dual mono (identical channels) is guarded too.
    expect(
      renderVocalRemover([mono, Float32Array.from(mono)], SR, DEFAULT_VOCAL_REMOVER),
    ).toBeNull();
    const extracted = renderVocalRemover([mono], SR, {
      mode: "extract",
      blendPercent: 0,
      bandLimit: false,
    })!;
    expect(rms(extracted[0]!)).toBeCloseTo(rms(mono), 3);
    const identity = renderVocalRemover([mono], SR, {
      ...DEFAULT_VOCAL_REMOVER,
      blendPercent: 100,
    })!;
    expect(identity[0]![100]).toBeCloseTo(mono[100]!);
  });

  it("never clips past the -1 dB ceiling and never NaNs", () => {
    const hot = sine(0.99, 440);
    const hotR = sine(0.99, 441);
    for (const settings of [
      DEFAULT_VOCAL_REMOVER,
      { mode: "extract" as const, blendPercent: 0, bandLimit: true },
      { mode: "extract" as const, blendPercent: 50, bandLimit: true },
    ]) {
      const out = renderVocalRemover([hot, hotR], SR, settings)!;
      for (const ch of out) {
        expect(peak(ch)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
        expect(ch.every((v) => Number.isFinite(v))).toBe(true);
      }
    }
    const empty = renderVocalRemover([new Float32Array(0), new Float32Array(0)], SR, {
      mode: "extract",
      blendPercent: 0,
      bandLimit: true,
    })!;
    expect(empty[0]!.length).toBe(0);
  });
});

describe("centre energy", () => {
  it("measures centre vs side share and flags mono/silence", () => {
    const { left, right } = mix();
    const m = measureCentreEnergy([left, right]);
    expect(m.centreFraction).toBeGreaterThan(0.5);
    expect(m.centreFraction + m.sideFraction).toBeCloseTo(1);
    expect(m.isMono).toBe(false);
    const mono = sine(0.5, 440);
    expect(measureCentreEnergy([mono]).isMono).toBe(true);
    expect(measureCentreEnergy([mono, Float32Array.from(mono)]).isMono).toBe(true);
    expect(measureCentreEnergy([new Float32Array(100), new Float32Array(100)]).isSilent).toBe(true);
    // Pure side signal: opposite channels.
    const anti = measureCentreEnergy([mono, Float32Array.from(mono, (v) => -v)]);
    expect(anti.centreFraction).toBeCloseTo(0);
    expect(anti.isMono).toBe(false);
  });

  it("predicts centre share after remove/extract blends", () => {
    const before = {
      centreFraction: 0.8,
      sideFraction: 0.2,
      isMono: false,
      isSilent: false,
      sampled: false,
    };
    expect(predictedCentreFraction(before, DEFAULT_VOCAL_REMOVER)).toBeCloseTo(0);
    expect(
      predictedCentreFraction(before, { ...DEFAULT_VOCAL_REMOVER, blendPercent: 100 }),
    ).toBeCloseTo(0.8);
    expect(
      predictedCentreFraction(before, { mode: "extract", blendPercent: 0, bandLimit: true }),
    ).toBeCloseTo(1);
  });
});

describe("labels", () => {
  it("labels and filenames tell the truth about settings", () => {
    expect(vocalRemoverLabel(DEFAULT_VOCAL_REMOVER)).toBe("Karaoke · centre removed");
    expect(vocalRemoverLabel({ ...DEFAULT_VOCAL_REMOVER, blendPercent: 20 })).toBe(
      "Karaoke · centre 20% left",
    );
    expect(vocalRemoverLabel({ mode: "extract", blendPercent: 0, bandLimit: true })).toBe(
      "Centre extracted · band-limited",
    );
    expect(vocalRemoverLabel({ mode: "extract", blendPercent: 30, bandLimit: false })).toBe(
      "Centre extracted · side 30%",
    );
    expect(vocalRemoverFileName("My Song.mp3", DEFAULT_VOCAL_REMOVER, "wav")).toBe(
      "my-song-karaoke.wav",
    );
    expect(
      vocalRemoverFileName(
        "My Song.mp3",
        { mode: "extract", blendPercent: 0, bandLimit: true },
        "mp3",
      ),
    ).toBe("my-song-centre-extracted-band.mp3");
    expect(vocalRemoverSummary(DEFAULT_VOCAL_REMOVER)).toContain("not AI separation");
  });
});
