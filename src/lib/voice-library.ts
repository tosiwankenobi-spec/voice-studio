export type LibraryVoice = {
  id: string;
  name: string;
  category: string;
  description: string;
  previewUrl: string | null;
  labels: Record<string, string>;
};

export const ELEVEN_PREFIX = "eleven:";

/**
 * ElevenLabs Default voices expire Dec. 31, 2026. Map each expiring ID to
 * ElevenLabs' suggested Infinity replacement (a close alternative, not an
 * identical match) so saved presets/dialogue selections keep working.
 */
export const EXPIRING_ELEVEN_VOICE_REPLACEMENTS: Readonly<Record<string, string>> = {
  CwhRBWXzGAHq8TQ4Fs17: "gOupLcAkjEnguROwi4oS", // Roger -> Darian
  EXAVITQu4vr4xnSDxMaL: "OZ0L6eISlOejga3XjDFt", // Sarah -> Talia
  FGY2WhTYpPnrIDTdsKH5: "WQP7cQUF5aAS6Axh5yaa", // Laura -> Elara
  IKne3meq5aSn9XLyUdCD: "jSuBIjxMKhqIfb0wCK1F", // Charlie -> Baxter
  JBFqnCBsd6RMkjVDRZzb: "6WwXjDDEMyNmFG95zycZ", // George -> Eldrin
  N2lVS1w4EtoT3dr4eOWO: "fs2OqxduwXgp9foh2xjK", // Callum -> Callum (Husky Trickster)
  SAz9YHcvj6GT2YYXdXww: "dvbL7qkNGZY1IqPGZAjM", // River -> Elowen
  SOYHLrjzK2X1ezoPC6cr: "10NkTYmU7tSz3Kkl3Lex", // Harry
  TX3LPaxmHKxFdv7VOQHJ: "ktkP7Nsj67dw2zcplQYt", // Liam -> Lawrence
  Xb7hH8MSUJpSbSDYk0k2: "BFd5oBc2DDna33pSi4Gf", // Alice -> Alicia
  XrExE9yKIg1WjnnlVkGX: "QtY3JBOUKEB5xzrRfOKc", // Matilda
  bIHbv24MWmeRgasZH58o: "7QN34D2r3hCNwbOYIeK0", // Will -> Warren
  cgSgspJ2msm6clMCkdW9: "g7LVvkPWALzPxOQbF6OE", // Jessica
  cjVigY5qzO86Huf0OWal: "l7kNoIfnJKPg7779LI2t", // Eric -> Eddie
  iP95p4xoKVk53GoZ742B: "AaOhDHYJ1XLZk74lXhdE", // Chris -> Caleb
  nPczCjzI2devNBz1zQrb: "8dEUmyPMdDdK91vboYih", // Brian -> Sawyer
  onwK4e9ZLuTAKqWW03F9: "fnYMz3F5gMEDGMWcH1ex", // Daniel -> Finley
  pFZP5JQG7iQjIQuC4Bku: "22N9cF8z0o7y23njdyaY", // Lily
  pqHfZKP75CvOlQylNhV4: "FrS6cKLB1wg4WYgPa9GW", // Bill -> Wyatt
};

export const remapElevenVoiceId = (id: string): string =>
  EXPIRING_ELEVEN_VOICE_REPLACEMENTS[id] ?? id;

export const elevenSelection = (id: string) => `${ELEVEN_PREFIX}${remapElevenVoiceId(id)}`;
export const isElevenSelection = (v: string) => v.startsWith(ELEVEN_PREFIX);
export const elevenIdOf = (v: string) =>
  isElevenSelection(v) ? remapElevenVoiceId(v.slice(ELEVEN_PREFIX.length)) : null;

/** Premium-rate selection: ElevenLabs library (eleven:) or own copied voice (saved:).
 *  Every project picker must offer all three kinds — stock, premium, copied —
 *  for every signed-in plan; caps/credits gate spend server-side, not the picker. */
export const isPremiumSelection = (v: string) => isElevenSelection(v) || v.startsWith("saved:");

/** Normalize ElevenLabs GET /v1/voices payload; drops cloned voices (those are personal, via saved voices). */
export function normalizeElevenVoices(raw: unknown): LibraryVoice[] {
  const list = (raw as { voices?: unknown[] })?.voices;
  if (!Array.isArray(list)) return [];
  const byId = new Map<string, LibraryVoice>();
  for (const v of list as Record<string, unknown>[]) {
    const rawId = String(v?.['voice_id'] ?? "");
    const id = remapElevenVoiceId(rawId);
    const name = String(v?.['name'] ?? "").trim();
    const category = String(v?.['category'] ?? "premade");
    if (!/^[A-Za-z0-9]{10,40}$/.test(id) || !name || category === "cloned") continue;
    const labels: Record<string, string> = {};
    if (v['labels'] && typeof v['labels'] === "object")
      for (const [k, val] of Object.entries(v['labels'] as Record<string, unknown>))
        if (val) labels[k.toLowerCase()] = String(val);
    const voice: LibraryVoice = {
      id,
      name: name.slice(0, 80),
      category,
      description: String(v['description'] ?? "").slice(0, 300),
      previewUrl:
        typeof v['preview_url'] === "string" && v['preview_url'].startsWith("https://")
          ? v['preview_url']
          : null,
      labels,
    };
    // Dedupe after remapping: if both an expiring voice and its replacement
    // are listed, keep the replacement's own name/preview/labels.
    if (!byId.has(id) || rawId === id) byId.set(id, voice);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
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
