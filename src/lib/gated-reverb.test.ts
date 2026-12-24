import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GATED_DEFAULTS,
  GATED_PRESETS,
  gatedEnvelope,
  gatedLabel,
  gatedSummary,
  gatedTailSeconds,
  matchingGatedPreset,
  renderGated,
  sanitizeGated,
} from "./gated-reverb";
import { STUDIO_TOOLS } from "./tool-finder";

const SR = 48000;
const impulse = (seconds: number, at = 0.05) => {
  const ch = new Float32Array(Math.round(seconds * SR));
  ch[Math.round(at * SR)] = 0.9;
  return [ch];
};
const energy = (ch: Float32Array, fromS: number, toS: number) => {
  let e = 0;
  for (let i = Math.round(fromS * SR); i < Math.min(ch.length, Math.round(toS * SR)); i++)
    e += ch[i]! * ch[i]!;
  return e;
};

describe("gated reverb maker", () => {
  it("mix 0 is exact identity", () => {
    const src = impulse(1);
    const out = renderGated(src, SR, { mix: 0 });
    expect(out[0]!.length).toBe(src[0]!.length);
    expect(Array.from(out[0]!)).toEqual(Array.from(src[0]!));
  });

  it("burst rings then gate cuts it off", () => {
    const out = renderGated(impulse(2), SR, GATED_DEFAULTS)[0]!;
    // Burst present during hold (impulse at 0.05, gate 350ms).
    expect(energy(out, 0.1, 0.3)).toBeGreaterThan(0.001);
    // After cutoff (0.05+0.35=0.40) essentially silent.
    expect(energy(out, 0.45, 1.5)).toBeLessThan(1e-6);
  });

  it("envelope holds then releases to zero at gate time", () => {
    const env = gatedEnvelope(impulse(1), SR, GATED_DEFAULTS, SR);
    expect(env[Math.round(0.15 * SR)]).toBe(1);
    expect(env[Math.round(0.38 * SR)]).toBeLessThan(0.5);
    expect(env[Math.round(0.45 * SR)]).toBe(0);
  });

  it("longer gate keeps burst alive longer", () => {
    const short = renderGated(impulse(2), SR, { ...GATED_DEFAULTS, gateMs: 150, holdMs: 80, releaseMs: 40 })[0]!;
    const long = renderGated(impulse(2), SR, GATED_PRESETS[1]!.settings)[0]!;
    expect(energy(long, 0.35, 0.5)).toBeGreaterThan(energy(short, 0.35, 0.5) * 10);
  });

  it("tail extends by gate time or not at all", () => {
    expect(gatedTailSeconds(GATED_DEFAULTS)).toBeCloseTo(0.35);
    expect(gatedTailSeconds({ ...GATED_DEFAULTS, extendTail: false })).toBe(0);
    const out = renderGated(impulse(1), SR, GATED_DEFAULTS)[0]!;
    expect(out.length).toBe(SR + Math.round(0.35 * SR));
  });

  it("limiter ceiling -1 dB", () => {
    const loud = [new Float32Array(SR).fill(0.95)];
    const out = renderGated(loud, SR, { ...GATED_DEFAULTS, mix: 100 })[0]!;
    let peak = 0;
    for (const v of out) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(0.892);
  });

  it("presets, sanitize, labels", () => {
    expect(GATED_PRESETS.map((p) => p.name)).toEqual([
      "80s snare",
      "Phil-ish",
      "Vocal gate",
      "Short room gate",
    ]);
    expect(matchingGatedPreset(GATED_DEFAULTS)?.name).toBe("80s snare");
    expect(gatedLabel(GATED_DEFAULTS)).toBe("Gated · 80s snare");
    const clean = sanitizeGated({ gateMs: 99999, holdMs: 800, releaseMs: 400, mix: -5 });
    expect(clean.gateMs).toBe(1000);
    expect(clean.holdMs + clean.releaseMs).toBeLessThanOrEqual(clean.gateMs);
    expect(clean.mix).toBe(0);
    expect(gatedSummary({ ...GATED_DEFAULTS, mix: 0 })).toContain("unchanged");
  });

  it("registered as tool 75 with panel and page", () => {
    expect(STUDIO_TOOLS).toHaveLength(75);
    expect(STUDIO_TOOLS.at(-1)?.id).toBe("gated-reverb");
    const studio = readFileSync("src/components/StudioSound.tsx", "utf8");
    expect(studio).toContain('panel("gated-reverb", "Gated reverb maker"');
    const sitemap = readFileSync("public/sitemap.xml", "utf8");
    expect(sitemap).toContain("/tools/gated-reverb");
  });
});
