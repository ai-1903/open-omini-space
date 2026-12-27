import { newBlockId, type PageTextBlock } from "./contract";

export const TYPE = "text" as const;

export function emptyBlock(): PageTextBlock {
  return { id: newBlockId(), type: TYPE, content: "" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseBlock(value: unknown): PageTextBlock | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.trim() === "") return null;
  if (value.type !== TYPE) return null;
  if (typeof value.content !== "string") return null;

  return { id: value.id.trim(), type: TYPE, content: value.content };
}
