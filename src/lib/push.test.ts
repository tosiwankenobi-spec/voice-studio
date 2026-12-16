import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bytesToBase64Url,
  pushPayload,
  pushUiState,
  validatePushEvent,
  validatePushSubscription,
  vapidPublicKeyBytes,
} from "./push";
import { encryptPushPayload } from "./push.server";

function fakeSubscription() {
  const ecdh = createECDH("prime256v1");
  const publicKey = ecdh.generateKeys();
  return {
    ecdh,
    input: {
      endpoint: "https://push.example.test/send/abc",
      keys: {
        p256dh: bytesToBase64Url(publicKey),
        auth: bytesToBase64Url(randomBytes(16)),
      },
    },
  };
}

describe("push subscription validation", () => {
  it("accepts a well-formed subscription", () => {
    const { input } = fakeSubscription();
    expect(validatePushSubscription(input)).toEqual(input);
  });

  it("rejects non-HTTPS endpoints and bad keys", () => {
    const { input } = fakeSubscription();
    expect(() =>
      validatePushSubscription({ ...input, endpoint: "http://push.example.test/x" }),
    ).toThrow(/HTTPS/);
    expect(() =>
      validatePushSubscription({ ...input, keys: { p256dh: "AAAA", auth: input.keys.auth } }),
    ).toThrow(/public key/);
    expect(() =>
      validatePushSubscription({ ...input, keys: { p256dh: input.keys.p256dh, auth: "AAAA" } }),
    ).toThrow(/auth secret/);
    expect(() => validatePushSubscription(null)).toThrow();
  });

  it("validates VAPID public key shape", () => {
    const { input } = fakeSubscription();
    expect(vapidPublicKeyBytes(input.keys.p256dh)).toHaveLength(65);
    expect(() => vapidPublicKeyBytes("AAAA")).toThrow();
  });
});

describe("push payloads and events", () => {
  it("uses fixed copy and allowlisted routes only", () => {
    expect(pushPayload("export", "/video").url).toBe("/video");
    expect(pushPayload("export", "https://evil.example").url).toBe("/");
    expect(pushPayload("generation", "/dialogue").title).toContain("generation");
    expect(validatePushEvent({ kind: "export", url: "/ad" })).toEqual({
      kind: "export",
      url: "/ad",
    });
    expect(validatePushEvent({ kind: "export", url: "//evil.example" }).url).toBe("/");
    expect(() => validatePushEvent({ kind: "spam" })).toThrow();
  });
});

describe("push UI state", () => {
  const base = {
    supported: true,
    isIos: false,
    standalone: true,
    signedIn: true,
    configured: true,
    permission: "default" as const,
    subscribed: false,
  };
  it("covers install-first, denied, enabled, and disabled", () => {
    expect(pushUiState({ ...base, isIos: true, standalone: false })).toBe("ios-install-first");
    expect(pushUiState({ ...base, permission: "denied" })).toBe("denied");
    expect(pushUiState({ ...base, permission: "granted", subscribed: true })).toBe("enabled");
    expect(pushUiState(base)).toBe("disabled");
    expect(pushUiState({ ...base, configured: false })).toBe("not-configured");
    expect(pushUiState({ ...base, signedIn: false })).toBe("signed-out");
    expect(pushUiState({ ...base, supported: false })).toBe("unsupported");
  });
});

describe("aes128gcm payload encryption", () => {
  it("round-trips through RFC 8291 decryption", () => {
    const { ecdh, input } = fakeSubscription();
    const payload = pushPayload("test", "/");
    const body = encryptPushPayload(input, payload);
    const salt = body.subarray(0, 16);
    const recordSize = body.readUInt32BE(16);
    const keyLength = body[20]!;
    const asPublic = body.subarray(21, 21 + keyLength);
    const ciphertext = body.subarray(21 + keyLength);
    expect(recordSize).toBe(4096);
    expect(keyLength).toBe(65);
    const uaPublic = Buffer.from(
      input.keys.p256dh.replace(/-/g, "+").replace(/_/g, "/"),
      "base64",
    );
    const authSecret = Buffer.from(input.keys.auth.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    const shared = ecdh.computeSecret(asPublic);
    const ikm = Buffer.from(
      hkdfSync(
        "sha256",
        shared,
        authSecret,
        Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]),
        32,
      ),
    );
    const cek = Buffer.from(
      hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
    );
    const nonce = Buffer.from(
      hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
    );
    const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
    const plaintext = Buffer.concat([
      decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
      decipher.final(),
    ]);
    expect(plaintext[plaintext.length - 1]).toBe(0x02);
    expect(JSON.parse(plaintext.subarray(0, -1).toString())).toEqual(payload);
  });
});

describe("service worker push handlers", () => {
  const sw = readFileSync("public/sw.js", "utf8");
  it("handles push and click, same-origin routes only", () => {
    expect(sw).toContain('addEventListener("push"');
    expect(sw).toContain('addEventListener("notificationclick"');
    expect(sw).toContain("showNotification");
    expect(sw).toContain('!payload.url.startsWith("//")');
    expect(sw).toContain("openWindow(url)");
  });
  it("still never caches private routes", () => {
    for (const path of ["/api/", "/auth", "/checkout", "/library", "/review/"])
      expect(sw).toContain(`"${path}"`);
    expect(sw).toContain('request.method !== "GET"');
  });
});
