import { z } from "zod";

export const BRIDGE_PROTOCOL = "omini-bridge/v1";
const methods = ["app:ready", "ui.resize", "ui.toast", "ui.navigate", "auth.getUserToken", "api.request"] as const;

export const bridgeRequest = z.strictObject({
  protocol: z.literal(BRIDGE_PROTOCOL),
  id: z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/),
  type: z.enum(["request", "event"]),
  method: z.enum(methods),
  payload: z.unknown().optional(),
});

export const resizePayload = z.strictObject({ height: z.number().int().min(80).max(4000) });
export const toastPayload = z.strictObject({
  level: z.enum(["info", "success", "warning", "error"]),
  message: z.string().trim().min(1).max(180),
});
export const appRequestPayload = z.strictObject({
  path: z.string().max(2048),
  method: z.literal("GET").optional(),
  timestamp: z.string().regex(/^\d{1,12}$/),
  nonce: z.string().regex(/^[0-9a-f]{32,128}$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  token: z.string().max(4096).regex(/^[A-Za-z0-9_.-]+$/).optional(),
});

export function safeSitePath(input: unknown, origin: string): URL | null {
  if (typeof input !== "string" || !input.startsWith("/") || input.startsWith("//") ||
      /[\\\x00-\x20\x7f]|%2f|%5c/i.test(input) || !URL.canParse(input, origin)) return null;
  const url = new URL(input, origin);
  return url.origin === origin ? url : null;
}

export function appReadPath(input: unknown, origin: string): URL | null {
  const url = safeSitePath(input, origin);
  if (!url || url.hash || !/^\/api\/v1\/(?:meta|user\/me|collections\/[A-Za-z]+(?:\/[A-Fa-f0-9-]+)?)$/.test(url.pathname)) return null;
  return url;
}
