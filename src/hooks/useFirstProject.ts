import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { firstProjectKey, readFirstProject, type FirstProject, type FirstProjectKind } from "@/lib/first-project";

/** Account-scoped, session-only setup. No content appears in links. */
export function useFirstProject(kind: FirstProjectKind, apply: (p: FirstProject) => void, enabled = true) {
  const { user } = useAuth();
  const [project, setProject] = useState<FirstProject | null>(null);
  const callback = useRef(apply);
  callback.current = apply;
  const applied = useRef<string | null>(null);
  useEffect(() => {
    if (!user || !enabled) { setProject(null); return; }
    try {
      const seed = readFirstProject(sessionStorage.getItem(firstProjectKey(user.id)), kind);
      if (!seed || seed.id === applied.current) return;
      applied.current = seed.id;
      // Consume once: returning to a studio must never reapply stale settings.
      sessionStorage.removeItem(firstProjectKey(user.id));
      callback.current(seed);
      setProject(seed);
    } catch { /* The studio still works when browser storage is unavailable. */ }
  }, [user?.id, kind, enabled]);
  return { project, dismiss: () => setProject(null) };
}