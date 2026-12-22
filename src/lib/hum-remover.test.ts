import { describe, expect, it } from "vitest";
import {
  DEFAULT_HUM,
  analyzeHum,
  humFileName,
  humFrequencies,
  humLabel,
  humPresetId,
  humSummary,
  isHumIdentity,
  notchCoefficients,
  renderHum,
  sanitizeHum,
  type HumSettings,
} from "@/lib/hum-remover";
import { biquadMagnitudeDb } from "@/lib/eq";

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.5, sr = SR): Float32Array {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

function mix(...parts: Float32Array[]): Float32Array {
  const n = Math.max(...parts.map((p) => p.length));
  const out = new Float32Array(n);
  for (const p of parts) for (let i = 0; i < p.length; i++) out[i]! += p[i]!;
  return out;
}

/** RMS over the settled tail (skips filter ring-up). */
function tailRms(ch: Float32Array): number {
  const start = Math.floor(ch.length / 2);
  let sum = 0;
  for (let i = start; i < ch.length; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / (ch.length - start));
}

const settings = (p: Partial<HumSettings> = {}): HumSettings => ({ ...DEFAULT_HUM, ...p });

describe("hum remover settings", () => {
  it("sanitizes junk and clamps ranges", () => {
    expect(sanitizeHum(null)).toEqual(DEFAULT_HUM);
    expect(sanitizeHum({ mainsHz: 50 })).toMatchObject({ mainsHz: 50 });
    expect(sanitizeHum({ mainsHz: 55 as never }).mainsHz).toBe(60);
    expect(sanitizeHum({ harmonics: 99 }).harmonics).toBe(8);
    expect(sanitizeHum({ harmonics: -3 }).harmonics).toBe(0);
    expect(sanitizeHum({ q: Number.NaN }).q).toBe(DEFAULT_HUM.q);
    expect(sanitizeHum({ depthDb: 999 }).depthDb).toBe(48);
    expect(sanitizeHum({ enabled: false }).enabled).toBe(false);
  });

  it("lists fundamental + harmonics below Nyquist", () => {
    expect(humFrequencies(settings({ harmonics: 4 }), SR)).toEqual([60, 120, 180, 240, 300]);
    expect(humFrequencies(settings({ mainsHz: 50, harmonics: 0 }), SR)).toEqual([50]);
    expect(humFrequencies(settings({ harmonics: 8 }), 1000)).toEqual([
      60, 120, 180, 240, 300, 360, 420,
    ]);
  });

  it("detects presets and identity", () => {
    expect(humPresetId(DEFAULT_HUM)).toBe("standard");
    expect(humPresetId(settings({ mainsHz: 50 }))).toBe("standard");
    expect(humPresetId(settings({ depthDb: 20 }))).toBe("custom");
    expect(isHumIdentity(settings({ enabled: false }))).toBe(true);
    expect(isHumIdentity(settings({ depthDb: 0 }))).toBe(true);
    expect(isHumIdentity(DEFAULT_HUM)).toBe(false);
  });
});

describe("notch render", () => {
  it("notch coefficients null the centre frequency", () => {
    const f = notchCoefficients(60, 12, SR);
    expect(biquadMagnitudeDb(f, 60, SR)).toBeLessThan(-60);
    expect(Math.abs(biquadMagnitudeDb(f, 440, SR))).toBeLessThan(0.1);
  });

  it("attenuates a 60 Hz sine strongly at standard depth", () => {
    const input = [sine(60, 2, 0.5)];
    const out = renderHum(input, SR, DEFAULT_HUM);
    const dropDb = 20 * Math.log10(tailRms(input[0]!) / Math.max(1e-9, tailRms(out[0]!)));
    expect(dropDb).toBeGreaterThan(18);
  });

  it("preserves a 440 Hz tone", () => {
    const input = [sine(440, 2, 0.5)];
    const out = renderHum(input, SR, DEFAULT_HUM);
    const ratio = tailRms(out[0]!) / tailRms(input[0]!);
    expect(ratio).toBeGreaterThan(0.95);
    expect(ratio).toBeLessThan(1.05);
  });

  it("removes harmonics when enabled, leaves them when not", () => {
    const buzz = mix(sine(60, 2, 0.3), sine(120, 2, 0.3), sine(240, 2, 0.3));
    const fundamentalOnly = renderHum([buzz], SR, settings({ harmonics: 0 }));
    const withHarmonics = renderHum([buzz], SR, settings({ harmonics: 4 }));
    expect(tailRms(withHarmonics[0]!)).toBeLessThan(tailRms(fundamentalOnly[0]!) * 0.4);
  });

  it("50 Hz setting leaves 60 Hz hum mostly alone", () => {
    const input = [sine(60, 2, 0.5)];
    const out = renderHum(input, SR, settings({ mainsHz: 50, harmonics: 0, q: 20 }));
    expect(tailRms(out[0]!) / tailRms(input[0]!)).toBeGreaterThan(0.8);
  });

  it("off and depth 0 are exact identity copies", () => {
    const input = [sine(60, 0.5, 0.5), sine(120, 0.5, 0.4)];
    for (const s of [settings({ enabled: false }), settings({ depthDb: 0 })]) {
      const out = renderHum(input, SR, s);
      expect(out[0]).toEqual(input[0]);
      expect(out[1]).toEqual(input[1]);
      expect(out[0]).not.toBe(input[0]);
    }
  });

  it("hot stereo input stays finite under the -1 dB ceiling", () => {
    const hot = mix(sine(60, 1, 0.9), sine(440, 1, 0.9));
    const out = renderHum([hot, hot], SR, settings({ harmonics: 8, depthDb: 48, q: 3 }));
    for (const ch of out) {
      let peak = 0;
      let finite = true;
      for (const v of ch) {
        if (!Number.isFinite(v)) finite = false;
        peak = Math.max(peak, Math.abs(v));
      }
      expect(finite).toBe(true);
      expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
    }
  });

  it("empty and silent input are safe", () => {
    expect(renderHum([], SR, DEFAULT_HUM)).toEqual([]);
    const silent = renderHum([new Float32Array(1000)], SR, DEFAULT_HUM);
    expect(Math.max(...silent[0]!)).toBe(0);
  });
});

describe("hum detection", () => {
  it("picks 60 Hz over 50 Hz on synthetic 60 Hz hum", () => {
    const clip = mix(sine(60, 3, 0.1), sine(120, 3, 0.05), sine(440, 3, 0.3));
    const a = analyzeHum([clip], SR, 60);
    expect(a.suggestedMains).toBe(60);
    expect(a.scores[60]).toBeGreaterThan(a.scores[50]);
    expect(a.harmonics[0]!.freq).toBe(60);
    expect(a.harmonics[0]!.excessDb).toBeGreaterThan(10);
    expect(a.humLevelDb).toBeGreaterThan(-30);
    expect(a.humLevelDb).toBeLessThan(-10);
  });

  it("picks 50 Hz on synthetic 50 Hz hum", () => {
    const clip = mix(sine(50, 3, 0.1), sine(100, 3, 0.06), sine(150, 3, 0.04), sine(440, 3, 0.3));
    const a = analyzeHum([clip], SR, 50);
    expect(a.suggestedMains).toBe(50);
    expect(a.scores[50]).toBeGreaterThan(a.scores[60]);
  });

  it("suggests nothing on a clean tone or silence", () => {
    expect(analyzeHum([sine(440, 3, 0.3)], SR, 60).suggestedMains).toBeNull();
    const silent = analyzeHum([new Float32Array(SR)], SR, 60);
    expect(silent.suggestedMains).toBeNull();
    expect(silent.humLevelDb).toBeLessThan(-100);
  });

  it("short clips are flagged unreliable and never suggested", () => {
    const a = analyzeHum([sine(60, 0.1, 0.3)], SR, 60);
    expect(a.reliable).toBe(false);
    expect(a.suggestedMains).toBeNull();
    expect(analyzeHum([], SR, 60).reliable).toBe(false);
  });
});

describe("labels", () => {
  it("labels, filenames and summary name the mains frequency", () => {
    expect(humLabel(DEFAULT_HUM)).toBe("Hum removed · 60Hz");
    expect(humLabel(settings({ mainsHz: 50 }))).toBe("Hum removed · 50Hz");
    expect(humFileName("interview.wav", DEFAULT_HUM, "mp3")).toBe("interview-hum-removed-60hz.mp3");
    expect(humSummary(DEFAULT_HUM)).toContain("60 Hz mains");
    expect(humSummary(DEFAULT_HUM)).toContain("5 notches to 300 Hz");
  });
});
