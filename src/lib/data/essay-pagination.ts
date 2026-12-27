import { ESSAY_PAGE_MAX } from "./contract";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function parseEssayCursor(raw: unknown) {
  if (typeof raw !== "string" || !/^[\w-]{1,256}$/.test(raw)) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || !("id" in value) ||
      !("publishedAt" in value)) return null;
  const { id, publishedAt } = value;
  if (typeof id !== "string" || !uuid.test(id) || typeof publishedAt !== "string" ||
      !/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(?:\d{3})?Z$/.test(publishedAt)) return null;
  const date = new Date(publishedAt);
  if (!Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 23) !== publishedAt.slice(0, 23)) return null;
  return { id, publishedAt };
}

export function essayPageQuery(raw: unknown, perPage: number, featureLatest: boolean) {
  const cursor = typeof raw === "string" && parseEssayCursor(raw) ? raw : undefined;
  const includeLatest = featureLatest && !cursor;
  const limit = Math.min(ESSAY_PAGE_MAX, perPage + Number(includeLatest));
  return { query: { cursor, limit }, includeLatest };
}

// 最后一条可见记录决定下一页起点，额外取回的记录仅用于判断是否结束。
export function essayWindow<T extends { row: { id: string }; cursorTime: string }>(
  rows: readonly T[],
  limit: number,
) {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor = rows.length > limit && last
    ? Buffer.from(JSON.stringify({
        publishedAt: last.cursorTime,
        id: last.row.id,
      })).toString("base64url")
    : null;
  return { page, nextCursor };
}
