import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";

import type { ApiV1ErrorCode } from "./protocol";

export const SIGNATURE_SKEW_SECONDS = 300;
const NONCE = /^[0-9a-f]{32,128}$/;

export const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function canonicalRequest(method: string, url: URL, timestamp: string, nonce: string, body: Uint8Array) {
  const query = new URLSearchParams(url.search);
  query.sort();
  const encoded = query.toString();
  return [method.toUpperCase(), url.pathname + (encoded ? `?${encoded}` : ""), timestamp, nonce, sha256(body)].join("\n");
}

export function ed25519PublicKey(value: string): KeyObject | null {
  if (!/^[A-Za-z0-9_-]{59}$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.toString("base64url") !== value) return null;
    const key = createPublicKey({ key: bytes, format: "der", type: "spki" });
    return key.asymmetricKeyType === "ed25519" && key.export({ format: "der", type: "spki" }).equals(bytes)
      ? key : null;
  } catch {
    return null;
  }
}

export async function verifySignedRequest(input: {
  method: string;
  url: URL;
  headers: Headers;
  body: Uint8Array;
  publicKey: KeyObject;
  nowSeconds: number;
  claimNonce: (nonce: string, expiresAtSeconds: number) => Promise<boolean>;
}): Promise<ApiV1ErrorCode | null> {
  const timestamp = input.headers.get("X-Omini-Timestamp");
  const nonce = input.headers.get("X-Omini-Nonce");
  const signature = input.headers.get("X-Omini-Signature");
  if (!timestamp || !nonce || !signature) return "AUTH_MISSING";

  if (!/^\d{1,12}$/.test(timestamp) || !NONCE.test(nonce) || nonce.length % 2 !== 0 ||
      !/^[A-Za-z0-9_-]{86}$/.test(signature)) return "AUTH_INVALID_SIGNATURE";

  const sentAt = Number(timestamp);
  if (Math.abs(input.nowSeconds - sentAt) > SIGNATURE_SKEW_SECONDS) return "CHAIN_TIMESTAMP_SKEW";

  const payload = canonicalRequest(input.method, input.url, timestamp, nonce, input.body);
  const bytes = Buffer.from(signature, "base64url");
  if (bytes.toString("base64url") !== signature || input.publicKey.asymmetricKeyType !== "ed25519" ||
      !verify(null, Buffer.from(payload), input.publicKey, bytes)) return "AUTH_INVALID_SIGNATURE";

  // 未来时间戳的请求在有效时间范围内只能成功一次。
  return await input.claimNonce(nonce, sentAt + SIGNATURE_SKEW_SECONDS + 1) ? null : "CHAIN_NONCE_REPLAY";
}
