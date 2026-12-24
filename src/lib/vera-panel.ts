/**
 * Vera co-editor panel — pure layout + chat-thread logic.
 *
 * Phase 1 of the Descript-inspired upgrades (inspiration only): in editor
 * surfaces Vera docks as a persistent right-side co-editor instead of a
 * floating bubble, and the single session chat becomes named threads with
 * New chat + history. Threads live in sessionStorage only (same privacy
 * rule as before: no scripts/projects are sent or stored server-side);
 * this module only validates/caps what is read back, so poisoned storage
 * can never resurrect junk messages, plans or routes. Message-level
 * validation (actions/plans) stays in VeraAgent, which owns those types.
 */

/** Surfaces where Vera docks as a co-editor rather than floating. */
export const VERA_EDITOR_SURFACES = [
  "/editor",
  "/timeline",
  "/voice",
  "/dialogue",
  "/video",
  "/batch",
  "/dubbing",
  "/enhance",
  "/voice-changer",
] as const;

export type VeraPanelMode = "docked" | "floating";

export function isEditorSurface(pathname: string): boolean {
  const clean = (pathname || "/").split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";
  return (VERA_EDITOR_SURFACES as readonly string[]).includes(clean);
}

export function veraPanelMode(pathname: string): VeraPanelMode {
  return isEditorSurface(pathname) ? "docked" : "floating";
}

/* ---------- chat threads (session only) ---------- */

export const VERA_THREADS_KEY = "vera-threads-v1";
export const VERA_LEGACY_CHAT_KEY = "vera-chat-v1";
export const VERA_PANEL_OPEN_KEY = "vera-panel-open-v1";
export const MAX_VERA_THREADS = 12;
export const MAX_VERA_MESSAGES_PER_THREAD = 30;
export const VERA_THREAD_TITLE_MAX = 48;

export type VeraThread<M> = {
  id: string;
  title: string;
  updatedAt: number;
  messages: M[];
};

export type VeraThreadStore<M> = {
  activeId: string;
  threads: VeraThread<M>[];
};

/** Title from the first user message, else a neutral label. */
export function veraThreadTitle(messages: readonly { role: string; content: string }[]): string {
  const first = messages.find((m) => m.role === "user" && m.content.trim());
  if (!first) return "New chat";
  const clean = first.content.trim().replace(/\s+/g, " ");
  return clean.length > VERA_THREAD_TITLE_MAX
    ? `${clean.slice(0, VERA_THREAD_TITLE_MAX - 1)}…`
    : clean;
}

let threadSeq = 0;
export function newVeraThread<M>(messages: M[] = [], now = Date.now()): VeraThread<M> {
  threadSeq += 1;
  return {
    id: `vera-thread-${now.toString(36)}-${threadSeq}`,
    title: veraThreadTitle(messages as unknown as { role: string; content: string }[]),
    updatedAt: now,
    messages: messages.slice(-MAX_VERA_MESSAGES_PER_THREAD),
  };
}

/**
 * Parse the stored thread store. `validateMessage` is VeraAgent's existing
 * per-message validator (actions/plans allowlisted there); anything it
 * rejects is dropped. Returns null on junk so the caller can migrate the
 * legacy single chat or start fresh.
 */
export function parseVeraThreads<M>(
  raw: string | null,
  validateMessage: (item: unknown) => M | null,
): VeraThreadStore<M> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const store = parsed as { activeId?: unknown; threads?: unknown };
    if (!Array.isArray(store.threads)) return null;
    const threads: VeraThread<M>[] = [];
    for (const item of store.threads.slice(0, MAX_VERA_THREADS)) {
      if (!item || typeof item !== "object") continue;
      const t = item as { id?: unknown; title?: unknown; updatedAt?: unknown; messages?: unknown };
      if (typeof t.id !== "string" || !t.id || !Array.isArray(t.messages)) continue;
      if (threads.some((x) => x.id === t.id)) continue;
      const messages = t.messages
        .flatMap((m) => {
          const valid = validateMessage(m);
          return valid ? [valid] : [];
        })
        .slice(-MAX_VERA_MESSAGES_PER_THREAD);
      threads.push({
        id: t.id.slice(0, 80),
        title:
          typeof t.title === "string" && t.title.trim()
            ? t.title.slice(0, VERA_THREAD_TITLE_MAX)
            : veraThreadTitle(messages as unknown as { role: string; content: string }[]),
        updatedAt:
          typeof t.updatedAt === "number" && Number.isFinite(t.updatedAt) ? t.updatedAt : 0,
        messages,
      });
    }
    if (!threads.length) return null;
    const activeId =
      typeof store.activeId === "string" && threads.some((t) => t.id === store.activeId)
        ? store.activeId
        : threads[0]!.id;
    return { activeId, threads };
  } catch {
    return null;
  }
}

/** Replace the active thread's messages (title/updatedAt follow), capped. */
export function upsertActiveThread<M extends { role: string; content: string }>(
  store: VeraThreadStore<M>,
  messages: M[],
  now = Date.now(),
): VeraThreadStore<M> {
  const capped = messages.slice(-MAX_VERA_MESSAGES_PER_THREAD);
  const threads = store.threads.map((t) =>
    t.id === store.activeId
      ? { ...t, messages: capped, title: veraThreadTitle(capped), updatedAt: now }
      : t,
  );
  return { activeId: store.activeId, threads: threads.slice(0, MAX_VERA_THREADS) };
}

/**
 * Start a new chat. An untouched empty active thread is reused instead of
 * piling up blanks; the oldest threads fall off past the cap.
 */
export function startNewThread<M>(store: VeraThreadStore<M>, now = Date.now()): VeraThreadStore<M> {
  const active = store.threads.find((t) => t.id === store.activeId);
  if (active && active.messages.length === 0) return store;
  const thread = newVeraThread<M>([], now);
  return {
    activeId: thread.id,
    threads: [thread, ...store.threads].slice(0, MAX_VERA_THREADS),
  };
}

export function switchThread<M>(store: VeraThreadStore<M>, id: string): VeraThreadStore<M> {
  return store.threads.some((t) => t.id === id) ? { ...store, activeId: id } : store;
}

/** Delete a thread; deleting the last one leaves one fresh empty chat. */
export function deleteThread<M>(store: VeraThreadStore<M>, id: string, now = Date.now()): VeraThreadStore<M> {
  const threads = store.threads.filter((t) => t.id !== id);
  if (!threads.length) {
    const thread = newVeraThread<M>([], now);
    return { activeId: thread.id, threads: [thread] };
  }
  return {
    activeId: store.activeId === id ? threads[0]!.id : store.activeId,
    threads,
  };
}

/** History list order: most recently updated first, active flagged. */
export function veraThreadSummaries<M>(
  store: VeraThreadStore<M>,
): { id: string; title: string; messageCount: number; active: boolean }[] {
  return [...store.threads]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((t) => ({
      id: t.id,
      title: t.title,
      messageCount: t.messages.length,
      active: t.id === store.activeId,
    }));
}
