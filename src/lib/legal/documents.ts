import "server-only";

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type LegalDocumentId = "license" | "privacy" | "nda" | "oss";

export const LEGAL_DOCUMENT_IDS: readonly LegalDocumentId[] = ["license", "oss"];

export type LegalDocument = {
  id: LegalDocumentId;
  title: string;
  body: string;
  revision: string;
};

type LegalCache = {
  documents: LegalDocument[];
};

export async function getLegalDocuments(): Promise<{
  cache: LegalCache;
  stale: false;
}> {
  const body = await readFile(path.join(process.cwd(), "LICENSE"), "utf8");
  return {
    cache: {
      documents: [{
        id: "license",
        title: "Omini Space Community 许可证",
        body,
        revision: `sha256:${createHash("sha256").update(body).digest("hex")}`,
      }],
    },
    stale: false,
  };
}

export async function getLegalDocument(id: LegalDocumentId) {
  const { cache } = await getLegalDocuments();
  return { document: cache.documents.find((item) => item.id === id) ?? null };
}

export async function refreshLegalDocumentsIfDue(): Promise<void> {}
