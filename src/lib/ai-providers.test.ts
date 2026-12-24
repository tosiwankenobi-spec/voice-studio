import { afterEach, describe, expect, it, vi } from "vitest";
import { callClaude } from "./claude.server";
import { synthesizeGeminiDirect, translateWithGemini, pcmToWav, generateGeminiImage, GEMINI_IMAGE_MODEL, geminiRetryDelayMs, isGeminiQuotaExhausted } from "./gemini.server";
import { isProviderFailure } from "./provider-error";

function sse(text: string): Response {
  const body =
    `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text } })}\n` +
    `data: ${JSON.stringify({ type: "message_stop" })}\n`;
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Phase 1 direct providers", () => {
  it("Claude goes direct to Anthropic when ANTHROPIC_API_KEY is present", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-anthropic");
    vi.stubEnv("LOVABLE_API_KEY", "test-lovable");
    const fetchMock = vi.fn(async () => sse("Hello from Claude"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(callClaude({ system: "s", user: "u" })).resolves.toBe("Hello from Claude");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("test-anthropic");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(headers["Authorization"]).toBeUndefined();
    expect(JSON.parse(String(init.body)).model).toBe("claude-sonnet-5");
  });

  it("Claude falls back to the Lovable gateway when no Anthropic key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("LOVABLE_API_KEY", "test-lovable");
    const fetchMock = vi.fn(async () => sse("Gateway reply"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(callClaude({ system: "s", user: "u" })).resolves.toBe("Gateway reply");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ai.gateway.lovable.dev/v1/messages");
    expect(JSON.parse(String(init.body)).model).toBe("anthropic/claude-sonnet-5");
  });

  it("Anthropic 402 names Anthropic and is refundable", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-anthropic");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ error: { message: "low" } }), { status: 402 }),
      ),
    );
    const err = await callClaude({ system: "s", user: "u" }).catch((e) => e);
    expect(isProviderFailure(err)).toBe(true);
    expect(err.message).toContain("Anthropic Claude");
    expect(err.message).toContain("weren't charged");
  });

  it("Gemini TTS direct: native endpoint, voice config, base64 WAV out", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    const wav = pcmToWav(new Uint8Array([0, 0, 10, 0]));
    const b64 = Buffer.from(wav).toString("base64");
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ inlineData: { data: b64, mimeType: "audio/wav" } }] } },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await synthesizeGeminiDirect("Hello", "Kore");
    expect(out.mime).toBe("audio/wav");
    expect(out.audio.length).toBe(wav.length);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(
      "generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent",
    );
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-gemini");
    const body = JSON.parse(String(init.body));
    expect(body.generationConfig.responseModalities).toEqual(["AUDIO"]);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(
      "Kore",
    );
  });

  it("Gemini TTS wraps raw PCM in WAV", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    const pcm = new Uint8Array([1, 0, 2, 0]);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        inlineData: {
                          data: Buffer.from(pcm).toString("base64"),
                          mimeType: "audio/L16;rate=24000",
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const out = await synthesizeGeminiDirect("Hi", "Puck");
    expect(String.fromCharCode(...out.audio.subarray(0, 4))).toBe("RIFF");
    expect(out.audio.length).toBe(44 + pcm.length);
  });

  it("Gemini 429 names Gemini and is refundable", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("slow down", { status: 429 })),
    );
    const err = await synthesizeGeminiDirect("Hi", "Kore").catch((e) => e);
    expect(isProviderFailure(err)).toBe(true);
    expect(err.message).toContain("Google Gemini");
  });

  it("translation goes to Gemini OpenAI-compatible endpoint when key present", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '["Bonjour"]' } }] }), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(translateWithGemini("sys", '["Hello"]')).resolves.toBe('["Bonjour"]');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(JSON.parse(String(init.body)).model).toBe("gemini-3.8-flash");
  });
});

describe("Gemini direct image generation", () => {
  it("calls Nano Banana with Jeff's key alias and returns base64 image", async () => {
    vi.stubEnv("Gemini_api_key", "test-gemini");
    const fetchMock = vi.fn(async () =>
      Response.json({
        candidates: [{ content: { parts: [{ inlineData: { data: "aGVsbG8=", mimeType: "image/png" } }] } }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(generateGeminiImage("a lighthouse")).resolves.toEqual({ b64: "aGVsbG8=", mime: "image/png" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/models/${GEMINI_IMAGE_MODEL}:generateContent`);
    expect((init.headers as Record<string,string>)["x-goog-api-key"]).toBe("test-gemini");
    expect(JSON.parse(String(init.body)).generationConfig.responseModalities).toEqual(["IMAGE"]);
  });
  it("provider 402 is refundable and names Gemini + not charged", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({error:{message:"quota"}}), {status:402})));
    const err = await generateGeminiImage("x").catch((e)=>e);
    expect(isProviderFailure(err)).toBe(true);
    expect(err.message).toContain("Google Gemini");
    expect(err.message).toContain("weren't charged");
  });
  it("no image in response is a refundable provider failure", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({candidates:[{content:{parts:[{text:"sorry"}]}}]})));
    const err = await generateGeminiImage("x").catch((e)=>e);
    expect(isProviderFailure(err)).toBe(true);
    expect(err.message).toContain("weren't charged");
  });
  it("model id is the documented Nano Banana 2.1 id", () => {
    expect(GEMINI_IMAGE_MODEL).toBe("gemini-nano-banana-2.1");
  });
  it("transient 429 retries with backoff, then succeeds", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls < 3)
        return new Response(
          JSON.stringify({ error: { message: "Rate limit exceeded. Please retry in 0.5s.", status: "RESOURCE_EXHAUSTED" } }),
          { status: 429 },
        );
      return Response.json({
        candidates: [{ content: { parts: [{ inlineData: { data: "aGVsbG8=", mimeType: "image/png" } }] } }],
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const waits: number[] = [];
    const out = await generateGeminiImage("x", { sleepMs: async (ms) => { waits.push(ms); } });
    expect(out.b64).toBe("aGVsbG8=");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // Backoff floor wins over Google's shorter hint, and grows.
    expect(waits).toEqual([1000, 3000]);
  });
  it("transient 429 that never clears stops after 3 attempts, refundable", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ error: { message: "slow down" } }), { status: 429 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const err = await generateGeminiImage("x", { sleepMs: async () => {} }).catch((e) => e);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(isProviderFailure(err)).toBe(true);
    expect(err.message).toContain("rate-limiting");
    expect(err.message).toContain("weren't charged");
  });
  it("zero-quota free-tier 429 fails at once with a quota message, no retry", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              message:
                "You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-nano-banana-2.1",
              status: "RESOURCE_EXHAUSTED",
            },
          }),
          { status: 429 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const waits: number[] = [];
    const err = await generateGeminiImage("x", { sleepMs: async (ms) => { waits.push(ms); } }).catch((e) => e);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
    expect(isProviderFailure(err)).toBe(true);
    expect(err.message).toContain("quota for images is exhausted");
    expect(err.message).toContain("weren't charged");
    // Short enough for streamImage to surface verbatim instead of generic.
    expect(err.message.length).toBeLessThan(300);
  });
  it("quota vs transient classification and retry-delay parsing", () => {
    expect(isGeminiQuotaExhausted("generate_content_free_tier_requests, limit: 0")).toBe(true);
    expect(isGeminiQuotaExhausted("please check your plan and billing details")).toBe(true);
    expect(isGeminiQuotaExhausted("RESOURCE_EXHAUSTED: rate limit, limit: 100")).toBe(false);
    expect(geminiRetryDelayMs("", "7")).toBe(7000);
    expect(geminiRetryDelayMs('{"retryDelay":"11.9s"}')).toBe(11900);
    expect(geminiRetryDelayMs("Please retry in 2.5s.")).toBe(2500);
    expect(geminiRetryDelayMs("no hint")).toBeNull();
  });
});
