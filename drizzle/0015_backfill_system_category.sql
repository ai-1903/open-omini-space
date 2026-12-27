-- 把 slug='default' 那一行收编为系统分类，并把所有无分类文章归入它。
--
-- ── 为什么是 ON CONFLICT 而不是裸 INSERT ────────────────────────────────
-- 这一行在已有的库里**已经存在**：它是站主手工建的（名字「默认分类」、说明「这是默认
-- 分类」）。slug 上有唯一索引，一条新的 INSERT 会被直接拒绝。所以这里做的是「收编」
-- 而不是「新建」—— 冲突时只补 is_system，把它标记为代码拥有的那条。
--
-- 名字与说明不在这里改：迁移只做一次性的事实修正，长期对账是 seed 的职责
-- （见 `settings/content.ts` 的 DEFAULT_CATEGORY 与 seed.ts 里那段 upsert）。
--
-- sort_order 取 -1，让它排在站主自建的分类之前 —— 兜底分类不该混在中间。
INSERT INTO "categories" ("name", "slug", "description", "sort_order", "is_system")
VALUES ('默认分类', 'default', '未指定分类的文章归入此分类。', -1, true)
ON CONFLICT ("slug") DO UPDATE SET "is_system" = true;
--> statement-breakpoint
-- 没有任何分类归属的文章，全部挂到默认分类。
--
-- 用 `NOT EXISTS` 而不是 `LEFT JOIN ... IS NULL`：语义相同，但这个读起来直白。
-- CROSS JOIN 只会在 categories 里恰好有一行 slug='default' 时产出结果 —— 上面那条
-- 保证了这一点。
--
-- ON CONFLICT DO NOTHING 挡的是「万一某篇文章在这条语句执行前刚好被挂上了默认分类」，
-- 复合主键上会撞车。
INSERT INTO "article_categories" ("article_id", "category_id")
SELECT a."id", c."id"
FROM "articles" a
CROSS JOIN "categories" c
WHERE c."slug" = 'default'
  AND NOT EXISTS (
    SELECT 1 FROM "article_categories" ac WHERE ac."article_id" = a."id"
  )
ON CONFLICT DO NOTHING;
