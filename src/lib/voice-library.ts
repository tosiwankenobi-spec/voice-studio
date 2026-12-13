export type LibraryVoice = {
  id: string;
  name: string;
  category: string;
  description: string;
  previewUrl: string | null;
  labels: Record<string, string>;
};

export const ELEVEN_PREFIX = "eleven:";
export const elevenSelection = (id: string) => `${ELEVEN_PREFIX}${id}`;
export const isElevenSelection = (v: string) => v.startsWith(ELEVEN_PREFIX);
export const elevenIdOf = (v: string) => (isElevenSelection(v) ? v.slice(ELEVEN_PREFIX.length) : null);

/** Normalize ElevenLabs GET /v1/voices payload; drops cloned voices (those are personal, via saved voices). */
export function normalizeElevenVoices(raw: unknown): LibraryVoice[] {
  const list = (raw as { voices?: unknown[] })?.voices;
  if (!Array.isArray(list)) return [];
  const out: LibraryVoice[] = [];
  for (const v of list as Record<string, unknown>[]) {
    const id = String(v?.['voice_id'] ?? "");
    const name = String(v?.['name'] ?? "").trim();
    const category = String(v?.['category'] ?? "premade");
    if (!/^[A-Za-z0-9]{10,40}$/.test(id) || !name || category === "cloned") continue;
    const labels: Record<string, string> = {};
    if (v['labels'] && typeof v['labels'] === "object")
      for (const [k, val] of Object.entries(v['labels'] as Record<string, unknown>))
        if (val) labels[k.toLowerCase()] = String(val);
    out.push({
      id,
      name: name.slice(0, 80),
      category,
      description: String(v['description'] ?? "").slice(0, 300),
      previewUrl:
        typeof v['preview_url'] === "string" && v['preview_url'].startsWith("https://")
          ? v['preview_url']
          : null,
      labels,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export type VoiceFilters = { query?: string; gender?: string; accent?: string; age?: string };

export function filterVoices(voices: LibraryVoice[], f: VoiceFilters): LibraryVoice[] {
  const q = (f.query ?? "").trim().toLowerCase();
  return voices.filter((v) => {
    if (f.gender && v['labels']["gender"]?.toLowerCase() !== f.gender.toLowerCase()) return false;
    if (f.accent && v['labels']["accent"]?.toLowerCase() !== f.accent.toLowerCase()) return false;
    if (f.age && v['labels']["age"]?.toLowerCase() !== f.age.toLowerCase()) return false;
    if (!q) return true;
    const hay = [v.name, v.category, v['description'], ...Object.values(v['labels'])]
      .join(" ")
      .toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
}

export function voiceFacets(voices: LibraryVoice[], key: string): string[] {
  return [...new Set(voices.map((v) => v['labels'][key]).filter(Boolean) as string[])].sort();
}
