import { describe, expect, it } from "vitest";
import { assertDraftRevision, durableScenes, draftSettingsSchema, draftFingerprint, draftLink, draftSearch } from "./video-draft";

describe("cross-device video drafts", () => {
  it("keeps the exact draft through sign-in and rejects external destinations", () => {
    const id = "12345678-1234-1234-1234-123456789abc";
    expect(draftSearch({ draft: id })).toEqual({ draft: id });
    expect(draftSearch({ draft: "https://attacker.example" })).toEqual({});
    expect(draftSearch({ draft: "-".repeat(36) })).toEqual({});
  });
  it("links to the exact draft without adding credentials or private media URLs", () => {
    expect(draftLink("https://vocalis.example", "draft-123")).toBe("https://vocalis.example/video?draft=draft-123");
  });
  it("compares refreshed media by durable path and detects changed narration", () => {
    const content = {script:"Hello",look:"Film",voice:"Puck",settings:draftSettingsSchema.parse({}),scenes:[{id:"one",narration:"Hello",imagePrompt:"Bird",motion:"Pan",audio:"signed-old"}]};
    const saved = {...content,scenes:[{...content.scenes[0],id:"one",narration:"Hello",imagePrompt:"Bird",motion:"Pan",audio:"signed-new",busy:"Loading"}]};
    const path = () => "owner/drafts/audio";
    expect(draftFingerprint("Film",content,path)).toBe(draftFingerprint("Film",saved,path));
    expect(draftFingerprint("Film",content,path)).not.toBe(draftFingerprint("Film",{...saved,script:"Changed"},path));
  });
  it("saves finished media as durable references without temporary progress", async () => {
    const result = await durableScenes([{id:"one",narration:"Hello",imagePrompt:"A bird",motion:"Pan",image:"blob:image",imageFinal:true,audio:"data:audio",video:"https://signed/video",seconds:4,jobId:"job",busy:"Voicing…"}], async (url)=>`owner/drafts/${url.split(':')[0]}`);
    expect(result).toEqual([{id:"one",narration:"Hello",imagePrompt:"A bird",motion:"Pan",image:"owner/drafts/blob",imageFinal:true,audio:"owner/drafts/data",video:"owner/drafts/https",seconds:4,jobId:"job"}]);
  });
  it("does not save an unfinished image as ready", async () => {
    const result = await durableScenes([{id:"one",narration:"Hello",imagePrompt:"Bird",motion:"Pan",image:"partial",imageFinal:false}], async ()=>{throw new Error("Should not upload partial images");});
    expect(result[0]?.image).toBeUndefined();
  });
  it("keeps voice, format and caption choices", () => {
    expect(draftSettingsSchema.parse({format:"9:16",captions:"bold",useBrand:false,aiLabel:false,dubLang:"es"})).toEqual({format:"9:16",captions:"bold",useBrand:false,aiLabel:false,dubLang:"es"});
  });
  it("rejects stale writes rather than overwrite newer work", () => {
    expect(()=>assertDraftRevision(false)).toThrow("another device");
    expect(()=>assertDraftRevision(true)).not.toThrow();
  });
});