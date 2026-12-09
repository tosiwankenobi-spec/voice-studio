import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Loader2, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { presetInput, presetSettings, type PresetSettings } from "@/lib/voice-preset";

export function VoicePresets({ userId, voice, style, disabled, onApply }: PresetSettings & {
  userId: string | undefined;
  disabled: boolean;
  onApply: (settings: PresetSettings) => void;
}) {
  const client = useQueryClient();
  const key = ["voice-presets", userId];
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const presets = useQuery({
    queryKey: key,
    enabled: !!userId,
    queryFn: async () => {
      if (!userId) return [];
      const { data, error } = await supabase.from("voice_presets").select("*").eq("user_id", userId).order("name");
      if (error) throw error;
      return data;
    },
  });
  const current = presets.data?.find((p) => p.id === selected);
  const locked = !userId || disabled || busy;

  async function save(update: boolean) {
    if (locked || (update && !current)) return;
    setBusy(true);
    try {
      const input = presetInput(name, { voice, style });
      const query = update && current
        ? supabase.from("voice_presets").update(input).eq("id", current.id)
        : supabase.from("voice_presets").insert(input);
      const { data, error } = await query.select().single();
      if (error) throw error;
      await client.invalidateQueries({ queryKey: key });
      setSelected(data.id);
      setName(data.name);
      toast.success(update ? "Preset updated" : "Preset saved");
    } catch (error) {
      toast.error(typeof error === "object" && error !== null && "code" in error && error.code === "23505"
        ? "You already have a preset with that name."
        : error instanceof Error ? error.message : "Couldn’t save your preset. Try again.");
    } finally { setBusy(false); }
  }

  async function remove() {
    if (locked || !current) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("voice_presets").delete().eq("id", current.id);
      if (error) throw error;
      await client.invalidateQueries({ queryKey: key });
      setSelected("");
      setName("");
      toast.success("Preset deleted");
    } catch { toast.error("Couldn’t delete your preset. Try again."); }
    finally { setBusy(false); }
  }

  return <section className="studio-panel min-w-0 p-5" aria-label="Voice presets">
    <div className="flex items-center gap-2"><Bookmark className="h-4 w-4 text-primary" /><h2 className="font-display text-xl font-semibold">Voice presets</h2></div>
    {!userId ? <p className="mt-3 text-xs text-muted-foreground">Sign in to save your favourites.</p> : <>
      {presets.isPending && <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading presets…</p>}
      {presets.isError ? <div className="mt-3"><p className="text-xs text-destructive">Couldn’t load your presets.</p><Button variant="ghost" size="sm" onClick={() => presets.refetch()}>Try again</Button></div> : <>
        {!!presets.data?.length && <div className="mt-4 flex gap-2">
          <Select value={current?.id ?? ""} disabled={locked} onValueChange={(id) => {
            const preset = presets.data?.find((p) => p.id === id);
            if (!preset) return;
            setSelected(id); setName(preset.name); onApply(presetSettings(preset));
            toast.success(`${preset.name} applied`);
          }}>
            <SelectTrigger aria-label="Apply voice preset" className="min-w-0 flex-1"><SelectValue placeholder="Apply a preset" /></SelectTrigger>
            <SelectContent>{presets.data.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
          <Button variant="ghost" size="icon" disabled={locked || !current} onClick={remove} aria-label="Delete selected preset" title="Delete selected preset"><Trash2 className="h-4 w-4" /></Button>
        </div>}
        {current && <p className="mt-2 break-words text-xs text-muted-foreground">{current.voice} · {current.style || "Natural"}</p>}
        <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void save(false); }}>
          <Input aria-label="Preset name" placeholder="Preset name" maxLength={60} value={name} disabled={locked} onChange={(e) => setName(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" size="sm" disabled={locked || !name.trim() || presets.isPending}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save new preset
            </Button>
            {current && <Button type="button" variant="outline" size="sm" disabled={locked || !name.trim()} onClick={() => save(true)}>Update preset</Button>}
          </div>
        </form>
      </>}
    </>}
  </section>;
}