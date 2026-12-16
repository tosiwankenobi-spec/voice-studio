import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import { base64UrlToBytes, bytesToBase64Url, type PushPayload, type PushSubscriptionInput } from "./push";

/**
 * Web Push sender (RFC 8030/8291/8292) with no extra dependency.
 * Secrets live in Lovable: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
 * optional VAPID_SUBJECT (defaults to mailto:jeff@verolane.ca).
 */

export function pushConfigured(): boolean {
  return Boolean(process.env["VAPID_PUBLIC_KEY"] && process.env["VAPID_PRIVATE_KEY"]);
}

export function vapidPublicKey(): string | null {
  return process.env["VAPID_PUBLIC_KEY"] || null;
}

function vapidKeys(): { publicKey: Uint8Array; privateKey: Uint8Array } {
  const publicKey = process.env["VAPID_PUBLIC_KEY"];
  const privateKey = process.env["VAPID_PRIVATE_KEY"];
  if (!publicKey || !privateKey) throw new Error("Notifications aren't available yet.");
  const pub = base64UrlToBytes(publicKey);
  const priv = base64UrlToBytes(privateKey);
  if (pub.length !== 65 || pub[0] !== 0x04 || priv.length !== 32)
    throw new Error("Notifications aren't available yet.");
  return { publicKey: pub, privateKey: priv };
}

function vapidAuthorization(endpoint: string): string {
  const { publicKey, privateKey } = vapidKeys();
  const header = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: process.env["VAPID_SUBJECT"] || "mailto:jeff@verolane.ca",
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: bytesToBase64Url(publicKey.slice(1, 33)),
      y: bytesToBase64Url(publicKey.slice(33, 65)),
      d: bytesToBase64Url(privateKey),
    },
    format: "jwk",
  });
  const signature = sign("sha256", Buffer.from(signingInput), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${signingInput}.${bytesToBase64Url(signature)}, k=${bytesToBase64Url(publicKey)}`;
}

/** RFC 8291 aes128gcm payload encryption. Exported for tests. */
export function encryptPushPayload(
  subscription: PushSubscriptionInput,
  payload: PushPayload,
): Buffer {
  const uaPublic = Buffer.from(base64UrlToBytes(subscription.keys.p256dh));
  const authSecret = Buffer.from(base64UrlToBytes(subscription.keys.auth));
  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = Buffer.from(
    hkdfSync(
      "sha256",
      shared,
      authSecret,
      Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]),
      32,
    ),
  );
  const salt = randomBytes(16);
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  const plaintext = Buffer.concat([
    Buffer.from(JSON.stringify(payload)),
    Buffer.from([0x02]),
  ]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([asPublic.length]), asPublic, ciphertext]);
}

export async function sendWebPush(
  subscription: PushSubscriptionInput,
  payload: PushPayload,
): Promise<{ status: number; expired: boolean }> {
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidAuthorization(subscription.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body: new Uint8Array(encryptPushPayload(subscription, payload)),
  });
  return { status: response.status, expired: response.status === 404 || response.status === 410 };
}
