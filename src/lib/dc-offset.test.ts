import { describe, expect, it } from "vitest";
import { analyseDcOffset, dcFixLabel, renderDcFix } from "./dc-offset";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 44100;

function tone(amp: number, dc = 0, seconds = 2, freq = 440): Float32Array {
  const n = Math.floor(SR * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = dc + amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

describe("DC offset & balance fixer", () => {
  it("measures planted DC and removes it to ~zero", () => {
    const a = analyseDcOffset([tone(0.3, 0.05), tone(0.3, -0.03)]);
    expect(a.ok).toBe(true);
    expect(a.hasDc).toBe(true);
    expect(a.channels[0]!.dc).toBeCloseTo(0.05, 3);
    expect(a.channels[1]!.dc).toBeCloseTo(-0.03, 3);
    const rendered = renderDcFix([tone(0.3, 0.05), tone(0.3, -0.03)], SR, {
      removeDc: true,
      balance: true,
      flipRight: false,
    });
    const after = analyseDcOffset(rendered);
    expect(Math.abs(after.channels[0]!.dc)).toBeLessThan(0.0005);
    expect(Math.abs(after.channels[1]!.dc)).toBeLessThan(0.0005);
    expect(after.hasDc).toBe(false);
  });

  it("measures imbalance and corrects by attenuating the louder side", () => {
    const left = tone(0.4);
    const right = tone(0.2);
    const a = analyseDcOffset([left, right]);
    expect(a.balanceOff).toBe(true);
    expect(a.balanceDb!).toBeCloseTo(6.02, 1);
    const rendered = renderDcFix([left, right], SR, {
      removeDc: true,
      balance: true,
      flipRight: false,
    });
    const after = analyseDcOffset(rendered);
    expect(Math.abs(after.balanceDb!)).toBeLessThan(0.1);
    // Louder side came down; quieter side was not boosted.
    expect(after.channels[0]!.peak).toBeLessThan(0.25);
    expect(after.channels[1]!.peak).toBeCloseTo(0.2, 2);
  });

  it("detects inverted-channel correlation and flips only on request", () => {
    const left = tone(0.3);
    const right = tone(-0.3);
    const a = analyseDcOffset([left, right]);
    expect(a.correlation!).toBeLessThan(-0.99);
    expect(a.polaritySuspect).toBe(true);
    const untouched = renderDcFix([left, right], SR, {
      removeDc: true,
      balance: true,
      flipRight: false,
    });
    expect(analyseDcOffset(untouched).correlation!).toBeLessThan(-0.99);
    const flipped = renderDcFix([left, right], SR, {
      removeDc: true,
      balance: true,
      flipRight: true,
    });
    expect(analyseDcOffset(flipped).correlation!).toBeGreaterThan(0.99);
  });

  it("healthy stereo is a no-op diagnosis and exact copy", () => {
    const channels = [tone(0.3), tone(0.3)];
    const a = analyseDcOffset(channels);
    expect(a.healthy).toBe(true);
    expect(a.diagnosis.join(" ")).toMatch(/no dc offset/i);
    const rendered = renderDcFix(channels, SR, {
      removeDc: true,
      balance: true,
      flipRight: false,
    });
    expect(rendered[0]).toEqual(channels[0]);
    expect(dcFixLabel(a, { removeDc: true, balance: true, flipRight: false })).toMatch(
      /no change/i,
    );
  });

  it("mono is DC-only with balance not applicable", () => {
    const a = analyseDcOffset([tone(0.3, 0.04)]);
    expect(a.stereo).toBe(false);
    expect(a.balanceDb).toBeNull();
    expect(a.correlation).toBeNull();
    expect(a.hasDc).toBe(true);
    const rendered = renderDcFix([tone(0.3, 0.04)], SR, {
      removeDc: true,
      balance: true,
      flipRight: true,
    });
    expect(Math.abs(analyseDcOffset(rendered).channels[0]!.dc)).toBeLessThan(0.0005);
  });

  it("silence and empty input are safe", () => {
    expect(analyseDcOffset([new Float32Array(SR)]).ok).toBe(false);
    expect(analyseDcOffset([]).ok).toBe(false);
    const rendered = renderDcFix([new Float32Array(100)], SR, {
      removeDc: true,
      balance: true,
      flipRight: false,
    });
    expect(rendered[0]!.length).toBe(100);
  });

  it("is registered in the tool finder with a landing page", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "dc-offset-fixer");
    expect(tool?.slug).toBe("dc-offset-fixer");
    expect(TOOL_PAGES["dc-offset-fixer"]).toBeDefined();
  });
});
