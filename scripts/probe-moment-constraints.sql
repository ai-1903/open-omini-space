-- ============================================================================
--  瞬息的约束探针：证明每一条约束**真的会响**，而不只是「写在那里」
-- ============================================================================
-- 跑法（整个事务以 ROLLBACK 结束，不留痕）：
--
--   docker exec -i icerya-space-db psql -U icerya -d icerya_space \
--     < scripts/probe-moment-constraints.sql
--
-- ── 为什么每条用例都要断言「是**哪一条**约束拒的」──────────────────────────
-- 一条写错名字、写错列、或者被 MATCH SIMPLE 悄悄放行的约束，和一条正确的约束在建表
-- 语句里长得一模一样。而一个**被别的约束拦下**的用例等于没测 —— 它会让一条坏掉的
-- 约束一直看起来是好的。评论那份探针就吃过这个亏（见
-- `probe-comment-constraints.sql` 顶部），这里从第一版就按「断言约束名」写。
--
--   GET STACKED DIAGNOSTICS ... = CONSTRAINT_NAME 只对 check / unique / foreign key
--   这几类填充；拿不到名字时用例自己报失败，而不是默默通过。
--
-- 配套的服务层探针是 scripts/probe-moments.ts。
-- ============================================================================

BEGIN;

DO $$
DECLARE
  coll uuid;
  m_pub   uuid := gen_random_uuid();
  m_draft uuid := gen_random_uuid();
  m_casc  uuid := gen_random_uuid();
  m_orph  uuid := gen_random_uuid();
  md1 uuid := gen_random_uuid();
  md2 uuid := gen_random_uuid();
  bad_name text;
  /* 「写进去了就删掉再报错」那两个用例要拿它接 RETURNING 的 id。 */
  bad uuid;
  n int;
BEGIN
  SELECT id INTO coll FROM media_collections WHERE slug = 'moment';
  IF coll IS NULL THEN
    RAISE EXCEPTION '库里没有 slug=moment 的媒体分类，先跑 pnpm db:seed';
  END IF;

  -- 两条探针用的媒体行。文件名与 url 都带上 random 后缀，避免与真实数据撞唯一索引。
  INSERT INTO media (id, collection_id, filename, url, mime_type, size_bytes)
  VALUES (md1, coll, 'probe-a.png', '/uploads/probe/' || md1 || '.png', 'image/png', 1),
         (md2, coll, 'probe-b.png', '/uploads/probe/' || md2 || '.png', 'image/png', 1);

  RAISE NOTICE '--- 样本：分类=% 媒体=% / % ---', coll, md1, md2;

  /* ======================================================================
     1. 正文不能为空白
     ====================================================================== */
  BEGIN
    INSERT INTO moments (content, status) VALUES ('', 'draft');
    RAISE EXCEPTION '✗ 空正文本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'moments_content_not_blank' THEN
      RAISE EXCEPTION '✗ 空正文被 % 拒绝，而不是 moments_content_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 空正文被拒绝（%）', bad_name;
  END;

  BEGIN
    -- 只有空格：`length(btrim(...)) > 0` 要把它也当空。
    INSERT INTO moments (content, status) VALUES (E'  \t\n ', 'draft');
    RAISE EXCEPTION '✗ 只有空白的正文本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'moments_content_not_blank' THEN
      RAISE EXCEPTION '✗ 空白正文被 % 拒绝，而不是 moments_content_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 只有空白的正文被拒绝（%）—— btrim 起作用了', bad_name;
  END;

  /* ======================================================================
     2. status 与 published_at 不许各说各话
     ====================================================================== */

  -- 2a. 已发布却没有发布时间
  BEGIN
    INSERT INTO moments (content, status, published_at)
    VALUES ('探针：已发布但无时间', 'published', NULL);
    RAISE EXCEPTION '✗ 已发布但没有发布时间，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'moments_published_at_consistent_with_status' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那条一致性约束', bad_name;
    END IF;
    RAISE NOTICE '✓ 已发布但无发布时间被拒绝（%）', bad_name;
  END;

  -- 2b. 草稿却带着发布时间
  BEGIN
    INSERT INTO moments (content, status, published_at)
    VALUES ('探针：草稿但有时间', 'draft', now());
    RAISE EXCEPTION '✗ 草稿带着发布时间，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'moments_published_at_consistent_with_status' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那条一致性约束', bad_name;
    END IF;
    RAISE NOTICE '✓ 草稿带发布时间被拒绝（%）', bad_name;
  END;

  -- 2c. 两个合法的组合都要能插进去 —— 只测「拒绝」会漏掉「拒绝得太宽」
  INSERT INTO moments (id, content, status, published_at)
  VALUES (m_pub, '探针：已发布', 'published', now()),
         (m_draft, '探针：草稿', 'draft', NULL);
  RAISE NOTICE '✓ 两个合法组合（published+时间 / draft+NULL）都能写入';

  /* ======================================================================
     3. moment_media：复合主键与外键
     ====================================================================== */

  INSERT INTO moment_media (moment_id, media_id, sort_order)
  VALUES (m_pub, md1, 0);

  -- 3a. 同一条瞬息里同一个文件出现两次
  BEGIN
    INSERT INTO moment_media (moment_id, media_id, sort_order)
    VALUES (m_pub, md1, 1);
    RAISE EXCEPTION '✗ 重复的 (瞬息, 媒体) 本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'moment_media_moment_id_media_id_pk' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那个复合主键', bad_name;
    END IF;
    RAISE NOTICE '✓ 重复的 (瞬息, 媒体) 被拒绝（%）', bad_name;
  END;

  -- 3b. 指向不存在的媒体
  BEGIN
    INSERT INTO moment_media (moment_id, media_id, sort_order)
    VALUES (m_pub, gen_random_uuid(), 1);
    RAISE EXCEPTION '✗ 不存在的 media_id 本应被拒绝';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    RAISE NOTICE '✓ 不存在的 media_id 被拒绝（%）', bad_name;
  END;

  -- 3c. 指向不存在的瞬息
  BEGIN
    INSERT INTO moment_media (moment_id, media_id, sort_order)
    VALUES (gen_random_uuid(), md2, 0);
    RAISE EXCEPTION '✗ 不存在的 moment_id 本应被拒绝';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    RAISE NOTICE '✓ 不存在的 moment_id 被拒绝（%）', bad_name;
  END;

  /* ======================================================================
     4. 两个级联方向，各自的意思不同
     ====================================================================== */

  -- 4a. 删掉瞬息 → 它的附件连接行跟着走
  INSERT INTO moments (id, content, status, published_at)
  VALUES (m_casc, '探针：级联', 'published', now());
  INSERT INTO moment_media (moment_id, media_id, sort_order)
  VALUES (m_casc, md1, 0), (m_casc, md2, 1);

  DELETE FROM moments WHERE id = m_casc;

  SELECT count(*) INTO n FROM moment_media WHERE moment_id = m_casc;
  IF n <> 0 THEN
    RAISE EXCEPTION '✗ 删掉瞬息后仍留下 % 条附件连接行', n;
  END IF;
  -- 媒体本身不该被带走 —— 它与 md1 在同一张表里，且此时仍被 m_pub 引用着
  SELECT count(*) INTO n FROM media WHERE id = md2;
  IF n <> 1 THEN
    RAISE EXCEPTION '✗ 删掉瞬息把媒体行也删了 —— 级联方向反了';
  END IF;
  RAISE NOTICE '✓ 删瞬息：连接行级联消失，媒体行不受影响';

  -- 4b. 删掉媒体 → 连接行跟着走，但**瞬息活下来**
  INSERT INTO moments (id, content, status, published_at)
  VALUES (m_orph, '探针：媒体被删', 'published', now());
  INSERT INTO moment_media (moment_id, media_id, sort_order)
  VALUES (m_orph, md2, 0);

  DELETE FROM media WHERE id = md2;

  SELECT count(*) INTO n FROM moment_media WHERE media_id = md2;
  IF n <> 0 THEN
    RAISE EXCEPTION '✗ 删掉媒体后仍留下 % 条连接行（断链）', n;
  END IF;
  SELECT count(*) INTO n FROM moments WHERE id = m_orph;
  IF n <> 1 THEN
    RAISE EXCEPTION '✗ 删掉一张图把整条瞬息带走了 —— 级联方向反了';
  END IF;
  RAISE NOTICE '✓ 删媒体：连接行消失，瞬息本身留下（不会变成断链）';

  /* ======================================================================
     5. 评论的排他弧现在有两列了（文章 / 瞬息）
     ======================================================================
     这是 `comments_exactly_one_target` 从一列扩到两列之后第一次被验证。它挡的是
     「同一条评论同时属于一篇文章与一条瞬息」——那会让「这条评论显示在哪儿」变成
     一个取决于查询顺序的问题，而两边都会觉得自己是对的。
     ====================================================================== */
  -- 5a. 两列都填 —— 应当被拒
  BEGIN
    INSERT INTO comments (moment_id, article_id, root_id, depth, status, author_name, author_email, content)
    VALUES (m_draft, (SELECT id FROM articles LIMIT 1), gen_random_uuid(), 0, 'approved', '探针', 'p@example.invalid', '两个目标')
    RETURNING id INTO bad;
    -- 上面若成功（说明约束没生效），把它删掉再报错
    DELETE FROM comments WHERE id = bad;
    RAISE EXCEPTION '✗ 同时挂在文章与瞬息上的评论本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'comments_exactly_one_target' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那条排他弧', bad_name;
    END IF;
    RAISE NOTICE '✓ 同时挂在文章与瞬息上的评论被拒绝（%）', bad_name;
  END;

  -- 5b. 两列都空 —— 同样应当被拒（「至少一个」与「恰好一个」的差别就在这）
  BEGIN
    INSERT INTO comments (root_id, depth, status, author_name, author_email, content)
    VALUES (gen_random_uuid(), 0, 'approved', '探针', 'p@example.invalid', '没有目标')
    RETURNING id INTO bad;
    DELETE FROM comments WHERE id = bad;
    RAISE EXCEPTION '✗ 一个目标都不挂的评论本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'comments_exactly_one_target' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那条排他弧', bad_name;
    END IF;
    RAISE NOTICE '✓ 不挂任何目标的评论被拒绝（%）—— 等式而不是「至少一个」', bad_name;
  END;

  -- 5c. 只挂瞬息 —— 必须能写进去（只测「拒绝」会漏掉「拒绝得太宽」）
  --
  -- `root_id` 要给**自己**的 id，不能随便给一个：根评论有一条独立的 CHECK
  -- （`comments_root_is_self_for_roots`）要求这样。第一版随手写了 gen_random_uuid()，
  -- 被那条约束拦下 —— 一次**因为无关原因失败**的用例，与没测几乎一样。
  -- 先把 id 取出来，再拿它当 root_id —— `VALUES` 里的 `bad` 不会由 RETURNING 赋值，
  -- 直接写的话插进去的是 NULL（显式给 NULL 会盖掉那一列的 default）。
  bad := gen_random_uuid();
  INSERT INTO comments (id, moment_id, root_id, depth, status, author_name, author_email, content)
  VALUES (bad, m_draft, bad, 0, 'approved', '探针', 'p@example.invalid', '挂在瞬息上');
  RAISE NOTICE '✓ 只挂在瞬息上的评论能写入（排他弧张开之后新那一列可用）';

  RAISE NOTICE '';
  RAISE NOTICE '=== 瞬息约束探针：全部通过 ===';
END $$;

ROLLBACK;
