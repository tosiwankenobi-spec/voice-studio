import { creditsFor } from "./costs";
import { TOOL_COUNTS } from "./tool-finder";

export type VeraSkill = { id: string; name: string; prompt: string; seeded?: boolean };
export const SEEDED_SKILLS: VeraSkill[] = [
  { id: "chapters", name: "Add chapters", prompt: "Make chapter markers for my episode from the transcript I paste", seeded: true },
  { id: "clips", name: "Create clips", prompt: "Create social clips from my episode — find the strongest moments", seeded: true },
  { id: "shownotes", name: "Draft show notes", prompt: "Draft show notes, title and description for my episode", seeded: true },
  { id: "cleanup", name: "Clean up", prompt: "Clean up my recording — filler, gaps, loudness", seeded: true },
  { id: "dub", name: "Dub", prompt: "Translate and dub my episode into another language", seeded: true },
];
export function parseSkills(raw: string | null): VeraSkill[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((s): s is VeraSkill =>
      !!s && typeof s === "object" && typeof (s as VeraSkill).id === "string" &&
      typeof (s as VeraSkill).name === "string" && typeof (s as VeraSkill).prompt === "string",
    ).slice(0, 50);
  } catch { return []; }
}
export function slashMatches(input: string, skills: VeraSkill[]): VeraSkill[] {
  if (!input.startsWith("/")) return [];
  const q = input.slice(1).toLowerCase();
  return skills.filter((s) => s.name.toLowerCase().includes(q));
}

export type ImproveSuggestion = { id: string; title: string; detail: string; estimateCredits: number; prompt: string };
export function improveSuggestions(text: string): ImproveSuggestion[] {
  const t = text.trim();
  if (t.length < 40) return [];
  const fillers = (t.match(/\b(um+|uh+|like|you know|basically|actually)\b/gi) ?? []).length;
  const headings = (t.match(/^#{1,3}\s+.+$/gm) ?? []).length;
  const sentences = t.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const quotable = sentences.filter((s) => s.length >= 40 && s.length <= 140).length;
  const gaps = (t.match(/\[\s*(pause|silence|gap)[^\]]*\]/gi) ?? []).length;
  const out: ImproveSuggestion[] = [];
  if (fillers > 0) out.push({ id: "filler", title: "Remove filler words", detail: `${fillers} filler word${fillers === 1 ? "" : "s"} spotted — free browser cleanup in the Editor.`, estimateCredits: 0, prompt: "Clean up my recording — remove filler words" });
  out.push({ id: "gaps", title: "Tighten gaps", detail: gaps ? `${gaps} marked pause(s) — silence trimmer is free.` : "Silence trimmer shortens long pauses — free.", estimateCredits: 0, prompt: "Clean up my recording — tighten the gaps" });
  out.push({ id: "chapters", title: headings ? "Refine chapters" : "Add chapters", detail: headings ? `${headings} heading(s) found to build chapters from.` : "No headings found — Vera can draft chapters (AI writing).", estimateCredits: creditsFor("claude", 1), prompt: "Make chapter markers for my episode from the transcript I paste" });
  if (quotable > 0) out.push({ id: "clips", title: "Create clips", detail: `${quotable} quotable line(s) could become social clips — setup free.`, estimateCredits: 0, prompt: "Create social clips from my episode — find the strongest moments" });
  return out;
}

export type ContextItem = { id: string; kind: "chapter" | "media" | "voice" | "brand"; label: string; detail: string };
export function contextItems(text: string): ContextItem[] {
  const items: ContextItem[] = [
    { id: "brand", kind: "brand", label: "Brand kit", detail: "Your saved colours, logo and outro" },
    { id: "voice-stock", kind: "voice", label: "Stock voices", detail: "4 credits / 1,000 chars" },
    { id: "voice-premium", kind: "voice", label: "Premium voices", detail: "12 credits / 1,000 chars" },
    { id: "media-library", kind: "media", label: "My Library", detail: "Saved clips and scripts" },
  ];
  for (const m of text.matchAll(/^(?:#{1,3}\s+)?(\d{1,2}:\d{2}(?::\d{2})?)\s+(.+)$/gm)) {
    items.unshift({ id: `chapter-${m[1]}`, kind: "chapter", label: m[2]!.trim().slice(0, 60), detail: `Chapter at ${m[1]}` });
  }
  return items.slice(0, 30);
}
export function atMatches(input: string, items: ContextItem[]): ContextItem[] {
  const m = input.match(/@([\w -]*)$/);
  if (!m) return [];
  const q = m[1]!.toLowerCase();
  return items.filter((i) => i.label.toLowerCase().includes(q));
}

export type AiTool = { id: string; name: string; group: string; route: string; estimateCredits: number; note: string; needsProject?: boolean };
export const AI_TOOL_GROUPS = ["Sound good", "Repurpose", "Publish", "Write"] as const;
export const AI_TOOLS: AiTool[] = [
  { id: "cleanup", name: "Edit for clarity", group: "Sound good", route: "/editor", estimateCredits: 0, note: "Filler cleanup is free in your browser", needsProject: true },
  { id: "studio-sound", name: "Studio Sound", group: "Sound good", route: "/enhance", estimateCredits: 0, note: `${TOOL_COUNTS.studio} tools, ${TOOL_COUNTS.studioFree} free` },
  { id: "isolation", name: "AI voice isolation", group: "Sound good", route: "/tools/voice-isolation", estimateCredits: 20, note: "20 credits per started minute" },
  { id: "clips", name: "Create clips", group: "Repurpose", route: "/audiogram", estimateCredits: 0, note: "Setup free" },
  { id: "dub", name: "Translate & dub", group: "Repurpose", route: "/dubbing", estimateCredits: creditsFor("claude", 1), note: "Per-stage estimates in Dubbing studio" },
  { id: "publish", name: "Publish kit", group: "Publish", route: "/publish", estimateCredits: 0, note: "Titles/descriptions; AI titles 2 credits" },
  { id: "shownotes", name: "Draft show notes", group: "Publish", route: "/publish", estimateCredits: creditsFor("claude", 1), note: "AI writing, exact estimate first" },
  { id: "script", name: "Write a script", group: "Write", route: "/voice", estimateCredits: creditsFor("claude", 1), note: "Speech priced separately by voice" },
  { id: "rewrite", name: "Rewrite", group: "Write", route: "/voice", estimateCredits: creditsFor("claude", 1), note: "Claude rewrite" },
];
export function toolAvailability(tool: AiTool, hasProject: boolean): string | null {
  if (tool.needsProject && !hasProject) return "Load a recording in the Editor first";
  return null;
}
