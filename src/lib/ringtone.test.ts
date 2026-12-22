import { describe, expect, it } from "vitest";
import {
  DEFAULT_RINGTONE,
  MAX_RINGTONE_SECONDS,
  clampRingtone,
  renderRingtone,
  ringtoneFileName,
  ringtoneLabel,
  ringtoneOutputSeconds,
  ringtonePreset,
  ringtoneSecondsLabel,
  ringtoneSummary,
  type RingtoneSettings,
} from "./ringtone";

const SR = 8000;
const tone = (seconds: number, amp = 0.5, freq = 440) => {
  const n = Math.round(seconds * SR);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return [ch];
};
const sel = (p: Partial<RingtoneSettings>): RingtoneSettings => ({ ...DEFAULT_RINGTONE, ...p });
const peak = (channels: Float32Array[]) =>
  Math.max(...channels.map((ch) => Math.max(...Array.from(ch, Math.abs))));

describe("clampRingtone", () => {
  it("caps the selection at 40 seconds, keeping the start", () => {
    const s = clampRingtone(sel({ start: 10, end: 90 }), 120);
    expect(s.start).toBe(10);
    expect(s.end).toBe(10 + MAX_RINGTONE_SECONDS);
  });

  it("clamps junk and reversed input safely", () => {
    const s = clampRingtone(
      sel({ start: NaN, end: -5, fadeIn: 99, fadeOut: NaN, loopCrossfade: 99 }),
      60,
    );
    expect(s.start).toBeGreaterThanOrEqual(0);
    expect(s.end - s.start).toBeGreaterThanOrEqual(0.1);
    expect(s.end - s.start).toBeLessThanOrEqual(MAX_RINGTONE_SECONDS);
    expect(s.fadeIn).toBeLessThanOrEqual(5);
    expect(s.fadeOut).toBe(0);
    expect(s.loopCrossfade).toBeLessThanOrEqual(2);
  });

  it("caps loop crossfade at a third of a short selection", () => {
    const s = clampRingtone(sel({ start: 0, end: 3, loopCrossfade: 2 }), 60);
    expect(s.loopCrossfade).toBeCloseTo(1, 5);
  });

  it("whole short clip stays whole", () => {
    const s = clampRingtone(sel({ start: 0, end: 30 }), 4);
    expect(s.start).toBe(0);
    expect(s.end).toBe(4);
  });
});

describe("ringtonePreset", () => {
  it("sets 15/30/40s from the current start", () => {
    for (const secs of [15, 30, 40]) {
      const s = ringtonePreset(sel({ start: 5, end: 6 }), secs, 120);
      expect(s.start).toBe(5);
      expect(s.end - s.start).toBe(secs);
    }
  });

  it("pulls the start back when the preset would run off the end", () => {
    const s = ringtonePreset(sel({ start: 50, end: 55 }), 30, 60);
    expect(s.end).toBe(60);
    expect(s.end - s.start).toBe(30);
  });
});

describe("renderRingtone", () => {
  it("untouched slice is an exact copy of the selection", () => {
    const src = tone(10);
    const out = renderRingtone(
      src,
      SR,
      sel({ start: 2, end: 5, fadeIn: 0, fadeOut: 0, loopCrossfade: 0, normalize: false }),
    );
    expect(out.seconds).toBeCloseTo(3, 5);
    expect(out.channels[0]!.length).toBe(3 * SR);
    expect(out.channels[0]![0]).toBe(src[0]![2 * SR]);
    expect(out.channels[0]![100]).toBe(src[0]![2 * SR + 100]);
  });

  it("never renders longer than 40 seconds", () => {
    const out = renderRingtone(tone(90, 0.2), SR, sel({ start: 0, end: 90, normalize: false }));
    expect(out.seconds).toBeLessThanOrEqual(MAX_RINGTONE_SECONDS);
  });

  it("fades reach silence at both edges", () => {
    const out = renderRingtone(
      tone(10),
      SR,
      sel({ start: 0, end: 10, fadeIn: 1, fadeOut: 1, loopCrossfade: 0, normalize: false }),
    );
    const ch = out.channels[0]!;
    expect(Math.abs(ch[0]!)).toBeLessThan(0.001);
    expect(Math.abs(ch[ch.length - 1]!)).toBeLessThan(0.01);
    expect(peak(out.channels)).toBeGreaterThan(0.4);
  });

  it("loop crossfade shortens output exactly and blends tail into head", () => {
    // DC-ish ramp so head and tail values are distinguishable.
    const n = 10 * SR;
    const ch = new Float32Array(n);
    for (let i = 0; i < n; i++) ch[i] = i / n - 0.5;
    const out = renderRingtone(
      [ch],
      SR,
      sel({ start: 0, end: 10, fadeIn: 0, fadeOut: 0, loopCrossfade: 1, normalize: false }),
    );
    expect(out.seconds).toBeCloseTo(9, 5);
    expect(out.channels[0]!.length).toBe(9 * SR);
    // First sample continues from the tail (value near +0.4), not the head (-0.5).
    expect(out.channels[0]![0]).toBeCloseTo(0.4, 2);
    // After the crossfade the head resumes untouched.
    expect(out.channels[0]![SR]).toBeCloseTo(ch[SR]!, 3);
    // Loop point: last sample then first sample are neighbours in value.
    const last = out.channels[0]![out.channels[0]!.length - 1]!;
    expect(Math.abs(out.channels[0]![0]! - last)).toBeLessThan(0.05);
  });

  it("normalize brings a quiet clip up toward -14 LUFS under the ceiling", () => {
    const out = renderRingtone(
      tone(10, 0.02),
      SR,
      sel({ start: 0, end: 10, fadeIn: 0, fadeOut: 0, normalize: true }),
    );
    expect(out.appliedGainDb).toBeGreaterThan(5);
    expect(out.afterLufs).toBeGreaterThan(out.beforeLufs);
    expect(out.afterLufs).toBeCloseTo(-14, 0);
    expect(peak(out.channels)).toBeLessThanOrEqual(0.8913);
  });

  it("silence stays silence and empty input is safe", () => {
    const silent = renderRingtone([new Float32Array(SR * 5)], SR, sel({ start: 0, end: 5 }));
    expect(peak(silent.channels)).toBe(0);
    const empty = renderRingtone([], SR, sel({}));
    expect(empty.seconds).toBe(0);
    expect(empty.channels).toEqual([]);
  });

  it("hot stereo stays finite and under the -1 dB ceiling", () => {
    const [a] = tone(5, 1.5);
    const out = renderRingtone(
      [a!, a!.slice()],
      SR,
      sel({ start: 0, end: 5, fadeIn: 0.5, fadeOut: 0.5, normalize: false }),
    );
    expect(out.channels).toHaveLength(2);
    for (const ch of out.channels) {
      for (const v of ch) expect(Number.isFinite(v)).toBe(true);
    }
    expect(peak(out.channels)).toBeLessThanOrEqual(0.8913);
  });
});

describe("labels", () => {
  it("output seconds subtract the loop crossfade", () => {
    expect(ringtoneOutputSeconds(sel({ start: 0, end: 30, loopCrossfade: 0.5 }), 60)).toBe(29.5);
  });

  it("label and filename use clean seconds", () => {
    expect(ringtoneSecondsLabel(30)).toBe("30s");
    expect(ringtoneSecondsLabel(29.5)).toBe("29.5s");
    expect(ringtoneLabel(30)).toBe("Ringtone · 30s");
    expect(ringtoneFileName("My Song.mp3", 30, "mp3")).toBe("My Song - ringtone 30s.mp3");
    expect(ringtoneFileName("", 15, "wav")).toBe("recording - ringtone 15s.wav");
  });

  it("summary states range, length and processing honestly", () => {
    const text = ringtoneSummary(
      sel({ start: 5, end: 35, fadeIn: 0, fadeOut: 0.5, loopCrossfade: 1, normalize: true }),
      120,
    );
    expect(text).toContain("0:05.0–0:35.0");
    expect(text).toContain("29s long");
    expect(text).toContain("loop crossfade 1.0s");
    expect(text).toContain("normalized to -14 LUFS");
  });
});
