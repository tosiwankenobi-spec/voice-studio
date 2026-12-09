import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ single: vi.fn(), signed: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: () => ({ select: () => ({ eq: () => ({ single: mocks.single }) }) }),
  storage: { from: () => ({ createSignedUrl: mocks.signed }) },
} }));
import { openDraft, verifyDraft } from "./video-drafts";
import { draftSettingsSchema } from "./video-draft";
const content = {script:"Hello",look:"Film",voice:"Puck",settings:draftSettingsSchema.parse({}),scenes:[{id:"scene",narration:"Hello",imagePrompt:"Bird",motion:"Pan",audio:"owner/drafts/audio"}]};
describe("fresh saved draft verification", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.single.mockResolvedValue({data:{...content,id:"draft",title:"Film",revision:2,updated_at:"2026-12-09T12:00:00Z"},error:null});
    mocks.signed.mockResolvedValue({data:{signedUrl:"https://files.example/audio"},error:null});
  });
  it("reads media bytes without reusing cached downloads", async () => {
    const fetcher=vi.spyOn(globalThis,"fetch").mockResolvedValue(new Response("wave"));
    const opened=await openDraft("owner","draft");
    expect(await verifyDraft("owner",{id:"draft",revision:2},"Film",opened.content)).toMatchObject({revision:2,files:1,scenes:1});
    expect(fetcher).toHaveBeenCalledWith("https://files.example/audio",{cache:"no-store"});
  });
  it("does not call a newer version a successful verification", async () => {
    await expect(verifyDraft("owner",{id:"draft",revision:1},"Film",content)).rejects.toThrow("differs");
  });
  it("reports the scene and missing file instead of a false success", async () => {
    mocks.signed.mockResolvedValue({data:null,error:{message:"not found"}});
    await expect(openDraft("owner","draft")).rejects.toThrow("Scene 1 has an unavailable audio file");
  });
  it("rejects paths outside the signed-in owner's folder", async () => {
    await expect(openDraft("another-owner","draft")).rejects.toThrow("unavailable scene file");
  });
});