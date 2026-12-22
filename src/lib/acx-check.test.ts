import { describe, expect, it } from "vitest";
import {
  ACX_SPEC,
  acxFileName,
  acxLabel,
  acxReport,
  acxSummary,
  fixToAcx,
  headTailSilence,
  sanitizeAcxBitrate,
} from "./acx-check";

const SR = 44100;

/** Head silence + sine "speech" + tail silence, mono. */
function chapter(opts: {
  amp: number;
  headSec?: number;
  speechSec?: number;
  tailSec?: number;
  sampleRate?: number;
  clamp?: boolean;
}): Float32Array[] {
  const sr = opts.sampleRate ?? SR;
  const head = Math.round((opts.headSec ?? 0.75) * sr);
  const speech = Math.round((opts.speechSec ?? 4) * sr);
  const tail = Math.round((opts.tailSec ?? 2) * sr);
  const out = new Float32Array(head + speech + tail);
  for (let i = 0; i < speech; i++) {
    const v = opts.amp * Math.sin((2 * Math.PI * 220 * i) / sr);
    out[head + i] = opts.clamp ? Math.max(-1, Math.min(1, v)) : v;
  }
  return [out];
}

/** Amp giving ~-20.5 dB whole-file RMS for the default chapter shape. */
const COMPLIANT_AMP = 0.173;

describe("acx-check", () => {
  it("compliant synthetic chapter passes", () => {
    const report = acxReport(chapter({ amp: COMPLIANT_AMP }), SR);
    expect(report.measurements.rmsDb).toBeGreaterThanOrEqual(ACX_SPEC.rmsMinDb);
    expect(report.measurements.rmsDb).toBeLessThanOrEqual(ACX_SPEC.rmsMaxDb);
    expect(report.measurements.peakDb).toBeLessThanOrEqual(ACX_SPEC.peakMaxDb);
    expect(report.verdict).toBe("pass");
    expect(report.checks.find((c) => c.id === "rms")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "lufs")?.status).toBe("info");
  });

  it("loud clipped chapter fails RMS and peak", () => {
    const report = acxReport(chapter({ amp: 1.4, clamp: true }), SR);
    expect(report.verdict).toBe("fail");
    expect(report.checks.find((c) => c.id === "rms")?.status).toBe("fail");
    expect(report.checks.find((c) => c.id === "peak")?.status).toBe("fail");
    expect(report.measurements.clippedPercent).toBeGreaterThan(0.1);
  });

  it("quiet chapter fails RMS", () => {
    const report = acxReport(chapter({ amp: 0.01 }), SR);
    expect(report.verdict).toBe("fail");
    expect(report.checks.find((c) => c.id === "rms")?.status).toBe("fail");
  });

  it("wrong sample rate and missing head/tail fail", () => {
    const report = acxReport(
      chapter({ amp: COMPLIANT_AMP, headSec: 0, tailSec: 0, sampleRate: 48000 }),
      48000,
    );
    expect(report.checks.find((c) => c.id === "sample-rate")?.status).toBe("fail");
    expect(report.checks.find((c) => c.id === "head")?.status).toBe("fail");
    expect(report.checks.find((c) => c.id === "tail")?.status).toBe("fail");
  });

  it("head/tail silence detection", () => {
    const { headSec, tailSec } = headTailSilence(
      chapter({ amp: 0.2, headSec: 1.5, tailSec: 3 }),
      SR,
    );
    expect(headSec).toBeCloseTo(1.5, 1);
    expect(tailSec).toBeCloseTo(3, 1);
    const none = headTailSilence(chapter({ amp: 0.2, headSec: 0, tailSec: 0 }), SR);
    expect(none.headSec).toBeLessThan(0.05);
    expect(none.tailSec).toBeLessThan(0.05);
  });

  it("fix lands RMS in range, peak under ceiling, 44.1 kHz, head/tail set", () => {
    const fixed = fixToAcx(
      chapter({ amp: 0.9, headSec: 0, tailSec: 0.1, sampleRate: 48000 }),
      48000,
    );
    expect(fixed.sampleRate).toBe(44100);
    const m = fixed.after.measurements;
    expect(m.rmsDb).toBeGreaterThanOrEqual(ACX_SPEC.rmsMinDb);
    expect(m.rmsDb).toBeLessThanOrEqual(ACX_SPEC.rmsMaxDb);
    expect(m.peakDb).toBeLessThanOrEqual(ACX_SPEC.peakMaxDb + 0.01);
    expect(m.headSilenceSec).toBeCloseTo(ACX_SPEC.headTargetSec, 1);
    expect(m.tailSilenceSec).toBeCloseTo(ACX_SPEC.tailTargetSec, 1);
    expect(fixed.after.verdict).not.toBe("fail");
  });

  it("fix boosts a quiet chapter into range", () => {
    const fixed = fixToAcx(chapter({ amp: 0.02, headSec: 2, tailSec: 6 }), SR);
    expect(fixed.appliedGainDb).toBeGreaterThan(0);
    expect(fixed.after.measurements.rmsDb).toBeGreaterThanOrEqual(ACX_SPEC.rmsMinDb);
    expect(fixed.after.measurements.rmsDb).toBeLessThanOrEqual(ACX_SPEC.rmsMaxDb);
    expect(fixed.after.measurements.peakDb).toBeLessThanOrEqual(ACX_SPEC.peakMaxDb + 0.01);
  });

  it("silent source stays silent, no invented gain", () => {
    const fixed = fixToAcx([new Float32Array(SR)], SR);
    expect(fixed.appliedGainDb).toBe(0);
    expect(fixed.after.measurements.silent).toBe(true);
    expect(fixed.after.verdict).toBe("fail");
  });

  it("labels, filename, summary, bitrate sanitize", () => {
    expect(acxLabel()).toBe("ACX-ready");
    expect(acxFileName("Chapter 1.wav", "mp3")).toBe("Chapter 1-acx-ready.mp3");
    expect(acxFileName("", "wav")).toBe("chapter-acx-ready.wav");
    const summary = acxSummary(acxReport(chapter({ amp: COMPLIANT_AMP }), SR));
    expect(summary).toContain("not official certification");
    expect(sanitizeAcxBitrate(256)).toBe(256);
    expect(sanitizeAcxBitrate(128)).toBe(192);
    expect(sanitizeAcxBitrate("junk")).toBe(192);
  });
});
