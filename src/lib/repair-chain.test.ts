import { describe, expect, it } from "vitest";
import {
  DEFAULT_REPAIR,
  REPAIR_PRESETS,
  REPAIR_STAGE_ORDER,
  enabledStages,
  isRepairIdentity,
  measureRepairStats,
  renderRepairChain,
  repairFileName,
  repairLabel,
  repairPreset,
  repairPresetId,
  repairSummary,
  sanitizeRepair,
  type RepairChainSettings,
} from "./repair-chain";

const SR = 44100;

const allOff: RepairChainSettings = {
  presetId: "podcast-rescue",
  stages: Object.fromEntries(REPAIR_STAGE_ORDER.map((id) => [id, false])) as never,
};

describe("repair chain presets", () => {
  it("defines four presets with silence off by default", () => {
    expect(REPAIR_PRESETS.map((p) => p.id)).toEqual([
      "podcast-rescue",
      "voice-note",
      "vinyl-transfer",
      "gentle-polish",
    ]);
    for (const p of REPAIR_PRESETS) expect(p.stages.silence).toBe(false);
    expect(repairPreset("podcast-rescue").loudnessTarget).toBe(-16);
    expect(repairPreset("vinyl-transfer").loudnessTarget).toBe(-14);
    expect(repairPreset("vinyl-transfer").declick.sensitivity).toBeGreaterThan(
      repairPreset("gentle-polish").declick.sensitivity,
    );
    expect(repairPreset("nope").id).toBe("podcast-rescue");
  });

  it("sanitizes junk and keeps stage order fixed", () => {
    expect(sanitizeRepair(null)).toEqual(DEFAULT_REPAIR);
    expect(sanitizeRepair({ presetId: "bogus" }).presetId).toBe("podcast-rescue");
    const mixed = sanitizeRepair({
      presetId: "voice-note",
      stages: { loudness: true, declip: true } as never,
    });
    expect(enabledStages(mixed)).toEqual(["declip", "loudness"]);
    expect(REPAIR_STAGE_ORDER).toEqual([
      "declip",
      "declick",
      "hum",
      "noise",
      "deesser",
      "silence",
      "loudness",
    ]);
  });

  it("labels presets vs custom toggles", () => {
    expect(repairPresetId(DEFAULT_REPAIR)).toBe("podcast-rescue");
    expect(repairLabel(DEFAULT_REPAIR)).toBe("Repair chain · Podcast rescue");
    const custom: RepairChainSettings = {
      presetId: "podcast-rescue",
      stages: { ...DEFAULT_REPAIR.stages, silence: true },
    };
    expect(repairPresetId(custom)).toBe("custom");
    expect(repairLabel(custom)).toBe("Repair chain · custom");
    expect(repairSummary(custom)).toContain("Silence trimmer");
    expect(repairSummary(allOff)).toContain("exact copy");
    expect(repairFileName("episode 12.wav", "mp3")).toBe("episode 12 - repair chain.mp3");
    expect(repairFileName("", "wav")).toBe("recording - repair chain.wav");
  });
});

describe("renderRepairChain", () => {
  it("all stages off is an exact identity copy", () => {
    const ch = new Float32Array(SR).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR));
    const result = renderRepairChain([ch], SR, allOff);
    expect(isRepairIdentity(allOff)).toBe(true);
    expect(result.channels[0]).toEqual(ch);
    expect(result.channels[0]).not.toBe(ch);
    expect(result.reports.every((r) => !r.enabled && !r.changed)).toBe(true);
    expect(result.after.loudnessLufs).toBeCloseTo(result.before.loudnessLufs, 5);
  });

  it("improves a clipped, clicky, humming synthetic signal end to end", () => {
    // 2s of 220 Hz speech-ish tone driven into clipping, plus 60 Hz
    // hum, steady hiss, and sharp clicks every 0.25s.
    const n = SR * 2;
    const ch = new Float32Array(n);
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648 - 0.5;
    };
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const voice =
        1.4 * Math.sin(2 * Math.PI * 220 * t) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 2 * t));
      const hum = 0.08 * Math.sin(2 * Math.PI * 60 * t);
      ch[i] = Math.max(-1, Math.min(1, voice + hum + rand() * 0.02));
    }
    for (let c = 0.25; c < 2; c += 0.25) {
      const at = Math.floor(c * SR);
      ch[at] = 1;
      ch[at + 1] = -1;
    }
    const result = renderRepairChain([ch], SR, DEFAULT_REPAIR);
    expect(result.before.clippedPercent).toBeGreaterThan(1);
    expect(result.after.clippedPercent).toBeLessThan(result.before.clippedPercent);
    expect(result.after.peakDb).toBeLessThanOrEqual(-0.9);
    expect(result.after.loudnessLufs).toBeGreaterThan(-17.5);
    expect(result.after.loudnessLufs).toBeLessThan(-14.5);
    const byId = Object.fromEntries(result.reports.map((r) => [r.id, r]));
    expect(byId["declip"]!.changed).toBe(true);
    expect(byId["declip"]!.detail).toMatch(/clipped run/);
    expect(byId["loudness"]!.detail).toMatch(/LUFS/);
    expect(byId["silence"]!.enabled).toBe(false);
    expect(result.seconds).toBeCloseTo(2, 2);
  });

  it("reports no change honestly on clean quiet audio", () => {
    const ch = new Float32Array(SR).map((_, i) => 0.2 * Math.sin((2 * Math.PI * 330 * i) / SR));
    const onlyRepair: RepairChainSettings = {
      presetId: "gentle-polish",
      stages: {
        declip: true,
        declick: true,
        hum: false,
        noise: false,
        deesser: false,
        silence: false,
        loudness: false,
      },
    };
    const result = renderRepairChain([ch], SR, onlyRepair);
    const byId = Object.fromEntries(result.reports.map((r) => [r.id, r]));
    expect(byId["declip"]!.changed).toBe(false);
    expect(byId["declip"]!.detail).toContain("no change");
    expect(byId["declick"]!.changed).toBe(false);
    expect(result.channels[0]).toEqual(ch);
  });

  it("silence stage shortens long pauses when ticked", () => {
    const ch = new Float32Array(SR * 4);
    for (let i = 0; i < SR; i++) ch[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR);
    for (let i = SR * 3; i < SR * 4; i++) ch[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR);
    const settings: RepairChainSettings = {
      presetId: "podcast-rescue",
      stages: { ...allOff.stages, silence: true },
    };
    const result = renderRepairChain([ch], SR, settings);
    expect(result.seconds).toBeLessThan(3);
    expect(result.reports.find((r) => r.id === "silence")!.changed).toBe(true);
  });

  it("measureRepairStats reads loudness, peak, clipping and clicks", () => {
    const ch = new Float32Array(SR).map((_, i) =>
      Math.max(-1, Math.min(1, 1.5 * Math.sin((2 * Math.PI * 440 * i) / SR))),
    );
    const stats = measureRepairStats([ch], SR);
    expect(stats.seconds).toBeCloseTo(1, 2);
    expect(stats.peakDb).toBeCloseTo(0, 1);
    expect(stats.clippedPercent).toBeGreaterThan(5);
    expect(Number.isFinite(stats.loudnessLufs)).toBe(true);
    expect(stats.clickCount).toBeGreaterThanOrEqual(0);
  });
});
