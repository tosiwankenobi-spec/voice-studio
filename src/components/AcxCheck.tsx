import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  BookOpenCheck,
  CheckCircle2,
  Download,
  Info,
  Layers,
  Play,
  Save,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { SilenceTrimSource } from "@/components/SilenceTrim";
import { useAuth } from "@/hooks/useAuth";
import {
  ACX_BITRATES,
  DEFAULT_ACX_BITRATE,
  acxFileName,
  acxLabel,
  acxReport,
  acxSummary,
  fixToAcx,
  sanitizeAcxBitrate,
  type AcxBitrate,
  type AcxFixResult,
  type AcxReport,
  type AcxStatus,
} from "@/lib/acx-check";
import { encodeWavSamples } from "@/lib/audio";
import { batchTimelineKey } from "@/lib/batch";
import { formatClock } from "@/lib/clip-trim";
import { saveClip } from "@/lib/library";
import { download } from "@/lib/media-client";
import { encodeMp3Samples } from "@/lib/mp3";
import { errorMessage } from "@/lib/timeline";

/**
 * ACX / Audible audiobook compliance checker (Studio Sound page,
 * under Click & pop remover, sharing its source). Measures against
 * ACX's published technical specs and offers a one-click fix
 * (44.1 kHz, head/tail silence, -20.5 dB RMS through a -3 dB peak
 * ceiling). Pure logic in src/lib/acx-check, free and browser-local.
 * Honest: not official ACX certification — performance, content and
 * room-tone consistency are not judged here. Nothing leaves the
 * device until Save; original never overwritten; signed-out can
 * check, fix and download.
 */
export function AcxCheck({ source }: { source: SilenceTrimSource | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [bitrate, setBitrate] = useState<AcxBitrate>(DEFAULT_ACX_BITRATE);
  const [fixed, setFixed] = useState<{
    key: string;
    result: AcxFixResult;
    blob: Blob;
    url: string;
  } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLAudioElement>(null);

  const report = useMemo(
    () => (source ? acxReport(source.channels, source.sampleRate) : null),
    [source],
  );
  const duration = source?.seconds ?? 0;
  const fixKey = source?.url ?? "";
  const fixReady = fixed?.key === fixKey;

  useEffect(() => {
    setSavedPath(null);
  }, [fixKey]);
  useEffect(
    () => () => {
      if (fixed) URL.revokeObjectURL(fixed.url);
    },
    [fixed],
  );

  function fixNow() {
    if (!source) return null;
    if (fixReady && fixed) return fixed;
    const result = fixToAcx(source.channels, source.sampleRate);
    const blob = encodeWavSamples(result.channels, result.sampleRate);
    const next = { key: fixKey, result, blob, url: URL.createObjectURL(blob) };
    setFixed(next);
    return next;
  }

  async function saveToLibrary(): Promise<string | null> {
    if (!source) return null;
    if (savedPath) return savedPath;
    const out = fixNow();
    if (!out) return null;
    setSaving(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Couldn't read the fixed audio."));
        reader.readAsDataURL(out.blob);
      });
      const saved = await saveClip({
        dataUrl,
        voice: acxLabel(),
        text: `${source.name} — ${acxSummary(out.result.after)} ${formatClock(out.result.seconds)}`,
      });
      setSavedPath(saved.path);
      toast.success(`Saved to My Library as ${acxLabel()}.`);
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
    const seconds = fixed?.result.seconds ?? duration;
    sessionStorage.setItem(
      batchTimelineKey(user.id),
      JSON.stringify([
        { title: acxLabel(), path, seconds: Math.max(0.5, seconds), text: source.name },
      ]),
    );
    void navigate({ to: "/timeline" });
  }

  const statusIcon = (status: AcxStatus) =>
    status === "pass" ? (
      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-label="Pass" />
    ) : status === "warn" ? (
      <TriangleAlert className="h-4 w-4 shrink-0 text-amber-500" aria-label="Warning" />
    ) : status === "fail" ? (
      <XCircle className="h-4 w-4 shrink-0 text-red-500" aria-label="Fail" />
    ) : (
      <Info className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Info" />
    );

  const checksTable = (title: string, r: AcxReport) => (
    <div className="rounded-xl border p-3">
      <p className="text-sm font-medium">
        {title} — {r.verdictText}
      </p>
      <ul className="mt-2 space-y-1.5 text-sm">
        {r.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2">
            {statusIcon(c.status)}
            <span>
              <span className="font-medium">{c.name}:</span>{" "}
              <span className="tabular-nums">{c.measured}</span>{" "}
              <span className="text-muted-foreground">(required {c.required})</span>
              <span className="block text-muted-foreground">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section
      className="rounded-2xl border bg-card p-5"
      aria-label="ACX / Audible audiobook checker"
    >
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <BookOpenCheck className="h-5 w-5 text-primary" /> ACX / Audible audiobook checker
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Check a chapter against ACX's published technical specs — RMS -23 to -18 dB, peak no higher
        than -3 dB, noise floor no higher than -60 dB RMS, 44.1 kHz, MP3 CBR 192 kbps or higher for
        submission, 0.5–1 s of room tone at the head, 1–5 s at the tail, each file no longer than
        120 minutes, consistent levels — then fix levels, sample rate and head/tail in one click.
        Free, in your browser, original never overwritten; nothing leaves this device until you tap
        Save. Honest limits: this is a measurement aid, not official ACX certification. The noise
        floor is estimated from the quietest frames, room-tone consistency isn't judged, and
        performance/content rules aren't checked — ACX still listens with human ears.
      </p>

      {!source || !report ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a recording above and check it against ACX specs here.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {checksTable("Measured", report)}

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm">
              MP3 bitrate{" "}
              <select
                className="rounded-md border bg-background px-2 py-1 text-sm"
                value={bitrate}
                onChange={(e) => setBitrate(sanitizeAcxBitrate(Number(e.target.value)))}
                aria-label="MP3 bitrate for ACX export"
              >
                {ACX_BITRATES.map((b) => (
                  <option key={b} value={b}>
                    {b} kbps
                  </option>
                ))}
              </select>
            </label>
            <span className="text-sm text-muted-foreground">
              ACX submission is MP3 CBR at 192 kbps or higher, 44.1 kHz. WAV below is a working
              file.
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">A · Original · {formatClock(duration)}</p>
              <audio controls src={source.url} preload="metadata" className="mt-1 w-full" />
            </div>
            <div className="rounded-xl border p-3">
              <p className="text-sm font-medium">
                B · {acxLabel()}
                {fixReady && fixed ? ` · ${formatClock(fixed.result.seconds)}` : ""}
              </p>
              {fixReady && fixed ? (
                <audio ref={previewRef} controls src={fixed.url} className="mt-1 w-full" />
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    const out = fixNow();
                    if (out) {
                      requestAnimationFrame(() => {
                        void previewRef.current?.play().catch(() => undefined);
                      });
                    }
                  }}
                >
                  <Play className="mr-1 h-4 w-4" /> Fix to ACX and play
                </Button>
              )}
            </div>
          </div>

          {fixReady && fixed && (
            <>
              <div className="rounded-xl border p-3 text-sm">
                <p className="font-medium">What the fix did</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {fixed.result.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
              {checksTable("Re-measured after fix", fixed.result.after)}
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
                const out = fixNow();
                if (!out) return;
                const blob = encodeMp3Samples(out.result.channels, out.result.sampleRate, bitrate);
                const url = URL.createObjectURL(blob);
                download(url, acxFileName(source.name, "mp3"));
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}
            >
              <Download className="mr-1 h-4 w-4" /> MP3 {bitrate} kbps (ACX)
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const out = fixNow();
                if (out) download(out.url, acxFileName(source.name, "wav"));
              }}
            >
              <Download className="mr-1 h-4 w-4" /> WAV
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
