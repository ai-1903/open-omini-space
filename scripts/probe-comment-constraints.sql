-- ============================================================================
--  评论表的约束探针：证明每一条约束**真的会响**，而不只是"写在那里"
-- ============================================================================
-- 跑法（整个事务以 ROLLBACK 结束，不留痕）：
--
--   docker exec -i icerya-space-db psql -U icerya -d icerya_space \
--     < scripts/probe-comment-constraints.sql
--
-- ── 为什么必须是"证明会响"而不是"看着对" ─────────────────────────────────
-- 一条写错名字、写错列、或者被 MATCH SIMPLE 悄悄放行的约束，和一条正确的约束在
-- 建表语句里长得一模一样。所以每个用例都断言"这一句被拒绝"，并且打印**是哪一条
-- 约束拒的** —— 一个被别的约束拦下的测试等于没测。第一版就吃过这个亏：
-- "排他弧"那个用例用了一行匿名的、既没作者也没邮箱的数据，结果先被邮箱那条 CHECK
-- 拦下，排他弧一次都没被真正触发过。
--
-- 配套的服务层探针是 scripts/probe-comments.ts（可见性真值表与写入不变量）。
-- ============================================================================

BEGIN;

CREATE TEMP TABLE probe_ids AS
SELECT (SELECT id FROM articles LIMIT 1) AS a_id, (SELECT id FROM users LIMIT 1) AS u_id;

DO $$
DECLARE
  aid uuid; uid uuid;
  root1 uuid := gen_random_uuid();
  root2 uuid := gen_random_uuid();
  child1 uuid := gen_random_uuid();
  /*
    随笔一组用例共用一个临时随笔。声明在外层而不是各自的 BEGIN 块里：
    用例 16 要拿一篇真实存在的随笔去撞排他弧，而该篇由用例 15 插入。
  */
  tmp_eid uuid := gen_random_uuid();
  tmp_eroot uuid := gen_random_uuid();
  bad uuid;
  n int;
BEGIN
  SELECT a_id, u_id INTO aid, uid FROM probe_ids;
  RAISE NOTICE '--- 样本：文章=% 用户=% ---', aid, uid;
  IF aid IS NULL OR uid IS NULL THEN RAISE EXCEPTION '库里缺少文章或用户，无法测试'; END IF;

  /* 0. 两个根评论（匿名，带邮箱；登录用户） */
  INSERT INTO comments (id, article_id, root_id, depth, status, author_name, author_email, content)
  VALUES (root1, aid, root1, 0, 'approved', '路人甲', 'a@example.com', '第一层'),
         (root2, aid, root2, 0, 'approved', '路人乙', 'b@example.com', '另一个根');
  RAISE NOTICE '0  插入两个根评论 ................. PASS';

  /* 1. 子回复：root 与父一致 */
  INSERT INTO comments (id, article_id, parent_id, root_id, depth, status, user_id, author_name, content)
  VALUES (child1, aid, root1, root1, 1, 'approved', uid, '登录用户', '第二层');
  RAISE NOTICE '1  插入子回复(depth=1) ............ PASS';

  /* 2. 三层嵌套 */
  INSERT INTO comments (id, article_id, parent_id, root_id, depth, status, user_id, author_name, content)
  VALUES (gen_random_uuid(), aid, child1, root1, 2, 'approved', uid, '登录用户', '第三层');
  RAISE NOTICE '2  插入三层嵌套(depth=2) .......... PASS';

  /* 3. 悄悄话根评论（登录用户） */
  DECLARE wroot uuid := gen_random_uuid(); BEGIN
    INSERT INTO comments (id, article_id, root_id, depth, status, user_id, author_name, content)
    VALUES (wroot, aid, wroot, 0, 'whisper', uid, '登录用户', '悄悄话');
    RAISE NOTICE '3  插入悄悄话根评论 ............... PASS';
  END;

  /* ---- 下面是「应当被拒绝」的用例 ---- */

  /* 关键：这一行其余部分都合法（登录用户，所以不需要邮箱），只有「没挂对象」是错的 ——
     这样才只有排他弧那条 CHECK 能拦住它。用匿名行来测会先被邮箱那条拦下，等于没测。 */
  BEGIN
    bad := gen_random_uuid();
    INSERT INTO comments (id, root_id, depth, status, user_id, author_name, content)
    VALUES (bad, bad, 0, 'approved', uid, '登录用户', '没有挂到任何对象上');
    RAISE NOTICE '4  排他弧(一个对象都没给) ......... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '4  排他弧(一个对象都没给) 被拒 ..... PASS [%]', SQLERRM;
  END;

  BEGIN
    bad := gen_random_uuid();
    INSERT INTO comments (id, article_id, root_id, depth, status, author_name, content)
    VALUES (bad, aid, bad, 0, 'approved', '路人丙', '没填邮箱');
    RAISE NOTICE '5  匿名缺邮箱 ..................... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '5  匿名缺邮箱 被拒 ................ PASS [%]', SQLERRM;
  END;

  /* 关键用例：父与 root 都存在，但不在同一棵树上 —— 只有复合外键能拦 */
  BEGIN
    INSERT INTO comments (id, article_id, parent_id, root_id, depth, status, user_id, author_name, content)
    VALUES (gen_random_uuid(), aid, root1, root2, 1, 'approved', uid, 'x', 'x');
    RAISE NOTICE '6  串帖(父 root1 但自称 root2) ..... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '6  串帖(父 root1 但自称 root2) 被拒  PASS [%]', SQLERRM;
  END;

  BEGIN
    INSERT INTO comments (id, article_id, parent_id, root_id, depth, status, user_id, author_name, content)
    VALUES (gen_random_uuid(), aid, root1, root1, 1, 'whisper', uid, 'x', 'x');
    RAISE NOTICE '7  悄悄话带父评论 ................. FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '7  悄悄话带父评论 被拒 ............ PASS [%]', SQLERRM;
  END;

  BEGIN
    bad := gen_random_uuid();
    INSERT INTO comments (id, article_id, root_id, depth, status, author_name, author_email, content)
    VALUES (bad, aid, bad, 3, 'approved', 'x', 'x@e.com', 'x');
    RAISE NOTICE '8  根评论 depth=3 ................. FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '8  根评论 depth=3 被拒 ............ PASS [%]', SQLERRM;
  END;

  BEGIN
    bad := gen_random_uuid();
    INSERT INTO comments (id, article_id, root_id, depth, status, author_name, author_email, content)
    VALUES (bad, aid, bad, 0, 'approved', 'x', 'x@e.com', '    ');
    RAISE NOTICE '9  只有空白的正文 ................. FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '9  只有空白的正文 被拒 ............ PASS [%]', SQLERRM;
  END;

  /* 新增：根评论的 root_id 指向另一棵树（只有本行 CHECK 能拦） */
  BEGIN
    bad := gen_random_uuid();
    INSERT INTO comments (id, article_id, root_id, depth, status, author_name, author_email, content)
    VALUES (bad, aid, root2, 0, 'approved', 'x', 'x@e.com', 'x');
    RAISE NOTICE '12 根评论 root_id 指向别处 ........ FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '12 根评论 root_id 指向别处 被拒 .... PASS [%]', SQLERRM;
  END;

  /* ---- 级联 ---- */

  SELECT count(*) INTO n FROM comments WHERE root_id = root1;
  DELETE FROM comments WHERE id = root1;
  IF (SELECT count(*) FROM comments WHERE root_id = root1) = 0 THEN
    RAISE NOTICE '10 删根评论连带删掉整棵子树 ....... PASS (子树原有 % 条)', n - 1;
  ELSE
    RAISE NOTICE '10 删根评论连带删掉整棵子树 ....... FAIL 还有残留';
  END IF;

  /* 11. 删文章连带删掉它的评论（用一个临时文章，随事务回滚） */
  DECLARE
    tmp_aid uuid := gen_random_uuid();
    tmp_root uuid := gen_random_uuid();
  BEGIN
    INSERT INTO articles (id, title, slug, content, status, published_at)
    VALUES (tmp_aid, '探针文章', 'probe-tmp-' || substr(tmp_aid::text,1,8), 'x', 'published', now());
    INSERT INTO comments (id, article_id, root_id, depth, status, author_name, author_email, content)
    VALUES (tmp_root, tmp_aid, tmp_root, 0, 'approved', 'x', 'x@e.com', 'x');
    DELETE FROM articles WHERE id = tmp_aid;
    IF (SELECT count(*) FROM comments WHERE article_id = tmp_aid) = 0 THEN
      RAISE NOTICE '11 删文章连带删掉评论 ............. PASS';
    ELSE
      RAISE NOTICE '11 删文章连带删掉评论 ............. FAIL 留下孤儿评论';
    END IF;
  END;

  /*
    随笔（第三种目标），2026-09-19 扩列时补。

    用例 4 已经证明「一个对象都没给」会被拒，但当时是两列的年代。
    扩到三列之后必须重测同一条约束：num_nonnulls(a,b,c) = 1 与只写两项的写法，
    在差别上几乎看不出来，而后者会把随笔评论整批拒掉。

    编号从 15 起，因为上文已有一条标着「12」的用例（「根评论 root_id 指向别处」），
    该条夹在 9 与 10 之间，属于原有的编号错位。理顺该编号是单独一件事，
    不在此处一并做（改了会让「上次跑出来是几号失败」一类记忆对不上）。
  */

  /* 15. 位于随笔之下的评论能插进去 */
  BEGIN
    INSERT INTO essays (id, title, slug, content, status, published_at)
    VALUES (tmp_eid, '探针随笔', 'probe-tmp-' || substr(tmp_eid::text,1,8), 'x', 'published', now());

    INSERT INTO comments (id, essay_id, root_id, depth, status, author_name, author_email, content)
    VALUES (tmp_eroot, tmp_eid, tmp_eroot, 0, 'approved', 'x', 'x@e.com', 'x');

    SELECT num_nonnulls(article_id, moment_id, essay_id) INTO n
      FROM comments WHERE id = tmp_eroot;

    IF n = 1 THEN
      RAISE NOTICE '15 随笔目标可插入且恰好一列 ........ PASS';
    ELSE
      RAISE NOTICE '15 随笔目标可插入且恰好一列 ........ FAIL 非空列数=%', n;
    END IF;
  END;

  /* 关键用例：文章与随笔同时给出，扩列不能把该约束放松 */
  BEGIN
    bad := gen_random_uuid();
    INSERT INTO comments (id, article_id, essay_id, root_id, depth, status, user_id, author_name, content)
    VALUES (bad, aid, tmp_eid, bad, 0, 'approved', uid, '登录用户', '同时挂到文章与随笔上');
    RAISE NOTICE '16 排他弧(同时给文章与随笔) ........ FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '16 排他弧(同时给文章与随笔) 被拒 .... PASS [%]', SQLERRM;
  END;

  /* 17. 删除随笔连带删除对应评论，与用例 11 同一条保证，更换了目标列 */
  BEGIN
    DELETE FROM essays WHERE id = tmp_eid;
    IF (SELECT count(*) FROM comments WHERE essay_id = tmp_eid) = 0 THEN
      RAISE NOTICE '17 删随笔连带删掉评论 .............. PASS';
    ELSE
      RAISE NOTICE '17 删随笔连带删掉评论 .............. FAIL 留下孤儿评论';
    END IF;
  END;
END $$;

ROLLBACK;
