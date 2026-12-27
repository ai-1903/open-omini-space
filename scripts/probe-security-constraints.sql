-- ============================================================================
--  安全事件与主体两张表的约束探针：证明每一条约束**真的会响**
-- ============================================================================
-- 跑法（整个事务以 ROLLBACK 结束，不留痕）：
--
--   docker exec -i icerya-space-db psql -U icerya -d icerya_space \
--     < scripts/probe-security-constraints.sql
--
-- ── 这张表上最容易「写在那里但不生效」的是哪几条 ───────────────────────────
-- 不是 NOT NULL 那种，而是这三条，因为它们的失败是**静默**的：
--
--   1. `security_subjects_key_matches_kind` —— kind 决定正向加分的权重
--      （user 1.0 / device 0.4 / ip 0.1）。两者对不上时，一个身份会按错误的速率
--      涨分，而界面上任何地方都看不出来。它是本文件里最值得钉住的一条。
--   2. `security_events_kind_known` —— kind 存错会让一条事件在后台日志里归错大类，
--      而分类是给人看的，没人会去核对数字。
--   3. `expires_at` 没有默认值 —— 有默认值的话，一次漏写的插入会得到一条「今天到期」
--      的日志，它**静默地什么都不留下**。所以这里专门断言「不写它会被拒」。
--
-- 每个「应被拒」的用例都打印**是哪一条约束拒的** —— 一个被别的约束拦下的测试等于
-- 没测（这句话是从 probe-comment-constraints.sql 抄来的，那个坑那次真的踩到了）。
--
-- 配套的服务层探针是 scripts/probe-security-events.ts。
-- ============================================================================

BEGIN;

DO $$
DECLARE
  /*
    变量的名字不能叫 `uid` —— `users` 表有一列就叫这个，于是 `DELETE FROM users
    WHERE id = uid` 里那个 `uid` 会被 Postgres 判成歧义列引用而报错。第一版就是这么
    炸的，而且症状是「用例 12 到 14 根本没跑」，不是「结果不对」。
  */
  probe_uid uuid;
  sid uuid := gen_random_uuid();
  eid uuid := gen_random_uuid();
  n int;
BEGIN
  /* 造一个临时用户，用来验「删用户之后事件还在、只是 user_id 变空」。 */
  INSERT INTO users (username, email, nickname, password_hash)
  VALUES ('probe-security-user', 'probe-security@example.invalid', '探针', 'x')
  RETURNING id INTO probe_uid;

  RAISE NOTICE '--- 样本：用户=% ---', probe_uid;

  /* ------------------------------------------------------------------ */
  /* 合法的插入                                                          */
  /* ------------------------------------------------------------------ */

  INSERT INTO security_events (id, type, kind, user_id, device_id, ip_bucket, occurred_at, expires_at)
  VALUES (eid, 'captcha.rejected', 'negative', probe_uid, 'dev-1', '203.0.113.0/24', now(), now() + interval '180 days');
  RAISE NOTICE '1  插入一条完整事件 ............... PASS';

  INSERT INTO security_subjects (id, subject_key, kind)
  VALUES (sid, 'device:abc', 'device');
  RAISE NOTICE '2  插入一个设备主体 ............... PASS';

  /* 三种 kind 各插一个，证明前缀规则对每一种都成立（而不是只对 device 成立）。 */
  INSERT INTO security_subjects (subject_key, kind) VALUES ('user:' || probe_uid::text, 'user');
  INSERT INTO security_subjects (subject_key, kind) VALUES ('ip:203.0.113.0/24', 'ip');
  RAISE NOTICE '3  user / ip 两种前缀也能插 ....... PASS';

  /* ------------------------------------------------------------------ */
  /* 应当被拒绝的用例                                                    */
  /* ------------------------------------------------------------------ */

  /*
    关键：**整列不写**，其余部分全部合法。

    这一条验的是「没有兜底默认值」——如果建表时写了 `.defaultNow()`，这一句会成功，
    插入一条今天到期的日志，而它静默地什么都不留下。显式给个值再插入是测不到这件事的
    （第一版就是这么写的，于是它顺利插入、用例报 FAIL，而 FAIL 的原因是用例自己写错了）。
  */
  BEGIN
    INSERT INTO security_events (type, kind)
    VALUES ('captcha.rejected', 'negative');
    RAISE NOTICE '4  整列不写 expires_at ........... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '4  整列不写 expires_at 被拒 ...... PASS [%]', SQLERRM;
  END;

  BEGIN
    INSERT INTO security_events (type, kind, expires_at)
    VALUES ('captcha.rejected', 'negative', NULL);
    RAISE NOTICE '5  expires_at 显式给 NULL ......... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '5  expires_at 显式给 NULL 被拒 ... PASS [%]', SQLERRM;
  END;

  BEGIN
    INSERT INTO security_events (type, kind, expires_at)
    VALUES ('captcha.rejected', 'spammy', now() + interval '1 day');
    RAISE NOTICE '6  事件的 kind 是编的 ............. FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '6  事件的 kind 是编的 被拒 ....... PASS [%]', SQLERRM;
  END;

  BEGIN
    INSERT INTO security_subjects (subject_key, kind) VALUES ('device:dup', 'device');
    INSERT INTO security_subjects (subject_key, kind) VALUES ('device:dup', 'device');
    RAISE NOTICE '7  同一个 subject_key 插两次 ...... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '7  同一个 subject_key 插两次 被拒 . PASS [%]', SQLERRM;
  END;

  /*
    前缀**故意与 kind 一致**（`bot:` 配 `bot`），否则先响的会是前缀那条 CHECK ——
    那正是这个文件开头警告的「被别的约束拦下的测试等于没测」。第一版写的是
    `('nonsense:x', 'device')`，然后打印出来的确实是 `key_matches_kind`，
    而用例声称它测的是 `kind_known`。
  */
  BEGIN
    INSERT INTO security_subjects (subject_key, kind) VALUES ('bot:abc', 'bot');
    RAISE NOTICE '8  主体 kind 是编的 ............... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '8  主体 kind 是编的 被拒 ......... PASS [%]', SQLERRM;
  END;

  /*
    这两条是**最要命**的：kind 说 device、key 却说 user，于是正向加分按 0.4 还是 1.0
    算就取决于读的人信哪一个。两个方向都测，因为 LIKE 只在一个方向上不成立。
  */
  BEGIN
    INSERT INTO security_subjects (subject_key, kind) VALUES ('user:abc', 'device');
    RAISE NOTICE '9  key 说 user、kind 说 device ..... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '9  key 说 user、kind 说 device 被拒 PASS [%]', SQLERRM;
  END;

  BEGIN
    INSERT INTO security_subjects (subject_key, kind) VALUES ('device:abc', 'user');
    RAISE NOTICE '10 key 说 device、kind 说 user ..... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '10 key 说 device、kind 说 user 被拒 PASS [%]', SQLERRM;
  END;

  /* 前缀必须整段相等 —— `device` 开头但其实是别的词，也应当被拒。 */
  BEGIN
    INSERT INTO security_subjects (subject_key, kind) VALUES ('deviceish:abc', 'device');
    RAISE NOTICE '11 前缀只是开头像（deviceish）..... FAIL 竟然插进去了';
  EXCEPTION WHEN others THEN RAISE NOTICE '11 前缀只是开头像（deviceish）被拒 PASS [%]', SQLERRM;
  END;

  /* ------------------------------------------------------------------ */
  /* 级联方向                                                            */
  /* ------------------------------------------------------------------ */

  /*
    删掉用户之后，他产生的事件**必须还在**，只是 user_id 变空。

    反过来（连带删掉）会让「这个人干了什么」在他注销时整体消失 —— 那正是最需要
    保留的一段记录。而 `on delete set null` 是很容易写成 `cascade` 的一处。
  */
  DELETE FROM users WHERE id = probe_uid;

  SELECT count(*) INTO n FROM security_events WHERE id = eid;
  IF n = 1 THEN RAISE NOTICE '12 删用户后事件仍在 ............... PASS';
  ELSE RAISE NOTICE '12 删用户后事件仍在 ............... FAIL 事件跟着没了';
  END IF;

  SELECT count(*) INTO n FROM security_events WHERE id = eid AND user_id IS NULL;
  IF n = 1 THEN RAISE NOTICE '13 事件的 user_id 被置空 .......... PASS';
  ELSE RAISE NOTICE '13 事件的 user_id 被置空 .......... FAIL 还挂着一个不存在的用户';
  END IF;

  /*
    反过来：删除主体**不该**影响事件 —— 两张表之间根本没有外键，事件的特征是三个
    平铺的列而不是指向 subject 的引用。这一条证明那个设计意图确实成立。
  */
  DELETE FROM security_subjects WHERE id = sid;

  SELECT count(*) INTO n FROM security_events WHERE id = eid;
  IF n = 1 THEN RAISE NOTICE '14 删主体不影响事件 ............... PASS';
  ELSE RAISE NOTICE '14 删主体不影响事件 ............... FAIL 事件被带走了';
  END IF;

  RAISE NOTICE '--- 以上全部以 ROLLBACK 结束，不留痕 ---';
END $$;

ROLLBACK;
