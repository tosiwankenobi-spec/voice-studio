import { describe, expect, it } from "vitest";
import {
  elevenFailureError,
  gatewayFailureError,
  isProviderFailure,
  isRefundableFailure,
  isRefundableProviderStatus,
  ProviderFailureError,
} from "./provider-error";

describe("provider failure messages", () => {
  it("gateway 402 names the provider, not the user's balance", () => {
    const e = gatewayFailureError(402);
    expect(e).toBeInstanceOf(ProviderFailureError);
    expect(e.message).toContain("AI provider is out of credits");
    expect(e.message).toContain("isn't your Vocalis balance");
    expect(e.message).toContain("weren't charged");
    expect(e.message).toContain("Premium and copied voices still work");
    expect(e.message).not.toContain("Please top up");
  });

  it("gateway 429 and 5xx are refundable provider failures", () => {
    for (const status of [429, 500, 502, 503, 401, 403, 408]) {
      const e = gatewayFailureError(status);
      expect(isProviderFailure(e)).toBe(true);
      expect(e.message).toContain("weren't charged");
    }
    expect(gatewayFailureError(429).message).toContain("rate-limiting");
  });

  it("gateway 400 stays a plain, non-refundable error with detail", () => {
    const e = gatewayFailureError(400, "bad model input");
    expect(isProviderFailure(e)).toBe(false);
    expect(e.message).toContain("400");
    expect(e.message).toContain("bad model input");
  });

  it("elevenlabs 402 names ElevenLabs and points at stock voices", () => {
    const e = elevenFailureError(402);
    expect(e).toBeInstanceOf(ProviderFailureError);
    expect(e.message).toContain("ElevenLabs) is out of credits");
    expect(e.message).toContain("isn't your Vocalis balance");
    expect(e.message).toContain("Stock voices still work");
  });

  it("elevenlabs 401 blames the Vocalis-side connection, not the user", () => {
    const e = elevenFailureError(401, "invalid key");
    expect(isProviderFailure(e)).toBe(true);
    expect(e.message).toContain("not your account");
    expect(e.message).not.toContain("invalid key");
  });

  it("refundable statuses are provider-side only", () => {
    for (const s of [401, 402, 403, 408, 429, 500, 599])
      expect(isRefundableProviderStatus(s)).toBe(true);
    for (const s of [200, 400, 404, 409, 422]) expect(isRefundableProviderStatus(s)).toBe(false);
  });

  it("network TypeErrors refund; ordinary errors do not", () => {
    expect(isRefundableFailure(new TypeError("fetch failed"))).toBe(true);
    expect(isRefundableFailure(gatewayFailureError(402))).toBe(true);
    expect(isRefundableFailure(new Error("Write something first."))).toBe(false);
    expect(isRefundableFailure("nope")).toBe(false);
  });
});
