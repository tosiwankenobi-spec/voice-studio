import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, FolderOpen, Loader2, Plus, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { openDraft, saveDraft, verifyDraft } from "@/lib/video-drafts";
import { draftLink, type DraftContent } from "@/lib/video-draft";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";

export function VideoDrafts({
  userId,
  content,
  working,
  onOpen,
  initialDraftId,
}: {
  userId: string;
  content: DraftContent;
  working: boolean;
  onOpen: (content: DraftContent) => void;
  initialDraftId?: string | undefined;
}) {
  const client = useQueryClient();
  const key = ["video-drafts", userId];
  const list = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("video_drafts")
        .select("id,title,updated_at,revision,look")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      // Timeline Studio projects share this table with a marker — keep them out.
      return data.filter(
        (d) =>
          d.look !== "__timeline__" &&
          d.look !== "__template__" &&
          d.look !== "__pronunciation__" &&
          d.look !== "__share__" &&
          d.look !== "__apikeys__" &&
          d.look !== "__voicefavs__" &&
          d.look !== "__scriptversions__",
      );
    },
  });
  const [current, setCurrent] = useState<{
    id: string;
    revision: number;
    updated_at: string;
  } | null>(null);
  const [title, setTitle] = useState("Untitled video");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [verification, setVerification] = useState<{
    revision: number;
    updatedAt: string;
    scenes: number;
    files: number;
  } | null>(null);
  const [verifyError, setVerifyError] = useState("");
  const [dialog, setDialog] = useState(false);
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const snapshot = JSON.stringify({ title, content });
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const lastSaved = useRef("");
  const dirty = !!current && snapshot !== lastSaved.current;
  const locked = busy || working || checking;
  const checkedSnapshot = useRef("");
  useEffect(() => {
    if (snapshot !== checkedSnapshot.current) setVerification(null);
  }, [snapshot]);

  async function save(copy = false) {
    if (lock.current || working || checking) return;
    lock.current = true;
    setBusy(true);
    setStatus("Saving draft…");
    try {
      const row = await saveDraft(userId, title, content, copy ? null : current);
      if (!mounted.current) return;
      setCurrent(row);
      lastSaved.current = snapshot;
      setFailed(false);
      setVerification(null);
      setStatus("Saved to your account");
      await client.invalidateQueries({ queryKey: key });
    } catch (error) {
      if (mounted.current) {
        setFailed(true);
        setStatus("Not saved — retry or save a copy");
        toast.error(
          error instanceof Error ? error.message : "Couldn’t save your draft. Try again.",
        );
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (!current || busy || checking || failed || working || snapshot === lastSaved.current) return;
    const timer = setTimeout(() => {
      void save();
    }, 1500);
    return () => clearTimeout(timer);
  }, [snapshot, current, busy, checking, failed, working]);
  useEffect(() => {
    if (!dirty && !(!current && (content.script.trim() || content.scenes.length))) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [snapshot, current, dirty, content.script, content.scenes.length]);

  async function open(id: string, discard = false) {
    if (lock.current || working || checking) return;
    if (!discard && current && snapshot !== lastSaved.current) {
      toast.error("Save your changes before opening another draft.");
      return;
    }
    if (!discard && !current && (content.script.trim() || content.scenes.length)) {
      setPendingOpen(id);
      return;
    }
    const openingSnapshot = latestSnapshot.current;
    lock.current = true;
    setBusy(true);
    setStatus("Opening draft…");
    try {
      const draft = await openDraft(userId, id);
      if (!mounted.current) return;
      if (latestSnapshot.current !== openingSnapshot)
        throw new Error(
          "Your work changed while the draft was opening. Save it before trying again.",
        );
      lastSaved.current = JSON.stringify({ title: draft.title, content: draft.content });
      setTitle(draft.title);
      setCurrent({ id: draft.id, revision: draft.revision, updated_at: draft.updated_at });
      onOpen(draft.content);
      setFailed(false);
      setVerification(null);
      setStatus("Draft opened");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t open your draft.");
      setStatus("Couldn’t open draft");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const initialOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!initialDraftId || initialOpened.current === initialDraftId) return;
    initialOpened.current = initialDraftId;
    void open(initialDraftId);
  }, [initialDraftId]);
  async function check() {
    if (!current || locked || dirty || lock.current) return;
    lock.current = true;
    setChecking(true);
    setDialog(true);
    setVerifyError("");
    setVerification(null);
    setLink(draftLink(window.location.origin, current.id));
    const checked = latestSnapshot.current;
    try {
      const result = await verifyDraft(userId, current, title, content);
      if (latestSnapshot.current !== checked)
        throw new Error("Your draft changed during this check. Save and check again.");
      checkedSnapshot.current = checked;
      setVerification(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Couldn’t verify the draft. Try again.";
      setVerifyError(message);
      toast.error(message);
    } finally {
      lock.current = false;
      setChecking(false);
    }
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Draft link copied — sign in to the same account on your other device.");
    } catch {
      toast.error("Couldn’t copy. Select and copy the draft link below.");
    }
  }
  return (
    <section aria-label="Video drafts" className="mt-6 border-y py-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          <FolderOpen className="h-4 w-4 text-primary" />
          Video drafts
        </h2>
        {list.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
        {list.isError && (
          <Button variant="ghost" size="sm" onClick={() => list.refetch()}>
            Retry loading drafts
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          disabled={locked || list.isFetching}
          aria-label="Refresh draft list"
          title="Refresh draft list"
          onClick={() => list.refetch()}
        >
          <RefreshCw className={`h-4 w-4 ${list.isFetching ? "animate-spin" : ""}`} />
        </Button>
        {!!list.data?.length && (
          <Select
            value={current?.id ?? ""}
            disabled={locked}
            onValueChange={(id) => {
              void open(id);
            }}
          >
            <SelectTrigger aria-label="Open video draft" className="w-full sm:w-64">
              <SelectValue placeholder="Open a saved draft" />
            </SelectTrigger>
            <SelectContent>
              {list.data.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Input
          className="w-full sm:w-56"
          aria-label="Video draft title"
          value={title}
          maxLength={80}
          onChange={(e) => setTitle(e.target.value)}
          disabled={locked}
        />
        <Button
          size="sm"
          disabled={locked || (!content.script.trim() && !content.scenes.length)}
          onClick={() => save()}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save
          draft
        </Button>
        {current && (
          <Button size="sm" variant="outline" disabled={locked} onClick={() => save(true)}>
            <Plus className="h-4 w-4" />
            Save a copy
          </Button>
        )}
        {current && (
          <Button size="sm" variant="outline" disabled={locked || dirty} onClick={check}>
            <CheckCircle2 className="h-4 w-4" />
            Verify saved draft
          </Button>
        )}
        {current && (
          <Button
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => {
              if (
                !dirty ||
                window.confirm("Discard unsaved changes and open the latest saved draft?")
              )
                void open(current.id, true);
            }}
          >
            Open latest version
          </Button>
        )}
      </div>
      <p role="status" className="mt-2 text-xs text-muted-foreground">
        {current && snapshot !== lastSaved.current && !busy && !failed
          ? "Changes waiting to save…"
          : status || "Save a draft to keep editing on your other devices."}
      </p>
      {current && (
        <p className="mt-1 text-xs text-muted-foreground">
          Version {current.revision} · Saved {new Date(current.updated_at).toLocaleString()}
          {verification ? " · Reopen check passed" : ""}
        </p>
      )}
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Saved draft check</DialogTitle>
            <DialogDescription>
              Private to your account. This check does not generate new media or use AI credits.
            </DialogDescription>
          </DialogHeader>
          {checking && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              Reading saved scenes and checking files…
            </p>
          )}
          {verification && (
            <div className="space-y-2">
              <p className="flex items-center gap-2 font-semibold text-accent">
                <CheckCircle2 className="h-4 w-4" />
                Ready to reopen
              </p>
              <p className="text-sm">
                Version {verification.revision} matches this screen. {verification.scenes}{" "}
                {verification.scenes === 1 ? "scene" : "scenes"} and {verification.files} media{" "}
                {verification.files === 1 ? "file" : "files"} checked.
              </p>
              <p className="text-sm text-muted-foreground">
                Open this link on your other device, sign in to the same account, and choose Verify
                saved draft to compare the version.
              </p>
            </div>
          )}
          {verifyError && (
            <p role="alert" className="text-sm text-destructive">
              {verifyError}
            </p>
          )}
          <Input aria-label="Private draft link" value={link} readOnly />
          <div className="flex flex-wrap gap-2">
            <Button disabled={checking} onClick={copyLink}>
              <Copy className="h-4 w-4" />
              Copy draft link
            </Button>
            {verifyError && (
              <Button variant="outline" disabled={checking || dirty} onClick={check}>
                Retry check
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!pendingOpen}
        onOpenChange={(open) => {
          if (!open) setPendingOpen(null);
        }}
        title="Replace your unsaved work?"
        description="Opening this saved draft will replace the unsaved work on screen. Save it first if you want to keep it."
        confirmLabel="Replace and open"
        onConfirm={() => {
          const id = pendingOpen;
          setPendingOpen(null);
          if (id) void open(id, true);
        }}
      />
    </section>
  );
}
