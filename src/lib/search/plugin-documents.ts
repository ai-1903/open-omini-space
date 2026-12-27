import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { searchPluginDocuments } from "@/lib/db/schema";

import { invalidateIndex } from "./index";

/**
 * 插件上报记录的写入与删除。
 *
 * 幂等键是 source 与 external_id：重复上报覆盖同一行，不产生第二条。locked 为真时
 * 正文在落库前清空，索引层因此拿不到可用于匹配的正文。
 *
 * 写后失效索引缓存：TTL 为一分钟，不失效的话上报之后要等一轮才搜得到。
 */

/** 一条待写入的插件记录。校验在 HTTP 边界完成，此处只接收已收敛的值。 */
export type PluginDocumentInput = {
  externalId: string;
  kind: string | null;
  title: string | null;
  body: string;
  url: string;
  cover: string | null;
  locked: boolean;
  scope: "public" | "editor";
  publishedAt: Date | null;
};

/**
 * 外部 id 的形状。规则同时用于 DELETE 地址里的路径段与索引 id，限定为 ASCII
 * 标识符，避免编码差异让同一个 id 在库与地址里给出两种写法。
 */
export const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** 覆盖式写入。source 由调用方从令牌推出，不在请求体里取。 */
export async function upsertPluginDocument(
  source: string,
  input: PluginDocumentInput,
): Promise<void> {
  const body = input.locked ? "" : input.body;
  const now = new Date();

  await db
    .insert(searchPluginDocuments)
    .values({
      source,
      externalId: input.externalId,
      kind: input.kind,
      title: input.title,
      body,
      url: input.url,
      cover: input.cover,
      locked: input.locked,
      scope: input.scope,
      publishedAt: input.publishedAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [searchPluginDocuments.source, searchPluginDocuments.externalId],
      set: {
        kind: input.kind,
        title: input.title,
        body,
        url: input.url,
        cover: input.cover,
        locked: input.locked,
        scope: input.scope,
        publishedAt: input.publishedAt,
        updatedAt: now,
      },
    });

  invalidateIndex();
}

/** 删除一行。返回是否真的删掉了记录，供调用方区分重复删除。 */
export async function deletePluginDocument(
  source: string,
  externalId: string,
): Promise<boolean> {
  const removed = await db
    .delete(searchPluginDocuments)
    .where(
      and(
        eq(searchPluginDocuments.source, source),
        eq(searchPluginDocuments.externalId, externalId),
      ),
    )
    .returning({ id: searchPluginDocuments.id });

  if (removed.length === 0) return false;

  invalidateIndex();

  return true;
}
