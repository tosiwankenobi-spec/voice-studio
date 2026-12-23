import { useRef, useState } from "react";
import { privateSeoHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Circle, Loader2, Mic, Square, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SiteHeader } from "@/components/SiteHeader";
import { VoicePreview } from "@/components/VoicePreview";
import { VoiceConsent, type ConsentRecording } from "@/components/VoiceConsent";
import { useMicRecorder } from "@/hooks/useMicRecorder";
import { createVoice, listVoices, renameVoice } from "@/lib/voices";
import { deleteMyVoice } from "@/lib/media.functions";
import { ConfirmDialog } from "@/components/ConfirmDialog";

export const Route = createFileRoute("/_authenticated/voices")({
  head: () =>
    privateSeoHead("My Voices — Vocalis by Verolane", "Your private Vocalis by Verolane voices."),
  component: Voices,
});

function Voices() {
  const qc = useQueryClient();
  const remove = useServerFn(deleteMyVoice);
  const { data, isLoading, error } = useQuery({ queryKey: ["voices"], queryFn: listVoices });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState<ConsentRecording | null>(null);
  const [consentKey, setConsentKey] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function add(file: File) {
    if (!consent) {
      toast.error("Record the consent sentence first.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast.error("Recordings must be under 25 MB.");
      return;
    }
    setBusy(true);
    try {
      await createVoice(file, name || "My voice", consent);
      setName("");
      setConsent(null);
      setConsentKey((k) => k + 1);
      toast.success("Voice saved");
      qc.invalidateQueries({ queryKey: ["voices"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't copy that voice");
    } finally {
      setBusy(false);
    }
  }
  const mic = useMicRecorder((f) => void add(f));

  async function rename(id: string, value: string, old: string) {
    if (value.trim() === old) return;
    try {
      await renameVoice(id, value);
      qc.invalidateQueries({ queryKey: ["voices"] });
      toast.success("Renamed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Rename failed");
    }
  }
  async function del(id: string) {
    setDeleting(true);
    try {
      await remove({ data: { id } });
      setPendingDelete(null);
      qc.invalidateQueries({ queryKey: ["voices"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-h-screen bg-background bg-glow font-sans">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-16">
        <h1 className="font-display text-4xl font-bold">
          My <span className="text-primary">voices</span>
        </h1>
        <p className="mt-2 text-muted-foreground">
          Copy your voice from a recording, give it a name, and use it across Vocalis. Creator
          includes 1 active voice clone at 50 credits to create — delete your existing clone first
          if you want to replace it (deleting frees the slot; creation credits aren't refunded).
        </p>

        <section className="mt-6 rounded-2xl border bg-card p-5">
          <h2 className="font-display text-lg font-bold">Add a voice</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Best results: 30 seconds to 2 minutes of one person speaking clearly, no music.
            Creating a clone costs 50 credits. Only your own voice, or a speaker who has given
            documented permission — no impersonating real people or public figures.
          </p>
          {data && data.length >= 1 && (
            <p className="mt-2 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
              You already have a voice clone. Creator includes 1 active clone, so delete the
              existing one below before creating a replacement.
            </p>
          )}
          <VoiceConsent key={consentKey} onChange={setConsent} disabled={busy} />
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name, e.g. My podcast voice"
              maxLength={80}
            />
            <input
              ref={input}
              type="file"
              accept="audio/*,video/*"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && add(e.target.files[0])}
            />
            <Button
              variant="outline"
              disabled={busy || mic.recording || !consent}
              onClick={() => input.current?.click()}
            >
              <Upload className="h-4 w-4" />
              Upload
            </Button>
            {mic.recording ? (
              <Button variant="destructive" onClick={mic.stop}>
                <Square className="h-4 w-4" />
                Stop · {mic.clock}
              </Button>
            ) : (
              <Button variant="outline" disabled={busy || !consent} onClick={mic.start}>
                <Circle className="h-4 w-4 fill-destructive text-destructive" />
                Record
              </Button>
            )}
          </div>
          {busy && (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Copying the voice…
            </p>
          )}
        </section>

        {isLoading && <Loader2 className="mt-8 h-6 w-6 animate-spin text-primary" />}
        {error && <p className="mt-8 text-destructive">{(error as Error).message}</p>}
        {data && data.length === 0 && (
          <div className="mt-10 flex flex-col items-center text-muted-foreground">
            <Mic className="h-10 w-10" />
            <p className="mt-2 text-sm">No voices yet — add one above.</p>
          </div>
        )}
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {data?.map((v) => (
            <div key={v.id} className="rounded-2xl border bg-card p-5">
              <div className="flex items-center gap-2">
                <Input
                  defaultValue={v.name}
                  aria-label="Voice name"
                  className="font-semibold"
                  maxLength={80}
                  onBlur={(e) => rename(v.id, e.target.value, v.name)}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                />
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Delete ${v.name}`}
                  onClick={() => setPendingDelete({ id: v.id, name: v.name })}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Added {new Date(v.created_at).toLocaleDateString()}
                {v.consented_at ? " · spoken consent on file" : ""}
              </p>
              <div className="mt-3">
                <VoicePreview voice={v} />
              </div>
            </div>
          ))}
        </div>
      </main>
      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
        title={`Delete "${pendingDelete?.name ?? ""}"?`}
        description="This deletes the provider copy too and frees your clone slot. Creation credits aren't refunded, and this can't be undone."
        confirmLabel="Delete voice"
        destructive
        busy={deleting}
        onConfirm={() => {
          if (pendingDelete) void del(pendingDelete.id);
        }}
      />
    </div>
  );
}
