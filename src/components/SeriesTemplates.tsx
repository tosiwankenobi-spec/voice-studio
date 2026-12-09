import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, Loader2, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { seriesInput, seriesSettings, type SeriesSettings } from "@/lib/series-template";
import { presetSettings, type PresetSettings } from "@/lib/voice-preset";

/** Saves intro, outro, captions, voice preset and layout together as one reusable series. */
export function SeriesTemplates({ userId, value, disabled, onChange, onApply }: {
  userId: string;
  value: SeriesSettings;
  disabled: boolean;
  onChange: (patch: Partial<SeriesSettings>) => void;
  onApply: (settings: SeriesSettings, voice: PresetSettings | null) => void;
}) {
  const client = useQueryClient();
  const key = ["series-templates", userId];
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const templates = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from("series_templates").select("*").eq("user_id", userId).order("name");
      if (error) throw error;
      return data;
    },
  });
  const presets = useQuery({
    queryKey: ["voice-presets", userId],
    queryFn: async () => {
      const { data, error } = await supabase.from("voice_presets").select("*").eq("user_id", userId).order("name");
      if (error) throw error;
      return data;
    },
  });
  const current = templates.data?.find((t) => t.id === selected);
  const locked = disabled || busy;

  function apply(id: string) {
    const t = templates.data?.find((x) => x.id === id);
    if (!t) return;
    setSelected(id); setName(t.name);
    const settings = seriesSettings(t);
    const preset = presets.data?.find((p) => p.id === settings.voicePresetId);
    onApply(settings, preset ? presetSettings(preset) : null);
    toast.success(`${t.name} applied`);
  }

  async function save(update: boolean) {
    if (locked || (update && !current)) return;
    setBusy(true);
    try {
      const input = seriesInput(name, value);
      const query = update && current
        ? supabase.from("series_templates").update(input).eq("id", current.id)
        : supabase.from("series_templates").insert(input);
      const { data, error } = await query.select().single();
      if (error) throw error;
      await client.invalidateQueries({ queryKey: key });
      setSelected(data.id); setName(data.name);
      toast.success(update ? "Template updated" : "Template saved");
    } catch (error) {
      toast.error(typeof error === "object" && error !== null && "code" in error && error.code === "23505"
        ? "You already have a template with that name."
        : error instanceof Error ? error.message : "Couldn’t save your template. Try again.");
    } finally { setBusy(false); }
  }

  async function remove() {
    if (locked || !current) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("series_templates").delete().eq("id", current.id);
      if (error) throw error;
      await client.invalidateQueries({ queryKey: key });
      setSelected(""); setName("");
      toast.success("Template deleted");
    } catch { toast.error("Couldn’t delete your template. Try again."); }
    finally { setBusy(false); }
  }

  const field = "h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm";
  return <section className="mt-6 min-w-0 rounded-2xl border bg-card p-5" aria-label="Series templates">
    <div className="flex items-center gap-2"><Layers className="h-4 w-4 shrink-0 text-primary" /><h2 className="font-display text-xl font-semibold">Series templates</h2></div>
    <p className="mt-1 text-xs text-muted-foreground">Save your intro, outro, captions, voice and video size together, then reuse them for every episode.</p>
    {templates.isPending ? <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading templates…</p>
      : templates.isError ? <div className="mt-3"><p className="text-xs text-destructive">Couldn’t load your templates.</p><Button variant="ghost" size="sm" onClick={() => templates.refetch()}>Try again</Button></div>
      : <div className="mt-4 grid gap-3">
        {!!templates.data.length && <select aria-label="Apply a series template" className={field} value={selected} disabled={locked} onChange={(e) => apply(e.target.value)}>
          <option value="" disabled>Apply a template…</option>
          {templates.data.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1 text-xs font-semibold">Intro card
            <Input value={value.introText} maxLength={80} disabled={locked} placeholder="Welcome to Weekly Tips" onChange={(e) => onChange({ introText: e.target.value })} /></label>
          <label className="grid min-w-0 gap-1 text-xs font-semibold">Outro card
            <Input value={value.outroText} maxLength={80} disabled={locked} placeholder="See you next week" onChange={(e) => onChange({ outroText: e.target.value })} /></label>
        </div>
        <label className="grid min-w-0 gap-1 text-xs font-semibold">Voice preset
          <select className={field} value={value.voicePresetId ?? ""} disabled={locked} onChange={(e) => {
            const id = e.target.value || null;
            const preset = presets.data?.find((p) => p.id === id);
            onChange({ voicePresetId: id });
            if (preset) onApply({ ...value, voicePresetId: id }, presetSettings(preset));
          }}>
            <option value="">Keep the voice chosen below</option>
            {presets.data?.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.voice}</option>)}
          </select></label>
        {presets.data?.length === 0 && <p className="text-xs text-muted-foreground">Save a voice preset in Voice Studio to add it here.</p>}
        <p className="text-xs text-muted-foreground">The template also saves the current picture style, video size and caption style.</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
          <Input value={name} maxLength={60} disabled={locked} placeholder="Template name" aria-label="Template name" onChange={(e) => setName(e.target.value)} />
          <Button size="sm" disabled={locked || !name.trim()} onClick={() => save(false)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save new</Button>
          {current && <Button size="sm" variant="outline" disabled={locked} onClick={() => save(true)}>Update</Button>}
          {current && <Button size="sm" variant="ghost" disabled={locked} onClick={remove} aria-label="Delete template"><Trash2 className="h-4 w-4" /></Button>}
        </div>
      </div>}
  </section>;
}
