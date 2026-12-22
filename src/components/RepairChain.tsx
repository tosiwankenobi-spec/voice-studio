import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Layers, Play, Save, Wrench } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import {
  DEFAULT_REPAIR,
  REPAIR_PRESETS,
  REPAIR_STAGE_INFO,
  REPAIR_STAGE_ORDER,
  isRepairIdentity,
  measureRepairStats,
  renderRepairChain,
  repairFileName,
  repairLabel,
  repairPreset,
  repairPresetId,
  repairSummary,
  sanitizeRepair,
  type RepairChainResult,
  type RepairChainSettings,
  type RepairStageId,
  type RepairStats,
} from "@/lib/repair-chain";
import { errorMessage } from "@/lib/timeline";

/**
 * One-click repair chain panel (Studio Sound page, first tool after
 * the source picker) — preset chains over the existing repair DSP:
 * declip → declick → hum → noise → de-ess/breaths → optional silence
 * trim → loudness. Pure orchestration in src/lib/repair-chain, free
 * and entirely in the browser. Honest: convenience, not magic — the
 * individual panels give finer control and strong settings can harm
 * good audio, so preview A/B first. Nothing leaves the device until
 * Save; original never overwritten; signed-out can render + download.
 */
export function RepairChain({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<RepairChainSettings>(DEFAULT_REPAIR);
  const [rendered, setRendered] = useState<{
    key: string;
    result: RepairChainResult;
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const clean = sanitizeRepair(settings);
  const preset = repairPreset(clean.presetId);
  const presetId = repairPresetId(clean);
  const label = repairLabel(clean);
  const duration = source?.seconds ?? 0;
  const renderKey = source ? `${source.url}|${JSON.stringify(clean)}` : "";
  const previewReady = rendered?.key === renderKey;

  const before = useMemo(
    () => (source ? measureRepairStats(source.channels, source.sampleRate) : null),
    [source],
  );

  useEffect(() => {
    setSavedPath(null);
  }, [renderKey]);
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url);
    },
    [rendered],
  );

  const pickPreset = (id: string) =>
    setSettings({ presetId: id, stages: { ...repairPreset(id).stages } });
  const toggleStage = (id: RepairStageId, on: boolean) =>
    setSettings((prev) => sanitizeRepair({ ...prev, stages: { ...prev.stages, [id]: on } }));

  function renderNow() {
    if (!source) return null;
    if (previewReady && rendered) return rendered;
    const result = renderRepairChain(source.channels, source.sampleRate, clean);
    const blob = encodeWavSamples(result.channels, source.sampleRate);
    const next = { key: renderKey, result, blob, url: URL.createObjectURL(blob) };
    setRendered(next);
    return next;
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!source) return null;
    if (savedPath) return savedPath;
    const out = renderNow();
    if (!out) return null;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the rendered audio."));
        reader.readAsDataURL(out.blob);
      });
      const changed = out.result.reports
        .filter((r) => r.enabled)
        .map((r) => `${r.name}: ${r.detail}`)
        .join(" ");
      const saved = await saveClip({
        dataUrl,
        voice: label,
        text: `${source.name} — ${repairSummary(clean)} ${changed} ${formatClock(out.result.seconds)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${label}.`);
      return saved.path;
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't save to My Library."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToTimeline() {
    if (!user || !source) return;
    const path = await saveToLibrary();
    if (!path) return;
    const seconds = rendered?.result.seconds ?? duration;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([{ title: label, path, seconds: Math.max(0.5, seconds), text: source.name }]),
    );
    void navigate({ to: "/timeline" });
  }

  const statsTable = (title: string, stats: RepairStats) => (
    <div className="rounded-xl border p-3 text-sm">
      <p className="font-medium">{title}</p>
      <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
        <dt className="text-muted-foreground">Loudness</dt>
        <dd>
          {Number.isFinite(stats.loudnessLufs) ? `${stats.loudnessLufs.toFixed(1)} LUFS` : "silent"}
        </dd>
        <dt className="text-muted-foreground">Peak</dt>
        <dd>{Number.isFinite(stats.peakDb) ? `${stats.peakDb.toFixed(1)} dB` : "silent"}</dd>
        <dt className="text-muted-foreground">Noise floor (est.)</dt>
        <dd>
          {Number.isFinite(stats.noiseFloorDb) ? `${stats.noiseFloorDb.toFixed(1)} dB` : "silent"}
        </dd>
        <dt className="text-muted-foreground">Clipped samples</dt>
        <dd>{stats.clippedPercent.toFixed(2)}%</dd>
        <dt className="text-muted-foreground">Clicks detected</dt>
        <dd>{stats.clickCount}</dd>
        <dt className="text-muted-foreground">Duration</dt>
        <dd>{formatClock(stats.seconds)}</dd>
      </dl>
    </div>
  );

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="One-click repair chain">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Wrench className="h-5 w-5 text-primary" /> One-click repair chain
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Fix a rough recording in one pass: pick a preset chain, tick the stages you want, render,
        and read exactly what each stage did. Stages run in a fixed order — repair first (clipping
        and clicks would fool later detectors), then cleanup, loudness last so the final level is
        measured on the finished audio. Free, in your browser, original never overwritten. Nothing
        leaves this device until you tap Save. Honest limits: this is convenience, not magic — the
        individual panels below give finer control, and strong settings can harm already-good audio,
        so preview A/B before saving.
      </p>

      {!source ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and repair it here in one click.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Preset chain">
            {REPAIR_PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={presetId === p.id ? "default" : "outline"}
                onClick={() => pickPreset(p.id)}
              >
                {p.name}
              </Button>
            ))}
            {presetId === "custom" && (
              <span className="ml-1 text-sm text-muted-foreground">
                Custom stages on {preset.name} settings
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{preset.blurb}</p>

          <fieldset className="rounded-xl border p-3">
            <legend className="px-1 text-sm font-medium">Stages, in order</legend>
            <div className="space-y-2">
              {REPAIR_STAGE_ORDER.map((id, i) => (
                <label key={id} className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={clean.stages[id]}
                    onCheckedChange={(v) => toggleStage(id, v === true)}
                    aria-label={`${REPAIR_STAGE_INFO[id].name} stage`}
                  />
                  <span>
                    <span className="font-medium">
                      {i + 1}. {REPAIR_STAGE_INFO[id].name}
                      {id === "loudness" ? ` (${preset.loudnessTarget} LUFS)` : ""}
                    </span>
                    <span className="block text-muted-foreground">
                      {REPAIR_STAGE_INFO[id].blurb}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {isRepairIdentity(clean) && (
              <p className="mt-2 text-sm text-muted-foreground">
                All stages off — the render is an exact copy.
              </p>
            )}
          </fieldset>

          {before && statsTable("Measured before", before)}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {label}
                {previewReady && rendered ? ` · ${formatClock(rendered.result.seconds)}` : ""}
              </p>
              {previewReady && rendered ? (
                <audio ref={previewRef} controls src={rendered.url} className="mt-1 w-full" />
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    const out = renderNow();
                    if (out) {
                      requestAnimationFrame(() => {
                        void previewRef.current?.play().catch(() => undefined);
                      });
                    }
                  }}
                >
                  <Play className="mr-1 h-4 w-4" /> Run the chain and play
                </Button>
              )}
            </div>
          </div>

          {previewReady && rendered && (
            <>
              <div className="rounded-xl border p-3 text-sm">
                <p className="font-medium">What each stage did</p>
                <ul className="mt-1 space-y-1">
                  {rendered.result.reports.map((r) => (
                    <li key={r.id} className={r.enabled ? "" : "text-muted-foreground"}>
                      <span className="font-medium">{r.name}:</span> {r.detail}
                    </li>
                  ))}
                </ul>
              </div>
              {statsTable("Measured after", rendered.result.after)}
            </>
          )}

          <div className="flex flex-wrap gap-2">
            {user ? (
              <Button size="sm" disabled={saving} onClick={() => void saveToLibrary()}>
                <Save className="mr-1 h-4 w-4" /> {savedPath ? "In My Library" : "Save to Library"}
              </Button>
            ) : (
              <Button size="sm" asChild>
                <Link to="/auth">Sign in to save</Link>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (out) download(out.url, repairFileName(source.name, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = renderNow();
                if (!out) return;
                const blob = encodeMp3Samples(out.result.channels, source.sampleRate);
                const url = URL.createObjectURL(blob);
                download(url, repairFileName(source.name, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> MP3
            </Button>
            {user && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void sendToTimeline()}
              >
                <Layers className="mr-1 h-4 w-4" /> Send to Timeline
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
