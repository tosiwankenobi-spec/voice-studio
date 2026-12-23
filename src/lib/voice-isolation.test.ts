import { describe, expect, it, vi } from "vitest";
import {
  creditsFor,
  elevenLabsCharEquivalent,
  ELEVENLABS_CAPPED_KINDS,
  PRICES,
  TRIAL_BLOCKED,
  trialBlock,
} from "./costs";
import {
  ISOLATION_ENDPOINT,
  MAX_ISOLATE_BYTES,
  MAX_ISOLATE_SECONDS,
  isolatedFileName,
  isolatedLabel,
  isolationBlock,
  isolationCredits,
  isolationFormatOk,
  runVoiceIsolation,
} from "./voice-isolation";

describe("AI voice isolation pricing (paid plan step 3)", () => {
  it("pins 20 credits per started minute, minimum 20", () => {
    expect(PRICES.voice_isolation).toMatchObject({
      per: 60,
      credits: 20,
      label: "AI voice isolation",
    });
    expect(isolationCredits(1)).toBe(20);
    expect(isolationCredits(59)).toBe(20);
    expect(isolationCredits(60)).toBe(20);
    expect(isolationCredits(61)).toBe(40);
    expect(isolationCredits(119)).toBe(40);
    expect(isolationCredits(120)).toBe(40);
    expect(isolationCredits(600)).toBe(200);
    expect(isolationCredits(0)).toBe(0);
    // Ledger math (creditsFor) agrees exactly with the estimate.
    expect(creditsFor("voice_isolation", 61)).toBe(40);
    expect(creditsFor("voice_isolation", 30)).toBe(20);
  });

  it("does not count against the premium cap and is not trial-blocked", () => {
    expect(ELEVENLABS_CAPPED_KINDS).not.toContain("voice_isolation");
    expect(elevenLabsCharEquivalent("voice_isolation", 600)).toBe(0);
    expect(TRIAL_BLOCKED).not.toContain("voice_isolation");
    // Trial credits spend: 150 trial credits cover a 2-minute run.
    expect(trialBlock(0, "voice_isolation", 120)).toBeNull();
    // Pack credits spend too: over-trial cost fits with packs.
    expect(trialBlock(140, "voice_isolation", 120, 100)).toBeNull();
    expect(trialBlock(140, "voice_isolation", 120, 0)).toMatch(/needs 40 credits/);
  });
});

describe("isolation caps and format validation (before reserve)", () => {
  const ok = { seconds: 60, bytes: 1_000_000, type: "audio/mpeg" };
  it("accepts in-cap audio", () => {
    expect(isolationBlock(ok)).toBeNull();
    expect(isolationBlock({ ...ok, seconds: MAX_ISOLATE_SECONDS })).toBeNull();
    expect(isolationBlock({ ...ok, bytes: MAX_ISOLATE_BYTES })).toBeNull();
  });
  it("rejects over-cap duration and size", () => {
    expect(isolationBlock({ ...ok, seconds: MAX_ISOLATE_SECONDS + 1 })).toMatch(/10 minutes/);
    expect(isolationBlock({ ...ok, bytes: MAX_ISOLATE_BYTES + 1 })).toMatch(/25 MB/);
    expect(isolationBlock({ ...ok, seconds: 0 })).toMatch(/length/);
    expect(isolationBlock({ ...ok, bytes: 0 })).toMatch(/empty/);
  });
  it("rejects unsupported formats, accepts known audio types/extensions", () => {
    expect(isolationFormatOk("audio/mpeg")).toBe(true);
    expect(isolationFormatOk("audio/wav")).toBe(true);
    expect(isolationFormatOk("audio/webm;codecs=opus")).toBe(true);
    expect(isolationFormatOk("", "take.MP3")).toBe(true);
    expect(isolationFormatOk("video/mp4", "clip.mp4")).toBe(false);
    expect(isolationFormatOk("image/png", "x.png")).toBe(false);
    expect(isolationBlock({ ...ok, type: "text/plain" })).toMatch(/supported audio format/);
  });
  it("labels results as AI", () => {
    expect(isolatedLabel()).toBe("Voice isolated · AI");
    expect(isolatedFileName("My Take!.wav", "mp3")).toBe("my-take-voice-isolated.mp3");
  });
});

describe("runVoiceIsolation orchestration (mocked provider, no spend)", () => {
  const base = {
    apiKey: "test-key",
    file: new Blob(["x"], { type: "audio/mpeg" }),
    fileName: "recording.mp3",
    seconds: 61,
    failure: async (res: Response) => new Error(`ElevenLabs error (${res.status})`),
  };

  it("reserves exact credits first, posts multipart `audio`, returns bytes", async () => {
    const reserve = vi.fn(async () => "res-1");
    const refund = vi.fn(async () => true);
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(ISOLATION_ENDPOINT);
      expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("test-key");
      expect((init.body as FormData).get("audio")).toBeInstanceOf(Blob);
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });
    });
    const out = await runVoiceIsolation({ ...base, reserve, refund, fetchFn: fetchFn as never });
    expect(reserve).toHaveBeenCalledWith(61);
    expect(out.credits).toBe(40);
    expect(out.mime).toBe("audio/mpeg");
    expect([...out.audio]).toEqual([1, 2, 3]);
    expect(refund).not.toHaveBeenCalled();
  });

  it("refunds exactly on provider HTTP failure and says not charged", async () => {
    const reserve = vi.fn(async () => "res-2");
    const refund = vi.fn(async () => true);
    const fetchFn = vi.fn(async () => new Response("nope", { status: 500 }));
    await expect(
      runVoiceIsolation({ ...base, reserve, refund, fetchFn: fetchFn as never }),
    ).rejects.toThrow(/ElevenLabs.*weren't charged/);
    expect(refund).toHaveBeenCalledTimes(1);
    expect(refund).toHaveBeenCalledWith("res-2");
  });

  it("refunds on network failure and on empty provider audio", async () => {
    for (const fetchFn of [
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
      vi.fn(async () => new Response(new Uint8Array([]), { status: 200 })),
    ]) {
      const refund = vi.fn(async () => true);
      await expect(
        runVoiceIsolation({
          ...base,
          reserve: async () => "res-3",
          refund,
          fetchFn: fetchFn as never,
        }),
      ).rejects.toThrow(/weren't charged/);
      expect(refund).toHaveBeenCalledWith("res-3");
    }
  });
});
