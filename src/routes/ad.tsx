import { useEffect, useRef, useState } from "react";
import { publicSeoHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Clapperboard,
  Download,
  FolderOpen,
  ImageIcon,
  ImagePlus,
  Link2,
  Loader2,
  Megaphone,
  Save,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { AISignIn } from "@/components/AISignIn";
import { CostHint } from "@/components/CostHint";
import { SrtButton, useExportOptions } from "@/components/ExportOptions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  AD_LENGTHS,
  AD_TONES,
  fetchProduct,
  planAd,
  proxyImage,
  type AdScene,
} from "@/lib/ad.functions";
import { EMPTY_PRODUCT, MAX_PRODUCT_IMAGES, priceLabel, type Product } from "@/lib/product";
import { VOICES, generateSpeech, speakWithLibraryVoice, speakWithMyVoice } from "@/lib/studio.functions";
import { elevenIdOf, elevenSelection, isElevenSelection, isPremiumSelection } from "@/lib/voice-library";
import { useVoiceLibrary } from "@/components/VoiceLibrary";
import { notifyVocalisCompletion } from "@/lib/push-client";
import { listVoices } from "@/lib/voices";
import { streamImage } from "@/lib/stream-image";
import { audioSeconds, exportVideo } from "@/lib/video-export";
import { download } from "@/lib/media-client";
import { saveAdProject, restoreAdScenes, type AdProjectScene } from "@/lib/ad-project";
import { speechUnits } from "@/lib/costs";
import type { Json } from "@/integrations/supabase/types";
import { useFirstProject } from "@/hooks/useFirstProject";
import { FirstProjectGuide } from "@/components/FirstProjectGuide";
import { PersistentError } from "@/components/PersistentError";

export const Route = createFileRoute("/ad")({
  head: () => publicSeoHead({ title: "Product Ad Studio — Vocalis by Verolane", description: "Transform a product page into a captioned vertical video ad with Vocalis by Verolane.", path: "/ad" }),
  component: ProductAd,
});

type Scene = AdProjectScene;
const speechStyle = (tone: string) =>
  tone === "energetic"
    ? "Say with energy and excitement"
    : tone === "premium"
      ? "Say smoothly and confidently"
      : "";
type Settings = { seconds: number; tone: string; voice: string; badge: boolean };
const STORAGE = "storage:";

async function listAds() {
  const { data, error } = await supabase
    .from("ad_projects")
    .select("id, source_url, product, updated_at")
    .order("updated_at", { ascending: false })
    .limit(20);
  if (error) throw error;
  return data;
}

function ProductAd() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const read = useServerFn(fetchProduct);
  const proxy = useServerFn(proxyImage);
  const plan = useServerFn(planAd);
  const speak = useServerFn(generateSpeech);
  const speakMine = useServerFn(speakWithMyVoice);
  const speakLibrary = useServerFn(speakWithLibraryVoice);
  const library = useVoiceLibrary(!!user);
  const voices = useQuery({ queryKey: ["voices"], queryFn: listVoices, enabled: !!user });
  const ads = useQuery({ queryKey: ["ads"], queryFn: listAds, enabled: !!user });
  const { options: exportOpts, panel: exportPanel } = useExportOptions({
    format: "9:16",
    captions: "karaoke",
  });

  const [url, setUrl] = useState("");
  const [product, setProduct] = useState<Product>(EMPTY_PRODUCT);
  const [settings, updateSettings] = useState<Settings>({
    seconds: 30,
    tone: "friendly",
    voice: "Kore",
    badge: true,
  });
  const [scenes, updateScenes] = useState<Scene[]>([]);
  const [adId, setAdId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // AI lifestyle-shot failures stay on screen with a retry for that scene.
  const [imageError, setImageError] = useState<{ sceneId: string; message: string } | null>(null);
  const [result, setResult] = useState<{ url: string; blob: Blob } | null>(null);
  const [guideSaved, setGuideSaved] = useState(false);
  const setScenes: typeof updateScenes = (next) => {
    setResult(null);
    updateScenes(next);
  };
  const setSettings: typeof updateSettings = (next) => {
    setResult(null);
    updateSettings(next);
  };
  const exportKey = JSON.stringify(exportOpts);
  useEffect(() => {
    setResult(null);
  }, [exportKey]);
  const imageCache = useRef(new Map<string, string>());
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  const abort = useRef<AbortController | null>(null);
  const upload = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );
  const patch = (id: string, p: Partial<Scene>) => {
    setResult(null);
    setScenes((xs) =>
      xs.map((x) =>
        x.id === id
          ? {
              ...x,
              ...p,
              ...("audio" in p ? { audioPath: undefined } : {}),
              ...("aiImage" in p ? { aiImagePath: undefined } : {}),
            }
          : x,
      ),
    );
  };
  const setP = (p: Partial<Product>) => {
    setResult(null);
    setProduct((x) => ({ ...x, ...p }));
  };
  const guide = useFirstProject("ad", (p) => {
    setProduct({ ...EMPTY_PRODUCT, title: p.title, description: p.description, store: p.store });
    updateSettings((settings) => ({ ...settings, seconds: p.seconds }));
  });
  useEffect(() => { setGuideSaved(false); }, [product, scenes, settings]);

  /** A canvas-safe source for a product image: data URL for outside links, signed URL for uploads. */
  async function imageSrc(src: string) {
    const hit = imageCache.current.get(src);
    if (hit) return hit;
    let out: string;
    if (src.startsWith(STORAGE)) {
      const s = await supabase.storage
        .from("clips")
        .createSignedUrl(src.slice(STORAGE.length), 3600);
      if (s.error) throw s.error;
      out = s.data.signedUrl;
    } else out = (await proxy({ data: { url: src } })).dataUrl;
    imageCache.current.set(src, out);
    return out;
  }
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  async function loadThumbs(images: string[]) {
    for (const src of images) {
      if (thumbs[src]) continue;
      imageSrc(src)
        .then((u) => setThumbs((t) => ({ ...t, [src]: u })))
        .catch(() => undefined);
    }
  }

  async function readLink() {
    if (!user) {
      toast.error("Sign in to read product links.");
      return;
    }
    setBusy("read");
    try {
      const r = await read({ data: { url } });
      setProduct(r.product);
      setScenes([]);
      setResult(null);
      setAdId(null);
      void loadThumbs(r.product.images);
      toast.success(`Found “${r.product.title}”`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't read that page");
      if (!product.url) setP({ url });
    } finally {
      setBusy(null);
    }
  }

  async function addImages(files: FileList) {
    if (!user) return;
    const room = MAX_PRODUCT_IMAGES - product.images.length;
    const picked = [...files]
      .filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type) && f.size <= 8 * 1024 * 1024)
      .slice(0, room);
    if (!picked.length) {
      toast.error(
        room ? "Use PNG, JPG or WebP images under 8 MB." : `Up to ${MAX_PRODUCT_IMAGES} images.`,
      );
      return;
    }
    setBusy("upload");
    try {
      const added: string[] = [];
      for (const f of picked) {
        const path = `${user.id}/ads/${crypto.randomUUID()}.${f.type.split("/")[1]!.replace("jpeg", "jpg")}`;
        const up = await supabase.storage.from("clips").upload(path, f, { contentType: f.type });
        if (up.error) throw up.error;
        added.push(STORAGE + path);
      }
      setP({ images: [...product.images, ...added] });
      void loadThumbs(added);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(null);
    }
  }

  async function writeAd() {
    if (!user) {
      toast.error("Sign in to write ads.");
      return;
    }
    setBusy("plan");
    try {
      const r = await plan({
        data: {
          product,
          seconds: settings.seconds,
          tone: settings.tone,
          imageCount: product.images.length,
        },
      });
      setScenes(r.scenes.map((s) => ({ ...s, id: crypto.randomUUID() })));
      setResult(null);
      toast.success(`${r.scenes.length} scenes written`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't write the ad");
    } finally {
      setBusy(null);
    }
  }

  async function voiceScene(s: Scene) {
    const mine = settings.voice.startsWith("saved:")
      ? voices.data?.find((v) => v.id === settings.voice.slice(6))
      : undefined;
    const r = mine
      ? await speakMine({ data: { text: s.narration, voiceId: mine.eleven_voice_id } })
      : isElevenSelection(settings.voice)
        ? await speakLibrary({ data: { text: s.narration, voiceId: elevenIdOf(settings.voice)! } })
        : await speak({
          data: {
            text: s.narration,
            voice: settings.voice,
            style: speechStyle(settings.tone),
          },
        });
    const audio = `data:${r.mime};base64,${r.audio}`;
    patch(s.id, { audio, seconds: await audioSeconds(audio) });
  }
  async function aiShot(s: Scene) {
    setImageError(null);
    try {
      await streamImage(
      "/api/generate-image",
      {
        prompt: `${s.imagePrompt}. Featuring: ${product.title}. Vertical 9:16 product lifestyle photo, no text.`,
      },
        (img, final) => final && patch(s.id, { aiImage: img }),
      );
    } catch (e) {
      setImageError({
        sceneId: s.id,
        message: e instanceof Error ? e.message : "Couldn't create that AI shot.",
      });
      throw e;
    }
  }

  async function makeAll() {
    setBusy("make");
    try {
      for (const s of scenesRef.current) {
        const cur = scenesRef.current.find((x) => x.id === s.id);
        if (!cur) continue;
        patch(cur.id, { busy: "Voicing…" });
        try {
          if (!cur.audio) await voiceScene(cur);
          if (cur.image === null && !cur.aiImage) {
            patch(cur.id, { busy: "Painting…" });
            await aiShot(cur);
          }
        } finally {
          patch(cur.id, { busy: undefined });
        }
      }
      toast.success("Every scene is ready — export your ad.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something failed");
    } finally {
      setBusy(null);
    }
  }

  async function exportAd() {
    if (scenes.some((s) => !s.audio || (s.image === null && !s.aiImage))) {
      toast.error("Make every scene first.");
      return;
    }
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy("export");
    try {
      const render = [];
      for (const s of scenes) {
        const src = s.image !== null ? product.images[s.image] : undefined;
        render.push({
          image: src ? await imageSrc(src) : s.aiImage,
          audio: s.audio,
          seconds: s.seconds ?? 5,
          text: s.narration,
        });
      }
      const blob = await exportVideo(render, () => undefined, {
        ...exportOpts,
        badge: settings.badge ? priceLabel(product) : undefined,
        signal: ctrl.signal,
      });
      setResult({ url: URL.createObjectURL(blob), blob });
      toast.success("Your ad is ready");
      notifyVocalisCompletion("export", "/ad");
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error((e as Error).message);
    } finally {
      setBusy(null);
      abort.current = null;
    }
  }

  async function saveProject() {
    if (!user) return;
    setBusy("save");
    try {
      const snapshot = scenes;
      const saved = await saveAdProject({
        userId: user.id,
        id: adId,
        sourceUrl: product.url || url,
        product: product as unknown as Json,
        settings: settings as unknown as Json,
        scenes: snapshot,
      });
      setAdId(saved.id);
      setScenes((current) =>
        current.map((scene) => {
          const before = snapshot.find((s) => s.id === scene.id);
          const stored = saved.scenes.find((s) => s.id === scene.id);
          return stored && before
            ? {
                ...scene,
                ...(scene.audio === before.audio ? { audioPath: stored.audioPath } : {}),
                ...(scene.aiImage === before.aiImage ? { aiImagePath: stored.aiImagePath } : {}),
              }
            : scene;
        }),
      );
      qc.invalidateQueries({ queryKey: ["ads"] });
      toast.success("Ad saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the ad");
    } finally {
      setBusy(null);
    }
  }

  async function openProject(id: string) {
    const { data, error } = await supabase
      .from("ad_projects")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      toast.error("Couldn't open that ad");
      return;
    }
    if (!user) return;
    let restored: Scene[];
    try {
      restored = await restoreAdScenes(data.scenes, user.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore ad assets.");
      return;
    }
    const p = { ...EMPTY_PRODUCT, ...(data.product as Partial<Product>) };
    setProduct(p);
    setUrl(data.source_url);
    setSettings((s) => ({ ...s, ...(data.settings as Partial<Settings>) }));
    setScenes(restored);
    setAdId(data.id);
    setResult(null);
    void loadThumbs(p.images);
  }

  async function saveVideo() {
    if (!user || !result) return;
    setBusy("save");
    try {
      const path = `${user.id}/ads/${crypto.randomUUID()}.${result.blob.type.includes("mp4") ? "mp4" : "webm"}`;
      const up = await supabase.storage
        .from("clips")
        .upload(path, result.blob, { contentType: result.blob.type });
      if (up.error) throw up.error;
      const { error } = await supabase.from("media").insert({
        kind: "video",
        prompt: `Product ad: ${product.title}`.slice(0, 2000),
        storage_path: path,
      });
      if (error) {
        await supabase.storage.from("clips").remove([path]);
        throw error;
      }
      setGuideSaved(true);
      toast.success("Saved to My Library");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the video");
    } finally {
      setBusy(null);
    }
  }

  const chars = scenes
    .filter((s) => !s.audio)
    .map((s) =>
      isPremiumSelection(settings.voice)
        ? s.narration.length
        : speechUnits(s.narration, speechStyle(settings.tone)),
    );
  const aiShots = scenes.filter((s) => s.image === null && !s.aiImage).length;
  const ready =
    scenes.length > 0 && scenes.every((s) => s.audio && (s.image !== null || s.aiImage));
  const renderScenes = scenes.map((s) => ({ seconds: s.seconds ?? 0, text: s.narration }));

  return (
    <div className="min-h-screen bg-background font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-[1500px] px-6 pb-16 pt-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-5 border-b pb-6">
          <div>
            <p className="text-sm text-muted-foreground">Product Ad · {settings.seconds} seconds · 9:16</p>
            <h1 className="mt-1 font-display text-3xl font-bold md:text-4xl">{product.title || "Product link to video ad"}</h1>
          </div>
          <form className="flex w-full min-w-0 flex-col gap-2 sm:min-w-72 sm:flex-1 sm:flex-row sm:max-w-2xl" onSubmit={(e) => { e.preventDefault(); void readLink(); }}>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourstore.com/products/…" aria-label="Product link" />
            <Button type="submit" disabled={!url.trim() || !user || !!busy}>
              {busy === "read" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
              Read product
            </Button>
          </form>
        </header>
        {!user && <AISignIn />}
        {guide.project && <FirstProjectGuide kind="ad" completed={[!!product.title.trim() && !!product.description.trim() && product.images.length > 0, scenes.length > 0, guideSaved]}
          next={!product.images.length ? "Your product details are ready. Add a product photo, check the price, then write your ad." : !scenes.length ? "Check the product details, choose your tone, and write your ad. The credit cost appears beside the button." : "Review the wording, make the scenes, export your ad, then save it to My Library."}
          action={() => document.getElementById(scenes.length ? "ad-project-scenes" : "ad-project-details")?.scrollIntoView({ block: "start", behavior: "smooth" })}
          actionLabel={scenes.length ? "Review and finish" : "Add photos and details"} dismiss={guide.dismiss} />}

        <div id="ad-project-details" className="mt-6 grid grid-cols-1 gap-6 scroll-mt-28 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
            <h2 className="font-display text-lg font-bold">Product</h2>
            <div className="grid gap-3 sm:grid-cols-[1fr_120px_90px]">
              <Input
                value={product.title}
                onChange={(e) => setP({ title: e.target.value })}
                placeholder="Product name"
                maxLength={200}
                aria-label="Product name"
              />
              <Input
                value={product.price}
                onChange={(e) => setP({ price: e.target.value.replace(/[^\d.]/g, "") })}
                placeholder="Price"
                aria-label="Price"
              />
              <Input
                value={product.currency}
                onChange={(e) => setP({ currency: e.target.value.toUpperCase().slice(0, 3) })}
                placeholder="CAD"
                aria-label="Currency"
              />
            </div>
            <Input
              value={product.store}
              onChange={(e) => setP({ store: e.target.value })}
              placeholder="Shop name, e.g. Verolane"
              maxLength={80}
              aria-label="Shop name"
            />
            <Textarea
              value={product.description}
              onChange={(e) => setP({ description: e.target.value })}
              rows={4}
              placeholder="What makes it great? Materials, sizes, who it's for…"
              maxLength={1500}
              aria-label="Description"
            />
            <div>
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold">Photos</span>
                <span className="text-xs text-muted-foreground">
                  {product.images.length}/{MAX_PRODUCT_IMAGES}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {product.images.map((src, i) => (
                  <div
                    key={src}
                    className="group relative h-24 w-20 overflow-hidden rounded-lg border bg-muted"
                  >
                    {thumbs[src] ? (
                      <img
                        src={thumbs[src]}
                        alt={`Photo ${i + 1}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Loader2 className="m-auto mt-9 h-4 w-4 animate-spin text-muted-foreground" />
                    )}
                    <span className="absolute left-1 top-1 rounded bg-background/80 px-1 text-[10px]">
                      {i + 1}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove photo ${i + 1}`}
                      className="absolute right-1 top-1 rounded bg-background/80 p-0.5 opacity-0 group-hover:opacity-100 focus:opacity-100"
                      onClick={() => {
                        setP({ images: product.images.filter((x) => x !== src) });
                        setScenes([]);
                      }}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {product.images.length < MAX_PRODUCT_IMAGES && (
                  <button
                    type="button"
                    disabled={!user || !!busy}
                    onClick={() => upload.current?.click()}
                    className="flex h-24 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed text-xs text-muted-foreground hover:border-primary hover:text-foreground disabled:opacity-50"
                  >
                    {busy === "upload" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ImagePlus className="h-5 w-5" />
                    )}
                    Add
                  </button>
                )}
                <input
                  ref={upload}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) void addImages(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>
            </div>
          </section>

          <aside className="space-y-4 rounded-2xl border bg-card p-5">
            <h2 className="font-display text-lg font-bold">Ad settings</h2>
            <div>
              <p className="text-sm font-semibold">Length</p>
              <div className="mt-2 flex gap-2">
                {AD_LENGTHS.map((n) => (
                  <Button
                    key={n}
                    size="sm"
                    variant={settings.seconds === n ? "default" : "outline"}
                    onClick={() => setSettings((s) => ({ ...s, seconds: n }))}
                  >
                    {n} sec
                  </Button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-sm font-semibold">Tone</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {AD_TONES.map((t) => (
                  <Button
                    key={t}
                    size="sm"
                    variant={settings.tone === t ? "default" : "outline"}
                    onClick={() => {
                      setSettings((s) => ({ ...s, tone: t }));
                      setScenes((xs) =>
                        xs.map((x) => ({
                          ...x,
                          audio: undefined,
                          audioPath: undefined,
                          seconds: undefined,
                        })),
                      );
                    }}
                    className="capitalize"
                  >
                    {t}
                  </Button>
                ))}
              </div>
            </div>
            <label className="block text-sm font-semibold">
              Voice
              <select
                value={settings.voice}
                onChange={(e) => {
                  setSettings((s) => ({ ...s, voice: e.target.value }));
                  setScenes((xs) =>
                    xs.map((x) => ({
                      ...x,
                      audio: undefined,
                      audioPath: undefined,
                      seconds: undefined,
                    })),
                  );
                }}
                className="mt-2 h-9 w-full rounded-md border bg-background px-3 font-normal"
              >
                {VOICES.map((v) => (
                  <option key={v}>{v}</option>
                ))}
                {voices.data?.map((v) => (
                  <option key={v.id} value={`saved:${v.id}`}>
                    {v.name} (your voice)
                  </option>
                ))}
                {!!library.data?.voices?.length && (
                    <optgroup label="Premium voices — 12 credits / 1,000 chars">
                      {library.data.voices.map((v) => (
                        <option key={v.id} value={elevenSelection(v.id)}>
                          {v.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={settings.badge}
                onCheckedChange={(v) => setSettings((s) => ({ ...s, badge: v }))}
                aria-label="Show price badge"
              />
              Price badge{" "}
              {priceLabel(product) && (
                <span className="text-muted-foreground">({priceLabel(product)})</span>
              )}
            </label>
            <Button
              className="w-full shadow-glow"
              disabled={!product.title.trim() || !user || !!busy}
              onClick={writeAd}
            >
              {busy === "plan" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wand2 className="h-4 w-4" />
              )}
              Write my ad
            </Button>
            <div className="text-center">
              <CostHint kind="ad_planning" units={1} />
            </div>
          </aside>
        </div>

        {scenes.length > 0 && (
          <section id="ad-project-scenes" className="mt-8 scroll-mt-28">
            <div className="mb-4">{exportPanel}</div>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={makeAll} disabled={!!busy}>
                {busy === "make" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Clapperboard className="h-4 w-4" />
                )}
                Make all scenes
              </Button>
              <Button variant="secondary" onClick={exportAd} disabled={!ready || !!busy}>
                {busy === "export" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Megaphone className="h-4 w-4" />
                )}
                Export ad
              </Button>
              {busy === "export" && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Cancel export"
                  onClick={() => abort.current?.abort()}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
              <SrtButton
                scenes={renderScenes}
                options={exportOpts}
                name="vocalis-ad-captions"
                disabled={!ready}
              />
              <Button variant="outline" onClick={saveProject} disabled={!user || !!busy}>
                <Save className="h-4 w-4" />
                {adId ? "Save changes" : "Save ad"}
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">
                To make:{" "}
                <CostHint
                  kind={isPremiumSelection(settings.voice) ? "cloned_tts" : "tts"}
                  units={chars}
                  times={scenes.some((s) => !s.audio) ? 1 : 0}
                />
                {aiShots > 0 && (
                  <>
                    {" "}
                    + <CostHint kind="image" units={1} times={aiShots} />
                  </>
                )}
              </span>
            </div>
            {imageError && (
              <PersistentError
                message={`Scene ${scenes.findIndex((x) => x.id === imageError.sceneId) + 1} AI shot failed: ${imageError.message}`}
                onRetry={() => {
                  const scene = scenesRef.current.find((x) => x.id === imageError.sceneId);
                  if (scene) void aiShot(scene).catch(() => undefined);
                }}
                retryDisabled={!!busy}
                onDismiss={() => setImageError(null)}
                dismissLabel="Dismiss AI shot error"
              />
            )}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {scenes.map((s, i) => {
                const src = s.image !== null ? product.images[s.image] : undefined;
                const pic = src ? thumbs[src] : s.aiImage;
                return (
                  <div key={s.id} className="flex gap-4 rounded-2xl border bg-card p-4">
                    <div className="relative h-40 w-24 shrink-0 overflow-hidden rounded-xl bg-muted">
                      {pic ? (
                        <img src={pic} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-[10px] text-muted-foreground">
                          {s.image === null ? (
                            <>
                              <Sparkles className="h-5 w-5" />
                              AI shot
                            </>
                          ) : (
                            <ImageIcon className="h-5 w-5" />
                          )}
                        </div>
                      )}
                      {s.busy && (
                        <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                          <Loader2 className="h-4 w-4 animate-spin" />
                        </div>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>
                          Scene {i + 1}
                          {s.seconds ? ` · ${s.seconds.toFixed(1)}s` : ""}
                        </span>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label="Remove scene"
                          onClick={() => setScenes((xs) => xs.filter((x) => x.id !== s.id))}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <Textarea
                        value={s.narration}
                        rows={3}
                        onChange={(e) =>
                          patch(s.id, {
                            narration: e.target.value,
                            audio: undefined,
                            seconds: undefined,
                          })
                        }
                        aria-label={`Scene ${i + 1} narration`}
                      />
                      <select
                        value={s.image === null ? "ai" : String(s.image)}
                        onChange={(e) =>
                          patch(s.id, {
                            image: e.target.value === "ai" ? null : Number(e.target.value),
                          })
                        }
                        className="h-8 rounded-md border bg-background px-2 text-xs"
                        aria-label={`Scene ${i + 1} picture`}
                      >
                        {product.images.map((_, n) => (
                          <option key={n} value={n}>
                            Photo {n + 1}
                          </option>
                        ))}
                        <option value="ai">AI lifestyle shot</option>
                      </select>
                      {s.image === null && (
                        <Input
                          value={s.imagePrompt}
                          onChange={(e) =>
                            patch(s.id, { imagePrompt: e.target.value, aiImage: undefined })
                          }
                          className="h-8 text-xs"
                          aria-label="AI shot description"
                        />
                      )}
                      {s.audio && <audio src={s.audio} controls className="h-8 w-full" />}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {result && (
          <section className="mt-8 rounded-2xl border bg-card p-5">
            <h2 className="font-display text-lg font-bold">Your ad</h2>
            <video
              controls
              src={result.url}
              className="mt-3 max-h-[70vh] rounded-xl"
              aria-label="Finished ad"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                onClick={() =>
                  download(
                    result.url,
                    `vocalis-ad.${result.blob.type.includes("mp4") ? "mp4" : "webm"}`,
                  )
                }
              >
                <Download className="h-4 w-4" />
                Download
              </Button>
              <Button variant="outline" onClick={saveVideo} disabled={!!busy}>
                <Save className="h-4 w-4" />
                Save to library
              </Button>
            </div>
          </section>
        )}

        {user && (ads.data?.length ?? 0) > 0 && (
          <section className="mt-10">
            <h2 className="font-display text-lg font-bold">My ads</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ads.data!.map((a) => (
                <button
                  key={a.id}
                  onClick={() => openProject(a.id)}
                  className="flex items-center gap-3 rounded-xl border bg-card p-3 text-left hover:border-primary"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                      {(a.product as Partial<Product>)?.title || "Untitled ad"}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(a.updated_at).toLocaleDateString()}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
