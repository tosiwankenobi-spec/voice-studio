/**
 * One-click repair chain (Studio Sound) — pure orchestration over the
 * existing repair DSP modules, free and browser-local. No new DSP:
 * de-clipper → declicker → hum remover → noise reduction → de-esser/
 * breath → silence trim (optional) → loudness normalize, in that
 * fixed order. Repair runs first so clicks/clipping don't fool the
 * later detectors, enhancement next, loudness last so the final level
 * is measured on the finished audio.
 *
 * Honest limits: this is convenience, not magic — the individual
 * panels give finer control, strong presets can harm good audio, and
 * every stage inherits its own module's limits (declip/declick are
 * interpolation estimates, noise reduction is spectral gating, not
 * AI). Preview A/B before saving.
 */
import { analyzeClipping, renderDeclip, type DeclipSettings } from "./declipper";
import { analyzeClicks, renderDeclick, DEFAULT_DECLICK, type DeclickSettings } from "./declicker";
import { analyzeHum, renderHum, type HumSettings } from "./hum-remover";
import { renderNoiseReduction, type NoiseReductionSettings } from "./noise-reduction";
import { analyzeDeesser, renderDeesser, type DeesserSettings } from "./deesser";
import {
  planSilenceTrim,
  renderSilenceTrim,
  silencePresetSettings,
  type SilenceSettings,
} from "./silence-trim";
import { analyzeAudio } from "./enhance";
import { normalizeChannels } from "./loudness";

export type RepairStageId =
  "declip" | "declick" | "hum" | "noise" | "deesser" | "silence" | "loudness";

/** Fixed stage order — repair before enhance before loudness. */
export const REPAIR_STAGE_ORDER: RepairStageId[] = [
  "declip",
  "declick",
  "hum",
  "noise",
  "deesser",
  "silence",
  "loudness",
];

export const REPAIR_STAGE_INFO: Record<RepairStageId, { name: string; blurb: string }> = {
  declip: { name: "De-clipper", blurb: "Rebuild flat-topped clipped peaks" },
  declick: { name: "Click & pop remover", blurb: "Interpolate out clicks and pops" },
  hum: { name: "Hum remover", blurb: "Notch out 60 Hz mains hum and harmonics" },
  noise: { name: "Noise reduction", blurb: "Spectral gating for steady hiss/fan/room tone" },
  deesser: { name: "De-esser & breaths", blurb: "Tame harsh sibilance, turn breaths down" },
  silence: { name: "Silence trimmer", blurb: "Shorten long pauses (changes duration)" },
  loudness: { name: "Loudness normalize", blurb: "Final level to target, -1 dB ceiling" },
};

export type RepairChainSettings = {
  presetId: string;
  stages: Record<RepairStageId, boolean>;
};

export type RepairPreset = {
  id: string;
  name: string;
  blurb: string;
  stages: Record<RepairStageId, boolean>;
  declip: DeclipSettings;
  declick: DeclickSettings;
  hum: HumSettings;
  noise: NoiseReductionSettings;
  deesser: DeesserSettings;
  silence: SilenceSettings;
  /** Loudness target LUFS (-16 podcast, -14 streaming). */
  loudnessTarget: -16 | -14;
};

const stages = (on: RepairStageId[]): Record<RepairStageId, boolean> =>
  Object.fromEntries(REPAIR_STAGE_ORDER.map((id) => [id, on.includes(id)])) as Record<
    RepairStageId,
    boolean
  >;

export const REPAIR_PRESETS: RepairPreset[] = [
  {
    id: "podcast-rescue",
    name: "Podcast rescue",
    blurb:
      "The full chain for a rough podcast recording: declip, declick, hum, noise, de-ess/breaths, then -16 LUFS. Silence trim stays off unless you tick it.",
    stages: stages(["declip", "declick", "hum", "noise", "deesser", "loudness"]),
    declip: { enabled: true, strength: 70, thresholdDb: -0.5, headroom: true, headroomDb: 3 },
    declick: { enabled: true, sensitivity: 55, maxClickMs: 5 },
    hum: { enabled: true, mainsHz: 60, harmonics: 4, q: 12, depthDb: 24 },
    noise: { amountDb: 14, sensitivity: 60, profileSource: "quietest", sampleSeconds: 2 },
    deesser: {
      deessEnabled: true,
      amountDb: 6,
      thresholdDb: -30,
      frequencyHz: 5000,
      breathEnabled: true,
      breathReductionDb: 6,
    },
    silence: silencePresetSettings("gentle"),
    loudnessTarget: -16,
  },
  {
    id: "voice-note",
    name: "Voice note cleanup",
    blurb:
      "For phone voice notes and memos: gentle declip/declick, stronger noise reduction, light de-ess, -16 LUFS. No hum notch — phones rarely hum.",
    stages: stages(["declip", "declick", "noise", "deesser", "loudness"]),
    declip: { enabled: true, strength: 50, thresholdDb: -0.3, headroom: true, headroomDb: 2 },
    declick: { enabled: true, sensitivity: 35, maxClickMs: 2 },
    hum: { enabled: true, mainsHz: 60, harmonics: 4, q: 12, depthDb: 24 },
    noise: { amountDb: 14, sensitivity: 60, profileSource: "quietest", sampleSeconds: 2 },
    deesser: {
      deessEnabled: true,
      amountDb: 3,
      thresholdDb: -24,
      frequencyHz: 5500,
      breathEnabled: true,
      breathReductionDb: 6,
    },
    silence: silencePresetSettings("gentle"),
    loudnessTarget: -16,
  },
  {
    id: "vinyl-transfer",
    name: "Vinyl transfer",
    blurb:
      "For digitised records: strong declick for crackle, hum notch for turntable grounding, gentle noise reduction, -14 LUFS streaming level. No de-esser — music keeps its top end.",
    stages: stages(["declip", "declick", "hum", "noise", "loudness"]),
    declip: { enabled: true, strength: 50, thresholdDb: -0.3, headroom: true, headroomDb: 2 },
    declick: { enabled: true, sensitivity: 80, maxClickMs: 10 },
    hum: { enabled: true, mainsHz: 60, harmonics: 4, q: 12, depthDb: 24 },
    noise: { amountDb: 8, sensitivity: 40, profileSource: "quietest", sampleSeconds: 2 },
    deesser: {
      deessEnabled: true,
      amountDb: 6,
      thresholdDb: -30,
      frequencyHz: 5000,
      breathEnabled: false,
      breathReductionDb: 0,
    },
    silence: silencePresetSettings("gentle"),
    loudnessTarget: -14,
  },
  {
    id: "gentle-polish",
    name: "Gentle polish",
    blurb:
      "Lightest touch for an already-decent recording: gentle declip/declick/noise/de-ess, then -16 LUFS. Start here if you're not sure.",
    stages: stages(["declip", "declick", "noise", "deesser", "loudness"]),
    declip: { enabled: true, strength: 50, thresholdDb: -0.3, headroom: true, headroomDb: 2 },
    declick: { enabled: true, sensitivity: 35, maxClickMs: 2 },
    hum: { enabled: true, mainsHz: 60, harmonics: 2, q: 20, depthDb: 12 },
    noise: { amountDb: 8, sensitivity: 40, profileSource: "quietest", sampleSeconds: 2 },
    deesser: {
      deessEnabled: true,
      amountDb: 3,
      thresholdDb: -24,
      frequencyHz: 5500,
      breathEnabled: false,
      breathReductionDb: 0,
    },
    silence: silencePresetSettings("gentle"),
    loudnessTarget: -16,
  },
];

export const repairPreset = (id: string): RepairPreset =>
  REPAIR_PRESETS.find((p) => p.id === id) ?? REPAIR_PRESETS[0]!;

export const DEFAULT_REPAIR: RepairChainSettings = {
  presetId: "podcast-rescue",
  stages: { ...REPAIR_PRESETS[0]!.stages },
};

export function sanitizeRepair(
  s: Partial<RepairChainSettings> | null | undefined,
): RepairChainSettings {
  const preset = repairPreset(
    typeof s?.presetId === "string" ? s.presetId : DEFAULT_REPAIR.presetId,
  );
  const raw = s?.stages && typeof s.stages === "object" ? s.stages : preset.stages;
  return {
    presetId: preset.id,
    stages: Object.fromEntries(REPAIR_STAGE_ORDER.map((id) => [id, raw[id] === true])) as Record<
      RepairStageId,
      boolean
    >,
  };
}

/** Enabled stages in fixed chain order. */
export const enabledStages = (s: RepairChainSettings): RepairStageId[] =>
  REPAIR_STAGE_ORDER.filter((id) => sanitizeRepair(s).stages[id]);

export const isRepairIdentity = (s: RepairChainSettings) => enabledStages(s).length === 0;

/** Preset id when toggles match that preset exactly, else "custom". */
export function repairPresetId(s: RepairChainSettings): string {
  const clean = sanitizeRepair(s);
  const preset = repairPreset(clean.presetId);
  return REPAIR_STAGE_ORDER.every((id) => clean.stages[id] === preset.stages[id])
    ? preset.id
    : "custom";
}

export const repairLabel = (s: RepairChainSettings) => {
  const id = repairPresetId(s);
  return `Repair chain · ${id === "custom" ? "custom" : repairPreset(id).name}`;
};

export function repairSummary(s: RepairChainSettings): string {
  const clean = sanitizeRepair(s);
  const on = enabledStages(clean).map((id) => REPAIR_STAGE_INFO[id].name);
  return on.length
    ? `${repairLabel(clean)} — ${on.join(" → ")} (${repairPreset(clean.presetId).loudnessTarget} LUFS target).`
    : `${repairLabel(clean)} — all stages off, exact copy.`;
}

export function repairFileName(sourceName: string, ext: "wav" | "mp3"): string {
  const base = sourceName.replace(/\.[^.]+$/, "").trim() || "recording";
  return `${base} - repair chain.${ext}`;
}

export type RepairStats = {
  seconds: number;
  loudnessLufs: number;
  peakDb: number;
  noiseFloorDb: number;
  clippedPercent: number;
  clickCount: number;
};

/** Measured before/after stats, reusing existing analysis helpers. */
export function measureRepairStats(channels: Float32Array[], sampleRate: number): RepairStats {
  const stats = analyzeAudio(channels, sampleRate);
  return {
    seconds: stats.seconds,
    loudnessLufs: stats.loudnessLufs,
    peakDb: stats.peakDb,
    noiseFloorDb: stats.noiseFloorDb,
    clippedPercent: analyzeClipping(channels, sampleRate, -0.5).clippedPercent,
    clickCount: analyzeClicks(channels, sampleRate, DEFAULT_DECLICK).clickCount,
  };
}

export type RepairStageReport = {
  id: RepairStageId;
  name: string;
  enabled: boolean;
  /** False when the stage ran but found nothing to do. */
  changed: boolean;
  detail: string;
};

export type RepairChainResult = {
  channels: Float32Array[];
  seconds: number;
  reports: RepairStageReport[];
  before: RepairStats;
  after: RepairStats;
};

const fmtDb = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : "silent");
const fmtLufs = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "silent");

/**
 * Run the enabled stages in fixed order. All stages off (or no audio)
 * returns exact copies. Each stage report says plainly what it did,
 * or "no change" when it found nothing.
 */
export function renderRepairChain(
  channels: Float32Array[],
  sampleRate: number,
  settings: RepairChainSettings,
): RepairChainResult {
  const clean = sanitizeRepair(settings);
  const preset = repairPreset(clean.presetId);
  const before = measureRepairStats(channels, sampleRate);
  let current: Float32Array[] = channels.map((c) => new Float32Array(c));
  const reports: RepairStageReport[] = [];

  for (const id of REPAIR_STAGE_ORDER) {
    const name = REPAIR_STAGE_INFO[id].name;
    if (!clean.stages[id]) {
      reports.push({ id, name, enabled: false, changed: false, detail: "Off — skipped." });
      continue;
    }
    switch (id) {
      case "declip": {
        const result = renderDeclip(current, sampleRate, preset.declip);
        const a = result.analysis;
        const changed = a.runCount > 0;
        if (changed) current = result.channels;
        reports.push({
          id,
          name,
          enabled: true,
          changed,
          detail: changed
            ? `Rebuilt ${a.runCount} clipped run${a.runCount === 1 ? "" : "s"} (${a.clippedPercent.toFixed(2)}% of samples, ${a.severity} clipping).`
            : "No clipped peaks found — no change.",
        });
        break;
      }
      case "declick": {
        const result = renderDeclick(current, sampleRate, preset.declick);
        const a = result.analysis;
        const changed = a.clickCount > 0;
        if (changed) current = result.channels;
        reports.push({
          id,
          name,
          enabled: true,
          changed,
          detail: changed
            ? `Repaired ${a.clickCount} click${a.clickCount === 1 ? "" : "s"}/pop${a.clickCount === 1 ? "" : "s"} (${a.totalMs.toFixed(1)} ms total).`
            : "No clicks or pops detected — no change.",
        });
        break;
      }
      case "hum": {
        const humBefore = analyzeHum(current, sampleRate, preset.hum.mainsHz);
        const rendered = renderHum(current, sampleRate, preset.hum);
        const humAfter = analyzeHum(rendered, sampleRate, preset.hum.mainsHz);
        const changed = humAfter.humLevelDb < humBefore.humLevelDb - 0.5;
        current = rendered;
        reports.push({
          id,
          name,
          enabled: true,
          changed,
          detail: changed
            ? `Estimated ${preset.hum.mainsHz} Hz hum ${fmtDb(humBefore.humLevelDb)} → ${fmtDb(humAfter.humLevelDb)} (fundamental + ${preset.hum.harmonics} harmonics notched).`
            : `No clear ${preset.hum.mainsHz} Hz hum measured (estimate ${fmtDb(humBefore.humLevelDb)}) — notch applied, no audible change expected.`,
        });
        break;
      }
      case "noise": {
        const result = renderNoiseReduction(current, sampleRate, preset.noise);
        const changed = result.treatedFraction > 0.01;
        current = result.channels;
        reports.push({
          id,
          name,
          enabled: true,
          changed,
          detail: changed
            ? `Spectral gating treated ${Math.round(result.treatedFraction * 100)}% of frames (up to ${preset.noise.amountDb} dB on noise-only bins).`
            : "Steady noise barely registered — no meaningful change.",
        });
        break;
      }
      case "deesser": {
        const a = analyzeDeesser(current, sampleRate, preset.deesser);
        const changed = a.maxGrDb > 0.5 || (preset.deesser.breathEnabled && a.breaths.length > 0);
        current = renderDeesser(current, sampleRate, preset.deesser);
        const parts: string[] = [];
        if (a.maxGrDb > 0.5)
          parts.push(
            `sibilance reduced up to ${a.maxGrDb.toFixed(1)} dB (${Math.round(a.activeFraction * 100)}% of the clip active)`,
          );
        if (preset.deesser.breathEnabled && a.breaths.length > 0)
          parts.push(
            `${a.breaths.length} likely breath${a.breaths.length === 1 ? "" : "s"} turned down ${preset.deesser.breathReductionDb} dB`,
          );
        reports.push({
          id,
          name,
          enabled: true,
          changed,
          detail: changed
            ? `${parts.join("; ").replace(/^./, (c) => c.toUpperCase())}.`
            : "No harsh sibilance or likely breaths found — no change.",
        });
        break;
      }
      case "silence": {
        const plan = planSilenceTrim(current, sampleRate, preset.silence);
        const changed = !plan.allSilent && plan.gaps.length > 0 && plan.totalSaved > 0.05;
        if (changed) current = renderSilenceTrim(current, sampleRate, plan);
        reports.push({
          id,
          name,
          enabled: true,
          changed,
          detail: plan.allSilent
            ? "Whole clip reads as silence at this threshold — left untouched."
            : changed
              ? `Shortened ${plan.gaps.length} long pause${plan.gaps.length === 1 ? "" : "s"}, saving ${plan.totalSaved.toFixed(1)}s (${plan.originalSeconds.toFixed(1)}s → ${plan.trimmedSeconds.toFixed(1)}s).`
              : "No long pauses found — no change.",
        });
        break;
      }
      case "loudness": {
        const result = normalizeChannels(
          current,
          sampleRate,
          preset.loudnessTarget === -14 ? "streaming" : "podcast",
        );
        const changed =
          Number.isFinite(result.before.loudnessLufs) && Math.abs(result.appliedGainDb) > 0.1;
        current = result.channels;
        reports.push({
          id,
          name,
          enabled: true,
          changed,
          detail: Number.isFinite(result.before.loudnessLufs)
            ? `Integrated loudness ${fmtLufs(result.before.loudnessLufs)} → ${fmtLufs(result.after.loudnessLufs)} (target ${preset.loudnessTarget} LUFS, ${result.appliedGainDb >= 0 ? "+" : ""}${result.appliedGainDb.toFixed(1)} dB, -1 dB ceiling).`
            : "Silent clip — loudness left alone.",
        });
        break;
      }
    }
  }

  const after = measureRepairStats(current, sampleRate);
  return {
    channels: current,
    seconds: (current[0]?.length ?? 0) / (sampleRate || 1),
    reports,
    before,
    after,
  };
}
