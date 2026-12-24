import { describe, expect, it } from "vitest";
import {
  sentences,
  MAX_TAKES,
  assertTakeCapacity,
  PAUSES,
  deliverySettings,
  deliverySpeed,
  elevenText,
  deliveryPrompt,
  elevenVoiceSettings,
  joinTakeSamples,
  LINE_WINDOW_SIZE,
  lineWindow,
} from "./take-delivery";
describe("line takes", () => {
  it("splits sentences and explicit lines in order", () =>
    expect(sentences("Hello world. Welcome back!\nOne more line.")).toEqual([
      "Hello world.",
      "Welcome back!",
      "One more line.",
    ]));
  it("allows three takes but rejects a fourth", () => {
    expect(MAX_TAKES).toBe(3);
    expect(() => assertTakeCapacity(2)).not.toThrow();
    expect(() => assertTakeCapacity(3)).toThrow("3 takes");
  });
  it("only accepts the four requested pauses", () => {
    expect(PAUSES).toEqual([0, 0.25, 0.5, 1]);
    for (const pause of PAUSES) expect(deliverySettings({ pause }).pause).toBe(pause);
    expect(() => deliverySettings({ pause: 0.75 })).toThrow("pause");
  });
  it("maps all three pace controls to provider speed", () => {
    expect(deliverySpeed(deliverySettings({ pace: "slower" }))).toBe(0.85);
    expect(deliverySpeed(deliverySettings({ pace: "normal" }))).toBe(1);
    expect(deliverySpeed(deliverySettings({ pace: "faster" }))).toBe(1.15);
  });
  it("expresses pace and stressed word for stock speech", () =>
    expect(
      deliveryPrompt(deliverySettings({ pace: "slower", emphasis: "hello", pause: 0.5 })),
    ).toContain('slowly, stressing the word "hello"'));
  it("validates emotion and expresses it for stock and cloned voices", () => {
    expect(deliverySettings({}).emotion).toBe("natural");
    expect(() => deliverySettings({ emotion: "furious" as never })).toThrow("emotion");
    expect(deliverySettings({ emotion: "angry" }).emotion).toBe("angry");
    expect(deliveryPrompt(deliverySettings({ emotion: "excited" }))).toContain("bright excitement");
    expect(elevenVoiceSettings(deliverySettings({ emotion: "excited" })).style).toBeGreaterThan(
      elevenVoiceSettings(deliverySettings({ emotion: "calm" })).style,
    );
  });
  it("adds ElevenLabs break tags and stress without allowing arbitrary SSML", () => {
    expect(elevenText("Hello friend.", deliverySettings({ emphasis: "friend", pause: 0.5 }))).toBe(
      'Hello FRIEND.<break time="0.5s"/>',
    );
    expect(elevenText('<break time="20s"/>', deliverySettings())).toContain("&lt;break");
  });
  it("joins selected audio in order with exact silent pauses", () => {
    const audio = joinTakeSamples(
      [
        { channels: [Float32Array.from([1, 2])], pause: 0.25 },
        { channels: [Float32Array.from([3])], pause: 0.5 },
      ],
      4,
    );
    expect([...(audio[0] ?? [])]).toEqual([1, 2, 0, 3, 0, 0]);
  });
  it("windows a 49k-char script to a bounded number of rendered lines", () => {
    // Synthetic stress script: ~49,000 chars of short sentences, the size
    // that made the voice editor take ~3s per keystroke when every line
    // card (4 selects each) was in the DOM.
    const script = Array.from(
      { length: 1400 },
      (_, i) => `Line ${i + 1} says something worth narrating today.`,
    ).join(" ");
    expect(script.length).toBeGreaterThan(49000);
    const lines = sentences(script);
    expect(lines.length).toBe(1400);
    // First page, a middle page, and an out-of-range request all render
    // at most LINE_WINDOW_SIZE cards — keystroke cost no longer scales
    // with script length.
    for (const requested of [0, 500, 1375, 99999, -10]) {
      const win = lineWindow(lines.length, requested);
      const rendered = lines.slice(win.start, win.end);
      expect(rendered.length).toBeLessThanOrEqual(LINE_WINDOW_SIZE);
      expect(rendered.length).toBeGreaterThan(0);
    }
    expect(lineWindow(lines.length, 0)).toMatchObject({
      start: 0,
      end: LINE_WINDOW_SIZE,
      hasPrevious: false,
      hasNext: true,
    });
    // Last page holds the remainder and cannot page further.
    const last = lineWindow(lines.length, 99999);
    expect(last.end).toBe(lines.length);
    expect(last.hasNext).toBe(false);
    expect(last.hasPrevious).toBe(true);
    // Short and empty scripts render whole / nothing, no pager.
    expect(lineWindow(3, 0)).toMatchObject({ start: 0, end: 3, hasNext: false });
    expect(lineWindow(0, 50)).toMatchObject({ start: 0, end: 0, hasPrevious: false, hasNext: false });
  });
});
