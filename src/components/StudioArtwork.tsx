import { AudioLines, Clapperboard, Play, ScanFace, Sparkles } from "lucide-react";
import { WaveMark } from "@/components/WaveMark";

export type StudioArt = "voice" | "editor" | "ad" | "dialogue" | "video" | "avatar";

export function StudioArtwork({ variant }: { variant: StudioArt }) {
  return (
    <div className="studio-grid relative h-36 overflow-hidden rounded-2xl border border-foreground/5 bg-surface" aria-hidden="true">
      {variant === "voice" && (
        <div className="flex h-full items-center justify-center gap-5 px-6">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-glow">
            <AudioLines className="h-6 w-6" />
          </span>
          <WaveMark className="h-20 flex-1 justify-center text-primary" bars={16} />
          <span className="rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 font-mono text-[9px] uppercase tracking-wider text-primary">Natural</span>
        </div>
      )}
      {variant === "editor" && (
        <div className="flex h-full flex-col justify-center gap-2.5 px-7">
          <div className="flex items-center justify-between font-mono text-[9px] text-muted-foreground"><span>00:04.20</span><span>TRANSCRIPT TIMELINE</span></div>
          <div className="flex h-7 gap-1">
            <span className="w-[24%] rounded-md bg-accent/35" /><span className="w-[13%] rounded-md bg-accent/70" /><span className="w-[32%] rounded-md bg-accent/25" /><span className="flex-1 rounded-md bg-accent/55" />
          </div>
          <div className="relative flex h-7 gap-1 pl-10">
            <span className="w-[30%] rounded-md bg-creative/55" /><span className="w-[18%] rounded-md bg-creative/25" /><span className="flex-1 rounded-md bg-creative/70" />
            <span className="absolute -bottom-3 -top-4 left-[58%] w-px bg-primary"><span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-primary" /></span>
          </div>
        </div>
      )}
      {variant === "ad" && (
        <div className="flex h-full items-center justify-center gap-8">
          <div className="relative h-28 w-[58px] rounded-xl border-2 border-creative/60 bg-creative/10 p-1.5 shadow-panel">
            <div className="flex h-14 items-center justify-center rounded-md bg-creative/25"><Sparkles className="h-5 w-5 text-creative" /></div>
            <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-foreground/70" /><div className="mx-auto mt-1.5 h-1.5 w-7 rounded-full bg-foreground/25" />
            <div className="absolute inset-x-2 bottom-2 rounded-sm bg-primary px-1 py-1 text-center text-[7px] font-bold text-primary-foreground">SHOP NOW</div>
          </div>
          <div className="space-y-2">
            <span className="block h-2 w-24 rounded-full bg-foreground/15" /><span className="block h-2 w-16 rounded-full bg-foreground/15" />
            <span className="mt-4 inline-flex rounded-full bg-primary/15 px-3 py-1.5 text-[9px] font-semibold uppercase tracking-widest text-primary">9:16 ready</span>
          </div>
        </div>
      )}
      {variant === "dialogue" && (
        <div className="relative flex h-full items-center justify-center gap-5 px-8">
          <div className="text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary font-display text-lg font-bold text-primary-foreground">A</span><WaveMark className="mt-2 h-7 text-primary" bars={7} /></div>
          <div className="flex-1 space-y-2"><div className="h-7 w-4/5 rounded-xl rounded-bl-sm bg-primary/15" /><div className="ml-auto h-7 w-4/5 rounded-xl rounded-br-sm bg-accent/15" /></div>
          <div className="text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-accent font-display text-lg font-bold text-accent-foreground">B</span><WaveMark className="mt-2 h-7 text-accent" bars={7} /></div>
        </div>
      )}
      {variant === "video" && (
        <div className="flex h-full items-center justify-center">
          <div className="relative flex h-24 w-48 items-center justify-center overflow-hidden rounded-xl border border-accent/30 bg-accent/10 shadow-panel">
            <div className="absolute inset-x-0 top-0 flex gap-1 p-1.5">{[1,2,3,4,5,6].map((x) => <span key={x} className="h-1.5 flex-1 rounded-sm bg-accent/30" />)}</div>
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-glow"><Play className="ml-0.5 h-5 w-5 fill-current" /></span>
            <Clapperboard className="absolute bottom-3 right-3 h-4 w-4 text-accent" />
            <div className="absolute inset-x-0 bottom-0 h-1 bg-accent/60" />
          </div>
        </div>
      )}
      {variant === "avatar" && (
        <div className="relative flex h-full items-center justify-center gap-6">
          <div className="relative h-28 w-24 rounded-[45%_45%_42%_42%] border border-creative/40 bg-creative/15">
            <span className="absolute left-5 top-9 h-2 w-2 rounded-full bg-creative" /><span className="absolute right-5 top-9 h-2 w-2 rounded-full bg-creative" />
            <span className="absolute left-1/2 top-[62%] h-4 w-9 -translate-x-1/2 rounded-[50%] border-2 border-primary bg-primary/20" />
            <span className="absolute -right-3 top-3 flex h-7 w-7 items-center justify-center rounded-lg bg-surface-raised text-creative"><ScanFace className="h-4 w-4" /></span>
          </div>
          <div><p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">Phoneme sync</p><WaveMark className="mt-2 h-10 text-creative" bars={9} /><p className="mt-1 text-[10px] text-primary">Mouth shapes on time</p></div>
        </div>
      )}
    </div>
  );
}
