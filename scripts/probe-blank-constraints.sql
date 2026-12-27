-- ============================================================================
--  空白约束探针：全库九条 `*_not_blank` 是不是真的**按名字说的那样**在响
-- ============================================================================
-- 跑法（整个事务以 ROLLBACK 结束，不留痕）：
--
--   docker exec -i icerya-space-db psql -U icerya -d icerya_space \
--     < scripts/probe-blank-constraints.sql
--
-- ══════════════════════════════════════════════════════════════════════════
--  这个文件为什么存在
-- ══════════════════════════════════════════════════════════════════════════
-- 2026-09-11 之前，九条 `*_not_blank` 里有八条写的是 `length(btrim(x)) > 0` ——
-- 而 **`btrim(x)` 只去空格，不去制表符与换行**。所以一个只含一个换行的标题在它们
-- 眼里是「非空」的。约束的名字说的是另一回事。
--
-- 缺口最初是 `probe-moment-constraints.sql` 在 moments 那张表上抓到的（那一轮只修了
-- 它一条）。其余八条在迁移 0023 里一起补上，判据收进 `schema.ts` 的 `notBlank()`。
--
-- 前三个探针（安全 / 评论 / 瞬息）是**按功能**组织的，各自只碰自己那张表 —— 于是
-- 「同一条规则在九个地方」这件事没有任何一个文件能看见。这个是**按规则**组织的：
-- 一个循环跑完九条，加第十条时照抄一行。
--
-- ── 两条硬要求，与另外三份探针一致 ──────────────────────────────────────
--
--   1. **断言是「哪一条约束拒的」，不是「被拒了」。** 一个被别的约束拦下的用例等于
--      没测 —— 它会让一条坏掉的约束一直看起来是好的。（评论那份就吃过这个亏。）
--   2. **只测「拒绝」会漏掉「拒绝得太宽」。** 所以末尾有一条正向对照。
--
-- ── 写这些用例时要留意别的约束 ──────────────────────────────────────────
-- `comments` 那两条要把 `author_email` 填上：匿名的评论还有一条独立的
-- `comments_anonymous_has_email`，第一版没填，于是被**它**拒了 —— 而那正是上面第 1 条
-- 要防的情形，探针自己报了出来（「被 comments_anonymous_has_email 拒绝，而不是
-- comments_content_not_blank」）。同理，插进去的 slug / email / username 都要带一个
-- 随机后缀，免得先撞上唯一索引。
-- ============================================================================

BEGIN;

DO $$
DECLARE
  /* 探针自己的瞬息。固定 uuid 是因为下面那些 SQL 是**字符串**，引用不了变量 ——
     整个事务最后会回滚，所以这个常量不会留在库里。 */
  probe_moment uuid := '00000000-0000-4000-8000-00000000b1a1';

  bad_name text;
  rec record;
BEGIN
  INSERT INTO moments (id, content, status, published_at)
  VALUES (probe_moment, '探针：空白约束的挂靠点', 'published', now());

  RAISE NOTICE '--- 九条 *_not_blank，要求「只有空白」被拒 ---';

  FOR rec IN
    SELECT * FROM (VALUES
      ('articles_title_not_blank',
       $q$INSERT INTO articles (title, slug, content)
          VALUES (E'  \t\n ', 'probe-' || gen_random_uuid(), '看得见的正文')$q$),

      ('articles_content_not_blank',
       $q$INSERT INTO articles (title, slug, content)
          VALUES ('看得见的标题', 'probe-' || gen_random_uuid(), E'  \t\n ')$q$),

      ('categories_name_not_blank',
       $q$INSERT INTO categories (name, slug)
          VALUES (E'  \t\n ', 'probe-' || gen_random_uuid())$q$),

      ('tags_name_not_blank',
       $q$INSERT INTO tags (name) VALUES (E'  \t\n ')$q$),

      ('users_username_not_blank',
       $q$INSERT INTO users (username, email, nickname, password_hash)
          VALUES (E'  \t\n ', 'probe-' || gen_random_uuid() || '@example.invalid', '探针', 'x')$q$),

      ('users_email_not_blank',
       $q$INSERT INTO users (username, email, nickname, password_hash)
          VALUES ('probe-' || gen_random_uuid(), E'  \t\n ', '探针', 'x')$q$),

      ('comments_content_not_blank',
       $q$INSERT INTO comments (id, moment_id, root_id, depth, status, author_name, author_email, content)
          SELECT g, '00000000-0000-4000-8000-00000000b1a1', g, 0, 'approved', '探针', 'probe@example.invalid', E'  \t\n '
          FROM (SELECT gen_random_uuid() AS g) AS s$q$),

      ('comments_author_name_not_blank',
       $q$INSERT INTO comments (id, moment_id, root_id, depth, status, author_name, author_email, content)
          SELECT g, '00000000-0000-4000-8000-00000000b1a1', g, 0, 'approved', E'  \t\n ', 'probe@example.invalid', '看得见的正文'
          FROM (SELECT gen_random_uuid() AS g) AS s$q$),

      ('moments_content_not_blank',
       $q$INSERT INTO moments (content, status) VALUES (E'  \t\n ', 'draft')$q$)
    ) AS t(constraint_name, statement)
  LOOP
    BEGIN
      EXECUTE rec.statement;
      -- 走到这里说明约束没响。抛的不是 check_violation，所以不会被下面的处理器接住。
      RAISE EXCEPTION '✗ % 没有生效：只有空白的值被写进去了', rec.constraint_name;
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
      IF bad_name <> rec.constraint_name THEN
        RAISE EXCEPTION '✗ 被 % 拒绝，而不是 % —— 这条约束可能根本不存在',
          bad_name, rec.constraint_name;
      END IF;
      RAISE NOTICE '✓ %', rec.constraint_name;
    END;
  END LOOP;

  /* ========================================================================
     正向对照：**真的写了内容**的值必须照常写进去
     ========================================================================
     判据收紧之后最容易出的事是「收得太紧」——比如把字符集写成一个能匹配任何东西的
     模式，于是所有值都被拒。上面九条只会证明「拒绝」，证明不了「没有拒绝得太宽」。
     ======================================================================== */
  INSERT INTO moments (content, status)
  VALUES (E'  \t  两端都是空白，中间有内容 \n ', 'draft');
  RAISE NOTICE '✓ 正向对照：两端带空白但中间有内容的值照常写入';

  RAISE NOTICE '';
  RAISE NOTICE '=== 空白约束探针：全部通过（9 条约束 + 1 条正向对照） ===';
END $$;

ROLLBACK;
