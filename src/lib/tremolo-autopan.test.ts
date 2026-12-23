import { describe, expect, it } from "vitest";
import {
  TREMOLO_DEFAULTS,
  TREMOLO_PRESETS,
  matchingTremoloPreset,
  renderTremolo,
  sanitizeTremolo,
  tremoloLabel,
  tremoloLfo,
  tremoloRateHz,
  tremoloSummary,
} from "./tremolo-autopan";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

function rms(channel: Float32Array, from = 0, to = channel.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += channel[i]! * channel[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe("tremolo & auto-pan maker", () => {
  it("depth 0 is exact identity in every mode, shape kept", () => {
    const dry = sine(440, 0.5);
    for (const mode of ["tremolo", "autopan", "both"] as const) {
      const out = renderTremolo([dry], SR, { ...TREMOLO_DEFAULTS, mode, depth: 0 });
      expect(out).toHaveLength(1);
      expect(out[0]).toEqual(dry);
      expect(out[0]).not.toBe(dry);
    }
  });

  it("tremolo envelope dips at the LFO rate", () => {
    // 2 Hz sine LFO, full depth: gain peaks at 0.125 s and
    // troughs (near silence) at 0.375 s. Windowed RMS must
    // breathe with that period.
    const dry = sine(440, 1);
    const [wet] = renderTremolo([dry], SR, {
      ...TREMOLO_DEFAULTS,
      rateHz: 2,
      depth: 1,
      waveform: "sine",
    });
    const at = (centre: number) =>
      rms(wet!, Math.round((centre - 0.03) * SR), Math.round((centre + 0.03) * SR));
    expect(at(0.125)).toBeGreaterThan(rms(dry) * 0.8);
    expect(at(0.375)).toBeLessThan(rms(dry) * 0.25);
    expect(at(0.625)).toBeGreaterThan(rms(dry) * 0.8);
    expect(at(0.875)).toBeLessThan(rms(dry) * 0.25);
  });

  it("auto-pan alternates left and right energy from mono", () => {
    // 0.5 Hz, full depth: LFO peaks right at 0.5 s, left at
    // 1.5 s. Mono in renders stereo out.
    const dry = sine(440, 2);
    const out = renderTremolo([dry], SR, {
      ...TREMOLO_DEFAULTS,
      mode: "autopan",
      rateHz: 0.5,
      depth: 1,
    });
    expect(out).toHaveLength(2);
    const window = (channel: Float32Array, centre: number) =>
      rms(channel, Math.round((centre - 0.1) * SR), Math.round((centre + 0.1) * SR));
    expect(window(out[1]!, 0.5)).toBeGreaterThan(window(out[0]!, 0.5) * 2);
    expect(window(out[0]!, 1.5)).toBeGreaterThan(window(out[1]!, 1.5) * 2);
  });

  it("BPM sync maths: divisions scale the beat rate", () => {
    const base = { ...TREMOLO_DEFAULTS, sync: true, bpm: 120 };
    expect(tremoloRateHz({ ...base, division: "1/4" })).toBe(2);
    expect(tremoloRateHz({ ...base, division: "1/8" })).toBe(4);
    expect(tremoloRateHz({ ...base, division: "1/16" })).toBe(8);
    expect(tremoloRateHz({ ...TREMOLO_DEFAULTS, sync: false, rateHz: 3.5 })).toBe(3.5);
    // Chopper preset is sixteenths at 120 BPM = 8 Hz.
    const chopper = TREMOLO_PRESETS.find((p) => p.id === "chopper")!;
    expect(tremoloRateHz(chopper.settings)).toBe(8);
  });

  it("LFO waveforms stay in range and square is steeper than sine", () => {
    for (const waveform of ["sine", "triangle", "square"] as const) {
      for (let phase = 0; phase < 2; phase += 0.01) {
        const v = tremoloLfo(waveform, phase);
        expect(v).toBeGreaterThanOrEqual(-1);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(tremoloLfo(waveform, 0.25)).toBeCloseTo(1, 5);
      expect(tremoloLfo(waveform, 0.75)).toBeCloseTo(-1, 5);
    }
    // Near the zero crossing the soft square has already swung
    // further than the sine.
    expect(tremoloLfo("square", 0.05)).toBeGreaterThan(tremoloLfo("sine", 0.05));
  });

  it("limiter ceiling holds at extreme settings in every mode", () => {
    const loud = sine(220, 1, 1);
    for (const mode of ["tremolo", "autopan", "both"] as const) {
      const out = renderTremolo([loud, loud], SR, {
        ...TREMOLO_DEFAULTS,
        mode,
        rateHz: 16,
        depth: 1,
        waveform: "square",
        phaseOffsetDeg: 180,
      });
      const ceiling = Math.pow(10, -1 / 20) + 1e-4;
      for (const channel of out) {
        let peak = 0;
        for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
        expect(peak).toBeLessThanOrEqual(ceiling);
      }
    }
  });

  it("presets sanitize, clamp junk and label", () => {
    expect(TREMOLO_PRESETS.map((p) => p.name)).toEqual([
      "Gentle tremolo",
      "Surf tremolo",
      "Chopper",
      "Wide auto-pan",
    ]);
    for (const preset of TREMOLO_PRESETS) {
      expect(matchingTremoloPreset(preset.settings)?.id).toBe(preset.id);
      expect(tremoloLabel(preset.settings)).toBe(`Tremolo · ${preset.name}`);
    }
    const junk = sanitizeTremolo({
      mode: "both",
      rateHz: 99,
      bpm: 999,
      depth: 2,
      phaseOffsetDeg: -30,
    });
    expect(junk.mode).toBe("both");
    expect(junk.rateHz).toBe(16);
    expect(junk.bpm).toBe(240);
    expect(junk.depth).toBe(1);
    expect(junk.phaseOffsetDeg).toBe(0);
    expect(tremoloLabel({ ...TREMOLO_DEFAULTS, rateHz: 1.23 })).toBe("Tremolo · Custom");
    expect(tremoloSummary({ ...TREMOLO_DEFAULTS, depth: 0 })).toMatch(/unchanged/);
    expect(tremoloSummary(TREMOLO_DEFAULTS)).toMatch(/Gentle tremolo/);
  });

  it("is registered in the tool finder", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "tremolo-autopan");
    expect(tool?.slug).toBe("tremolo-autopan");
    expect(tool?.category).toBe("Effects");
    expect(searchTools("tremolo")[0]?.id).toBe("tremolo-autopan");
    expect(searchTools("auto pan")[0]?.id).toBe("tremolo-autopan");
  });
});
