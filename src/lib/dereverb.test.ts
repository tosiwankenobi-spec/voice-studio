import { describe, expect, it } from "vitest";
import {
  analyzeDereverb,
  DEFAULT_DEREVERB,
  dereverbFileName,
  dereverbLabel,
  dereverbPresetId,
  dereverbSummary,
  isDereverbIdentity,
  renderDereverb,
  sanitizeDereverb,
} from "./dereverb";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";
import { TOOL_PAGES } from "./tool-pages";

const SR = 44100;
const rms = (ch: Float32Array, from = 0, to = ch.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += ch[i]! * ch[i]!;
  return Math.sqrt(sum / Math.max(1, to - from));
};

/** Dry bursts of tone with an exponentially decaying echo tail after each. */
function reverberant(seconds = 3): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (const startSec of [0.1, 1.2, 2.3]) {
    const start = Math.round(startSec * SR);
    const burst = Math.round(0.25 * SR);
    for (let i = 0; i < burst && start + i < out.length; i++) {
      out[start + i]! += 0.6 * Math.sin((2 * Math.PI * 440 * i) / SR);
    }
    // Tail: decaying 440 Hz + 880 Hz wash, ~ -40 dB over 0.8 s.
    const tail = Math.round(0.85 * SR);
    for (let i = 0; i < tail && start + burst + i < out.length; i++) {
      const decay = Math.pow(10, (-40 * (i / SR)) / 20 / 0.8);
      out[start + burst + i]! +=
        0.35 * decay * Math.sin((2 * Math.PI * 440 * (burst + i)) / SR) +
        0.2 * decay * Math.sin((2 * Math.PI * 880 * (burst + i)) / SR);
    }
  }
  return out;
}

describe("dereverb settings", () => {
  it("sanitizes and clamps", () => {
    expect(sanitizeDereverb({ amountDb: 99, sensitivity: -5, tailSeconds: 99 })).toEqual({
      amountDb: 24,
      sensitivity: 0,
      tailSeconds: 3,
    });
    expect(sanitizeDereverb({ amountDb: NaN, sensitivity: NaN, tailSeconds: NaN })).toEqual(
      DEFAULT_DEREVERB,
    );
  });

  it("labels presets and custom", () => {
    expect(dereverbPresetId(DEFAULT_DEREVERB)).toBe("small-room");
    expect(dereverbLabel(DEFAULT_DEREVERB)).toBe("Dereverbed · Small room");
    expect(dereverbLabel({ amountDb: 20, sensitivity: 80, tailSeconds: 2 })).toBe(
      "Dereverbed · Hall",
    );
    expect(dereverbLabel({ amountDb: 0, sensitivity: 60, tailSeconds: 1 })).toBe(
      "Dereverbed · off",
    );
    expect(dereverbLabel({ amountDb: 11, sensitivity: 55, tailSeconds: 1.4 })).toBe(
      "Dereverbed · 11 dB",
    );
    expect(isDereverbIdentity({ amountDb: 0, sensitivity: 60, tailSeconds: 1 })).toBe(true);
    expect(dereverbFileName("take 1.wav", DEFAULT_DEREVERB, "mp3")).toBe(
      "take 1-dereverbed-small-room.mp3",
    );
    expect(dereverbSummary(DEFAULT_DEREVERB)).toContain("tail 1.0s");
  });
});

describe("renderDereverb", () => {
  it("amount 0 is an exact identity copy with silent residual", () => {
    const input = reverberant(1);
    const result = renderDereverb([input], SR, { amountDb: 0, sensitivity: 60, tailSeconds: 1 });
    expect(result.channels[0]).toEqual(input);
    expect(result.channels[0]).not.toBe(input);
    expect(rms(result.residual[0]!)).toBe(0);
    expect(result.treatedFraction).toBe(0);
  });

  it("reduces the echo tail between bursts", () => {
    const input = reverberant();
    const result = renderDereverb([input], SR, DEFAULT_DEREVERB);
    // Tail window: 0.45–0.95 s (after first burst ends at 0.35 s).
    const from = Math.round(0.45 * SR);
    const to = Math.round(0.95 * SR);
    expect(rms(result.channels[0]!, from, to)).toBeLessThan(rms(input, from, to) * 0.7);
    expect(result.treatedFraction).toBeGreaterThan(0);
    // Residual carries the removed wash.
    expect(rms(result.residual[0]!, from, to)).toBeGreaterThan(0);
  });

  it("preserves dry direct sound", () => {
    const input = new Float32Array(SR);
    for (let i = 0; i < input.length; i++) {
      input[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR);
    }
    const result = renderDereverb([input], SR, DEFAULT_DEREVERB);
    // Sustained direct tone refreshes the envelope: level mostly kept.
    const from = Math.round(0.2 * SR);
    expect(rms(result.channels[0]!, from)).toBeGreaterThan(rms(input, from) * 0.85);
  });

  it("stronger amount removes more tail", () => {
    const input = reverberant();
    const gentle = renderDereverb([input], SR, { amountDb: 8, sensitivity: 40, tailSeconds: 0.6 });
    const hall = renderDereverb([input], SR, { amountDb: 20, sensitivity: 80, tailSeconds: 2 });
    const from = Math.round(0.45 * SR);
    const to = Math.round(0.95 * SR);
    expect(rms(hall.channels[0]!, from, to)).toBeLessThan(rms(gentle.channels[0]!, from, to));
  });

  it("silence stays finite and silent; stereo stays linked", () => {
    const silence = new Float32Array(SR / 2);
    const quiet = renderDereverb([silence, silence], SR, DEFAULT_DEREVERB);
    expect(quiet.channels.every((ch) => ch.every((v) => Number.isFinite(v) && v === 0))).toBe(true);
    const input = reverberant(2);
    const stereo = renderDereverb([input, input], SR, DEFAULT_DEREVERB);
    expect(stereo.channels[0]).toEqual(stereo.channels[1]);
  });
});

describe("analyzeDereverb", () => {
  it("estimates a decay from reverberant bursts", () => {
    const analysis = analyzeDereverb([reverberant()], SR);
    expect(analysis.decayStretches).toBeGreaterThan(0);
    expect(analysis.rt60Seconds).not.toBeNull();
    expect(analysis.rt60Seconds!).toBeGreaterThan(0.3);
    expect(analysis.rt60Seconds!).toBeLessThan(4);
    expect(analysis.tailLevelDb).toBeLessThan(0);
  });

  it("returns null RT60 for steady tone and silence", () => {
    const tone = new Float32Array(SR);
    for (let i = 0; i < tone.length; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR);
    expect(analyzeDereverb([tone], SR).rt60Seconds).toBeNull();
    expect(analyzeDereverb([new Float32Array(SR)], SR).rt60Seconds).toBeNull();
  });
});

describe("dereverb registry and landing page", () => {
  it("is registered in the tool finder and searchable", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "dereverb");
    expect(tool?.slug).toBe("dereverb");
    expect(searchTools("room echo")[0]?.id).toBe("dereverb");
    expect(searchTools("dereverb")[0]?.id).toBe("dereverb");
  });

  it("has landing-page content", () => {
    const page = TOOL_PAGES["dereverb"];
    expect(page).toBeDefined();
    expect(page!.title).toContain("Dereverb");
    expect(page!.faqs).toHaveLength(2);
  });
});
