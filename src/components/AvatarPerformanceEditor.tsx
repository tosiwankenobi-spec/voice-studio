import { Plus, RotateCcw, Smile, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DEFAULT_PERFORMANCE, EXPRESSIONS, GESTURES, normalizePerformance, type AvatarPerformance } from "@/lib/avatar-performance";

type Props = { value: AvatarPerformance; onChange: (value: AvatarPerformance) => void;
  duration: number; time: number; disabled: boolean; photo: boolean };

export function AvatarPerformanceEditor({ value, onChange, duration, time, disabled, photo }: Props) {
  const update = (next: AvatarPerformance) => onChange(normalizePerformance(next));
  return <section aria-labelledby="performance-title" className="space-y-4 border-t pt-5">
    <div className="flex items-center justify-between gap-2">
      <h2 id="performance-title" className="flex items-center gap-2 font-display text-lg font-bold"><Smile className="h-4 w-4 text-primary" />Expressions & movement</h2>
      <Button size="icon" variant="ghost" aria-label="Reset performance" title="Reset performance" disabled={disabled}
        onClick={() => update({ ...DEFAULT_PERFORMANCE, cues: [] })}><RotateCcw className="h-4 w-4" /></Button>
    </div>
    {!photo && <>
      <Select value={value.expression} disabled={disabled} onValueChange={(expression) => {
        const next = EXPRESSIONS.find((e) => e === expression);
        if (next) update({ ...value, expression: next });
      }}>
        <SelectTrigger aria-label="Face expression"><SelectValue /></SelectTrigger>
        <SelectContent>{EXPRESSIONS.map((e) => <SelectItem key={e} value={e} className="capitalize">{e}</SelectItem>)}</SelectContent>
      </Select>
      <label className="block text-sm">Expression strength <output className="float-right text-muted-foreground">{value.intensity}%</output>
        <input type="range" aria-label="Expression strength" min={0} max={100} value={value.intensity} disabled={disabled}
          className="mt-2 w-full accent-primary" onChange={(e) => update({ ...value, intensity: Number(e.target.value) })} />
      </label>
      <div className="flex items-center justify-between gap-3"><label htmlFor="avatar-blink" className="text-sm">Natural blinking</label>
        <Switch id="avatar-blink" aria-label="Natural blinking" checked={value.blinking} disabled={disabled} onCheckedChange={(blinking) => update({ ...value, blinking })} />
      </div>
      {value.blinking && <label className="block text-sm">Blink interval <output className="float-right text-muted-foreground">{value.blinkEvery.toFixed(1)} s</output>
        <input type="range" aria-label="Blink interval" min={2} max={8} step={0.1} value={value.blinkEvery} disabled={disabled}
          className="mt-2 w-full accent-primary" onChange={(e) => update({ ...value, blinkEvery: Number(e.target.value) })} />
      </label>}
    </>}
    <label className="block text-sm">Head movement <output className="float-right text-muted-foreground">{value.movement}%</output>
      <input type="range" aria-label="Head movement" min={0} max={100} value={value.movement} disabled={disabled}
        className="mt-2 w-full accent-primary" onChange={(e) => update({ ...value, movement: Number(e.target.value) })} />
    </label>
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Timed gestures</h3>
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => update({ ...value,
        cues: [...value.cues, { id: crypto.randomUUID(), time: Math.round(time * 10) / 10, gesture: "nod" }] })}>
        <Plus className="h-3.5 w-3.5" />Add gesture
      </Button>
    </div>
    {value.cues.map((cue, i) => <div key={cue.id} className="space-y-1">
      <div className="grid grid-cols-[minmax(0,1fr)_5rem_2.5rem] items-end gap-2">
        <Select value={cue.gesture} disabled={disabled} onValueChange={(g) => {
          const gesture = GESTURES.find((item) => item === g);
          if (gesture) update({ ...value, cues: value.cues.map((c) => c.id === cue.id ? { ...c, gesture } : c) });
        }}><SelectTrigger aria-label={`Gesture ${i + 1}`}><SelectValue /></SelectTrigger>
          <SelectContent>{GESTURES.map((g) => <SelectItem key={g} value={g} className="capitalize">{g}</SelectItem>)}</SelectContent>
        </Select>
        <label className="text-xs text-muted-foreground">Start (s)<Input type="number" min={0} step={0.1} value={cue.time} disabled={disabled}
          aria-label={`Gesture ${i + 1} start`} onChange={(e) => update({ ...value,
            cues: value.cues.map((c) => c.id === cue.id ? { ...c, time: Math.max(0, Number(e.target.value)) } : c) })} /></label>
        <Button size="icon" variant="ghost" disabled={disabled} aria-label={`Remove gesture ${i + 1}`} title="Remove gesture"
          onClick={() => update({ ...value, cues: value.cues.filter((c) => c.id !== cue.id) })}><Trash2 className="h-4 w-4" /></Button>
      </div>
      {duration > 0 && cue.time >= duration && <p className="text-xs text-destructive">This gesture starts after the narration ends.</p>}
    </div>)}
  </section>;
}