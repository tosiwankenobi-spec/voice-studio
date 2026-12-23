import { describe, expect, it } from "vitest";
import { searchTools, STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  analyzeWind,
  DEFAULT_WIND,
  isWindIdentity,
  renderWindRemoval,
  sanitizeWind,
  WIND_PRESETS,
  windFileName,
  windLabel,
  windPresetId,
  windSummary,
} from "./wind-remover";

const SR = 16000;

/** Voice-band tone throughout, with a loud 50 Hz gust in the middle second. */
function gusty(seconds = 3): Float32Array {
  const out = new Float32Array(SR * seconds);
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    out[i] = 0.2 * Math.sin(2 * Math.PI * 300 * t);
    if (t >= 1 && t < 2) {
      // Smooth gust envelope so the test is about wind, not clicks.
      const env = Math.sin(Math.PI * (t - 1)) ** 2;
      out[i]! += 0.8 * env * Math.sin(2 * Math.PI * 50 * t);
    }
  }
  return out;
}

function goertzel(ch: Float32Array, freq: number, startSec: number, endSec: number): number {
  const start = Math.floor(startSec * SR);
  const end = Math.min(ch.length, Math.floor(endSec * SR));
  let re = 0;
  let im = 0;
  for (let i = start; i < end; i++) {
    const phase = (2 * Math.PI * freq * i) / SR;
    re += ch[i]! * Math.cos(phase);
    im -= ch[i]! * Math.sin(phase);
  }
  return (2 * Math.hypot(re, im)) / Math.max(1, end - start);
}

const rms = (ch: Float32Array, startSec: number, endSec: number) => {
  const start = Math.floor(startSec * SR);
  const end = Math.min(ch.length, Math.floor(endSec * SR));
  let sum = 0;
  for (let i = start; i < end; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, end - start));
};

describe("wind settings", () => {
  it("sanitizes and clamps", () => {
    expect(
      sanitizeWind({ strength: 999, maxCutoffHz: 9999, sensitivity: -5, staticCutHz: Number.NaN }),
    ).toEqual({ strength: 100, maxCutoffHz: 400, sensitivity: 0, staticCutHz: 60 });
    expect(sanitizeWind(DEFAULT_WIND)).toEqual(DEFAULT_WIND);
  });

  it("labels presets, custom and off", () => {
    expect(windPresetId(DEFAULT_WIND)).toBe("outdoor-interview");
    expect(windLabel(DEFAULT_WIND)).toBe("Wind removed · Outdoor interview");
    expect(windLabel(WIND_PRESETS[2]!.settings)).toBe("Wind removed · Strong gusts");
    const custom = { ...DEFAULT_WIND, strength: 55 };
    expect(windPresetId(custom)).toBe("custom");
    expect(windLabel(custom)).toContain("260 Hz");
    const off = { strength: 0, maxCutoffHz: 260, sensitivity: 60, staticCutHz: 0 };
    expect(isWindIdentity(off)).toBe(true);
    expect(windLabel(off)).toBe("Wind removed · off");
    expect(windFileName("beach interview.wav", DEFAULT_WIND, "mp3")).toBe(
      "beach interview-wind-removed-outdoor-interview.mp3",
    );
    expect(windSummary(DEFAULT_WIND)).toContain("Outdoor interview");
  });
});

describe("renderWindRemoval", () => {
  it("identity settings return exact copies with silent residual", () => {
    const input = gusty();
    const off = { strength: 0, maxCutoffHz: 260, sensitivity: 60, staticCutHz: 0 };
    const result = renderWindRemoval([input], SR, off);
    expect(result.channels[0]).toEqual(input);
    expect(result.residual[0]!.every((v) => v === 0)).toBe(true);
  });

  it("cuts gust low-frequency energy hard", () => {
    const input = gusty();
    const result = renderWindRemoval([input], SR, WIND_PRESETS[2]!.settings);
    const before = goertzel(input, 50, 1.2, 1.8);
    const after = goertzel(result.channels[0]!, 50, 1.2, 1.8);
    expect(after).toBeLessThan(before * 0.25);
    expect(result.lfAfterDb).toBeLessThan(result.analysis.lfLevelDb - 6);
    // Residual carries the rumble.
    expect(goertzel(result.residual[0]!, 50, 1.2, 1.8)).toBeGreaterThan(before * 0.5);
  });

  it("preserves the voice band in calm passages", () => {
    const input = gusty();
    const result = renderWindRemoval([input], SR, DEFAULT_WIND);
    const before = goertzel(input, 300, 0.1, 0.9);
    const after = goertzel(result.channels[0]!, 300, 0.1, 0.9);
    expect(after).toBeGreaterThan(before * 0.9);
    // And most of the voice survives even inside the gust.
    const gustVoice = goertzel(result.channels[0]!, 300, 1.2, 1.8);
    expect(gustVoice).toBeGreaterThan(before * 0.5);
  });

  it("static cut alone removes steady rumble without dynamics", () => {
    const input = new Float32Array(SR * 2);
    for (let i = 0; i < input.length; i++) {
      const t = i / SR;
      input[i] = 0.3 * Math.sin(2 * Math.PI * 40 * t) + 0.2 * Math.sin(2 * Math.PI * 300 * t);
    }
    const result = renderWindRemoval([input], SR, {
      strength: 0,
      maxCutoffHz: 260,
      sensitivity: 60,
      staticCutHz: 80,
    });
    expect(goertzel(result.channels[0]!, 40, 0.5, 1.5)).toBeLessThan(
      goertzel(input, 40, 0.5, 1.5) * 0.2,
    );
    expect(goertzel(result.channels[0]!, 300, 0.5, 1.5)).toBeGreaterThan(
      goertzel(input, 300, 0.5, 1.5) * 0.9,
    );
  });

  it("stronger settings remove more gust energy", () => {
    const input = gusty();
    const gentle = renderWindRemoval([input], SR, WIND_PRESETS[0]!.settings);
    const strong = renderWindRemoval([input], SR, WIND_PRESETS[2]!.settings);
    expect(rms(strong.channels[0]!, 1.2, 1.8)).toBeLessThan(rms(gentle.channels[0]!, 1.2, 1.8));
  });

  it("silence and stereo stay finite and linked", () => {
    const quiet = renderWindRemoval([new Float32Array(SR)], SR, DEFAULT_WIND);
    expect(quiet.channels[0]!.every((v) => v === 0)).toBe(true);
    const input = gusty(2);
    const stereo = renderWindRemoval([input, input], SR, DEFAULT_WIND);
    expect(stereo.channels[0]).toEqual(stereo.channels[1]);
    expect(stereo.channels[0]!.every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe("analyzeWind", () => {
  it("finds the gust with timestamps and peak cutoff", () => {
    const analysis = analyzeWind([gusty()], SR, DEFAULT_WIND);
    expect(analysis.events.length).toBeGreaterThanOrEqual(1);
    const event = analysis.events[0]!;
    expect(event.startSeconds).toBeGreaterThan(0.7);
    expect(event.startSeconds).toBeLessThan(1.4);
    expect(event.endSeconds).toBeGreaterThan(1.6);
    expect(event.peakCutoffHz).toBeGreaterThan(150);
    expect(analysis.gustFraction).toBeGreaterThan(0.1);
    expect(analysis.gustFraction).toBeLessThan(0.8);
    expect(analysis.lfLevelDb).toBeGreaterThan(-40);
  });

  it("calm voice-only audio reports no gusts", () => {
    const calm = new Float32Array(SR * 2);
    for (let i = 0; i < calm.length; i++) calm[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR);
    const analysis = analyzeWind([calm], SR, DEFAULT_WIND);
    expect(analysis.events).toHaveLength(0);
    expect(analysis.maxCutoffReachedHz).toBeLessThanOrEqual(DEFAULT_WIND.staticCutHz + 20);
  });
});

describe("wind remover registry and landing page", () => {
  it("is registered in the tool finder and searchable", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "wind-remover");
    expect(tool?.slug).toBe("wind-remover");
    expect(searchTools("wind noise")[0]?.id).toBe("wind-remover");
    expect(searchTools("remove wind")[0]?.id).toBe("wind-remover");
  });

  it("has landing-page content", () => {
    const page = TOOL_PAGES["wind-remover"];
    expect(page).toBeDefined();
    expect(page!.title).toContain("Wind");
    expect(page!.faqs).toHaveLength(2);
  });
});
