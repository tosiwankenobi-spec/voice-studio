import { describe, expect, it } from "vitest";
import {
  REVERB_PRESETS,
  matchingReverbPreset,
  renderReverb,
  reverbLabel,
  reverbOutputSeconds,
  reverbTailSeconds,
  sanitizeReverb,
} from "./reverb-maker";
import { STUDIO_TOOLS, searchTools } from "./tool-finder";

const SR = 44100;

function impulse(seconds: number, atSec = 0.1, amp = 0.8): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  out[Math.round(atSec * SR)] = amp;
  return out;
}

const energyIn = (ch: Float32Array, fromSec: number, toSec: number) => {
  let e = 0;
  const from = Math.max(0, Math.round(fromSec * SR));
  const to = Math.min(ch.length, Math.round(toSec * SR));
  for (let i = from; i < to; i++) e += ch[i]! * ch[i]!;
  return e;
};

const peak = (ch: Float32Array) => {
  let m = 0;
  for (let i = 0; i < ch.length; i++) m = Math.max(m, Math.abs(ch[i]!));
  return m;
};

describe("reverb maker", () => {
  it("mix 0 is exact identity, shape kept", () => {
    const mono = impulse(0.5);
    const out = renderReverb([mono], SR, { mix: 0 });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(mono);
    expect(out[0]).not.toBe(mono);
  });

  it("impulse tail rings after the dry hit and decays", () => {
    const [out] = renderReverb([impulse(0.2)], SR, {
      space: "hall",
      decaySec: 2,
      preDelayMs: 0,
      damping: 0.3,
      mix: 0.6,
      width: 0.8,
    });
    // Tail energy just after the hit beats energy near the end.
    const early = energyIn(out!, 0.15, 0.65);
    const late = energyIn(out!, 1.7, 2.2);
    expect(early).toBeGreaterThan(0);
    expect(late).toBeLessThan(early * 0.5);
    // Output extends by the decay past the 0.2 s input.
    expect(out!.length).toBeGreaterThan(Math.round(2.1 * SR));
  });

  it("pre-delay shifts the tail start", () => {
    const base = { space: "hall" as const, decaySec: 1, damping: 0.2, mix: 0.8, width: 0.5 };
    const [noDelay] = renderReverb([impulse(0.2, 0.05)], SR, { ...base, preDelayMs: 0 });
    const [delayed] = renderReverb([impulse(0.2, 0.05)], SR, { ...base, preDelayMs: 200 });
    // In the 60–200 ms window the delayed tail has barely begun,
    // while the immediate tail is already ringing.
    expect(energyIn(delayed!, 0.06, 0.2)).toBeLessThan(energyIn(noDelay!, 0.06, 0.2) * 0.2);
    expect(energyIn(delayed!, 0.3, 0.6)).toBeGreaterThan(0);
    expect(reverbTailSeconds({ ...base, preDelayMs: 200 })).toBeCloseTo(1.2, 5);
  });

  it("longer decay keeps more late tail energy", () => {
    const base = { space: "cathedral" as const, preDelayMs: 0, damping: 0.3, mix: 0.7, width: 0.8 };
    const [short] = renderReverb([impulse(0.2)], SR, { ...base, decaySec: 0.8 });
    const [long] = renderReverb([impulse(0.2)], SR, { ...base, decaySec: 4 });
    expect(energyIn(long!, 1.5, 2.5)).toBeGreaterThan(energyIn(short!, 1.5, 2.5) * 5);
    expect(reverbOutputSeconds(3, { ...base, decaySec: 4 })).toBeCloseTo(7, 5);
    expect(reverbTailSeconds({ mix: 0, decaySec: 4 })).toBe(0);
  });

  it("width 0 centres the wet tail", () => {
    const [left, right] = renderReverb([impulse(0.2)], SR, {
      space: "hall",
      decaySec: 1,
      preDelayMs: 0,
      mix: 0.8,
      width: 0,
    });
    // Mono in + width 0: both sides carry the same wash.
    expect(energyIn(left!, 0.2, 0.8)).toBeCloseTo(energyIn(right!, 0.2, 0.8), 6);
  });

  it("limiter ceiling holds at extreme settings", () => {
    const hot = new Float32Array(SR).fill(0.95);
    const out = renderReverb([hot, hot.slice()], SR, {
      space: "cathedral",
      decaySec: 6,
      preDelayMs: 100,
      damping: 0,
      mix: 0.8,
      width: 1,
    });
    for (const ch of out) expect(peak(ch)).toBeLessThanOrEqual(0.9);
  });

  it("presets sanitize, clamp junk and label", () => {
    for (const p of REVERB_PRESETS) {
      expect(matchingReverbPreset(p.settings)?.id).toBe(p.id);
      expect(reverbLabel(p.settings)).toBe(`Reverb · ${p.name}`);
    }
    const junk = sanitizeReverb({
      space: "stadium" as never,
      decaySec: 99,
      preDelayMs: -5,
      damping: 5,
      mix: -1,
      width: Number.NaN,
    });
    expect(junk.space).toBe("hall");
    expect(junk.decaySec).toBe(8);
    expect(junk.preDelayMs).toBe(0);
    expect(junk.damping).toBe(0.95);
    expect(junk.mix).toBe(0);
    expect(reverbLabel({ ...REVERB_PRESETS[1]!.settings, mix: 0.33 })).toBe(
      "Reverb · Hall custom",
    );
  });

  it("is registered in the tool finder", () => {
    const tool = STUDIO_TOOLS.find((t) => t.id === "reverb-maker");
    expect(tool?.slug).toBe("reverb-maker");
    expect(tool?.paid).toBeFalsy();
    expect(searchTools("add reverb")[0]?.id).toBe("reverb-maker");
    expect(searchTools("cathedral reverb")[0]?.id).toBe("reverb-maker");
  });
});
