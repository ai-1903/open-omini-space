import "server-only";

import { z } from "zod";
import { activationBaseUrl } from "@/lib/activation/server";
import { verifyContent } from "@/lib/activation/token";

const slugSchema = z.enum(["dear-ai-online-tos", "dear-ai-online-privacy"]);
const envelope = z.object({ ok: z.literal(true), data: z.object({ token: z.string() }) });
const content = z.object({
  missing: z.array(z.string()),
  documents: z.array(z.object({
    slug: slugSchema, title: z.string().min(1), body: z.string().min(1), revision: z.string().min(1),
  })),
});

export async function dearAiDocument(slug: string | null) {
  const requested = slugSchema.safeParse(slug);
  if (!requested.success) return { ok: false, status: 400 } as const;
  const unavailable = { ok: false, status: 502 } as const;
  try {
    const response = await fetch(activationBaseUrl() + "/api/v1/legal/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slugs: [requested.data] }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return unavailable;
    const parsed = envelope.safeParse(await response.json());
    if (!parsed.success) return unavailable;
    const checked = verifyContent(parsed.data.data.token, "documents");
    if (!checked.ok) return unavailable;
    const payload = content.safeParse(checked.payload.content);
    if (!payload.success) return unavailable;
    const { documents, missing } = payload.data;
    if (!documents.length && missing.includes(requested.data)) return { ok: false, status: 404 } as const;
    if (missing.length || documents.length !== 1 || documents[0].slug !== requested.data) return unavailable;
    const { title, body, revision } = documents[0];
    return { ok: true, title, body, revision } as const;
  } catch {
    return unavailable;
  }
}
