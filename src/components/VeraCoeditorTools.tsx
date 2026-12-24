import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AtSign, Copy, Pencil, Sparkles, Trash2, Wand2, Wrench } from "lucide-react";
import { useMonthUsage } from "@/hooks/useMonthUsage";
import {
  AI_TOOLS, AI_TOOL_GROUPS, SEEDED_SKILLS, atMatches, contextItems,
  improveSuggestions, parseSkills, slashMatches, toolAvailability,
  type ContextItem, type VeraSkill,
} from "@/lib/vera-coeditor";

const SKILLS_KEY = "vocalis:vera-skills";
type Tab = "improve" | "skills" | "context" | "tools";

export function VeraCoeditorTools({
  input, setInput, onSend, busy, signedIn, route,
}: {
  input: string; setInput: (v: string) => void; onSend: (p: string) => void;
  busy: boolean; signedIn: boolean; route: string;
}) {
  const navigate = useNavigate();
  const usage = useMonthUsage();
  const [tab, setTab] = useState<Tab | null>(null);
  const [episodeText, setEpisodeText] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [custom, setCustom] = useState<VeraSkill[]>([]);
  const [attached, setAttached] = useState<ContextItem[]>([]);
  const [intensity, setIntensity] = useState("Medium");
  const [editing, setEditing] = useState<VeraSkill | null>(null);

  useEffect(() => { try { setCustom(parseSkills(localStorage.getItem(SKILLS_KEY))); } catch { /* ignore */ } }, []);
  const saveCustom = (next: VeraSkill[]) => {
    setCustom(next);
    try { localStorage.setItem(SKILLS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const skills = [...SEEDED_SKILLS, ...custom];
  const suggestions = useMemo(() => improveSuggestions(episodeText), [episodeText]);
  const items = useMemo(() => contextItems(episodeText), [episodeText]);
  const slash = slashMatches(input, skills);
  const ats = atMatches(input, items);
  const hasProject = episodeText.trim().length >= 40 || ["/editor", "/timeline"].includes(route);
  const balance = signedIn && usage.left != null ? usage.left : null;

  const runSkill = (s: VeraSkill) => {
    const ctx = attached.length ? ` Context: ${attached.map((a) => `@${a.label} (${a.detail})`).join(", ")}.` : "";
    onSend(`${s.prompt}.${ctx}`);
  };

  return (
    <div className="border-t border-border bg-surface px-4 py-2" data-testid="vera-coeditor-tools">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Vera co-editor tools">
        {([["improve", "Improve episode", Sparkles], ["skills", "Skills /", Wand2], ["context", "Context @", AtSign], ["tools", "AI Tools", Wrench]] as const).map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id}
            onClick={() => setTab(tab === id ? null : id)}
            className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${tab === id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
            <Icon className="h-3.5 w-3.5" aria-hidden />{label}
          </button>
        ))}
      </div>

      {attached.length > 0 && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Attached: {attached.map((a) => (
            <button key={a.id} type="button" title="Remove context"
              onClick={() => setAttached(attached.filter((x) => x.id !== a.id))}
              className="mr-1 rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">@{a.label} ×</button>
          ))}
        </p>
      )}

      {slash.length > 0 && (
        <div className="mt-2 space-y-1" aria-label="Slash skills">
          {slash.map((s) => (
            <button key={s.id} type="button" disabled={busy} onClick={() => { setInput(""); runSkill(s); }}
              className="block w-full rounded-xl bg-background px-3 py-2 text-left text-xs font-semibold">/{s.name}
              <span className="block font-normal text-muted-foreground">{s.prompt}</span></button>
          ))}
        </div>
      )}
      {ats.length > 0 && (
        <div className="mt-2 space-y-1" aria-label="Context picker">
          {ats.map((i) => (
            <button key={i.id} type="button" onClick={() => {
              setAttached([...attached.filter((a) => a.id !== i.id), i]);
              setInput(input.replace(/@([\w -]*)$/, `@${i.label} `));
            }} className="block w-full rounded-xl bg-background px-3 py-2 text-left text-xs font-semibold">
              @{i.label} <span className="font-normal text-muted-foreground">· {i.kind} · {i.detail}</span></button>
          ))}
        </div>
      )}

      {tab === "improve" && (
        <div className="mt-2 space-y-2">
          <label className="block text-xs font-semibold" htmlFor="vera-episode-text">Improve this episode — paste a transcript or script (scanned locally, nothing sent)</label>
          <textarea id="vera-episode-text" value={episodeText} onChange={(e) => setEpisodeText(e.target.value)} rows={3}
            placeholder="00:00 Intro&#10;Um, welcome…" className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs" />
          {suggestions.length === 0
            ? <p className="text-[11px] text-muted-foreground">No project text yet — paste at least a few lines and Vera will propose fixes with exact estimates. Nothing runs without your approval.</p>
            : suggestions.map((s) => (
              <label key={s.id} className="flex gap-2 rounded-xl bg-background px-3 py-2 text-xs">
                <input type="checkbox" checked={selected.has(s.id)} onChange={(e) => {
                  const next = new Set(selected); if (e.target.checked) next.add(s.id); else next.delete(s.id); setSelected(next);
                }} />
                <span><strong>{s.title}</strong> — {s.detail} <em>{s.estimateCredits === 0 ? "Free" : `≈ ${s.estimateCredits} credits`}</em></span>
              </label>
            ))}
          {suggestions.length > 0 && (
            <button type="button" disabled={busy || selected.size === 0}
              onClick={() => onSend(suggestions.filter((s) => selected.has(s.id)).map((s) => s.prompt).join(". "))}
              className="min-h-9 rounded-full bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50">
              Ask Vera for a plan ({suggestions.filter((s) => selected.has(s.id)).reduce((a, s) => a + s.estimateCredits, 0)} credits est.)
            </button>
          )}
        </div>
      )}

      {tab === "skills" && (
        <div className="mt-2 space-y-1.5">
          {skills.map((s) => (
            <div key={s.id} className="flex items-center gap-1 rounded-xl bg-background px-3 py-2 text-xs">
              <button type="button" disabled={busy} onClick={() => runSkill(s)} className="min-w-0 flex-1 text-left">
                <strong>/{s.name}</strong><span className="block truncate text-muted-foreground">{s.prompt}</span>
              </button>
              <button type="button" aria-label={`Duplicate ${s.name}`} title="Duplicate"
                onClick={() => saveCustom([...custom, { id: `skill-${Date.now()}`, name: `${s.name} copy`, prompt: s.prompt }])}><Copy className="h-3.5 w-3.5" /></button>
              {!s.seeded && <>
                <button type="button" aria-label={`Edit ${s.name}`} title="Edit" onClick={() => setEditing(s)}><Pencil className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={`Delete ${s.name}`} title="Delete"
                  onClick={() => saveCustom(custom.filter((x) => x.id !== s.id))}><Trash2 className="h-3.5 w-3.5" /></button>
              </>}
            </div>
          ))}
          {editing ? (
            <div className="space-y-1.5">
              <input aria-label="Skill name" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
              <input aria-label="Skill prompt" value={editing.prompt} onChange={(e) => setEditing({ ...editing, prompt: e.target.value })}
                className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs" />
              <button type="button" className="min-h-8 rounded-full bg-primary px-3 text-xs font-bold text-primary-foreground"
                onClick={() => { saveCustom(custom.map((x) => x.id === editing.id ? editing : x)); setEditing(null); }}>Save skill</button>
            </div>
          ) : (
            <button type="button" disabled={!input.trim()}
              onClick={() => { saveCustom([...custom, { id: `skill-${Date.now()}`, name: input.trim().slice(0, 40), prompt: input.trim() }]); setInput(""); }}
              className="min-h-8 rounded-full border border-primary/40 px-3 text-xs font-semibold text-primary disabled:opacity-50">
              Save current message as a skill
            </button>
          )}
          <p className="text-[11px] text-muted-foreground">Type / in the chat box for skills. Custom skills save in this browser.</p>
        </div>
      )}

      {tab === "context" && (
        <div className="mt-2 space-y-1">
          {items.map((i) => (
            <button key={i.id} type="button" onClick={() => setAttached([...attached.filter((a) => a.id !== i.id), i])}
              className="block w-full rounded-xl bg-background px-3 py-2 text-left text-xs">
              <strong>@{i.label}</strong> <span className="text-muted-foreground">· {i.kind} · {i.detail}</span></button>
          ))}
          <p className="text-[11px] text-muted-foreground">Type @ in chat, or tap to attach. Paste a transcript in Improve episode to get chapter mentions with timestamps.</p>
        </div>
      )}

      {tab === "tools" && (
        <div className="mt-2 space-y-2">
          <label className="flex items-center gap-2 text-xs font-semibold">Intensity
            <select aria-label="Intensity" value={intensity} onChange={(e) => setIntensity(e.target.value)}
              className="h-8 rounded-xl border border-input bg-background px-2 text-xs">
              {["Light", "Medium", "Deep"].map((v) => <option key={v}>{v}</option>)}
            </select>
            {balance != null && <span className="font-normal text-muted-foreground">Balance: {balance} credits</span>}
          </label>
          {AI_TOOL_GROUPS.map((group) => (
            <div key={group}>
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{group}</p>
              <div className="mt-1 space-y-1">
                {AI_TOOLS.filter((t) => t.group === group).map((t) => {
                  const blocked = toolAvailability(t, hasProject);
                  return (
                    <button key={t.id} type="button" disabled={!!blocked || busy} title={blocked ?? undefined}
                      onClick={() => void navigate({ to: t.route as never })}
                      className="block w-full rounded-xl bg-background px-3 py-2 text-left text-xs disabled:opacity-50">
                      <strong>{t.name}</strong> — {t.estimateCredits === 0 ? "Free" : `≈ ${t.estimateCredits} credits`}
                      {balance != null && t.estimateCredits > 0 ? ` · balance ${balance}` : ""}
                      <span className="block text-muted-foreground">{blocked ?? `${t.note} · ${intensity} where applicable`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
