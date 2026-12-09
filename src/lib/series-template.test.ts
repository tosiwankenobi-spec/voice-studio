import { describe, expect, it } from "vitest";
import { seriesInput, seriesSettings, withSeriesCards } from "./series-template";

const base = { introText: " Hi ", outroText: "Bye", captions: "karaoke" as const, format: "9:16" as const, look: "warm", voicePresetId: null };

describe("series templates", () => {
  it("saves every series part together", () => {
    expect(seriesInput(" Weekly tips ", base)).toEqual({ name: "Weekly tips", intro_text: "Hi", outro_text: "Bye", captions: "karaoke", format: "9:16", look: "warm", voice_preset_id: null });
  });
  it("rejects empty names and long intros", () => {
    expect(() => seriesInput(" ", base)).toThrow("Name your template");
    expect(() => seriesInput("A", { ...base, introText: "x".repeat(81) })).toThrow("intro and outro");
  });
  it("falls back on unknown stored values", () => {
    const s = seriesSettings({ intro_text: "", outro_text: "", captions: "bogus", format: "4:3", look: "", voice_preset_id: null });
    expect([s.captions, s.format]).toEqual(["karaoke", "16:9"]);
  });
  it("template cards override the brand kit but keep it otherwise", () => {
    const kit = { introText: "Brand", outroText: "Brand out", primary: "#000" };
    expect(withSeriesCards(kit, kit, "Ep intro", "")).toEqual({ introText: "Ep intro", outroText: "Brand out", primary: "#000" });
    expect(withSeriesCards(null, kit, "", "")).toBeNull();
    expect(withSeriesCards(null, { ...kit, introText: "" }, "Ep", "")?.introText).toBe("Ep");
  });
});
