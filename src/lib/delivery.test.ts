import { afterEach, describe, expect, it, vi } from "vitest";
import { deliveryFile, matchesLibrarySearch, shareDelivery } from "./delivery";

afterEach(() => vi.unstubAllGlobals());
describe("finished-work delivery", () => {
  it("keeps MPEG speech as an MP3 even when an old path says WAV", () => {
    const file = deliveryFile(new Blob(["audio"], { type: "audio/mpeg" }), "My voice", "user/old.wav");
    expect(file.name).toBe("My-voice.mp3");
    expect(file.type).toBe("audio/mpeg");
  });
  it("keeps WebM exports as WebM and removes filename punctuation", () => {
    const file = deliveryFile(new Blob(["video"], { type: "video/webm;codecs=vp9" }), "Ad / summer!", "user/video.mp4");
    expect(file.name).toBe("Ad-summer.webm");
    expect(file.type).toBe("video/webm");
  });
  it("uses the stored extension when storage sends generic bytes", () => {
    expect(deliveryFile(new Blob(["image"], { type: "application/octet-stream" }), "", "user/image.png").name).toBe("vocalis-export.png");
  });
  it("finds work using title, script, voice or prompt without case sensitivity", () => {
    expect(matchesLibrarySearch("  KORE ", "Welcome", "Kore")).toBe(true);
    expect(matchesLibrarySearch("candle", "Evening ad", "A new candle collection")).toBe(true);
    expect(matchesLibrarySearch("podcast", "Candle", "Kore")).toBe(false);
  });
  it("shares the actual file, never a private storage link", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { canShare: () => true, share });
    const file = deliveryFile(new Blob(["audio"], { type: "audio/wav" }), "Hello", "user/hello.wav");
    expect(await shareDelivery(file)).toBe("shared");
    expect(share).toHaveBeenCalledWith({ files: [file], title: "Hello.wav" });
  });
  it("treats a cancelled share as cancellation, not failure or download", async () => {
    vi.stubGlobal("navigator", { canShare: () => true, share: vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError")) });
    expect(await shareDelivery(new File(["audio"], "test.wav"))).toBe("cancelled");
  });
});