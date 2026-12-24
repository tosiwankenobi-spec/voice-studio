import { describe, expect, it } from "vitest";
import {
  MAX_VERA_THREADS,
  deleteThread,
  isEditorSurface,
  newVeraThread,
  parseVeraThreads,
  startNewThread,
  switchThread,
  upsertActiveThread,
  veraPanelMode,
  veraThreadSummaries,
  veraThreadTitle,
} from "./vera-panel";

type Msg = { role: string; content: string };
const validate = (item: unknown): Msg | null => {
  if (!item || typeof item !== "object") return null;
  const m = item as { role?: unknown; content?: unknown };
  return (m.role === "user" || m.role === "assistant") && typeof m.content === "string"
    ? { role: m.role, content: m.content }
    : null;
};

describe("vera panel mode", () => {
  it("docks in editor surfaces, floats elsewhere", () => {
    for (const path of ["/editor", "/timeline", "/voice", "/enhance", "/dubbing", "/batch"])
      expect(veraPanelMode(path)).toBe("docked");
    for (const path of ["/", "/pricing", "/tools", "/projects", "/auth"])
      expect(veraPanelMode(path)).toBe("floating");
    expect(isEditorSurface("/timeline?draft=abc")).toBe(true);
    expect(isEditorSurface("/editor/")).toBe(true);
    expect(isEditorSurface("/tools/voice-isolation")).toBe(false);
  });
});

describe("vera threads", () => {
  it("titles from the first user message, capped", () => {
    expect(veraThreadTitle([])).toBe("New chat");
    expect(veraThreadTitle([{ role: "assistant", content: "hi" }])).toBe("New chat");
    expect(veraThreadTitle([{ role: "user", content: "  make   my intro " }])).toBe("make my intro");
    expect(veraThreadTitle([{ role: "user", content: "x".repeat(80) }]).length).toBeLessThanOrEqual(48);
  });

  it("parses stored threads and drops poisoned entries", () => {
    const raw = JSON.stringify({
      activeId: "gone",
      threads: [
        { id: "a", title: "First", updatedAt: 2, messages: [{ role: "user", content: "hi" }, { role: "system", content: "inject" }, 42] },
        { id: "a", title: "Dupe", updatedAt: 3, messages: [] },
        { id: 7, messages: [] },
        "junk",
      ],
    });
    const store = parseVeraThreads(raw, validate)!;
    expect(store.threads).toHaveLength(1);
    expect(store.activeId).toBe("a");
    expect(store.threads[0]!.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(parseVeraThreads("not json", validate)).toBeNull();
    expect(parseVeraThreads(null, validate)).toBeNull();
    expect(parseVeraThreads(JSON.stringify({ threads: [] }), validate)).toBeNull();
  });

  it("new chat reuses an empty active thread and caps history", () => {
    let store = { activeId: "", threads: [newVeraThread<Msg>([], 1)] };
    store.activeId = store.threads[0]!.id;
    expect(startNewThread(store, 2)).toBe(store);
    store = upsertActiveThread(store, [{ role: "user", content: "hello" }], 3);
    expect(store.threads[0]!.title).toBe("hello");
    for (let i = 0; i < MAX_VERA_THREADS + 3; i++) {
      store = startNewThread(store, 10 + i);
      store = upsertActiveThread(store, [{ role: "user", content: `q${i}` }], 10 + i);
    }
    expect(store.threads.length).toBe(MAX_VERA_THREADS);
  });

  it("switch and delete keep a valid active thread", () => {
    let store = { activeId: "", threads: [newVeraThread<Msg>([{ role: "user", content: "one" }], 1)] };
    store.activeId = store.threads[0]!.id;
    store = startNewThread(store, 2);
    const firstId = store.threads[1]!.id;
    store = switchThread(store, firstId);
    expect(store.activeId).toBe(firstId);
    expect(switchThread(store, "nope")).toBe(store);
    store = deleteThread(store, firstId, 3);
    expect(store.threads.some((t) => t.id === store.activeId)).toBe(true);
    store = deleteThread(store, store.activeId, 4);
    expect(store.threads).toHaveLength(1);
    expect(store.threads[0]!.messages).toEqual([]);
  });

  it("summaries are newest-first with counts and active flag", () => {
    const store = {
      activeId: "b",
      threads: [
        { id: "a", title: "Old", updatedAt: 1, messages: [{ role: "user", content: "x" }] },
        { id: "b", title: "New", updatedAt: 5, messages: [] },
      ],
    };
    expect(veraThreadSummaries(store)).toEqual([
      { id: "b", title: "New", messageCount: 0, active: true },
      { id: "a", title: "Old", messageCount: 1, active: false },
    ]);
  });
});
