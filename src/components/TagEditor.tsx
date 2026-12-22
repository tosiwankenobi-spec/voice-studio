import { useEffect, useRef, useState } from "react";
import { Download, Eraser, ImagePlus, Tags, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  EMPTY_TAGS,
  applyTags,
  hasAnyTag,
  readTags,
  sniffImageMime,
  stripTags,
  tagSummary,
  taggedFileName,
  type AudioTags,
  type TagFormat,
} from "@/lib/tag-editor";
import { download } from "@/lib/media-client";

/**
 * Metadata tag editor (Studio Sound page, under the Karaoke lyrics /
 * LRC maker). Upload an MP3 or WAV, read its existing ID3v2 / WAV
 * INFO tags, edit them, embed cover art on MP3, and download the
 * tagged file — audio bytes preserved exactly. Free and
 * browser-local, works signed out; nothing is uploaded. Only MP3
 * and WAV; some players ignore WAV INFO tags.
 */

type Loaded = {
  name: string;
  bytes: Uint8Array;
  format: TagFormat;
  before: AudioTags;
};

const FIELDS: Array<{ key: keyof Omit<AudioTags, "cover">; label: string; placeholder: string }> = [
  { key: "title", label: "Title", placeholder: "Song / episode title" },
  { key: "artist", label: "Artist", placeholder: "Artist or podcast name" },
  { key: "album", label: "Album", placeholder: "Album / show (optional)" },
  { key: "track", label: "Track", placeholder: "e.g. 3 or 3/12" },
  { key: "year", label: "Year", placeholder: "e.g. 2026" },
  { key: "genre", label: "Genre", placeholder: "e.g. Podcast" },
  { key: "comment", label: "Comment", placeholder: "Optional note" },
];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function TagEditor() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tags, setTags] = useState<AudioTags>(EMPTY_TAGS);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!tags.cover) {
      setCoverUrl(null);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([tags.cover.data.slice().buffer as ArrayBuffer], { type: tags.cover.mime }),
    );
    setCoverUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [tags.cover]);

  async function loadFile(file: File | undefined) {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const read = readTags(bytes);
      if (!read) {
        toast.error("That isn't an MP3 or WAV file — only those two can be tagged here.");
        return;
      }
      setLoaded({ name: file.name, bytes, format: read.format, before: read.tags });
      setTags(read.tags);
      toast.success(
        hasAnyTag(read.tags)
          ? `Loaded ${file.name} — existing tags shown below.`
          : `Loaded ${file.name} — no tags yet, add some below.`,
      );
    } catch {
      toast.error(`Couldn't read ${file.name}.`);
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  async function loadCover(file: File | undefined) {
    if (!file) return;
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const mime = sniffImageMime(data);
      if (!mime) {
        toast.error("Cover art must be a JPEG or PNG image.");
        return;
      }
      if (data.length > 5 * 1024 * 1024) {
        toast.error("Cover art is over 5 MB — use a smaller image.");
        return;
      }
      setTags((t) => ({ ...t, cover: { mime, data } }));
      toast.success("Cover art added — it embeds when you download the tagged MP3.");
    } catch {
      toast.error(`Couldn't read ${file.name}.`);
    }
    if (coverRef.current) coverRef.current.value = "";
  }

  function saveBytes(bytes: Uint8Array, name: string, mime: string) {
    const url = URL.createObjectURL(
      new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime }),
    );
    download(url, name);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function downloadTagged() {
    if (!loaded) return;
    const out = applyTags(loaded.bytes, tags);
    if (!out) {
      toast.error("Couldn't write tags to that file.");
      return;
    }
    const name = taggedFileName(loaded.name, tags, loaded.format);
    saveBytes(out, name, loaded.format === "mp3" ? "audio/mpeg" : "audio/wav");
    const after = readTags(out);
    toast.success(
      `Downloaded ${name} (${formatBytes(out.length)}) — tags now: ${
        after ? tagSummary(after.tags) : "unreadable"
      }`,
    );
  }

  function downloadStripped() {
    if (!loaded) return;
    const out = stripTags(loaded.bytes);
    if (!out) {
      toast.error("Couldn't strip tags from that file.");
      return;
    }
    const name = taggedFileName(loaded.name, EMPTY_TAGS, loaded.format);
    saveBytes(out, name, loaded.format === "mp3" ? "audio/mpeg" : "audio/wav");
    toast.success(`Downloaded ${name} (${formatBytes(out.length)}) with all tags removed.`);
  }

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Metadata tag editor">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <Tags className="h-5 w-5 text-primary" /> Metadata tag editor
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Tag an MP3 or WAV free in your browser — title, artist, album, track, year, genre, comment
        and cover art, so players show the right name and picture. The audio itself is preserved
        byte-exact; only the tag changes. Nothing is uploaded and it works signed out. Honest
        limits: only MP3 (ID3v2.3, cover art included) and WAV (INFO tags, no cover art — some
        players ignore WAV tags entirely).
      </p>

      <div className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => fileRef.current?.click()}>
            <Upload className="mr-1 h-4 w-4" /> Upload MP3 / WAV
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".mp3,.wav,audio/mpeg,audio/wav,audio/x-wav"
            className="hidden"
            onChange={(e) => void loadFile(e.target.files?.[0])}
          />
          {loaded ? (
            <span className="text-sm text-muted-foreground">
              {loaded.name} · {loaded.format.toUpperCase()} · {formatBytes(loaded.bytes.length)}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">
              Add an MP3 or WAV file and edit its tags here.
            </span>
          )}
        </div>

        {loaded && (
          <>
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Tags in the file now:</span>{" "}
              {tagSummary(loaded.before)}
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((field) => (
                <label key={field.key} className="space-y-1 text-sm">
                  <span className="font-medium">{field.label}</span>
                  <Input
                    placeholder={field.placeholder}
                    value={tags[field.key]}
                    onChange={(e) => setTags((t) => ({ ...t, [field.key]: e.target.value }))}
                    aria-label={field.label}
                  />
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt="Cover art preview"
                  className="h-20 w-20 rounded-xl border object-cover"
                />
              ) : (
                <div className="flex h-20 w-20 items-center justify-center rounded-xl border border-dashed text-xs text-muted-foreground">
                  No cover
                </div>
              )}
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={loaded.format !== "mp3"}
                    onClick={() => coverRef.current?.click()}
                  >
                    <ImagePlus className="mr-1 h-4 w-4" />{" "}
                    {tags.cover ? "Replace cover art" : "Add cover art"}
                  </Button>
                  {tags.cover && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setTags((t) => ({ ...t, cover: null }))}
                    >
                      <X className="mr-1 h-4 w-4" /> Remove cover
                    </Button>
                  )}
                </div>
                <input
                  ref={coverRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                  className="hidden"
                  onChange={(e) => void loadCover(e.target.files?.[0])}
                />
                <p className="text-xs text-muted-foreground">
                  {loaded.format === "mp3"
                    ? "JPEG or PNG, up to 5 MB — embedded in the MP3 tag."
                    : "WAV INFO tags can't hold cover art — convert to MP3 first if you need a picture."}
                </p>
              </div>
            </div>

            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Tags after download:</span>{" "}
              {tagSummary(loaded.format === "wav" ? { ...tags, cover: null } : tags)}
            </p>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={downloadTagged}>
                <Download className="mr-1 h-4 w-4" /> Download tagged {loaded.format.toUpperCase()}
              </Button>
              <Button size="sm" variant="outline" onClick={downloadStripped}>
                <Eraser className="mr-1 h-4 w-4" /> Strip all tags & download
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setTags(EMPTY_TAGS)}>
                Clear fields
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
