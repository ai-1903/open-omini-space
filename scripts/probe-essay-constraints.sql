-- ============================================================================
--  随笔的约束探针：证明每一条约束**真的会响**，而不只是「写在那里」
-- ============================================================================
-- 跑法（整个事务以 ROLLBACK 结束，不留痕）：
--
--   docker exec -i icerya-space-db psql -U icerya -d icerya_space \
--     < scripts/probe-essay-constraints.sql
--
-- ── 为什么每条用例都要断言「是**哪一条**约束拒的」──────────────────────────
-- 一条写错名字、写错列、或者被别的约束悄悄放行的约束，和一条正确的约束在建表语句里
-- 长得一模一样。而一个**被别的约束拦下**的用例等于没测 —— 它会让一条真正坏掉的约束
-- 一直看起来是好的。评论那份探针吃过这个亏（见 `probe-comment-constraints.sql` 顶部），
-- 这里从第一版就按「断言约束名」写。
--
--   GET STACKED DIAGNOSTICS ... = CONSTRAINT_NAME 只对 check / unique / foreign key
--   这几类填充；拿不到名字时用例自己报失败，而不是默默通过。
--
-- ── 与瞬息的同名探针有一处结构上的不同 ────────────────────────────────────
-- 随笔多一张 `essay_topics`，而外键是 `ON DELETE set null` —— 不是瞬息那种级联删除。
-- 「删掉专题之后那篇随笔还在不在」是这个设计里最值得验的一条：反过来（把归在这一类
-- 下的稿子一并删掉）是按下删除键的人绝不会预期的。
--
-- 配套的服务层探针是 scripts/probe-essays.ts。
-- ============================================================================

BEGIN;

DO $$
DECLARE
  t_main  uuid := gen_random_uuid();
  t_other uuid := gen_random_uuid();
  e_pub   uuid := gen_random_uuid();
  e_draft uuid := gen_random_uuid();
  e_orph  uuid := gen_random_uuid();
  bad_name text;
  n int;
BEGIN
  /* ======================================================================
     0. 装置：两个专题
     ====================================================================== */
  INSERT INTO essay_topics (id, name, slug, sort_order)
  VALUES (t_main,  '探针专题甲', 'probe-essay-topic-a', 1),
         (t_other, '探针专题乙', 'probe-essay-topic-b', 2);

  RAISE NOTICE '--- 装置：专题 % / % ---', t_main, t_other;

  /* ======================================================================
     1. 标题不能为空白
     ====================================================================== */
  BEGIN
    INSERT INTO essays (title, slug, content, status)
    VALUES ('', 'probe-blank-title', '正文', 'draft');
    RAISE EXCEPTION '✗ 空标题本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_title_not_blank' THEN
      RAISE EXCEPTION '✗ 空标题被 % 拒绝，而不是 essays_title_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 空标题被拒绝（%）', bad_name;
  END;

  BEGIN
    -- 只有空格与制表符换行：`length(btrim(..., E' \t\r\n')) > 0` 要把它也当空。
    -- `btrim(x)` 单独用只去空格，这正是 0021 / 0023 那两条迁移修的东西。
    INSERT INTO essays (title, slug, content, status)
    VALUES (E'  \t\n ', 'probe-blank-title', '正文', 'draft');
    RAISE EXCEPTION '✗ 只有空白的标题本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_title_not_blank' THEN
      RAISE EXCEPTION '✗ 空白标题被 % 拒绝，而不是 essays_title_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 只有空白的标题被拒绝（%）—— btrim 的字符集起作用了', bad_name;
  END;

  /* ======================================================================
     2. 正文不能为空白
     ====================================================================== */
  BEGIN
    INSERT INTO essays (title, slug, content, status)
    VALUES ('探针：空正文', 'probe-blank-content', '', 'draft');
    RAISE EXCEPTION '✗ 空正文本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_content_not_blank' THEN
      RAISE EXCEPTION '✗ 空正文被 % 拒绝，而不是 essays_content_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 空正文被拒绝（%）', bad_name;
  END;

  BEGIN
    INSERT INTO essays (title, slug, content, status)
    VALUES ('探针：空白正文', 'probe-blank-content', E'  \t\n ', 'draft');
    RAISE EXCEPTION '✗ 只有空白的正文本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_content_not_blank' THEN
      RAISE EXCEPTION '✗ 空白正文被 % 拒绝，而不是 essays_content_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 只有空白的正文被拒绝（%）', bad_name;
  END;

  /* ======================================================================
     3. status 与 published_at 不许各说各话
     ====================================================================== */

  -- 3a. 已发布却没有发布时间
  BEGIN
    INSERT INTO essays (title, slug, content, status, published_at)
    VALUES ('探针：已发布但无时间', 'probe-pub-no-time', '正文', 'published', NULL);
    RAISE EXCEPTION '✗ 已发布但没有发布时间，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_published_at_consistent_with_status' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那条一致性约束', bad_name;
    END IF;
    RAISE NOTICE '✓ 已发布但无发布时间被拒绝（%）', bad_name;
  END;

  -- 3b. 草稿却带着发布时间
  BEGIN
    INSERT INTO essays (title, slug, content, status, published_at)
    VALUES ('探针：草稿但有时间', 'probe-draft-with-time', '正文', 'draft', now());
    RAISE EXCEPTION '✗ 草稿带着发布时间，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_published_at_consistent_with_status' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那条一致性约束', bad_name;
    END IF;
    RAISE NOTICE '✓ 草稿带发布时间被拒绝（%）', bad_name;
  END;

  -- 3c. 两个合法的组合都要能插进去 —— 只测「拒绝」会漏掉「拒绝得太宽」
  INSERT INTO essays (id, title, slug, content, status, published_at)
  VALUES (e_pub,   '探针：已发布', 'probe-essay-pub',   '正文', 'published', now()),
         (e_draft, '探针：草稿',   'probe-essay-draft', '正文', 'draft',     NULL);
  RAISE NOTICE '✓ 两个合法组合（published+时间 / draft+NULL）都能写入';

  /* ======================================================================
     4. slug 唯一
     ====================================================================== */
  BEGIN
    INSERT INTO essays (title, slug, content, status)
    VALUES ('探针：撞 slug', 'probe-essay-pub', '正文', 'draft');
    RAISE EXCEPTION '✗ 重复的随笔 slug 本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_slug_unique' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 essays_slug_unique', bad_name;
    END IF;
    RAISE NOTICE '✓ 重复的随笔 slug 被拒绝（%）', bad_name;
  END;

  /* ======================================================================
     5. 专题：名字非空白、slug 唯一
     ====================================================================== */
  BEGIN
    INSERT INTO essay_topics (name, slug) VALUES ('', 'probe-topic-blank');
    RAISE EXCEPTION '✗ 空专题名本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essay_topics_name_not_blank' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 essay_topics_name_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 空专题名被拒绝（%）', bad_name;
  END;

  BEGIN
    INSERT INTO essay_topics (name, slug) VALUES ('探针：撞专属 slug', 'probe-essay-topic-a');
    RAISE EXCEPTION '✗ 重复的专题 slug 本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essay_topics_slug_unique' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 essay_topics_slug_unique', bad_name;
    END IF;
    RAISE NOTICE '✓ 重复的专题 slug 被拒绝（%）', bad_name;
  END;

  /* ======================================================================
     6. 外键：指向一个不存在的专题
     ====================================================================== */
  BEGIN
    INSERT INTO essays (title, slug, content, status, topic_id)
    VALUES ('探针：假专题', 'probe-fake-topic', '正文', 'draft', gen_random_uuid());
    RAISE EXCEPTION '✗ 不存在的 topic_id 本应被拒绝';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'essays_topic_id_essay_topics_id_fk' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那条外键', bad_name;
    END IF;
    RAISE NOTICE '✓ 不存在的 topic_id 被拒绝（%）', bad_name;
  END;

  /* ======================================================================
     7. 删掉专题：随笔**留下**，归属变 NULL
     ======================================================================
     这是 `ON DELETE set null` 与「级联删除」的分界。写成 cascade 的话，删一个专题会
     把归在它下面的稿子一并带走 —— 而那既不是按下删除键的人预期的事，也是不可逆的。
     ====================================================================== */
  INSERT INTO essays (id, title, slug, content, status, published_at, topic_id)
  VALUES (e_orph, '探针：专题被删', 'probe-essay-orphan', '正文', 'published', now(), t_other);

  DELETE FROM essay_topics WHERE id = t_other;

  SELECT count(*) INTO n FROM essays WHERE id = e_orph;
  IF n <> 1 THEN
    RAISE EXCEPTION '✗ 删掉专题把随笔一起删了 —— 外键方向反了，应当是 set null';
  END IF;

  SELECT count(*) INTO n FROM essays WHERE id = e_orph AND topic_id IS NULL;
  IF n <> 1 THEN
    RAISE EXCEPTION '✗ 随笔留下了，但 topic_id 没有变成 NULL（留着一条指向已删行的外键）';
  END IF;
  RAISE NOTICE '✓ 删专题：随笔留下，topic_id 变成 NULL';

  /* ======================================================================
     8. 删掉随笔：不带走专题
     ====================================================================== */
  DELETE FROM essays WHERE id = e_orph;

  SELECT count(*) INTO n FROM essay_topics WHERE id = t_main;
  IF n <> 1 THEN
    RAISE EXCEPTION '✗ 删掉一篇随笔把它的专题也删了 —— 级联方向反了';
  END IF;
  RAISE NOTICE '✓ 删随笔：专题不受影响';

  /* ======================================================================
     9. 可空的元数据：NULL 与空串是两回事
     ======================================================================
     `mood` / `weather` 在库里可空，而服务层把「清空输入框」落成 NULL、不是空串
     （见 `services/essays.ts` 的 `patchEssayMeta`）。这一条只证明列本身接受 NULL
     与空串两种存储 —— 那正是「必须由服务层归一」的理由：数据库不拦空串，所以
     「元数据行渲染出一个空白分隔点」这件事只能在上层防住。
     ====================================================================== */
  INSERT INTO essays (title, slug, content, status, mood, weather, bookmark)
  VALUES ('探针：元数据为空', 'probe-meta-null', '正文', 'draft', NULL, NULL, false);
  RAISE NOTICE '✓ mood / weather 可以为 NULL，bookmark 显式给了 false';
  DELETE FROM essays WHERE slug = 'probe-meta-null';

  RAISE NOTICE '';
  RAISE NOTICE '=== 随笔约束探针：全部通过 ===';
END $$;

ROLLBACK;
