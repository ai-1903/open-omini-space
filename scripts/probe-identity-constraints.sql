-- ============================================================================
--  统一身份中心的约束探针：证明每一条约束**真的会响**
-- ============================================================================
-- 跑法（整个事务以 ROLLBACK 结束，不留痕）：
--
--   docker exec -i icerya-space-db psql -U icerya -d icerya_space \
--     < scripts/probe-identity-constraints.sql
--
-- ── 每条用例都要断言「是**哪一条**约束拒的」────────────────────────────────
-- 这是本项目从 `probe-comment-constraints.sql` 的教训里定下的规矩：一条写错名字、
-- 写错列、或被别的约束顺手拦下的用例，**等于没测** —— 它会让一条坏掉的约束一直
-- 看起来是好的。所以每条用例都取 CONSTRAINT_NAME 并逐字比对。
--
-- ── 这里有几条是「反方向」的用例 ──────────────────────────────────────────
-- 例如 `identity_clients_secret_matches_type` 是个双向等式，只测一个方向的话，
-- 把条件写成恒真的 `clientSecretHash IS NULL` 也能通过。所以两个方向都写。
--
-- 配套的纯函数探针是 scripts/probe-identity-crypto.ts。
-- ============================================================================

BEGIN;

DO $$
DECLARE
  prod  uuid := gen_random_uuid();
  prod2 uuid := gen_random_uuid();
  usr   uuid := gen_random_uuid();
  bad_name text;
  ok boolean;
  casc_client text;
  n int;
BEGIN

  /* ======================================================================
     夹具：一个探针用户 + 两个探针产品
     ======================================================================
     用户**不提供 password_hash** —— 这本身就在验证「它现在是可空的」，
     那条断言放在最后再单独说一次。
     ====================================================================== */
  INSERT INTO users (id, username, email, nickname)
  VALUES (
    usr,
    'probe-id-' || substr(usr::text, 1, 8),
    'probe-id-' || substr(usr::text, 1, 8) || '@example.invalid',
    '身份探针'
  );

  INSERT INTO identity_products (id, slug, name)
  VALUES (prod,  'probe-' || substr(prod::text, 1, 8),  '探针产品 A'),
         (prod2, 'probe-' || substr(prod2::text, 1, 8), '探针产品 B');

  RAISE NOTICE '--- 夹具：用户=% 产品=%/% ---', usr, prod, prod2;

  /* ======================================================================
     1. identity_products
     ====================================================================== */

  BEGIN
    INSERT INTO identity_products (slug, name) VALUES (E' \t\n ', '空白 slug');
    RAISE EXCEPTION '✗ 只有空白字符的 slug 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_products_slug_not_blank' THEN
      RAISE EXCEPTION '✗ 空白 slug 被 % 拒绝，而不是 identity_products_slug_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 空白 slug 被拒绝（%）', bad_name;
  END;

  BEGIN
    INSERT INTO identity_products (slug, name) VALUES ('probe-dup-slug', 'x');
    INSERT INTO identity_products (slug, name) VALUES ('probe-dup-slug', 'y');
    RAISE EXCEPTION '✗ 重复 slug 本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_products_slug_unique' THEN
      RAISE EXCEPTION '✗ 重复 slug 被 % 拒绝，而不是 identity_products_slug_unique', bad_name;
    END IF;
    RAISE NOTICE '✓ 重复 slug 被拒绝（%）', bad_name;
  END;

  /* ======================================================================
     2. identity_clients：secret 与 client_type 必须一致（**两个方向**）
     ====================================================================== */

  -- 方向一：public 却带了 secret
  BEGIN
    INSERT INTO identity_clients (product_id, client_id, client_secret_hash, name, client_type)
    VALUES (prod, 'probe-c1', 'has-a-secret', '公钥端', 'public');
    RAISE EXCEPTION '✗ public 类型带 secret 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_clients_secret_matches_type' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_clients_secret_matches_type', bad_name;
    END IF;
    RAISE NOTICE '✓ public 类型带 secret 被拒绝（%）', bad_name;
  END;

  -- 方向二：confidential 却没有 secret（少了这一条，把等式写成 `secret IS NULL` 也能过）
  BEGIN
    INSERT INTO identity_clients (product_id, client_id, name, client_type)
    VALUES (prod, 'probe-c2', '机密端却没有 secret', 'confidential');
    RAISE EXCEPTION '✗ confidential 类型缺 secret 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_clients_secret_matches_type' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_clients_secret_matches_type', bad_name;
    END IF;
    RAISE NOTICE '✓ confidential 缺 secret 被拒绝（%）', bad_name;
  END;

  -- 合法的两种组合都要能进去（否则上面的「被拒绝」可能只是因为写法普遍不合法）
  --
  -- ⚠️ 机密端**必须**带 secret。第一版这里漏了，当场被上面那条约束拦下 ——
  -- 而那正是它该做的。**夹具错了就修夹具，不要为了让它过去而放宽约束。**
  INSERT INTO identity_clients (product_id, client_id, name, client_type, client_secret_hash)
  VALUES (prod, 'probe-c3', '合法的机密端', 'confidential', '一个已经哈希过的凭据'),
         (prod, 'probe-c4', '合法的公钥端', 'public', NULL);
  RAISE NOTICE '✓ 两种合法的 client_type 组合都能写入';

  /* -------- jsonb 列必须是数组 -------- */

  BEGIN
    UPDATE identity_clients SET redirect_uris = '{"a": 1}'::jsonb WHERE client_id = 'probe-c3';
    RAISE EXCEPTION '✗ redirect_uris 存对象本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_clients_redirect_uris_is_array' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_clients_redirect_uris_is_array', bad_name;
    END IF;
    RAISE NOTICE '✓ redirect_uris 存对象被拒绝（%）', bad_name;
  END;

  BEGIN
    UPDATE identity_clients SET allowed_origins = '"https://x"'::jsonb WHERE client_id = 'probe-c3';
    RAISE EXCEPTION '✗ allowed_origins 存标量本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_clients_origins_is_array' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_clients_origins_is_array', bad_name;
    END IF;
    RAISE NOTICE '✓ allowed_origins 存标量被拒绝（%）', bad_name;
  END;

  -- 空白名字（含制表符与换行 —— btrim 的默认行为只去空格，见 schema.ts 顶部）
  BEGIN
    INSERT INTO identity_clients (product_id, client_id, name, client_type)
    VALUES (prod, 'probe-c5', E'  \t\n ', 'public');
    RAISE EXCEPTION '✗ 只有空白的应用名本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_clients_name_not_blank' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_clients_name_not_blank', bad_name;
    END IF;
    RAISE NOTICE '✓ 空白应用名被拒绝（%）', bad_name;
  END;

  -- 外键：产品必须存在
  BEGIN
    INSERT INTO identity_clients (product_id, client_id, name, client_type)
    VALUES (gen_random_uuid(), 'probe-c6', '孤儿应用', 'public');
    RAISE EXCEPTION '✗ 指向不存在产品的应用本应被拒绝';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_clients_product_id_identity_products_id_fk' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是那个外键', bad_name;
    END IF;
    RAISE NOTICE '✓ 孤儿应用被外键拒绝（%）', bad_name;
  END;

  /* ======================================================================
     3. identity_interkeys：direction 与 remote_issuer 必须一致（**两个方向**）
     ====================================================================== */

  /*
    ⚠️ 2026-09-12：两个方向的凭据**存在不同的列里**（迁移 0026）。

      inbound   → secret_hash（我只验证别人给我的，哈希够用）
      outbound  → secret_encrypted（我要向别人出示，必须能读回原文）

    所以下面每条夹具体都要给对列 —— 给错列会撞上另一条约束，而那种「被别的
    约束拦下」的用例等于没测。
  */

  BEGIN
    -- 形状合法（outbound 带密文），只缺 remote_issuer。
    INSERT INTO identity_interkeys (label, key_id, secret_encrypted, direction)
    VALUES ('出站缺对端', 'probe-k1', 'enc:v2:x', 'outbound');
    RAISE EXCEPTION '✗ outbound 缺 remote_issuer 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_interkeys_remote_matches_direction' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_interkeys_remote_matches_direction', bad_name;
    END IF;
    RAISE NOTICE '✓ outbound 缺对端被拒绝（%）', bad_name;
  END;

  BEGIN
    INSERT INTO identity_interkeys (label, key_id, secret_hash, direction, remote_issuer)
    VALUES ('入站却带了对端', 'probe-k2', 'hash', 'inbound', 'https://other.example');
    RAISE EXCEPTION '✗ inbound 带 remote_issuer 本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_interkeys_remote_matches_direction' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_interkeys_remote_matches_direction', bad_name;
    END IF;
    RAISE NOTICE '✓ inbound 带对端被拒绝（%）', bad_name;
  END;

  /* ---- 凭据列与方向必须对应（两个方向各测一次）------------------------- */

  BEGIN
    -- inbound 却带了**可解密的**密文：别人的 secret 落在我们库里、而且我们能读出来。
    INSERT INTO identity_interkeys (label, key_id, secret_encrypted, direction)
    VALUES ('入站却存密文', 'probe-k4', 'enc:v2:x', 'inbound');
    RAISE EXCEPTION '✗ inbound 带密文本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_interkeys_secret_matches_direction' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_interkeys_secret_matches_direction', bad_name;
    END IF;
    RAISE NOTICE '✓ inbound 存密文被拒绝（%）', bad_name;
  END;

  BEGIN
    -- outbound 却只有哈希：从站根本连不上主站，而这要等到有人真去连才发现。
    INSERT INTO identity_interkeys (label, key_id, secret_hash, direction, remote_issuer)
    VALUES ('出站却只有哈希', 'probe-k5', 'hash', 'outbound', 'https://other.example');
    RAISE EXCEPTION '✗ outbound 只带哈希本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_interkeys_secret_matches_direction' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_interkeys_secret_matches_direction', bad_name;
    END IF;
    RAISE NOTICE '✓ outbound 只带哈希被拒绝（%）', bad_name;
  END;

  /* ---- 两种方向的合法形状 ------------------------------------------------ */

  BEGIN
    INSERT INTO identity_interkeys (label, key_id, secret_encrypted, direction, remote_issuer)
    VALUES ('合规出站', 'probe-k3', 'enc:v2:x', 'outbound', 'https://other.example');
    RAISE NOTICE '✓ 合法的 outbound（密文 + 对端）能写入';
  END;

  BEGIN
    INSERT INTO identity_interkeys (label, key_id, secret_hash, direction)
    VALUES ('合法入站', 'probe-k6', 'hash', 'inbound');
    RAISE NOTICE '✓ 合法的 inbound（只有哈希）能写入';
  END;

  BEGIN
    INSERT INTO identity_interkeys (label, key_id, secret_hash, direction)
    VALUES ('重复 key_id', 'probe-k6', 'hash', 'inbound');
    RAISE EXCEPTION '✗ 重复 key_id 本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_interkeys_key_id_unique' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_interkeys_key_id_unique', bad_name;
    END IF;
    RAISE NOTICE '✓ 重复 key_id 被拒绝（%）', bad_name;
  END;

  /* ======================================================================
     4. identity_tokens：撤销状态必须自洽（**两个方向**）
     ====================================================================== */

  BEGIN
    INSERT INTO identity_tokens (token_hash, kind, client_id, user_id, expires_at, revoked_at)
    VALUES ('probe-t1', 'access', 'probe-c3', usr, now() + interval '1 hour', now());
    RAISE EXCEPTION '✗ 有 revoked_at 却没理由，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_tokens_revocation_consistent' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_tokens_revocation_consistent', bad_name;
    END IF;
    RAISE NOTICE '✓ 有撤销时间却没理由被拒绝（%）', bad_name;
  END;

  BEGIN
    INSERT INTO identity_tokens (token_hash, kind, client_id, user_id, expires_at, revoked_reason)
    VALUES ('probe-t2', 'access', 'probe-c3', usr, now() + interval '1 hour', '用户登出');
    RAISE EXCEPTION '✗ 有理由却没 revoked_at，本应被拒绝';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_tokens_revocation_consistent' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_tokens_revocation_consistent', bad_name;
    END IF;
    RAISE NOTICE '✓ 有撤销理由却没时间被拒绝（%）', bad_name;
  END;

  BEGIN
    INSERT INTO identity_tokens (token_hash, kind, client_id, user_id, expires_at)
    VALUES ('probe-t3', 'access', 'probe-c3', usr, now() + interval '1 hour');
    RAISE NOTICE '✓ 未撤销的令牌能写入（两个撤销列都为空）';
  END;

  /* ======================================================================
     5. identity_consents：部分唯一索引 —— **撤销之后必须能重新授权**
     ======================================================================
     这一节测的是索引上那个 `WHERE revoked_at IS NULL`。少了它，一个用户撤权之后
     就再也授权不了同一个应用（第二行会被唯一索引挡下），而报错信息会指向
     「已存在」—— 与真实原因完全无关。
     ====================================================================== */

  INSERT INTO identity_consents (user_id, client_id, scopes)
  VALUES (usr, 'probe-c3', '["openid"]'::jsonb);

  BEGIN
    INSERT INTO identity_consents (user_id, client_id, scopes)
    VALUES (usr, 'probe-c3', '["openid"]'::jsonb);
    RAISE EXCEPTION '✗ 同一用户对同一应用的第二条**有效**授权本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_consents_active_unique' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_consents_active_unique', bad_name;
    END IF;
    RAISE NOTICE '✓ 重复的有效授权被拒绝（%）', bad_name;
  END;

  -- 撤销掉，再授一次 —— 这一次必须成功
  UPDATE identity_consents
     SET revoked_at = now()
   WHERE user_id = usr AND client_id = 'probe-c3' AND revoked_at IS NULL;

  BEGIN
    INSERT INTO identity_consents (user_id, client_id, scopes)
    VALUES (usr, 'probe-c3', '["openid", "profile"]'::jsonb);
    RAISE NOTICE '✓ 撤销之后可以重新授权（部分唯一索引的范围是对的）';
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION '✗ 撤销之后仍无法重新授权 —— 部分唯一索引的 WHERE 子句没生效';
  END;

  -- 不同应用之间互不影响
  INSERT INTO identity_consents (user_id, client_id, scopes)
  VALUES (usr, 'probe-c4', '["openid"]'::jsonb);
  RAISE NOTICE '✓ 同一用户对**另一个**应用的授权不受影响';

  /* ======================================================================
     6. identity_links：唯一性是 (issuer, subject)，不是 subject 单列
     ====================================================================== */

  INSERT INTO identity_links (user_id, remote_issuer, remote_subject)
  VALUES (usr, 'https://hub-a.example', 'subject-1');

  BEGIN
    INSERT INTO identity_links (user_id, remote_issuer, remote_subject)
    VALUES (usr, 'https://hub-a.example', 'subject-1');
    RAISE EXCEPTION '✗ 同一 issuer 下重复的 subject 本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_links_remote_unique' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_links_remote_unique', bad_name;
    END IF;
    RAISE NOTICE '✓ 重复的 (issuer, subject) 被拒绝（%）', bad_name;
  END;

  -- 换一个 issuer，同一个 subject 必须放行 —— 否则一台机器连两个身份中心就会撞
  BEGIN
    INSERT INTO identity_links (user_id, remote_issuer, remote_subject)
    VALUES (usr, 'https://hub-b.example', 'subject-1');
    RAISE NOTICE '✓ 不同 issuer 下的同名 subject 互不冲突';
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION '✗ 不同 issuer 的同名 subject 被误判为重复 —— 唯一性范围写宽了';
  END;

  /* ======================================================================
     7. identity_rate_limits：复合主键
     ====================================================================== */

  INSERT INTO identity_rate_limits (bucket_key, window_start, count)
  VALUES ('token:client:probe-c3', '2026-01-01 00:00:00+00', 1);

  BEGIN
    INSERT INTO identity_rate_limits (bucket_key, window_start, count)
    VALUES ('token:client:probe-c3', '2026-01-01 00:00:00+00', 1);
    RAISE EXCEPTION '✗ 同一桶同一窗口的第二行本应被拒绝';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS bad_name = CONSTRAINT_NAME;
    IF bad_name <> 'identity_rate_limits_pk' THEN
      RAISE EXCEPTION '✗ 被 % 拒绝，而不是 identity_rate_limits_pk', bad_name;
    END IF;
    RAISE NOTICE '✓ 同桶同窗口的重复计数被拒绝（%）', bad_name;
  END;

  -- 同一个桶的下一个窗口必须是另一行（否则固定窗口根本滚不动）
  INSERT INTO identity_rate_limits (bucket_key, window_start, count)
  VALUES ('token:client:probe-c3', '2026-01-01 00:01:00+00', 1);
  RAISE NOTICE '✓ 同一个桶的另一个窗口是独立的一行';

  /* ======================================================================
     7b. 删掉一个应用，它的授权码 / 令牌 / 授权记录要**一起走**
     ======================================================================
     这三条外键是 2026-09-12 补的（迁移 0025）。在此之前，那三列的
     `client_id` 都是裸 text —— 删应用之后它们会变成**孤儿，而且继续有效**：
     `findToken()` 只查 tokens 表，不看那个 client 还在不在。

     这一节测的是「级联真的生效」，而不只是「外键写在那里」。
     建一个应用、给它三样东西、删掉应用，三样都得没。
     ====================================================================== */

  casc_client := 'probe-casc-' || substr(gen_random_uuid()::text, 1, 8);

  INSERT INTO identity_clients (product_id, client_id, name, client_type, client_secret_hash)
  VALUES (prod, casc_client, '级联测试应用', 'confidential', 'hash');

  INSERT INTO identity_authorization_codes (code_hash, client_id, user_id, redirect_uri, expires_at)
  VALUES ('probe-casc-code', casc_client, usr, 'https://x.example/cb', now() + interval '1 hour');

  INSERT INTO identity_tokens (token_hash, kind, client_id, user_id, expires_at)
  VALUES ('probe-casc-token', 'access', casc_client, usr, now() + interval '1 hour');

  INSERT INTO identity_consents (user_id, client_id, scopes)
  VALUES (usr, casc_client, '["openid"]'::jsonb);

  -- 先确认夹具真的建起来了 —— 否则下面「删完是 0」可能只是因为它从来没建成。
  SELECT count(*) INTO n FROM identity_tokens WHERE client_id = casc_client;
  IF n <> 1 THEN
    RAISE EXCEPTION '✗ 夹具没建起来（令牌数=%）', n;
  END IF;

  DELETE FROM identity_clients WHERE client_id = casc_client;

  SELECT count(*) INTO n FROM identity_tokens WHERE client_id = casc_client;
  IF n <> 0 THEN
    RAISE EXCEPTION '✗ 删应用之后令牌还在（% 条）—— 外键没生效，而那些令牌仍然有效', n;
  END IF;
  RAISE NOTICE '✓ 删应用之后令牌一起走了（级联生效）';

  SELECT count(*) INTO n FROM identity_authorization_codes WHERE client_id = casc_client;
  IF n <> 0 THEN
    RAISE EXCEPTION '✗ 删应用之后授权码还在（% 条）', n;
  END IF;
  RAISE NOTICE '✓ 删应用之后授权码一起走了';

  SELECT count(*) INTO n FROM identity_consents WHERE client_id = casc_client;
  IF n <> 0 THEN
    RAISE EXCEPTION '✗ 删应用之后授权记录还在（% 条）', n;
  END IF;
  RAISE NOTICE '✓ 删应用之后授权记录一起走了';

  /* ======================================================================
     8. users 的两处改动真的落地了
     ====================================================================== */

  -- 夹具那个用户就是不带 password_hash 插进来的；这里再显式确认一次，
  -- 因为「插入成功」也可能只是因为约束没生效在别的地方。
  SELECT (password_hash IS NULL) INTO ok FROM users WHERE id = usr;
  IF NOT ok THEN
    RAISE EXCEPTION '✗ password_hash 仍不是可空 —— 纯 OIDC 用户插不进来';
  END IF;
  RAISE NOTICE '✓ users.password_hash 可空（纯 OIDC 用户能写入）';

  SELECT (binding_deadline IS NULL) INTO ok FROM users WHERE id = usr;
  IF NOT ok THEN
    RAISE EXCEPTION '✗ binding_deadline 的默认值不是 NULL';
  END IF;
  RAISE NOTICE '✓ users.binding_deadline 存在且默认为空';

  -- 但**本地用户仍然必须给密码**：这条保证在写入路径（services/users.ts），
  -- 不在数据库约束上。这里把它写下来，免得有人以为「列可空 = 可以不设密码」。
  RAISE NOTICE '（提示：password_hash 的可空是给 OIDC 用户的；本地注册仍必须写散列）';

  RAISE NOTICE '';
  RAISE NOTICE '=== 身份中心约束探针：全部通过 ===';
END $$;

ROLLBACK;
