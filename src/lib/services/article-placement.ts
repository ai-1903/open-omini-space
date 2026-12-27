import "server-only";

import { eq, notExists, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { articleCategories, articles, categories } from "@/lib/db/schema";
import { SYSTEM_CATEGORY_SLUG } from "@/lib/settings/content";

/**
 * 「每篇文章至少属于一个分类」这条不变量的唯一收口点。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ══════════════════════════════════════════════════════════════════════════
 * 「文章可以没有分类」在界面上是个说不清的状态：文章编辑器里取消所有勾选之后，那篇
 * 文章在按分类浏览时就没有任何入口能到达 —— 它还在，但没人能找到它。所以约定是：
 * 没有分类的文章归入系统默认分类。
 *
 * ── 破坏这条不变量的是三条路径，不是一条 ───────────────────────────────
 *   1. **新建文章**。它从不调用 `setArticleCategories`，而是裸 insert 一行
 *      `articles`，所以插完就是无分类状态。
 *   2. **把分类清空**。`setArticleCategories` 是「整份替换」语义，提交一个空集合
 *      就是把这篇文章的所有归属删光。
 *   3. **删除一个非系统分类**。`article_categories` 的外键是 `cascade`，所以只挂
 *      在那一个分类下的文章会连带失去全部归属 —— 它第二次变成孤儿。
 *
 * 第三条最容易被漏掉：需求里通常只会提前两条，但它和前两条是同一个成因。三处各写
 * 一遍 SQL 的代价不是今天的重复，而是将来只改了其中一处。
 *
 * ── 为什么单独一个文件 ──────────────────────────────────────────────────
 * `articles.ts` 与 `categories.ts` 都要用它。放在其中一边再让另一边引用，两个服务
 * 就互相 import 了；这里只依赖 db、schema 与那条常量，谁都能引用它而不成环。
 */

/** `db` 或一个事务句柄。两者在这里用到的接口是一样的。 */
type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * 把所有没有任何分类归属的文章挂到系统默认分类上。返回补上的行数。
 *
 * **必须在调用方的事务里跑**，所以这里接收 `tx` 而不是自己开事务：调用方通常已经
 * 在一个事务里（保存分类、删除分类都是），嵌套事务只会让语义变复杂 —— 而且内层
 * 提交之后外层再回滚，会留下一批「已经补上、但文章其实没保存成功」的归属行。
 */
export async function rehomeOrphanArticles(tx: Executor): Promise<number> {
  const [fallback] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.slug, SYSTEM_CATEGORY_SLUG))
    .limit(1);

  /*
    系统分类不存在时安静退出，不抛错。

    它可能不存在的原因只有一个：有人绕过服务层手工删过（界面上的删除会被
    `deleteCategory` 拒绝）。那种情况下让「保存文章」跟着失败是错的处理 ——
    站主要保存的是文章，不是分类，而这个函数负责的只是一条尽力而为的兜底。
  */
  if (!fallback) return 0;

  /*
    相关性查询：找出在 article_categories 里一行都没有的文章。

    `notExists` 而不是 `LEFT JOIN ... IS NULL`：前者在 Postgres 里会被规划成
    anti-join，语义也直白 —— 「不存在这样一条归属」。
  */
  const orphans = await tx
    .select({ id: articles.id })
    .from(articles)
    .where(
      notExists(
        tx
          .select({ one: sql`1` })
          .from(articleCategories)
          .where(eq(articleCategories.articleId, articles.id)),
      ),
    );

  if (orphans.length === 0) return 0;

  /*
    `onConflictDoNothing` 是防御性的：上面那个查询与本语句之间有窗口（同一事务里
    并发不高，但不必依赖那个假设）。撞上复合主键时不报错，已经挂好的那条留着。
  */
  await tx
    .insert(articleCategories)
    .values(orphans.map((row) => ({ articleId: row.id, categoryId: fallback.id })))
    .onConflictDoNothing();

  return orphans.length;
}
