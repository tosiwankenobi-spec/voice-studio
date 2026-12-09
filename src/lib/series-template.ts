import { CAPTION_STYLES, type CaptionStyle } from "./captions";
import { VIDEO_FORMATS, type VideoFormat } from "./video-export";

export type SeriesSettings = {
  introText: string;
  outroText: string;
  captions: CaptionStyle;
  format: VideoFormat;
  look: string;
  voicePresetId: string | null;
};

type Row = { intro_text: string; outro_text: string; captions: string; format: string; look: string; voice_preset_id: string | null };

/** Validates a template before saving; throws friendly messages. */
export function seriesInput(name: string, s: SeriesSettings) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) throw new Error("Name your template using 1–60 characters.");
  if (s.introText.length > 80 || s.outroText.length > 80) throw new Error("Keep the intro and outro under 80 characters.");
  if (s.look.length > 300) throw new Error("Keep the picture style under 300 characters.");
  if (!CAPTION_STYLES.some((c) => c.value === s.captions)) throw new Error("Choose a caption style.");
  if (!VIDEO_FORMATS.some((f) => f.value === s.format)) throw new Error("Choose a video size.");
  return { name: trimmed, intro_text: s.introText.trim(), outro_text: s.outroText.trim(), captions: s.captions, format: s.format, look: s.look.trim(), voice_preset_id: s.voicePresetId };
}

/** Reads a saved row back into settings, falling back safely on unknown values. */
export function seriesSettings(row: Row): SeriesSettings {
  return {
    introText: row.intro_text,
    outroText: row.outro_text,
    captions: (CAPTION_STYLES.find((c) => c.value === row.captions)?.value ?? "karaoke") as CaptionStyle,
    format: (VIDEO_FORMATS.find((f) => f.value === row.format)?.value ?? "16:9") as VideoFormat,
    look: row.look,
    voicePresetId: row.voice_preset_id,
  };
}

/** Template intro/outro replace the brand kit's cards; the brand's colours, font and logo stay. */
export function withSeriesCards<B extends { introText: string; outroText: string }>(brand: B | null | undefined, fallback: B, intro: string, outro: string): B | null {
  if (!intro && !outro) return brand ?? null;
  const base = brand ?? fallback;
  return { ...base, introText: intro || base.introText, outroText: outro || base.outroText };
}
