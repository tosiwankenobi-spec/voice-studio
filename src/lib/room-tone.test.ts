import { describe, expect, it } from "vitest";
import { searchTools } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";
import {
  DEFAULT_ROOM_TONE,
  fillSilentGaps,
  findQuietSection,
  manualSection,
  renderRoomToneBed,
  roomToneFileName,
  roomToneLabel,
  sanitizeRoomTone,
} from "./room-tone";

const SR = 16000;

/** Deterministic smoothed noise (room-tone-like), seeded LCG + one-pole. */
function roomNoise(seconds: number, rmsTarget: number, seed = 12345): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  let state = seed >>> 0;
  let lp = 0;
  for (let i = 0; i < out.length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const white = state / 0xffffffff - 0.5;
    lp += 0.08 * (white - lp);
    out[i] = lp;
  }
  let sum = 0;
  for (const v of out) sum += v * v;
  const rms = Math.sqrt(sum / out.length);
  const g = rmsTarget / rms;
  for (let i = 0; i < out.length; i++) out[i] = out[i]! * g;
  return out;
}

function rmsDb(ch: Float32Array, startSec = 0, endSec = ch.length / SR): number {
  const start = Math.floor(startSec * SR);
  const end = Math.min(ch.length, Math.floor(endSec * SR));
  let sum = 0;
  for (let i = start; i < end; i++) sum += ch[i]! * ch[i]!;
  const rms = Math.sqrt(sum / Math.max(1, end - start));
  return 20 * Math.log10(rms);
}

/** Loud speech-like tone 0–3s and 5–8s, quiet room tone 3–5s at -40 dBFS. */
function clipWithQuiet(): Float32Array {
  const out = new Float32Array(SR * 8);
  const noise = roomNoise(8, 0.01);
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    out[i] = noise[i]!;
    if (t < 3 || t >= 5) out[i]! += 0.3 * Math.sin(2 * Math.PI * 220 * t);
  }
  return out;
}

describe("room tone settings", () => {
  it("sanitizes and clamps", () => {
    expect(sanitizeRoomTone({ lengthSeconds: 999, levelDb: -99 })).toEqual({
      lengthSeconds: 120,
      levelDb: -12,
    });
    expect(sanitizeRoomTone({ lengthSeconds: Number.NaN, levelDb: Number.NaN })).toEqual(
      DEFAULT_ROOM_TONE,
    );
    expect(roomToneLabel(DEFAULT_ROOM_TONE)).toBe("Room tone · 30s");
    expect(roomToneFileName("my podcast.wav", DEFAULT_ROOM_TONE, "mp3")).toBe(
      "my-podcast-room-tone-30s.mp3",
    );
  });
});

describe("findQuietSection", () => {
  it("picks the planted quiet region", () => {
    const section = findQuietSection([clipWithQuiet()], SR);
    expect(section.startSeconds).toBeGreaterThanOrEqual(2.9);
    expect(section.endSeconds).toBeLessThanOrEqual(5.1);
    expect(section.rmsDb).toBeCloseTo(-40, 0);
    expect(section.quality).toBe("good");
    expect(section.warning).toBeNull();
  });

  it("flags digital silence with a warning", () => {
    const section = findQuietSection([new Float32Array(SR * 4)], SR);
    expect(section.quality).toBe("silence");
    expect(section.warning).toMatch(/silence/);
  });

  it("flags a clip with no quiet section as noisy", () => {
    const loud = new Float32Array(SR * 4);
    for (let i = 0; i < loud.length; i++) loud[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / SR);
    const section = findQuietSection([loud], SR);
    expect(section.quality).toBe("noisy");
    expect(section.warning).toMatch(/room tone/);
  });

  it("manual section clamps inside the clip", () => {
    const section = manualSection([clipWithQuiet()], SR, 3, 99);
    expect(section.endSeconds).toBeLessThanOrEqual(8);
    expect(section.startSeconds).toBe(3);
  });
});

describe("renderRoomToneBed", () => {
  it("exact length, RMS matched to the section, no loop click, deterministic", () => {
    const clip = clipWithQuiet();
    const section = findQuietSection([clip], SR);
    const bed = renderRoomToneBed([clip], SR, section, { lengthSeconds: 10, levelDb: 0 });
    expect(bed.channels[0]!.length).toBe(10 * SR);
    expect(Math.abs(bed.rmsDb - section.rmsDb)).toBeLessThan(0.5);
    // Loop join (last sample -> first) and every join: smoothed
    // noise steps stay small; a click would be a big discontinuity.
    const ch = bed.channels[0]!;
    let maxStep = Math.abs(ch[0]! - ch[ch.length - 1]!);
    for (let i = 1; i < ch.length; i++) {
      maxStep = Math.max(maxStep, Math.abs(ch[i]! - ch[i - 1]!));
    }
    // No join step bigger than the source tone's own largest step
    // (a click would dwarf it).
    let srcMaxStep = 0;
    const s0 = Math.floor(section.startSeconds * SR);
    const s1 = Math.floor(section.endSeconds * SR);
    for (let i = s0 + 1; i < s1; i++) {
      srcMaxStep = Math.max(srcMaxStep, Math.abs(clip[i]! - clip[i - 1]!));
    }
    expect(maxStep).toBeLessThan(srcMaxStep * 1.5 + 0.001);
    const again = renderRoomToneBed([clip], SR, section, { lengthSeconds: 10, levelDb: 0 });
    expect(Array.from(again.channels[0]!.slice(0, 100))).toEqual(
      Array.from(ch.slice(0, 100)),
    );
  });

  it("level trim shifts the bed by the requested dB", () => {
    const clip = clipWithQuiet();
    const section = findQuietSection([clip], SR);
    const bed = renderRoomToneBed([clip], SR, section, { lengthSeconds: 5, levelDb: 6 });
    expect(Math.abs(bed.rmsDb - (section.rmsDb + 6))).toBeLessThan(0.5);
  });

  it("stereo stays stereo", () => {
    const clip = clipWithQuiet();
    const section = findQuietSection([clip, clip], SR);
    const bed = renderRoomToneBed([clip, clip], SR, section, DEFAULT_ROOM_TONE);
    expect(bed.channels).toHaveLength(2);
  });
});

describe("fillSilentGaps", () => {
  it("fills a dead-silent gap with matched tone, speech untouched", () => {
    // Room tone throughout at -40 dBFS, speech 0–2s/4–6s, dead gap 2–4s
    // (but keep a quiet stretch 6–8s for the section finder).
    const out = new Float32Array(SR * 8);
    const noise = roomNoise(8, 0.01);
    for (let i = 0; i < out.length; i++) {
      const t = i / SR;
      out[i] = t >= 2 && t < 4 ? 0 : noise[i]!;
      if (t < 2 || (t >= 4 && t < 6)) out[i]! += 0.3 * Math.sin(2 * Math.PI * 220 * t);
    }
    const section = manualSection([out], SR, 6, 8);
    const filled = fillSilentGaps([out], SR, section, DEFAULT_ROOM_TONE);
    expect(filled.gaps.length).toBe(1);
    expect(filled.gaps[0]!.startSeconds).toBeCloseTo(2, 0);
    expect(Math.abs(rmsDb(filled.channels[0]!, 2.5, 3.5) - section.rmsDb)).toBeLessThan(1.5);
    // Speech region sample-identical.
    for (let i = 0; i < SR; i++) expect(filled.channels[0]![i]).toBe(out[i]);
  });

  it("silence-quality section fills nothing", () => {
    const clip = clipWithQuiet();
    const section = findQuietSection([new Float32Array(SR * 4)], SR);
    const filled = fillSilentGaps([clip], SR, section, DEFAULT_ROOM_TONE);
    expect(filled.gaps).toHaveLength(0);
    expect(filled.filledSeconds).toBe(0);
  });
});

describe("registration", () => {
  it("tool finder and landing page exist", () => {
    expect(searchTools("room tone")[0]?.id).toBe("room-tone-matcher");
    expect(TOOL_PAGES["room-tone-matcher"]?.heading).toMatch(/Room tone/);
  });
});
