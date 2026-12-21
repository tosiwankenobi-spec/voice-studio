import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Download,
  Loader2,
  Pencil,
  Play,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { supabase } from "@/integrations/supabase/client";
import { generateSpeech, speakWithMyVoice, VOICES } from "@/lib/studio.functions";
import { listVoices } from "@/lib/voices";
import { useAuth } from "@/hooks/useAuth";
import { FREE_PREVIEW_CHARS, FREE_PREVIEWS_PER_DAY } from "@/lib/costs";
import {
  applyPronunciationsDetailed,
  dictionaryAppliedNote,
  exportPronunciationsCsv,
  exportPronunciationsJson,
  MAX_NOTE_CHARS,
  MAX_SAY_AS_CHARS,
  MAX_TERM_CHARS,
  parsePronunciationImport,
  pronunciationDiffParts,
  STARTER_PRONUNCIATIONS,
  type Pronunciation,
  type PronunciationSettings,
} from "@/lib/pronunciation";
import {
  loadPronunciationState,
  savePronunciationSettings,
  withEntryMeta,
  type PronunciationRow,
} from "@/lib/pronunciation-store";

const LOCAL_KEY = "vocalis-pronunciation-local";

type LocalState = { entries: Pronunciation[]; enabled: boolean };

function loadLocal(): LocalState {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalState;
      if (Array.isArray(parsed.entries))
        return { entries: parsed.entries, enabled: parsed.enabled !== false };
    }
  } catch {
    /* local try-out only */
  }
  return { entries: [], enabled: true };
}

function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Pronunciation dictionary: teach Vocalis how names and brand words sound.
 * Signed in, entries save to the account and apply server-side to every
 * speech path (Voice, Multi-voice, Batch, Dubbing, Vera). Signed out, it is
 * a local try-out on this device with a sign-in prompt.
 */
export function PronunciationDictionary({ initialTerm = "" }: { initialTerm?: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [term, setTerm] = useState(initialTerm);
  const [sayAs, setSayAs] = useState("");
  const [note, setNote] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [voice, setVoice] = useState("Kore");
  const [busy, setBusy] = useState<string | null>(null);
  const [audio, setAudio] = useState("");
  const [sentence, setSentence] = useState("Welcome to Verolane, home of Vocalis.");
  const [deleteTarget, setDeleteTarget] = useState<PronunciationRow | Pronunciation | null>(null);
  const [local, setLocal] = useState<LocalState>(() => loadLocal());
  const fileRef = useRef<HTMLInputElement>(null);
  const speak = useServerFn(generateSpeech);
  const mine = useServerFn(speakWithMyVoice);

  useEffect(() => {
    if (initialTerm) setTerm(initialTerm);
  }, [initialTerm]);

  const state = useQuery({
    queryKey: ["pronunciations", user?.id],
    enabled: !!user,
    queryFn: () => loadPronunciationState(user!.id),
  });
  const voices = useQuery({ queryKey: ["voices"], queryFn: listVoices, enabled: !!user });

  const rows: (PronunciationRow | Pronunciation)[] = user
    ? (state.data?.rows ?? [])
    : local.entries;
  const globalEnabled = user ? (state.data?.settings.enabled ?? true) : local.enabled;
  const activeEntries = useMemo(
    () => (globalEnabled ? rows : rows.map((r) => ({ ...r, enabled: false }))),
    [rows, globalEnabled],
  );
  const visible = rows.filter(
    (r) =>
      !search.trim() ||
      r.term.toLowerCase().includes(search.trim().toLowerCase()) ||
      r.say_as.toLowerCase().includes(search.trim().toLowerCase()) ||
      (r.note ?? "").toLowerCase().includes(search.trim().toLowerCase()),
  );
  const starters = STARTER_PRONUNCIATIONS.filter(
    (s) => !rows.some((r) => r.term.toLowerCase() === s.term.toLowerCase()),
  );
  const diff = useMemo(
    () => pronunciationDiffParts(sentence, activeEntries),
    [sentence, activeEntries],
  );
  const applied = useMemo(
    () => applyPronunciationsDetailed(sentence, activeEntries),
    [sentence, activeEntries],
  );

  function persistLocal(next: LocalState) {
    setLocal(next);
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }

  async function persistSettings(next: PronunciationSettings) {
    if (!user || !state.data) return;
    await savePronunciationSettings(user.id, next, state.data.settingsRowId);
    await qc.invalidateQueries({ queryKey: ["pronunciations"] });
  }

  function resetForm() {
    setTerm("");
    setSayAs("");
    setNote("");
    setCaseSensitive(false);
    setEditing(null);
  }

  async function save(entry?: Pronunciation) {
    const value: Pronunciation = entry ?? {
      term: term.trim(),
      say_as: sayAs.trim(),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(caseSensitive ? { caseSensitive: true } : {}),
    };
    if (!value.term || !value.say_as) return;
    if (!user) {
      const exists = local.entries.some(
        (e) => e.term.toLowerCase() === value.term.toLowerCase() && e.term !== editing,
      );
      if (exists) {
        toast.error("That term is already in your dictionary.");
        return;
      }
      const entries = editing
        ? local.entries.map((e) =>
            e.term === editing
              ? { ...value, ...(e.enabled === false ? { enabled: false } : {}) }
              : e,
          )
        : [...local.entries, value];
      persistLocal({ ...local, entries });
      resetForm();
      toast.success("Saved on this device — sign in to use it in every studio");
      return;
    }
    setBusy("save");
    try {
      const row = { term: value.term, say_as: value.say_as };
      const editingRow = editing ? state.data?.rows.find((r) => r.id === editing) : undefined;
      const { error } = editing
        ? await supabase.from("pronunciations").update(row).eq("id", editing)
        : await supabase.from("pronunciations").insert(row);
      if (error)
        throw new Error(
          error.code === "23505" ? "That term is already in your dictionary." : error.message,
        );
      if (state.data) {
        let settings = state.data.settings;
        if (editingRow && editingRow.term.toLowerCase() !== value.term.toLowerCase())
          settings = withEntryMeta(settings, editingRow.term, {});
        settings = withEntryMeta(settings, value.term, {
          note: value.note,
          caseSensitive: value.caseSensitive,
          enabled: editingRow?.enabled,
        });
        await persistSettings(settings);
      }
      await qc.invalidateQueries({ queryKey: ["pronunciations"] });
      resetForm();
      toast.success("Pronunciation saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save pronunciation.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleGlobal(enabled: boolean) {
    if (!user) {
      persistLocal({ ...local, enabled });
      return;
    }
    if (!state.data) return;
    setBusy("global");
    try {
      await persistSettings({ ...state.data.settings, enabled });
      toast.success(enabled ? "Dictionary on" : "Dictionary off — speech uses original spelling");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the switch.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleEntry(row: PronunciationRow | Pronunciation, enabled: boolean) {
    if (!user) {
      persistLocal({
        ...local,
        entries: local.entries.map((e) => (e.term === row.term ? { ...e, enabled } : e)),
      });
      return;
    }
    if (!state.data) return;
    setBusy(row.term);
    try {
      await persistSettings(
        withEntryMeta(state.data.settings, row.term, {
          note: row.note,
          caseSensitive: row.caseSensitive,
          enabled,
        }),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update the entry.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(row: PronunciationRow | Pronunciation) {
    if (!user) {
      persistLocal({ ...local, entries: local.entries.filter((e) => e.term !== row.term) });
      setDeleteTarget(null);
      toast.success("Pronunciation deleted");
      return;
    }
    setBusy(row.term);
    try {
      const { error } = await supabase
        .from("pronunciations")
        .delete()
        .eq("id", (row as PronunciationRow).id);
      if (error) throw error;
      if (state.data) await persistSettings(withEntryMeta(state.data.settings, row.term, {}));
      await qc.invalidateQueries({ queryKey: ["pronunciations"] });
      toast.success("Pronunciation deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete.");
    } finally {
      setBusy(null);
      setDeleteTarget(null);
    }
  }

  /** Free preview (counts toward the daily preview allowance, no credits). */
  async function preview(text: string, key: string) {
    if (!user) {
      toast.error("Sign in to hear a free preview.");
      return;
    }
    const pronounced = applyPronunciationsDetailed(text, activeEntries).text;
    if (pronounced.length > FREE_PREVIEW_CHARS) {
      toast.error(
        `Free previews are limited to ${FREE_PREVIEW_CHARS} spoken characters — this sentence is ${pronounced.length} after the dictionary. Shorten it or generate in the Voice studio.`,
      );
      return;
    }
    setBusy(key);
    setAudio("");
    try {
      const saved = voices.data?.find((v) => `saved:${v.id}` === voice);
      const result = saved
        ? await mine({ data: { text, voiceId: saved.eleven_voice_id, preview: true } })
        : await speak({ data: { text, voice, preview: true } });
      setAudio(`data:${result.mime};base64,${result.audio}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not preview.");
    } finally {
      setBusy(null);
    }
  }

  async function importFile(file: File) {
    try {
      const parsed = parsePronunciationImport(await file.text(), file.name);
      if (!parsed.entries.length) throw new Error("No usable entries in that file.");
      if (!user) {
        const merged = [...local.entries];
        let added = 0;
        for (const entry of parsed.entries) {
          const i = merged.findIndex((e) => e.term.toLowerCase() === entry.term.toLowerCase());
          if (i >= 0) merged[i] = entry;
          else {
            merged.push(entry);
            added += 1;
          }
        }
        persistLocal({ ...local, entries: merged });
        toast.success(
          `Imported ${parsed.entries.length} entries (${added} new)${parsed.skipped ? `, ${parsed.skipped} skipped` : ""}`,
        );
        return;
      }
      setBusy("import");
      let added = 0;
      let updated = 0;
      let settings = state.data?.settings ?? { enabled: true, meta: {} };
      for (const entry of parsed.entries) {
        const existing = state.data?.rows.find(
          (r) => r.term.toLowerCase() === entry.term.toLowerCase(),
        );
        const { error } = existing
          ? await supabase
              .from("pronunciations")
              .update({ term: entry.term, say_as: entry.say_as })
              .eq("id", existing.id)
          : await supabase
              .from("pronunciations")
              .insert({ term: entry.term, say_as: entry.say_as });
        if (error) throw error;
        if (existing) updated += 1;
        else added += 1;
        settings = withEntryMeta(settings, entry.term, {
          note: entry.note,
          caseSensitive: entry.caseSensitive,
          enabled: entry.enabled,
        });
      }
      await persistSettings(settings);
      await qc.invalidateQueries({ queryKey: ["pronunciations"] });
      toast.success(
        `Imported ${parsed.entries.length} entries (${added} new, ${updated} updated)${parsed.skipped ? `, ${parsed.skipped} skipped` : ""}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not import that file.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      {!user && (
        <p className="mb-6 rounded-xl border border-border bg-surface p-4 text-sm text-muted-foreground">
          Try it here on this device.{" "}
          <Link to="/auth" className="font-semibold text-primary underline underline-offset-4">
            Sign in
          </Link>{" "}
          to save your dictionary to your account so every studio — Voice, Multi-voice, Batch,
          Dubbing and Vera — says your names right automatically.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Switch
            checked={globalEnabled}
            disabled={!!busy || (!!user && state.isPending)}
            onCheckedChange={(v) => void toggleGlobal(v)}
            aria-label="Use my dictionary"
          />
          Use my dictionary
        </label>
        <span className="text-xs text-muted-foreground">
          {globalEnabled
            ? "Applies to all speech generation. Scripts and Library text keep the original spelling; credits count the substituted spoken text."
            : "Off — every studio speaks the original spelling until you switch it back on."}
        </span>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="mt-6 flex flex-wrap items-end gap-3"
      >
        <label className="min-w-44 flex-1 text-sm">
          Word or phrase
          <Input
            className="mt-2"
            aria-label="Word or phrase"
            placeholder="Verolane"
            value={term}
            maxLength={MAX_TERM_CHARS}
            onChange={(e) => setTerm(e.target.value)}
            required
          />
        </label>
        <label className="min-w-44 flex-1 text-sm">
          Say it as
          <Input
            className="mt-2"
            aria-label="Say it as"
            placeholder="veh-roh-LANE"
            value={sayAs}
            maxLength={MAX_SAY_AS_CHARS}
            onChange={(e) => setSayAs(e.target.value)}
            required
          />
        </label>
        <label className="min-w-36 flex-1 text-sm">
          Note (optional)
          <Input
            className="mt-2"
            aria-label="Note"
            placeholder="Company name"
            value={note}
            maxLength={MAX_NOTE_CHARS}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <Checkbox
            checked={caseSensitive}
            onCheckedChange={(v) => setCaseSensitive(v === true)}
            aria-label="Case-sensitive"
          />
          Case-sensitive
        </label>
        <Button type="submit" disabled={!!busy}>
          {busy === "save" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : editing ? (
            <Save className="h-4 w-4" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
          {editing ? "Save changes" : "Add"}
        </Button>
        {editing && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Cancel edit"
            onClick={resetForm}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </form>

      {starters.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Starter suggestions:</span>
          {starters.map((s) => (
            <Button
              key={s.term}
              type="button"
              variant="outline"
              size="sm"
              disabled={!!busy}
              onClick={() => void save(s)}
            >
              <Plus className="h-3 w-3" /> {s.term} → {s.say_as}
            </Button>
          ))}
        </div>
      )}

      <section aria-label="Try a sentence" className="mt-8 rounded-xl border border-border p-4">
        <h2 className="font-display text-lg font-semibold">Try a sentence</h2>
        <Textarea
          className="mt-3"
          aria-label="Preview sentence"
          value={sentence}
          maxLength={500}
          onChange={(e) => setSentence(e.target.value)}
        />
        <p className="mt-3 text-sm leading-relaxed" aria-label="Spoken text preview">
          {diff.map((part, i) =>
            part.replaced ? (
              <mark
                key={i}
                className="rounded bg-accent/30 px-0.5 text-foreground"
                title={`${part.term} is spoken as ${part.text}`}
              >
                {part.text}
              </mark>
            ) : (
              <span key={i}>{part.text}</span>
            ),
          )}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!!busy || !sentence.trim()}
            onClick={() => void preview(sentence.trim(), "sentence")}
          >
            {busy === "sentence" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            Hear it — free preview
          </Button>
          <span className="text-xs text-muted-foreground">
            {applied.count
              ? `${dictionaryAppliedNote(applied)} · ${applied.text.length} spoken characters`
              : "No dictionary words in this sentence yet."}{" "}
            Free previews use no credits and count toward {FREE_PREVIEWS_PER_DAY} previews/day (max{" "}
            {FREE_PREVIEW_CHARS} spoken characters).
          </span>
        </div>
        {audio && <audio controls autoPlay src={audio} className="mt-4 w-full" />}
      </section>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <label className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            aria-label="Search dictionary"
            placeholder="Search entries…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <span className="text-sm text-muted-foreground">Test voice</span>
        <Select value={voice} onValueChange={setVoice}>
          <SelectTrigger className="w-52" aria-label="Test voice">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VOICES.map((v) => (
              <SelectItem key={v} value={v}>
                {v}
              </SelectItem>
            ))}
            {voices.data?.map((v) => (
              <SelectItem key={v.id} value={`saved:${v.id}`}>
                {v.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <input
          ref={fileRef}
          type="file"
          accept=".json,.csv,application/json,text/csv"
          className="hidden"
          aria-label="Import dictionary file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importFile(file);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!!busy}
          onClick={() => fileRef.current?.click()}
        >
          {busy === "import" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Upload className="h-4 w-4" />
          )}
          Import
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!rows.length}
          onClick={() =>
            downloadFile(
              "vocalis-pronunciations.json",
              exportPronunciationsJson(rows),
              "application/json",
            )
          }
        >
          <Download className="h-4 w-4" /> JSON
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!rows.length}
          onClick={() =>
            downloadFile("vocalis-pronunciations.csv", exportPronunciationsCsv(rows), "text/csv")
          }
        >
          <Download className="h-4 w-4" /> CSV
        </Button>
      </div>

      {!!user && state.isPending && <Loader2 className="mt-8 animate-spin" />}
      {!!user && state.error && (
        <p className="mt-8 text-destructive">Could not load your dictionary.</p>
      )}
      {rows.length === 0 && !(user && state.isPending) && (
        <p className="py-12 text-center text-muted-foreground">
          Your dictionary is empty. Add a name above, or tap a starter suggestion.
        </p>
      )}
      {rows.length > 0 && visible.length === 0 && (
        <p className="py-12 text-center text-muted-foreground">No entries match “{search}”.</p>
      )}
      <div className="mt-4 divide-y border-y">
        {visible.map((row) => (
          <div key={row.term} className="flex flex-wrap items-center gap-4 py-4">
            <div className={`min-w-0 flex-1 ${row.enabled === false ? "opacity-50" : ""}`}>
              <p className="break-words font-semibold">
                {row.term} <span className="font-normal text-muted-foreground">→ {row.say_as}</span>
              </p>
              <p className="break-words text-sm text-muted-foreground">
                {[
                  row.note,
                  row.caseSensitive ? "case-sensitive" : "",
                  row.enabled === false ? "off" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={row.enabled !== false}
                disabled={!!busy}
                onCheckedChange={(v) => void toggleEntry(row, v)}
                aria-label={`Enable ${row.term}`}
              />
              On
            </label>
            <Button
              variant="outline"
              size="sm"
              disabled={!!busy}
              onClick={() => void preview(`Here is how I say ${row.term}.`, `test-${row.term}`)}
            >
              {busy === `test-${row.term}` ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              Test — free
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Edit ${row.term}`}
              disabled={!!busy}
              onClick={() => {
                setEditing(user ? (row as PronunciationRow).id : row.term);
                setTerm(row.term);
                setSayAs(row.say_as);
                setNote(row.note ?? "");
                setCaseSensitive(row.caseSensitive === true);
              }}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete ${row.term}`}
              disabled={!!busy}
              onClick={() => setDeleteTarget(row)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`Delete “${deleteTarget?.term ?? ""}”?`}
        description="Speech will go back to the original spelling for this term. You can re-add it any time."
        confirmLabel="Delete"
        destructive
        busy={!!busy}
        onConfirm={() => {
          if (deleteTarget) void remove(deleteTarget);
        }}
      />
    </div>
  );
}
