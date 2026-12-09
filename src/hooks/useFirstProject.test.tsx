// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
const auth = vi.hoisted(() => ({ user: { id: "creator-one" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
import { useFirstProject } from "./useFirstProject";
import { firstProjectKey, firstProjectSchema } from "@/lib/first-project";
const seed = firstProjectSchema.parse({ id: "bc2b36f0-2b80-4bd1-bf3f-16945ecff132", kind: "video", script: "My first video." });
afterEach(() => { cleanup(); sessionStorage.clear(); });
it("consumes the setup once so revisiting cannot overwrite current work", async () => {
  sessionStorage.setItem(firstProjectKey(auth.user.id), JSON.stringify(seed));
  const apply = vi.fn();
  const hook = renderHook(() => useFirstProject("video", apply));
  await waitFor(() => expect(hook.result.current.project?.script).toBe("My first video."));
  expect(apply).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem(firstProjectKey(auth.user.id))).toBeNull();
  hook.unmount();
  renderHook(() => useFirstProject("video", apply));
  expect(apply).toHaveBeenCalledTimes(1);
});
it("does not apply setup when opening a linked draft", () => {
  sessionStorage.setItem(firstProjectKey(auth.user.id), JSON.stringify(seed));
  const apply = vi.fn();
  const hook = renderHook(() => useFirstProject("video", apply, false));
  expect(apply).not.toHaveBeenCalled();
  expect(hook.result.current.project).toBeNull();
  expect(sessionStorage.getItem(firstProjectKey(auth.user.id))).not.toBeNull();
});
it("does not read another creator's setup", () => {
  sessionStorage.setItem(firstProjectKey("creator-two"), JSON.stringify(seed));
  const apply = vi.fn();
  const hook = renderHook(() => useFirstProject("video", apply));
  expect(apply).not.toHaveBeenCalled();
  expect(hook.result.current.project).toBeNull();
});