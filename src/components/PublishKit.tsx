import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, Download, Loader2, Package, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { loadBrand, contrastText, type BrandKit } from "@/lib/brand";
import { publishChaptersKey, readPublishChaptersHandoff } from "@/lib/chapters";
import { download } from "@/lib/media-client";
import {
  PLATFORM_RULES,
  THUMB_SIZES,
  aiTitlesInstruction,
  buildPackage,
  chaptersToSrt,
  packageText,
  parseAiTitles,
  thumbLayout,
  type PublishPlatform,
  type ThumbFormat,
} from "@/lib/publish-kit";
import { askClaude } from "@/lib/studio.functions";

/**
 * Publish Kit — everything ready to post, honestly. It builds titles,
 * description/caption, hashtags, pinned comment, chapters, AI disclosure,
 * a thumbnail/cover and a checklist per platform, with copy buttons and a
 * downloadable package. It does NOT post: no OAuth, no platform accounts —
 * the kit prepares, you paste it in yourself.
 */

const PLATFORMS: PublishPlatform[] = ["youtube", "tiktok", "instagram"];

type PickItem = { key: string; label: string; topic: string; script: string };

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          toast.success(`${label} copied.`);
          setTimeout(() => setDone(false), 1600);
        } catch {
          toast.error("Copy failed — select the text and copy it manually.");
        }
      }}
    >
      {done ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
      Copy
    </Button>
  );
}

const inputCls =
  "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
const labelCls = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

export function PublishKit() {
  const { user } = useAuth();
  const claude = useServerFn(askClaude);
  const [platform, setPlatform] = useState<PublishPlatform>("youtube");
  const [topic, setTopic] = useState("");
  const [script, setScript] = useState("");
  const [link, setLink] = useState("");
  const [chaptersText, setChaptersText] = useState("");
  const [aiGenerated, setAiGenerated] = useState(true);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [aiTitles, setAiTitles] = useState<string[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [picks, setPicks] = useState<PickItem[]>([]);
  const [brand, setBrand] = useState<BrandKit | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);

  // Thumbnail state
  const [thumbFormat, setThumbFormat] = useState<ThumbFormat>("16:9");
  const [thumbText, setThumbText] = useState("");
  const [thumbBg, setThumbBg] = useState("#07090f");
  const [thumbAccent, setThumbAccent] = useState("#2dd4ff");
  const [thumbImage, setThumbImage] = useState<HTMLImageElement | null>(null);
  const [showSafe, setShowSafe] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Chapter splitter handoff: chapters.txt lines sent from Studio Sound,
  // consumed once (validated plain text, never script content in a URL).
  useEffect(() => {
    const handed = readPublishChaptersHandoff(sessionStorage.getItem(publishChaptersKey));
    if (handed) {
      sessionStorage.removeItem(publishChaptersKey);
      setChaptersText(handed.trim());
      toast.success("Chapters loaded from the Chapter splitter.");
    }
  }, []);

  // Pick from your work (signed-in): timeline projects, scripts, clips.
  useEffect(() => {
    if (!user) return;
    let live = true;
    (async () => {
      const [drafts, scripts, clips] = await Promise.all([
        supabase
          .from("video_drafts")
          .select("id,title,look,updated_at")
          .eq("look", "__timeline__")
          .order("updated_at", { ascending: false })
          .limit(10),
        supabase
          .from("scripts")
          .select("id,title,content,updated_at")
          .order("updated_at", { ascending: false })
          .limit(10),
        supabase
          .from("clips")
          .select("id,voice,text,created_at")
          .order("created_at", { ascending: false })
          .limit(10),
      ]);
      if (!live) return;
      const items: PickItem[] = [
        ...(drafts.data ?? []).map((d) => ({
          key: `timeline:${d.id}`,
          label: `Timeline · ${d.title || "Untitled timeline"}`,
          topic: d.title || "",
          script: "",
        })),
        ...(scripts.data ?? []).map((s) => ({
          key: `script:${s.id}`,
          label: `Script · ${s.title || "Untitled script"}`,
          topic: s.title || "",
          script: s.content || "",
        })),
        ...(clips.data ?? []).map((c) => ({
          key: `clip:${c.id}`,
          label: `Clip · ${c.voice || "Voice clip"}`,
          topic: (c.text || "").slice(0, 80),
          script: c.text || "",
        })),
      ];
      setPicks(items);
      try {
        const loaded = await loadBrand();
        if (!live) return;
        setBrand(loaded.kit);
        setLogoUrl(loaded.logoUrl);
        if (loaded.saved) {
          setThumbBg(loaded.kit.secondary);
          setThumbAccent(loaded.kit.primary);
        }
      } catch {
        /* brand kit is optional here */
      }
    })();
    return () => {
      live = false;
    };
  }, [user]);

  const pkg = useMemo(
    () => buildPackage({ topic, script, link, aiGenerated, chaptersText }, platform),
    [topic, script, link, aiGenerated, chaptersText, platform],
  );
  const rules = PLATFORM_RULES[platform];
  const effectiveThumbText = thumbText.trim() || topic.trim() || "YOUR TITLE HERE";

  // Draw thumbnail (preview = download, same canvas maths).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = THUMB_SIZES[thumbFormat];
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = thumbBg;
    ctx.fillRect(0, 0, width, height);
    if (thumbImage) {
      const scale = Math.max(width / thumbImage.width, height / thumbImage.height);
      const w = thumbImage.width * scale;
      const h = thumbImage.height * scale;
      ctx.drawImage(thumbImage, (width - w) / 2, (height - h) / 2, w, h);
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.fillStyle = thumbAccent;
    ctx.fillRect(0, 0, width, thumbFormat === "9:16" ? 18 : 14);
    // Measured layout: real canvas widths, wrapped/shrunk to fit the safe
    // zone with the top-right logo corner reserved — text never underlaps
    // the logo and never squashes to the edge (no fillText maxWidth).
    const fontFamily = `${brand?.font ?? "Arial"}, sans-serif`;
    const layout = thumbLayout(effectiveThumbText.toUpperCase(), thumbFormat, (text, size) => {
      ctx.font = `800 ${size}px ${fontFamily}`;
      return ctx.measureText(text).width;
    });
    const { zone, logo, size } = layout;
    ctx.font = `800 ${size}px ${fontFamily}`;
    ctx.textBaseline = "top";
    for (const line of layout.lines) {
      ctx.fillStyle = thumbAccent;
      ctx.fillRect(line.x, line.y + size * 0.92, line.width, 8);
      ctx.fillStyle = thumbImage ? "#ffffff" : contrastText(thumbBg);
      ctx.fillText(line.text, line.x, line.y);
    }
    const drawSafeGuide = () => {
      ctx.strokeStyle = "rgba(255,80,80,0.9)";
      ctx.lineWidth = 4;
      ctx.setLineDash([18, 14]);
      ctx.strokeRect(zone.x, zone.y, zone.width, zone.height);
      ctx.strokeRect(logo.x, logo.y, logo.width, logo.height);
      ctx.setLineDash([]);
    };
    if (logoUrl) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        // Contain-fit inside the reserved corner the layout kept clear.
        const scale = Math.min(logo.width / img.width, logo.height / img.height);
        const lw = img.width * scale;
        const lh = img.height * scale;
        ctx.drawImage(img, logo.x + logo.width - lw, logo.y, lw, lh);
        if (showSafe) drawSafeGuide();
      };
      img.src = logoUrl;
    }
    if (showSafe) drawSafeGuide();
  }, [thumbFormat, effectiveThumbText, thumbBg, thumbAccent, thumbImage, showSafe, brand, logoUrl]);

  async function generateAiTitles() {
    if (!user) {
      toast.error("Sign in to use AI titles — the free title options work signed out.");
      return;
    }
    if (!topic.trim()) {
      toast.error("Add a topic first.");
      return;
    }
    setAiBusy(true);
    try {
      const res = await claude({
        data: { text: script.slice(0, 2000), instruction: aiTitlesInstruction(topic, platform) },
      });
      const titles = parseAiTitles(
        typeof res === "string" ? res : ((res as { text?: string })?.text ?? ""),
      );
      if (!titles.length) toast.error("No titles came back — the free options still work.");
      else {
        setAiTitles(titles);
        toast.success("AI titles ready (2 credits).");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "AI titles failed.");
    } finally {
      setAiBusy(false);
    }
  }

  function downloadThumb() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Redraw without the safe-zone guide for the actual file.
    setShowSafe(false);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        canvas.toBlob((blob) => {
          if (blob) {
            download(
              URL.createObjectURL(blob),
              `vocalis-thumbnail-${thumbFormat.replace(":", "x")}.png`,
            );
            toast.success("Thumbnail PNG downloaded.");
          }
          setShowSafe(true);
        }, "image/png");
      }),
    );
  }

  const allTitles = [...aiTitles, ...pkg.titles.filter((t) => !aiTitles.includes(t))];

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-surface p-4 text-sm">
        <p className="font-semibold">The kit prepares — you post.</p>
        <p className="mt-1 text-muted-foreground">
          Vocalis doesn't connect to YouTube, TikTok or Instagram accounts, so nothing here posts
          for you. You get copy-ready titles, description, hashtags, disclosure, thumbnail and a
          checklist — paste them into the platform yourself. Platform limits shown are guidance;
          platforms change them.
        </p>
      </div>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
          <h2 className="font-display text-lg font-bold">1 · Your video</h2>
          {user && picks.length > 0 && (
            <div>
              <label className={labelCls} htmlFor="pk-pick">
                Start from your work
              </label>
              <select
                id="pk-pick"
                className={inputCls}
                defaultValue=""
                onChange={(e) => {
                  const item = picks.find((p) => p.key === e.target.value);
                  if (item) {
                    setTopic(item.topic);
                    if (item.script) setScript(item.script);
                    toast.success("Loaded — edit anything before generating.");
                  }
                }}
              >
                <option value="">Pick a timeline project, script or clip…</option>
                {picks.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls} htmlFor="pk-topic">
              Topic / working title
            </label>
            <input
              id="pk-topic"
              className={inputCls}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Vocalis exact-cost voice studio"
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="pk-script">
              Script / hook (first lines become the description opener)
            </label>
            <textarea
              id="pk-script"
              className={inputCls}
              rows={4}
              value={script}
              onChange={(e) => setScript(e.target.value)}
              placeholder="Welcome back to the show. Today we are talking about…"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="pk-link">
                Link to include
              </label>
              <input
                id="pk-link"
                className={inputCls}
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://vocalis.verolane.ca"
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="pk-chapters">
                Chapters / timed lines (optional)
              </label>
              <textarea
                id="pk-chapters"
                className={inputCls}
                rows={3}
                value={chaptersText}
                onChange={(e) => setChaptersText(e.target.value)}
                placeholder={"0:00 Intro\n0:42 The good part"}
              />
            </div>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={aiGenerated}
              onCheckedChange={(v) => setAiGenerated(v === true)}
              aria-label="AI-generated voice or imagery"
            />
            <span>
              Voice/imagery is AI-generated — include the honest disclosure line and the platform's
              AI-label checklist step.
            </span>
          </label>
        </div>

        <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
          <h2 className="font-display text-lg font-bold">2 · Thumbnail / cover</h2>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Thumbnail format">
            {(["16:9", "9:16"] as ThumbFormat[]).map((f) => (
              <Button
                key={f}
                type="button"
                size="sm"
                variant={thumbFormat === f ? "default" : "outline"}
                onClick={() => setThumbFormat(f)}
              >
                {f} · {THUMB_SIZES[f].width}×{THUMB_SIZES[f].height}
              </Button>
            ))}
          </div>
          <div>
            <label className={labelCls} htmlFor="pk-thumb-text">
              Big text (3–5 words reads best)
            </label>
            <input
              id="pk-thumb-text"
              className={inputCls}
              value={thumbText}
              onChange={(e) => setThumbText(e.target.value)}
              placeholder={topic || "EXACT COSTS. NO SURPRISES."}
            />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className={labelCls}>Background</span>
              <input
                type="color"
                value={thumbBg}
                onChange={(e) => setThumbBg(e.target.value)}
                className="mt-1 block h-9 w-14 cursor-pointer rounded border border-border bg-background"
                aria-label="Thumbnail background colour"
              />
            </label>
            <label className="text-sm">
              <span className={labelCls}>Accent</span>
              <input
                type="color"
                value={thumbAccent}
                onChange={(e) => setThumbAccent(e.target.value)}
                className="mt-1 block h-9 w-14 cursor-pointer rounded border border-border bg-background"
                aria-label="Thumbnail accent colour"
              />
            </label>
            <label className="text-sm">
              <span className={labelCls}>Background image / frame grab</span>
              <input
                type="file"
                accept="image/*"
                className="mt-1 block text-xs"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const img = new Image();
                  img.onload = () => setThumbImage(img);
                  img.src = URL.createObjectURL(file);
                }}
              />
            </label>
            {thumbImage && (
              <Button type="button" size="sm" variant="outline" onClick={() => setThumbImage(null)}>
                Remove image
              </Button>
            )}
          </div>
          {brand && (
            <p className="text-xs text-muted-foreground">
              Brand Kit colours{logoUrl ? " and logo" : ""} applied from your saved kit.
            </p>
          )}
          <canvas
            ref={canvasRef}
            className="w-full rounded-xl border border-border"
            style={{
              aspectRatio: thumbFormat === "16:9" ? "16/9" : "9/16",
              maxHeight: 420,
              objectFit: "contain",
            }}
            aria-label="Thumbnail preview with safe-zone guide"
          />
          <p className="text-xs text-muted-foreground">
            Dashed red box = safe zone (clear of platform buttons/badges). It's a guide only — the
            downloaded PNG doesn't include it.
          </p>
          <Button type="button" onClick={downloadThumb}>
            <Download className="mr-1 h-4 w-4" /> Download thumbnail PNG
          </Button>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold">3 · Platform package</h2>
          <div className="flex gap-2" role="tablist" aria-label="Platform">
            {PLATFORMS.map((p) => (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={platform === p ? "default" : "outline"}
                onClick={() => setPlatform(p)}
              >
                {PLATFORM_RULES[p].label}
              </Button>
            ))}
          </div>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {rules.label} guidance: {rules.titleMax ? `title ≤ ${rules.titleMax} chars · ` : ""}
          {platform === "youtube" ? "description" : "caption"} ≤ {rules.captionMax.toLocaleString()}{" "}
          chars · up to ~{rules.hashtagsRecommended} hashtags. {rules.linkHint}
        </p>

        {pkg.warnings.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-xl border border-primary/50 bg-background p-3 text-sm">
            {pkg.warnings.map((w) => (
              <li key={w}>⚠ {w}</li>
            ))}
          </ul>
        )}

        <div className="mt-4 space-y-5">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={labelCls}>Title options — free templates</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={aiBusy}
                onClick={generateAiTitles}
              >
                {aiBusy ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="mr-1 h-3.5 w-3.5" />
                )}
                AI titles — approve &amp; generate · 2 credits
              </Button>
            </div>
            {allTitles.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                Add a topic above and five title options appear here, free.
              </p>
            ) : (
              <ol className="mt-2 space-y-2">
                {allTitles.map((t) => (
                  <li
                    key={t}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-3 py-2 text-sm"
                  >
                    <span>
                      {t}{" "}
                      <span className="text-xs text-muted-foreground">
                        ({t.length} chars{aiTitles.includes(t) ? " · AI" : ""})
                      </span>
                    </span>
                    <CopyButton text={t} label="Title" />
                  </li>
                ))}
              </ol>
            )}
            {!user && (
              <p className="mt-2 text-xs text-muted-foreground">
                AI titles need sign-in (2 credits, exact estimate on the button). Everything else
                here is free signed out.{" "}
                <Link to="/auth" className="font-semibold text-primary">
                  Sign in
                </Link>
              </p>
            )}
          </div>

          {[
            {
              title: platform === "youtube" ? "Description" : "Caption",
              text: pkg.description,
            },
            { title: "Hashtags", text: pkg.hashtags.join(" ") },
            { title: "Pinned comment", text: pkg.pinnedComment },
            ...(pkg.disclosure ? [{ title: "AI disclosure line", text: pkg.disclosure }] : []),
          ].map((block) => (
            <div key={block.title}>
              <div className="flex items-center justify-between gap-2">
                <h3 className={labelCls}>
                  {block.title}{" "}
                  <span className="normal-case text-muted-foreground">
                    ({block.text.length.toLocaleString()} chars)
                  </span>
                </h3>
                <CopyButton text={block.text} label={block.title} />
              </div>
              <pre className="mt-2 whitespace-pre-wrap rounded-xl border border-border bg-background p-3 text-sm">
                {block.text || "(add a topic/script above)"}
              </pre>
            </div>
          ))}

          <div>
            <h3 className={labelCls}>{rules.label} checklist</h3>
            <ul className="mt-2 space-y-2">
              {pkg.checklist.map((item) => {
                const key = `${platform}:${item}`;
                return (
                  <li key={key}>
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={!!checked[key]}
                        onCheckedChange={(v) =>
                          setChecked((prev) => ({ ...prev, [key]: v === true }))
                        }
                        aria-label={item}
                      />
                      <span className={checked[key] ? "text-muted-foreground line-through" : ""}>
                        {item}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                download(
                  URL.createObjectURL(new Blob([packageText(pkg, topic)], { type: "text/plain" })),
                  `vocalis-publish-${platform}.txt`,
                );
                toast.success("Package .txt downloaded.");
              }}
            >
              <Package className="mr-1 h-4 w-4" /> Download package .txt
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                download(
                  URL.createObjectURL(
                    new Blob([packageText(pkg, topic)], { type: "text/markdown" }),
                  ),
                  `vocalis-publish-${platform}.md`,
                );
                toast.success("Package .md downloaded.");
              }}
            >
              <Download className="mr-1 h-4 w-4" /> Download .md
            </Button>
            {pkg.chapters.length > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  download(
                    URL.createObjectURL(
                      new Blob([chaptersToSrt(pkg.chapters)], { type: "text/plain" }),
                    ),
                    "vocalis-captions.srt",
                  );
                  toast.success("SRT downloaded from your timed lines.");
                }}
              >
                <Download className="mr-1 h-4 w-4" /> Download SRT
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
