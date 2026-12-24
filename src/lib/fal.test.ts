import { afterEach, describe, expect, it, vi } from "vitest";
import { falEnvKey } from "./env.server";
import {
  checkFalVideo,
  decodeFalVideoId,
  encodeFalVideoId,
  falKey,
  generateFalImage,
  startFalVideo,
  FAL_IMAGE_ENDPOINT,
  FAL_VIDEO_I2V_ENDPOINT,
  FAL_VIDEO_T2V_ENDPOINT,
} from "./fal.server";
import { isProviderFailure, isRefundableFailure } from "./provider-error";

const RESERVATION = "123e4567-e89b-12d3-a456-426614174000";
const noWait = async () => {};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("fal key presence-switch", () => {
  it("accepts FAL_KEY and the FAL_API_KEY alias, canonical first", () => {
    expect(falEnvKey({ FAL_KEY: "a", FAL_API_KEY: "b" })).toBe("a");
    expect(falEnvKey({ FAL_API_KEY: "b" })).toBe("b");
    expect(falEnvKey({ "fal-api-key": "c" })).toBe("c");
    expect(falEnvKey({})).toBeNull();
  });

  it("falKey reads process.env; absent key means no fal", () => {
    vi.stubEnv("FAL_KEY", "");
    vi.stubEnv("FAL_API_KEY", "process-fal");
    expect(falKey()).toBe("process-fal");
    vi.stubEnv("FAL_API_KEY", "");
    expect(falKey()).toBeNull();
  });
});

describe("fal image generation (mocked queue)", () => {
  it("submits Nano Banana, polls, returns base64 from the data URI", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    const calls: [string, RequestInit][] = [];
    let statusCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push([url, init]);
        if (url.endsWith(`/${FAL_IMAGE_ENDPOINT}`)) {
          return json({
            request_id: "req-1",
            status_url: "https://queue.fal.run/fal-ai/nano-banana/requests/req-1/status",
            response_url: "https://queue.fal.run/fal-ai/nano-banana/requests/req-1",
          });
        }
        if (url.endsWith("/status")) {
          statusCalls++;
          return json({ status: statusCalls < 2 ? "IN_PROGRESS" : "COMPLETED" });
        }
        return json({
          images: [{ url: "data:image/png;base64,aGVsbG8=", content_type: "image/png" }],
          description: "",
        });
      }),
    );
    const img = await generateFalImage("a red barn", { sleepMs: noWait });
    expect(img).toEqual({ b64: "aGVsbG8=", mime: "image/png" });
    const [submitUrl, submitInit] = calls[0] as [string, RequestInit];
    expect(submitUrl).toBe(`https://queue.fal.run/${FAL_IMAGE_ENDPOINT}`);
    expect((submitInit.headers as Record<string, string>)["Authorization"]).toBe("Key test-fal");
    const body = JSON.parse(String(submitInit.body));
    expect(body.prompt).toBe("a red barn");
    expect(body.num_images).toBe(1);
    expect(body.sync_mode).toBe(true);
  });

  it("downloads https image URLs and base64-encodes them", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith(`/${FAL_IMAGE_ENDPOINT}`))
          return json({ request_id: "r", status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
        if (url === "https://queue.fal.run/s") return json({ status: "COMPLETED" });
        if (url === "https://queue.fal.run/r")
          return json({ images: [{ url: "https://v3.fal.media/x.png", content_type: "image/png" }] });
        return new Response(new Uint8Array([104, 105]), { status: 200 });
      }),
    );
    const img = await generateFalImage("barn", { sleepMs: noWait });
    expect(img.b64).toBe(Buffer.from("hi").toString("base64"));
  });

  it("COMPLETED with error is a refundable fal failure naming fal.ai", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith(`/${FAL_IMAGE_ENDPOINT}`))
          return json({ request_id: "r", status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
        return json({ status: "COMPLETED", error: "model exploded", error_type: "internal" });
      }),
    );
    const err = await generateFalImage("barn", { sleepMs: noWait }).catch((e) => e);
    expect(isProviderFailure(err)).toBe(true);
    expect(isRefundableFailure(err)).toBe(true);
    expect(err.message).toContain("fal.ai");
    expect(err.message).toContain("weren't charged");
  });

  it("submit 402 (out of prepaid credits) is refundable and names fal.ai", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ detail: "insufficient balance" }, 402)),
    );
    const err = await generateFalImage("barn", { sleepMs: noWait }).catch((e) => e);
    expect(isRefundableFailure(err)).toBe(true);
    expect(err.message).toContain("fal.ai");
    expect(err.message).toContain("isn't your Vocalis balance");
  });

  it("poll timeout is a refundable 408, never a fake success", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith(`/${FAL_IMAGE_ENDPOINT}`))
          return json({ request_id: "r", status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
        return json({ status: "IN_QUEUE" });
      }),
    );
    const err = await generateFalImage("barn", { sleepMs: noWait, maxPolls: 3 }).catch((e) => e);
    expect(isRefundableFailure(err)).toBe(true);
    expect(err.message).toContain("timed out");
  });
});

describe("fal video jobs (mocked queue)", () => {
  it("text-to-video submits MiniMax H3 Max and encodes reservation in the id", async () => {
    vi.stubEnv("FAL_API_KEY", "test-fal");
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push([url, init]);
        return json({ request_id: "vid-9", status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
      }),
    );
    const id = await startFalVideo({ prompt: "waves", seconds: 5, reservationId: RESERVATION });
    expect(decodeFalVideoId(id)).toEqual({ mode: "t2v", requestId: "vid-9", reservationId: RESERVATION });
    const [url, init] = calls[0] as [string, RequestInit];
    expect(url).toBe(`https://queue.fal.run/${FAL_VIDEO_T2V_ENDPOINT}`);
    const body = JSON.parse(String(init.body));
    expect(body.duration).toBe(5);
    expect(body.resolution).toBe("768P");
    expect(body.aspect_ratio).toBe("16:9");
    expect(body.image_url).toBeUndefined();
  });

  it("image-to-video uses the i2v endpoint with the data URI first frame", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push([url, init]);
        return json({ request_id: "vid-10" });
      }),
    );
    const id = await startFalVideo({
      prompt: "animate",
      imageDataUri: "data:image/png;base64,aGk=",
      seconds: 8,
      reservationId: RESERVATION,
    });
    expect(decodeFalVideoId(id)?.mode).toBe("i2v");
    const [url, init] = calls[0] as [string, RequestInit];
    expect(url).toBe(`https://queue.fal.run/${FAL_VIDEO_I2V_ENDPOINT}`);
    expect(JSON.parse(String(init.body)).image_url).toBe("data:image/png;base64,aGk=");
  });

  it("check polls owner/app status URL, downloads MP4 bytes when done", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.endsWith("/status")) return json({ status: "COMPLETED" });
        if (url.includes("/requests/")) return json({ video: { url: "https://v3.fal.media/v.mp4" } });
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      }),
    );
    const id = encodeFalVideoId("t2v", "vid-9", RESERVATION);
    const check = await checkFalVideo(id);
    expect(check.status).toBe("done");
    if (check.status === "done") expect([...check.bytes]).toEqual([1, 2, 3]);
    expect(urls[0]).toBe("https://queue.fal.run/minimax/h3-max/requests/vid-9/status");
  });

  it("working and failed states map honestly", async () => {
    vi.stubEnv("FAL_KEY", "test-fal");
    const id = encodeFalVideoId("i2v", "vid-11", RESERVATION);
    vi.stubGlobal("fetch", vi.fn(async () => json({ status: "IN_PROGRESS" })));
    expect(await checkFalVideo(id)).toEqual({ status: "working", progress: 50 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ status: "COMPLETED", error: "safety filter", error_type: "content" })),
    );
    const failed = await checkFalVideo(id);
    expect(failed.status).toBe("failed");
    if (failed.status === "failed") expect(failed.error).toContain("fal.ai");
  });

  it("gateway job ids never decode as fal jobs", () => {
    expect(decodeFalVideoId("abc123")).toBeNull();
    expect(decodeFalVideoId(`fal--t2v--x--not-a-uuid`)).toBeNull();
  });
});
