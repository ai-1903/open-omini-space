import "server-only";

import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { articleTags, tags, type Tag } from "@/lib/db/schema";

/**
 * 文章标签的数据访问。
 *
 * ── 生命周期 ────────────────────────────────────────────────────────────
 * 标签没有自己的管理页面，它的存在完全由文章决定：
 *
 *   一篇文章挂上「Rust」   → 没有就建，有了就只是多一条关联
 *   一篇文章摘掉「Rust」   → 别的文章还在用就留着，没人用了就整行删掉
 *
 * 这套规则集中在 `setArticleTags()` 一个函数里。它取代了「编辑器分别调用挂载与摘除」
 * 的写法 —— 那种写法下，一次编辑要分成好几次调用，而其中最危险的一步（判断某个标签
 * 是否已成孤儿）会被放在最后一个调用里，前面任何一次失败都会留下不一致的状态。
 *
 * ── usageCount 是缓存，不是真相 ─────────────────────────────────────────
 * 真相是 `article_tags` 里有几行。每次改动之后由 `refreshUsage()` **重算**，而不是做
 * 加减一。增量维护会在任何一次异常路径之后永久偏掉，而重算只是多扫几行 —— 这个规模下
 * 代价可以忽略，换来的是「这一列永远等于 COUNT(*)」这个不变量。
 */

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/** 全部标签，按使用频率倒序 —— 常用的排前面，正是输入提示需要的顺序。 */
export async function listTags(): Promise<Tag[]> {
  return db
    .select()
    .from(tags)
    .orderBy(desc(tags.usageCount), tags.name)
    // 防御性上限。标签量级到不了这里，但一个没有上限的列表迟早会被某次误操作喂饱。
    .limit(500);
}

/**
 * 按关键词搜标签，供输入提示用。
 *
 * `ilike` 而不是 `like`：英文标签有大小写，「next」应该能搜到「Next.js」。
 * 中文没有大小写问题，走同一条路径不会更差。
 */
export async function searchTags(query: string, limit = 8): Promise<Tag[]> {
  const trimmed = query.trim();
  if (trimmed === "") return [];

  return db
    .select()
    .from(tags)
    .where(sql`${tags.name} ilike ${`%${escapeLike(trimmed)}%`}`)
    .orderBy(desc(tags.usageCount), tags.name)
    .limit(limit);
}

/** 取某篇文章的标签。 */
export async function tagsForArticle(articleId: string): Promise<Tag[]> {
  return db
    .select({
      id: tags.id,
      name: tags.name,
      usageCount: tags.usageCount,
      createdAt: tags.createdAt,
    })
    .from(articleTags)
    .innerJoin(tags, eq(tags.id, articleTags.tagId))
    .where(eq(articleTags.articleId, articleId))
    .orderBy(tags.name);
}

/* -------------------------------------------------------------------------- */
/* 写入                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 把一篇文章的标签整体设成 `names`。
 *
 * 编辑器提交的是「这篇现在有哪些标签」这个完整状态，不是一串增量操作 —— 所以这里做
 * 的是集合的替换：多出来的建、少掉的摘、剩下的不动。重复调用同样的 `names` 不产生
 * 任何变化，这让「失焦自动保存」那种可能重复触发的路径变得安全。
 *
 * 全程一个事务：解析标签、改关联、重算计数、清理孤儿，四步要么都成，要么都不成。
 * 中间任何一步失败都留下一个「关联改了但计数没跟上」的状态，而那种状态没有任何地方
 * 会发现。
 */
export async function setArticleTags(
  articleId: string,
  names: readonly string[],
): Promise<{ ok: true; tags: Tag[] } | { ok: false; message: string }> {
  const cleaned = dedupeNames(names);

  try {
    const result = await db.transaction(async (tx) => {
      /* 1. 解析：已有的按小写匹配，没有的建出来。 */
      const tagIds = await resolveTagIds(tx, cleaned);

      /* 2. 摘掉不在新集合里的关联。 */
      const removal =
        tagIds.length > 0
          ? and(
              eq(articleTags.articleId, articleId),
              notInArray(articleTags.tagId, tagIds),
            )
          : eq(articleTags.articleId, articleId);

      await tx.delete(articleTags).where(removal);

      /* 3. 挂上新的。`onConflictDoNothing` 让已经存在的关联原样保留。 */
      if (tagIds.length > 0) {
        await tx
          .insert(articleTags)
          .values(tagIds.map((tagId) => ({ articleId, tagId })))
          .onConflictDoNothing();
      }

      /*
        4. 重算计数，然后清理孤儿。

        重算的范围本可以只有这次动过的标签，但一次全量重算在这个量级上更简单、也更
        不容易漏 —— 漏算的表现是某个标签的计数停在旧值上，而那是看不出来的。
      */
      await refreshUsage(tx);
      await pruneOrphans(tx);

      return tx
        .select()
        .from(tags)
        .where(tagIds.length > 0 ? inArray(tags.id, tagIds) : sql`false`)
        .orderBy(tags.name);
    });

    return { ok: true, tags: result };
  } catch (error) {
    console.error("[tags] 保存失败:", error);
    return { ok: false, message: "保存标签时出错，请重试。" };
  }
}

/* -------------------------------------------------------------------------- */
/* 内部                                                                        */
/* -------------------------------------------------------------------------- */

/** `db` 或一个事务句柄。两者在这里用到的接口是一样的。 */
type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * 去重并清洗标签名。
 *
 * 按小写去重，因为唯一索引建在 `lower(name)` 上 —— 一次提交里同时出现「Next.js」和
 * 「next.js」时，若不去重就会在插入阶段撞上那条索引。保留第一次出现的写法，那是作者
 * 自己敲的。
 */
function dedupeNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of names) {
    const name = raw.trim();
    if (name === "") continue;

    const key = name.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    result.push(name);
  }

  return result;
}

/** 把一串标签名解析成 id，缺的先建出来。 */
async function resolveTagIds(
  tx: Executor,
  names: readonly string[],
): Promise<string[]> {
  if (names.length === 0) return [];

  const lower = names.map((name) => name.toLowerCase());

  const existing = await tx
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(inArray(sql`lower(${tags.name})`, lower));

  const byLower = new Map(existing.map((row) => [row.name.toLowerCase(), row.id]));
  const missing = names.filter((name) => !byLower.has(name.toLowerCase()));

  if (missing.length > 0) {
    const inserted = await tx
      .insert(tags)
      .values(missing.map((name) => ({ name })))
      /*
        并发下两个请求可能同时插入同一个新标签，唯一索引保证只有一个成功。

        这里**不能**写 `target: tags.name` —— 唯一索引建在 `lower(name)` 这个表达式上，
        而 Postgres 要求 `ON CONFLICT` 的目标必须匹配某条唯一约束；给一个和索引不一致的
        **列名**，它会直接报「no unique or exclusion constraint matching the ON CONFLICT
        specification」，整个事务回滚。不指定目标则接受任意唯一冲突，正是这里要的语义。
      */
      .onConflictDoNothing()
      .returning({ id: tags.id, name: tags.name });

    for (const row of inserted) byLower.set(row.name.toLowerCase(), row.id);

    /*
      上面被跳过的那些要单独查一次 —— `onConflictDoNothing` 不返回被跳过的行，
      而缺了它们，挂载那一步就会少挂几个标签。
    */
    const stillMissing = names.filter((name) => !byLower.has(name.toLowerCase()));
    if (stillMissing.length > 0) {
      const recovered = await tx
        .select({ id: tags.id, name: tags.name })
        .from(tags)
        .where(
          inArray(sql`lower(${tags.name})`, stillMissing.map((n) => n.toLowerCase())),
        );

      for (const row of recovered) byLower.set(row.name.toLowerCase(), row.id);
    }
  }

  return names
    .map((name) => byLower.get(name.toLowerCase()))
    .filter((id): id is string => id !== undefined);
}

/**
 * 把所有标签的使用频率重算一遍。
 *
 * 一条 UPDATE ... FROM 子查询搞定，而不是「查出来再逐个 update」：后者在标签多的时候
 * 是几百次往返，而且中间任何一次失败都会留下半份更新过的计数。
 */
async function refreshUsage(tx: Executor): Promise<void> {
  await tx.execute(sql`
    update ${tags}
    set usage_count = coalesce(counts.total, 0)
    from (
      select ${tags.id} as id,
             (select count(*) from ${articleTags} where ${articleTags.tagId} = ${tags.id}) as total
      from ${tags}
    ) as counts
    where ${tags.id} = counts.id
      and ${tags.usageCount} <> coalesce(counts.total, 0)
  `);
}

/** 删掉已经没有任何文章使用的标签。 */
async function pruneOrphans(tx: Executor): Promise<void> {
  await tx
    .delete(tags)
    .where(
      sql`not exists (select 1 from ${articleTags} where ${articleTags.tagId} = ${tags.id})`,
    );
}

/** 转义 `like` 的通配符，免得用户输入的 `%` 变成「匹配一切」。 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
