import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Copy, History, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  charDelta,
  diffWords,
  firstLinePreview,
  MAX_SCRIPTS_TRACKED,
  MAX_VERSIONS_PER_SCRIPT,
  wordCount,
  type ScriptVersion,
} from "@/lib/script-versions";

/**
 * Version history panel for the current saved script in the Voice studio.
 * Restore loads the version into the editor (normal autosave then keeps
 * it); the caller snapshots the current editor text first, so a restore
 * is itself undoable from this list.
 */
export function ScriptHistory({
  signedIn,
  scriptId,
  currentText,
  versions,
  error,
  onRestore,
  onDelete,
}: {
  signedIn: boolean;
  scriptId: string | null;
  currentText: string;
  versions: ScriptVersion[];
  error: string | null;
  onRestore: (version: ScriptVersion) => void;
  onDelete: (version: ScriptVersion) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [deleting, setDeleting] = useState<ScriptVersion | null>(null);

  const open = versions.find((v) => v.id === openId) ?? null;
  const diff = useMemo(
    () => (open && showDiff ? diffWords(open.text, currentText) : null),
    [open, showDiff, currentText],
  );

  return (
    <section className="studio-panel mt-5 p-5" aria-label="Script version history">
      <div className="flex items-center gap-2">
        <History className="h-4 w-4 text-primary" />
        <h2 className="font-display text-lg font-semibold">Version history</h2>
        {signedIn && scriptId && (
          <span className="rounded-full bg-secondary px-2.5 py-1 font-mono text-[10px] text-muted-foreground">
            {versions.length} saved
          </span>
        )}
      </div>

      {!signedIn ? (
        <p className="mt-2 text-sm text-muted-foreground">
          <Link to="/auth" className="font-semibold text-primary hover:underline">
            Sign in
          </Link>{" "}
          and Vocalis keeps earlier drafts of your scripts here, so a big edit or a bad paste is
          never the end of a good draft. Free, no credits.
        </p>
      ) : !scriptId ? (
        <p className="mt-2 text-sm text-muted-foreground">
          History starts after this script's first save. Once it's saved, earlier drafts are kept
          here automatically as you edit — free, no credits.
        </p>
      ) : (
        <>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Earlier drafts snapshot automatically as you edit (material changes, at most every 30
            seconds; big deletions always). Keeps the last {MAX_VERSIONS_PER_SCRIPT} versions per
            script, across your {MAX_SCRIPTS_TRACKED} most recently edited scripts.
          </p>
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
          {versions.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              No earlier versions yet. Make a material edit and the draft you have now will appear
              here.
            </p>
          ) : (
            <ul className="mt-3 divide-y">
              {versions.map((v) => {
                const delta = charDelta(v.text, currentText);
                const isOpen = v.id === openId;
                return (
                  <li key={v.id} className="py-3">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-sm font-medium">
                        {new Date(v.at).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {wordCount(v.text).toLocaleString()} words ·{" "}
                        {v.text.length.toLocaleString()} chars ·{" "}
                        {delta === 0
                          ? "same length as current"
                          : `${delta > 0 ? "+" : ""}${delta.toLocaleString()} chars vs current`}
                        {v.source === "restore" ? " · before a restore" : ""}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm text-muted-foreground">
                      {firstLinePreview(v.text) || "(blank first line)"}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setOpenId(isOpen ? null : v.id);
                          setShowDiff(false);
                        }}
                      >
                        {isOpen ? "Hide" : "View"}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => onRestore(v)}>
                        <RotateCcw className="h-3.5 w-3.5" /> Restore
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(v.text)
                            .then(() => toast.success("Version copied."))
                            .catch(() => toast.error("Couldn't copy."))
                        }
                      >
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(v)}>
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </Button>
                    </div>
                    {isOpen && open && (
                      <div className="mt-3">
                        <div className="mb-2 flex gap-2">
                          <Button
                            size="sm"
                            variant={showDiff ? "ghost" : "secondary"}
                            onClick={() => setShowDiff(false)}
                          >
                            Full text
                          </Button>
                          <Button
                            size="sm"
                            variant={showDiff ? "secondary" : "ghost"}
                            onClick={() => setShowDiff(true)}
                          >
                            Changes vs current
                          </Button>
                        </div>
                        {showDiff ? (
                          diff ? (
                            <p className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-4 text-sm leading-6">
                              {diff.map((seg, i) =>
                                seg.type === "same" ? (
                                  <span key={i}>{seg.text}</span>
                                ) : seg.type === "add" ? (
                                  <mark
                                    key={i}
                                    className="rounded bg-emerald-500/20 px-0.5 text-inherit"
                                  >
                                    {seg.text}
                                  </mark>
                                ) : (
                                  <mark
                                    key={i}
                                    className="rounded bg-destructive/15 px-0.5 text-inherit line-through"
                                  >
                                    {seg.text}
                                  </mark>
                                ),
                              )}
                            </p>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              This script is too long for a word-by-word diff. Version:{" "}
                              {wordCount(open.text).toLocaleString()} words; current:{" "}
                              {wordCount(currentText).toLocaleString()} words.
                            </p>
                          )
                        ) : (
                          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-4 font-sans text-sm leading-6">
                            {open.text}
                          </pre>
                        )}
                        <p className="mt-2 text-[11px] text-muted-foreground">
                          Restore loads this version into the editor; your current text is
                          snapshotted first, so you can undo the restore from this list.
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        title="Delete this version?"
        description="This earlier draft will be removed from version history. Your current script is unaffected."
        confirmLabel="Delete version"
        destructive
        onConfirm={() => {
          if (deleting) onDelete(deleting);
          setDeleting(null);
        }}
      />
    </section>
  );
}
