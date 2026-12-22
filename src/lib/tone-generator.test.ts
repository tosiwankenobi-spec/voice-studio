import { describe, expect, it } from "vitest";
import {
  DEFAULT_TONE,
  NOTE_OPTIONS,
  frequencyForMidi,
  metronomeBeats,
  nearestNote,
  noteNameForMidi,
  renderTone,
  sanitizeTone,
  toneDurationSeconds,
  toneFileName,
  toneLabel,
  toneSafetyWarning,
  toneSummary,
  type ToneSettings,
} from "./tone-generator";

const SR = 48000;
const base = (p: Partial<ToneSettings>): ToneSettings => sanitizeTone({ ...DEFAULT_TONE, ...p });

function zeroCrossingHz(samples: Float32Array, sr: number): number {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1]! < 0 && samples[i]! >= 0) crossings++;
  return crossings / (samples.length / sr);
}

function peak(samples: Float32Array): number {
  let p = 0;
  for (const v of samples) p = Math.max(p, Math.abs(v));
  return p;
}

function rms(samples: Float32Array): number {
  let sum = 0;
  for (const v of samples) sum += v * v;
  return Math.sqrt(sum / samples.length);
}

/** Goertzel power at one frequency. */
function powerAt(samples: Float32Array, sr: number, hz: number): number {
  const w = (2 * Math.PI * hz) / sr;
  const coeff = 2 * Math.cos(w);
  let s0 = 0,
    s1 = 0,
    s2 = 0;
  for (const v of samples) {
    s0 = v + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
}

describe("sanitizeTone", () => {
  it("clamps junk and ranges", () => {
    const s = sanitizeTone({
      frequencyHz: 999999,
      durationSeconds: Number.NaN,
      volumeDb: 40,
      bpm: 1000,
      beatsPerBar: 0,
      bars: -3,
      channels: 7 as never,
      mode: "bogus" as never,
    });
    expect(s.frequencyHz).toBe(20000);
    expect(s.durationSeconds).toBe(0.1);
    expect(s.volumeDb).toBe(0);
    expect(s.bpm).toBe(300);
    expect(s.beatsPerBar).toBe(1);
    expect(s.bars).toBe(1);
    expect(s.channels).toBe(2);
    expect(s.mode).toBe("tone");
  });

  it("defaults are the A440-ish starting point", () => {
    expect(DEFAULT_TONE.frequencyHz).toBe(440);
    expect(DEFAULT_TONE.volumeDb).toBe(-18);
  });
});

describe("notes", () => {
  it("A440 is exact and names round-trip", () => {
    expect(frequencyForMidi(69)).toBe(440);
    expect(noteNameForMidi(69)).toBe("A4");
    expect(noteNameForMidi(60)).toBe("C4");
    expect(nearestNote(440)).toEqual({ midi: 69, name: "A4", cents: 0 });
    expect(nearestNote(261.63).name).toBe("C4");
    expect(NOTE_OPTIONS[0]!.name).toBe("C1");
    expect(NOTE_OPTIONS.at(-1)!.name).toBe("C7");
  });
});

describe("tone rendering", () => {
  it("sine frequency is accurate by zero crossings", () => {
    const [ch] = renderTone(
      base({ frequencyHz: 440, durationSeconds: 2, fadeInSeconds: 0, fadeOutSeconds: 0 }),
      SR,
    );
    expect(ch!.length).toBe(2 * SR);
    expect(Math.abs(zeroCrossingHz(ch!, SR) - 440)).toBeLessThan(1);
  });

  it("waveforms differ and stay under the -1 dB ceiling at 0 dB", () => {
    for (const waveform of ["sine", "square", "triangle", "sawtooth"] as const) {
      const [ch] = renderTone(
        base({
          waveform,
          frequencyHz: 220,
          durationSeconds: 1,
          volumeDb: 0,
          fadeInSeconds: 0,
          fadeOutSeconds: 0,
        }),
        SR,
      );
      expect(peak(ch!)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
      expect(rms(ch!)).toBeGreaterThan(0.2);
    }
    const [sine] = renderTone(
      base({ waveform: "sine", volumeDb: -18, fadeInSeconds: 0, fadeOutSeconds: 0 }),
      SR,
    );
    const [square] = renderTone(
      base({ waveform: "square", volumeDb: -18, fadeInSeconds: 0, fadeOutSeconds: 0 }),
      SR,
    );
    expect(rms(square!)).toBeGreaterThan(rms(sine!) * 1.3);
  });

  it("fades start and end at silence", () => {
    const [ch] = renderTone(
      base({ durationSeconds: 1, fadeInSeconds: 0.2, fadeOutSeconds: 0.2, volumeDb: -6 }),
      SR,
    );
    expect(Math.abs(ch![0]!)).toBeLessThan(0.001);
    expect(Math.abs(ch![ch!.length - 1]!)).toBeLessThan(0.001);
    expect(peak(ch!.subarray(SR / 2 - 100, SR / 2 + 100))).toBeGreaterThan(0.3);
  });

  it("mono renders one channel, stereo two identical", () => {
    expect(renderTone(base({ channels: 1, durationSeconds: 0.5 }), SR)).toHaveLength(1);
    const stereo = renderTone(base({ channels: 2, durationSeconds: 0.5 }), SR);
    expect(stereo).toHaveLength(2);
    expect(stereo[0]![1000]).toBeCloseTo(stereo[1]![1000]!, 6);
  });

  it("exact duration sample count", () => {
    const [ch] = renderTone(base({ durationSeconds: 2.5 }), SR);
    expect(ch!.length).toBe(Math.round(2.5 * SR));
    expect(toneDurationSeconds(base({ durationSeconds: 2.5 }))).toBe(2.5);
  });
});

describe("sweep", () => {
  it("starts low and ends high (log sweep endpoints)", () => {
    const [ch] = renderTone(
      base({
        mode: "sweep",
        frequencyHz: 100,
        endFrequencyHz: 10000,
        durationSeconds: 4,
        fadeInSeconds: 0,
        fadeOutSeconds: 0,
      }),
      SR,
    );
    const first = zeroCrossingHz(ch!.subarray(0, SR / 2), SR);
    const last = zeroCrossingHz(ch!.subarray(ch!.length - SR / 10), SR);
    expect(first).toBeGreaterThan(80);
    expect(first).toBeLessThan(220);
    expect(last).toBeGreaterThan(6000);
    expect(last).toBeLessThan(11000);
  });

  it("downward sweep works too", () => {
    const [ch] = renderTone(
      base({
        mode: "sweep",
        frequencyHz: 4000,
        endFrequencyHz: 100,
        durationSeconds: 2,
        fadeInSeconds: 0,
        fadeOutSeconds: 0,
      }),
      SR,
    );
    expect(zeroCrossingHz(ch!.subarray(0, SR / 10), SR)).toBeGreaterThan(2500);
    expect(zeroCrossingHz(ch!.subarray(ch!.length - SR / 2), SR)).toBeLessThan(300);
  });
});

describe("noise", () => {
  it("white noise has roughly flat spectrum", () => {
    const [ch] = renderTone(
      base({
        mode: "noise",
        noiseType: "white",
        durationSeconds: 2,
        fadeInSeconds: 0,
        fadeOutSeconds: 0,
      }),
      SR,
    );
    const low = powerAt(ch!, SR, 200);
    const high = powerAt(ch!, SR, 8000);
    const ratio = low / high;
    expect(ratio).toBeGreaterThan(0.1);
    expect(ratio).toBeLessThan(10);
  });

  it("pink and brown tilt toward low frequencies", () => {
    for (const noiseType of ["pink", "brown"] as const) {
      const [ch] = renderTone(
        base({ mode: "noise", noiseType, durationSeconds: 2, fadeInSeconds: 0, fadeOutSeconds: 0 }),
        SR,
      );
      expect(powerAt(ch!, SR, 100)).toBeGreaterThan(powerAt(ch!, SR, 8000) * 5);
      expect(peak(ch!)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
      expect(rms(ch!)).toBeGreaterThan(0.01);
    }
  });

  it("noise is deterministic", () => {
    const a = renderTone(base({ mode: "noise", durationSeconds: 0.5 }), SR)[0]!;
    const b = renderTone(base({ mode: "noise", durationSeconds: 0.5 }), SR)[0]!;
    expect(a[1234]).toBe(b[1234]);
  });
});

describe("metronome", () => {
  it("beat timing is exact, with count-in and accents", () => {
    const s = base({ mode: "metronome", bpm: 120, beatsPerBar: 4, bars: 2, countIn: true });
    const beats = metronomeBeats(s);
    expect(beats).toHaveLength(12);
    expect(beats[0]).toMatchObject({ atSeconds: 0, accent: true, countIn: true });
    expect(beats[1]!.atSeconds).toBe(0.5);
    expect(beats[4]).toMatchObject({ atSeconds: 2, accent: true, countIn: false });
    expect(beats.at(-1)!.atSeconds).toBe(5.5);
    expect(toneDurationSeconds(s)).toBe(6);
  });

  it("no accent when switched off; odd meters work", () => {
    const beats = metronomeBeats(
      base({ mode: "metronome", bpm: 60, beatsPerBar: 3, bars: 1, accentFirstBeat: false }),
    );
    expect(beats.map((b) => b.atSeconds)).toEqual([0, 1, 2]);
    expect(beats.every((b) => !b.accent)).toBe(true);
  });

  it("rendered clicks land on the beats and nowhere else", () => {
    const s = base({ mode: "metronome", bpm: 120, beatsPerBar: 4, bars: 1, volumeDb: -12 });
    const [ch] = renderTone(s, SR);
    expect(ch!.length).toBe(2 * SR);
    // Energy right after each beat, silence just before the next.
    for (const beat of metronomeBeats(s)) {
      const start = Math.round(beat.atSeconds * SR);
      expect(peak(ch!.subarray(start, start + Math.round(0.05 * SR)))).toBeGreaterThan(0.05);
      const before = start + Math.round(0.4 * SR);
      expect(peak(ch!.subarray(before, before + Math.round(0.05 * SR)))).toBeLessThan(0.01);
    }
    // Accent is louder than the off-beats.
    const accentPeak = peak(ch!.subarray(0, Math.round(0.05 * SR)));
    const offPeak = peak(ch!.subarray(Math.round(0.5 * SR), Math.round(0.55 * SR)));
    expect(accentPeak).toBeGreaterThan(offPeak);
  });

  it("every click sound renders finite audio under the ceiling", () => {
    for (const clickSound of ["beep", "wood", "tick", "cowbell"] as const) {
      const [ch] = renderTone(base({ mode: "metronome", clickSound, volumeDb: 0, bars: 1 }), SR);
      expect(ch!.every((v) => Number.isFinite(v))).toBe(true);
      expect(peak(ch!)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
      expect(rms(ch!)).toBeGreaterThan(0);
    }
  });
});

describe("safety, labels, filenames", () => {
  it("warns for loud and high-frequency settings only", () => {
    expect(toneSafetyWarning(base({ frequencyHz: 440, volumeDb: -18 }))).toBeNull();
    expect(toneSafetyWarning(base({ frequencyHz: 15000, volumeDb: -12 }))).toMatch(/hearing/);
    expect(toneSafetyWarning(base({ frequencyHz: 440, volumeDb: -3 }))).toMatch(/loud/i);
    expect(toneSafetyWarning(base({ mode: "metronome", volumeDb: -18 }))).toBeNull();
  });

  it("labels and filenames", () => {
    expect(toneLabel(base({ frequencyHz: 440 }))).toBe("Tone · 440 Hz sine");
    expect(toneLabel(base({ mode: "noise", noiseType: "pink" }))).toBe("Pink noise");
    expect(toneLabel(base({ mode: "metronome", bpm: 90, beatsPerBar: 3 }))).toBe(
      "Metronome · 90 BPM 3/4",
    );
    expect(toneFileName(base({ frequencyHz: 1000 }), "wav")).toBe("tone-1000hz-sine.wav");
    expect(toneFileName(base({ mode: "metronome", bpm: 120, beatsPerBar: 4 }), ".mp3")).toBe(
      "metronome-120bpm-4-4.mp3",
    );
    expect(toneSummary(base({ mode: "metronome", bars: 8, countIn: true }))).toContain("count-in");
  });
});
