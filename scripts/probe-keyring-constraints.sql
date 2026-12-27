-- ============================================================================
--  密钥环的约束探针：证明每一条约束**真的会响**
-- ============================================================================
-- 跑法（整个事务以 ROLLBACK 结束，不留痕）：
--
--   docker exec -i icerya-space-db psql -U icerya -d icerya_space \
--     < scripts/probe-keyring-constraints.sql
--
-- ── 每条用例都断言「是**哪一条**约束拒的」──────────────────────────────────
-- 与 `probe-identity-constraints.sql` 同一条规矩：一条写错名字、写错列、
-- 或被别的约束顺手拦下的用例**等于没测**。
--
-- ── ⚠️ 这里有几条是「**正方向**」：必须能插进去 ────────────────────────────
-- 这张表最要紧的性质不是「它会拒绝什么」，而是**它允许什么**：
--
--   · 同一把钥匙、**不同代的主密钥各包一份** —— 主密钥轮换能做到无停机，全靠这个
--   · 同一把钥匙、**不同的包法各一份** —— 标准保护 ⇄ 高级保护的切换，全靠这个
--
-- 把唯一索引写成 `key_id` 单列的话，上面两条都会被堵死 —— 而**其余每一条断言
-- 仍然全绿**（它们测的都是「拒绝」）。所以这两条正方向是这份文件里最值钱的部分。
-- ============================================================================

BEGIN;

DO $$
DECLARE
  bad text;
BEGIN

  /* ======================================================================
     1. 拒绝：形状不对的行
     ====================================================================== */

  -- generation 从 1 起
  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
    VALUES ('data', 0, 'probe:0', 'enc:v1:whatever', 'system', 'v1');
    RAISE EXCEPTION '✗ generation = 0 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_generation_positive' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_generation_positive', bad;
    END IF;
    RAISE NOTICE '✓ generation = 0 被拒绝（%）', bad;
  END;

  -- 四个 notBlank，逐个来（合成一条的话，改坏其中一个不会被发现）
  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
    VALUES ('   ', 1, 'probe:blank-name', 'enc:v1:x', 'system', 'v1');
    RAISE EXCEPTION '✗ 空白 name 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_name_not_blank' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_name_not_blank', bad;
    END IF;
    RAISE NOTICE '✓ 空白 name 被拒绝（%）', bad;
  END;

  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
    VALUES ('data', 1, E'\t\n ', 'enc:v1:x', 'system', 'v1');
    RAISE EXCEPTION '✗ 空白 key_id 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_key_id_not_blank' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_key_id_not_blank', bad;
    END IF;
    RAISE NOTICE '✓ 空白 key_id 被拒绝（%）', bad;
  END;

  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
    VALUES ('data', 1, 'probe:blank-wrapped', '  ', 'system', 'v1');
    RAISE EXCEPTION '✗ 空白 wrapped 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_wrapped_not_blank' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_wrapped_not_blank', bad;
    END IF;
    RAISE NOTICE '✓ 空白 wrapped 被拒绝（%）', bad;
  END;

  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
    VALUES ('data', 1, 'probe:blank-by', 'enc:v1:x', 'system', '');
    RAISE EXCEPTION '✗ 空白 wrapped_by 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_wrapped_by_not_blank' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_wrapped_by_not_blank', bad;
    END IF;
    RAISE NOTICE '✓ 空白 wrapped_by 被拒绝（%）', bad;
  END;

  /* ======================================================================
     2. 「退役了」与「什么时候退的」必须同时成立 —— **两个方向都测**

     这是一条双向等式。只测一个方向的话，把条件写成恒真的
     `retired_at IS NOT NULL` 也能全绿。
     ====================================================================== */

  -- 方向一：标了 retired 却没有时间戳
  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by, status)
    VALUES ('data', 1, 'probe:ret-1', 'enc:v1:x', 'system', 'v1', 'retired');
    RAISE EXCEPTION '✗ 标了 retired 却没有时间戳，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_retired_consistent' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_retired_consistent', bad;
    END IF;
    RAISE NOTICE '✓ retired 缺时间戳被拒绝（%）', bad;
  END;

  -- 方向二：时间戳在、状态却还是 active
  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by, status, retired_at)
    VALUES ('data', 1, 'probe:ret-2', 'enc:v1:x', 'system', 'v1', 'active', now());
    RAISE EXCEPTION '✗ 有时间戳却仍是 active，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_retired_consistent' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_retired_consistent', bad;
    END IF;
    RAISE NOTICE '✓ active 带退役时间戳被拒绝（%）', bad;
  END;

  /* ======================================================================
     3. 唯一索引：**重复的拒绝，不同的放行**
     ====================================================================== */

  INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
  VALUES ('data', 1, 'probe:dup', 'enc:v1:w1', 'system', 'v1');

  -- 三个键完全相同 → 拒绝
  BEGIN
    INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
    VALUES ('data', 1, 'probe:dup', 'enc:v1:w2', 'system', 'v1');
    RAISE EXCEPTION '✗ 完全重复的一份包装，本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad = CONSTRAINT_NAME;
    IF bad <> 'keyring_entries_wrap_unique' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 keyring_entries_wrap_unique', bad;
    END IF;
    RAISE NOTICE '✓ 重复的包装被拒绝（%）', bad;
  END;

  RAISE NOTICE '';
  RAISE NOTICE '── 以下三条是**正方向**：它们必须能插进去 ──';

  /*
    ★ 主密钥轮换的全部前提。

    换主密钥时，新的那一代要**再包一份**并与旧的一份**并存** —— 手上有哪把主密钥
    就解哪一份，于是任何时刻都不存在「读不出来」的窗口。唯一索引若写成对
    `key_id` 单列唯一，这一条会直接被拒；而上面每一条「拒绝」的断言**仍然全绿**。
  */
  INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
  VALUES ('data', 1, 'probe:dup', 'enc:v1:w3', 'system', 'v2');

  IF (SELECT count(*) FROM keyring_entries WHERE key_id = 'probe:dup' AND wrap_kind = 'system') <> 2 THEN
    RAISE EXCEPTION '✗ 同一把钥匙的 v1 / v2 两份包装本应并存';
  END IF;
  RAISE NOTICE '✓ ★ 同一把钥匙、不同代主密钥的包装可以并存（主密钥轮换靠它）';

  /*
    ★ 标准保护 ⇄ 高级保护的切换。

    两种包法各一份共存是切换过程中的正常状态：加完 `recovery` 那一份、还没删
    `system` 那一份。堵死它的话，切换就只能「先删后加」，而中间那一刻没人解得开。
  */
  INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by)
  VALUES ('data', 1, 'probe:dup', 'enc:v1:w4', 'recovery', 'recovery');

  IF (SELECT count(*) FROM keyring_entries WHERE key_id = 'probe:dup' AND generation = 1) <> 3 THEN
    RAISE EXCEPTION '✗ 两种包法本应共存';
  END IF;
  RAISE NOTICE '✓ ★ 同一把钥匙的 system / recovery 两份保管可以并存（保护级别切换靠它）';

  /* 正常退役（两个字段一起给）也应当放行 */
  INSERT INTO keyring_entries (name, generation, key_id, wrapped, wrap_kind, wrapped_by, status, retired_at)
  VALUES ('signing', 1, 'probe:retired-ok', 'enc:v1:x', 'system', 'v1', 'retired', now());

  RAISE NOTICE '✓ 正常退役（状态 + 时间戳齐全）可以写入';

  /* ======================================================================
     4. 新表是干净的（探针自己没留下东西）
     ====================================================================== */

  IF (SELECT count(*) FROM keyring_entries WHERE key_id LIKE 'probe:%') <> 4 THEN
    /* 报数必须与判据同口径：条件已收窄到 probe:% 时，报全表计数会误导排查方向。 */
    RAISE EXCEPTION '✗ 探针自建的行应当只留下 4 行（probe:dup 三份 + probe:retired-ok 一份），实际 %',
      (SELECT count(*) FROM keyring_entries WHERE key_id LIKE 'probe:%');
  END IF;
  RAISE NOTICE '✓ 探针写入的行数与预期一致（4）';

  RAISE NOTICE '';
  RAISE NOTICE '=== 密钥环约束探针：全部通过 ===';
END $$;

ROLLBACK;
