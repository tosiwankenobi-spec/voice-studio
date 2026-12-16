/** Pure Web Push helpers shared by client, server functions, and tests. */

export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export type PushPayload = {
  title: string;
  body: string;
  url: string;
  tag: string;
};

export type PushEventKind = "test" | "generation" | "export";

const ALLOWED_URLS = new Set([
  "/",
  "/voice",
  "/dialogue",
  "/video",
  "/ad",
  "/editor",
  "/library",
]);

export function base64UrlToBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value)) throw new Error("Invalid base64url value.");
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** PushManager.subscribe wants the VAPID public key as a BufferSource. */
export function vapidPublicKeyBytes(publicKey: string): Uint8Array {
  const bytes = base64UrlToBytes(publicKey);
  if (bytes.length !== 65 || bytes[0] !== 0x04)
    throw new Error("VAPID public key must be an uncompressed P-256 point.");
  return bytes;
}

export function validatePushSubscription(input: unknown): PushSubscriptionInput {
  if (!input || typeof input !== "object") throw new Error("Invalid push subscription.");
  const { endpoint, keys } = input as { endpoint?: unknown; keys?: unknown };
  if (typeof endpoint !== "string" || endpoint.length > 2048)
    throw new Error("Invalid push endpoint.");
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Invalid push endpoint.");
  }
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Push endpoint must be HTTPS.");
  if (!keys || typeof keys !== "object") throw new Error("Invalid push keys.");
  const { p256dh, auth } = keys as { p256dh?: unknown; auth?: unknown };
  if (typeof p256dh !== "string" || typeof auth !== "string")
    throw new Error("Invalid push keys.");
  const publicKey = base64UrlToBytes(p256dh);
  const authSecret = base64UrlToBytes(auth);
  if (publicKey.length !== 65 || publicKey[0] !== 0x04)
    throw new Error("Invalid push public key.");
  if (authSecret.length < 16 || authSecret.length > 64)
    throw new Error("Invalid push auth secret.");
  return { endpoint, keys: { p256dh, auth } };
}

export function pushPayload(kind: PushEventKind, url = "/"): PushPayload {
  const safeUrl = ALLOWED_URLS.has(url) ? url : "/";
  if (kind === "test")
    return {
      title: "Vocalis notifications are on",
      body: "This is your test notification. Finished work will ping you here.",
      url: safeUrl,
      tag: "vocalis-test",
    };
  if (kind === "export")
    return {
      title: "Your Vocalis export is ready",
      body: "Your finished file is ready in Vocalis.",
      url: safeUrl,
      tag: "vocalis-export",
    };
  return {
    title: "Your Vocalis generation is ready",
    body: "Your finished audio is ready in Vocalis.",
    url: safeUrl,
    tag: "vocalis-generation",
  };
}

export function validatePushEvent(input: unknown): { kind: PushEventKind; url: string } {
  if (!input || typeof input !== "object") throw new Error("Invalid notification event.");
  const { kind, url } = input as { kind?: unknown; url?: unknown };
  if (kind !== "test" && kind !== "generation" && kind !== "export")
    throw new Error("Invalid notification event.");
  return { kind, url: typeof url === "string" && ALLOWED_URLS.has(url) ? url : "/" };
}

export type PushUiState =
  | "unsupported"
  | "ios-install-first"
  | "signed-out"
  | "not-configured"
  | "denied"
  | "enabled"
  | "disabled";

export function pushUiState(input: {
  supported: boolean;
  isIos: boolean;
  standalone: boolean;
  signedIn: boolean;
  configured: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
}): PushUiState {
  if (input.isIos && !input.standalone) return "ios-install-first";
  if (!input.supported || input.permission === "unsupported") return "unsupported";
  if (!input.signedIn) return "signed-out";
  if (!input.configured) return "not-configured";
  if (input.permission === "denied") return "denied";
  return input.subscribed && input.permission === "granted" ? "enabled" : "disabled";
}
