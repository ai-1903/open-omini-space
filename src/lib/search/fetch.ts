import "server-only";

import { list } from "@/lib/data";
import type { CollectionDescriptor, Page } from "@/lib/data/contract";

/**
 * 按游标取完一个集合，供建索引使用。
 *
 * 取数必须经过契约层的 list：公开可见性与正文投影只在该层实现一次，索引侧重复
 * 实现会形成第二处可见性判断。分页上限属于防御值，达到上限说明游标失效，与内容
 * 数量无关。
 */
export async function fetchAll<T extends object>(
  descriptor: CollectionDescriptor<T>,
  pageSize = 100,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < 200; page += 1) {
    const result: Page<T> = await list(descriptor, { limit: pageSize, cursor });
    all.push(...result.items);

    if (result.nextCursor === null) return all;
    cursor = result.nextCursor ?? undefined;
  }

  console.warn(
    "[search] 取数达到 200 页上限，索引可能不完整。分页游标可能失效。",
  );
  return all;
}
