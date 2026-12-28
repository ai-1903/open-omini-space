import { z } from "zod";

import { ApiV1Error } from "./protocol";

const MAX_BODY_BYTES = 512 * 1024;

export async function readBody(request: Request): Promise<Buffer> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let done = false;
  let timedOut = false;
  const abort = () => { void reader.cancel().catch(() => console.warn("请求体读取取消失败。")); };
  const deadline = setTimeout(() => {
    timedOut = true;
    abort();
  }, 8000);

  try {
    while (true) {
      const part = await reader.read();
      if (timedOut) throw new ApiV1Error("UPSTREAM_TIMEOUT");
      if (part.done) {
        done = true;
        return Buffer.concat(chunks, size);
      }
      size += part.value.byteLength;
      if (size > MAX_BODY_BYTES) throw new ApiV1Error("PAYLOAD_TOO_LARGE");
      chunks.push(part.value);
    }
  } finally {
    clearTimeout(deadline);
    if (!done) abort();
    reader.releaseLock();
  }
}

export function validated<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details: Record<string, string[]> = Object.create(null);
  for (const issue of parsed.error.issues) {
    const path = issue.path.join(".") || "request";
    (details[path] ??= []).push("值无效。");
  }
  throw new ApiV1Error("SCHEMA_VALIDATION_FAILED", details);
}

export function jsonBody<T>(request: Request, bytes: Uint8Array, schema: z.ZodType<T>): T {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiV1Error("UNSUPPORTED_CONTENT_TYPE");
  }

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ApiV1Error("INVALID_JSON");
  }
  return validated(schema, value);
}
