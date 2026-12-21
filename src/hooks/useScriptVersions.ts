import { useCallback, useEffect, useRef, useState } from "react";
import {
  addVersion,
  deleteVersion,
  emptyScriptVersions,
  versionsFor,
  type ScriptVersion,
  type ScriptVersionsState,
  type VersionSource,
} from "@/lib/script-versions";
import { loadScriptVersions, saveScriptVersions } from "@/lib/script-versions-store";

/**
 * Script version history for the Voice studio. Snapshots are
 * fire-and-forget with catch — a failed snapshot never blocks typing or
 * autosave; the failure surfaces only in the history panel (`error`).
 * Writes are serialized so rapid snapshots can't clobber each other.
 */
export function useScriptVersions(userId: string | undefined) {
  const [state, setState] = useState<ScriptVersionsState>(emptyScriptVersions);
  const [error, setError] = useState<string | null>(null);
  const rowId = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const loadedFor = useRef<string | null>(null);
  const writeChain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    if (!userId) {
      loadedFor.current = null;
      rowId.current = null;
      setState(emptyScriptVersions());
      return;
    }
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    loadScriptVersions(userId)
      .then(({ state: loaded, rowId: id }) => {
        if (cancelled) return;
        rowId.current = id;
        // Keep any snapshots taken before the load landed.
        setState((cur) => (Object.keys(cur.scripts).length ? cur : loaded));
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load version history.");
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persist = useCallback(
    (next: ScriptVersionsState) => {
      setState(next);
      stateRef.current = next;
      if (!userId) return;
      writeChain.current = writeChain.current
        .then(() => saveScriptVersions(userId, next, rowId.current))
        .then((id) => {
          rowId.current = id;
          setError(null);
        })
        .catch(() => {
          setError("Couldn't save a version snapshot. Your script itself is unaffected.");
        });
    },
    [userId],
  );

  /** Snapshot text for a script. Safe to call and forget; dedupes itself. */
  const snapshot = useCallback(
    (scriptId: string | null, text: string, source: VersionSource) => {
      if (!userId || !scriptId) return;
      try {
        const next = addVersion(
          stateRef.current,
          scriptId,
          text,
          new Date().toISOString(),
          source,
          crypto.randomUUID(),
        );
        if (next !== stateRef.current) persist(next);
      } catch {
        /* never block editing on history */
      }
    },
    [persist, userId],
  );

  const remove = useCallback(
    (scriptId: string, versionId: string) => {
      const next = deleteVersion(stateRef.current, scriptId, versionId);
      if (next !== stateRef.current) persist(next);
    },
    [persist],
  );

  const forScript = useCallback(
    (scriptId: string | null): ScriptVersion[] => versionsFor(state, scriptId),
    [state],
  );

  return { versions: state, error, snapshot, remove, forScript };
}
