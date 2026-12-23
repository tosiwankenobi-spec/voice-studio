import { describe, expect, it } from "vitest";
import { analysePitch, noteForHz, pitchCsv } from "./pitch-tracker";
import { STUDIO_TOOLS } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 48000;

function tone(hz: number, seconds: number, harmonics = 0): Float32Array {
  const out = new Float32Array(Math.floor(SR * seconds));
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    let v = Math.sin(2 * Math.PI * hz * t);
    for (let h = 2; h <= harmonics + 1; h++) v += Math.sin(2 * Math.PI * hz * h * t) / h;
    out[i] = v * 0.4;
  }
  return out;
}

function centsOff(detected: number, expected: number): number {
  return Math.abs(1200 * Math.log2(detected / expected));
}

describe("vocal pitch tracker", () => {
  it("detects pure tones at 110, 220 and 440 Hz within 25 cents", () => {
    for (const hz of [110, 220, 440]) {
      const r = analysePitch([tone(hz, 1.5)], SR);
      expect(r.median, `${hz} Hz`).not.toBeNull();
      expect(centsOff(r.median!.hz, hz)).toBeLessThan(25);
      expect(r.voicedPercent).toBeGreaterThan(80);
    }
    expect(analysePitch([tone(440, 1.5)], SR).median!.name).toBe("A4");
    expect(analysePitch([tone(220, 1.5)], SR).median!.name).toBe("A3");
  });

  it("tracks a glide upward", () => {
    const seconds = 2;
    const out = new Float32Array(SR * seconds);
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const hz = 200 + (200 * i) / out.length; // 200 → 400 Hz
      phase += (2 * Math.PI * hz) / SR;
      out[i] = Math.sin(phase) * 0.4;
    }
    const r = analysePitch([out], SR);
    const voiced = r.frames.filter((f) => f.hz !== null);
    expect(voiced.length).toBeGreaterThan(10);
    expect(voiced[2]!.hz!).toBeLessThan(280);
    expect(voiced[voiced.length - 3]!.hz!).toBeGreaterThan(330);
    expect(r.highest!.hz).toBeGreaterThan(r.lowest!.hz * 1.5);
  });

  it("leaves silence and white noise unvoiced", () => {
    const silence = analysePitch([new Float32Array(SR)], SR);
    expect(silence.voicedFrames).toBe(0);
    expect(silence.median).toBeNull();

    let seed = 42;
    const noise = new Float32Array(SR * 2);
    for (let i = 0; i < noise.length; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      noise[i] = (seed / 2147483648 - 0.5) * 0.6;
    }
    const r = analysePitch([noise], SR);
    expect(r.voicedPercent).toBeLessThan(25);
  });

  it("chooses the fundamental of a harmonic tone, not an octave", () => {
    const r = analysePitch([tone(150, 1.5, 4)], SR);
    expect(r.median).not.toBeNull();
    expect(centsOff(r.median!.hz, 150)).toBeLessThan(50);
  });

  it("reports range stats and most-common notes", () => {
    const joined = new Float32Array(SR * 3);
    joined.set(tone(220, 1.5), 0);
    joined.set(tone(330, 1.5), SR * 1.5);
    const r = analysePitch([joined], SR);
    expect(r.lowest!.name).toBe("A3");
    expect(r.highest!.name).toBe("E4");
    expect(r.topNotes.map((n) => n.name)).toContain("A3");
    expect(r.topNotes.map((n) => n.name)).toContain("E4");
    expect(noteForHz(261.63).name).toBe("C4");
  });

  it("exports CSV with header and voiced rows", () => {
    const csv = pitchCsv(analysePitch([tone(440, 1)], SR));
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("time_s,frequency_hz,note,cents,confidence");
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.some((l) => l.includes(",A4,"))).toBe(true);
  });

  it("is registered in the tool finder and landing pages", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "vocal-pitch-tracker");
    expect(tool?.slug).toBe("vocal-pitch-tracker");
    expect(TOOL_PAGES["vocal-pitch-tracker"]).toBeDefined();
  });
});
