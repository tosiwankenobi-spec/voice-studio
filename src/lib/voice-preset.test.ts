import { describe, expect, it } from "vitest";
import { presetInput, presetSettings } from "./voice-preset";

describe("reusable voice presets", () => {
  it("saves the preferred voice and delivery unchanged", () => {
    expect(presetInput("  Podcast  ", { voice: "Puck", style: "Say warmly" })).toEqual({
      name: "Podcast", voice: "Puck", style: "Say warmly",
    });
  });
  it("applies both settings without importing script text", () => {
    const saved = { voice: "Kore", style: "Whisper", text: "Do not overwrite my script" };
    expect(presetSettings(saved)).toEqual({ voice: "Kore", style: "Whisper" });
  });
  it("preserves the natural delivery's empty style", () => {
    expect(presetSettings({ voice: "Leda", style: "" }).style).toBe("");
  });
  it("rejects names that cannot be saved", () => {
    expect(() => presetInput(" ", { voice: "Kore", style: "" })).toThrow();
    expect(() => presetInput("x".repeat(61), { voice: "Kore", style: "" })).toThrow();
  });
  it("does not save a deleted or unsupported voice", () => {
    expect(() => presetInput("Podcast", { voice: "saved:missing", style: "" })).toThrow();
  });
});