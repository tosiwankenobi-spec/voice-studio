import { describe, expect, it } from "vitest";
import { assertDraftRevision, durableScenes, draftSettingsSchema } from "./video-draft";

describe("cross-device video drafts", () => {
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