import { useCallback, useEffect, useRef, useState } from "react";
import {
  EMPTY_VOICE_FAVS,
  recordRecent,
  toggleFavourite,
  type VoiceFavsState,
  type VoiceRef,
} from "@/lib/voice-favs";
import {
  loadLocalVoiceFavs,
  loadVoiceFavs,
  saveLocalVoiceFavs,
  saveVoiceFavs,
} from "@/lib/voice-favs-store";

/**
 * Favourites + recents for the voice pickers. Signed in they persist to
 * the account marker row; signed out to localStorage. Writes are
 * fire-and-forget with catch — a failed save never blocks generation.
 */
export function useVoiceFavs(userId: string | undefined) {
  const [state, setState] = useState<VoiceFavsState>(EMPTY_VOICE_FAVS);
  const rowId = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!userId) {
      loadedFor.current = null;
      rowId.current = null;
      setState(loadLocalVoiceFavs());
      return;
    }
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    loadVoiceFavs(userId)
      .then(({ state: loaded, rowId: id }) => {
        if (cancelled) return;
        rowId.current = id;
        setState(loaded);
      })
      .catch(() => {
        /* keep local/empty state; next write creates the row */
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persist = useCallback(
    (next: VoiceFavsState) => {
      setState(next);
      if (!userId) {
        saveLocalVoiceFavs(next);
        return;
      }
      saveVoiceFavs(userId, next, rowId.current)
        .then((id) => {
          rowId.current = id;
        })
        .catch(() => {
          /* fire-and-forget: favourites are a convenience, never a gate */
        });
    },
    [userId],
  );

  const toggle = useCallback(
    (ref: VoiceRef) => persist(toggleFavourite(stateRef.current, ref)),
    [persist],
  );

  /** Record a successful generation. Safe to call and forget. */
  const noteUsed = useCallback(
    (ref: VoiceRef) => {
      try {
        persist(recordRecent(stateRef.current, ref));
      } catch {
        /* never break generation */
      }
    },
    [persist],
  );

  return { favourites: state.favourites, recents: state.recents, toggle, noteUsed };
}
