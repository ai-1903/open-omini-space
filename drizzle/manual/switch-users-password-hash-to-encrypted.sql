-- 人工切换迁移：口令散列（第三批）
--
--  文件名不带自动迁移的序号：本文件跟随的是自动迁移 0067（password_hash_enc 列），
-- 也就是自动序列的末条。人工件按名字读、按内容执行，不参与编号。
--
-- 与邮箱该件一样：本文件刻意不在 drizzle/meta/_journal.json 里，因此
-- drizzle-kit migrate 永远不会执行其 —— 其带 drop，按本项目的规矩必须由人挑时间执行。
--
-- ---
-- 先说清楚：单独执行本文件不会让口令变安全
-- ---
-- 截至提交（第三批落地时），三处写入点（建号、本人改口令、管理员重置口令）都还在
-- 双写旧明文列。也就是说：
--
--   · 本文件唯一能做的事是删掉明文列；
--   · 在「停写旧列」该批代码上线之前删其，写入会直接失败（列不存在）；
--   · 删掉之后，「库被单独拿走时无可离线爆破的对象」才真正成立。
--
-- 「停写旧列」是另一批代码的事（把三处写入点的 `passwordHash` 从 values/set 里
-- 去掉，只写 password_hash_enc），至今尚未实现。
--
-- 与邮箱该件的差别：`password_hash` 本来就可空、也无任何索引或 CHECK，
-- 所以此处无「放开 NOT NULL」「删旧唯一索引」该两步，只剩删列。
--
-- ---
-- 前置条件（缺一条都不要动手）
-- ---
--   1. 「停写旧列」该批代码已上线（今天还不成立）；
--   2. 回填已执行完并报告「剩余未回填 0」：
--      NODE_OPTIONS=--conditions=react-server npx tsx scripts/backfill-user-protected-fields.ts --apply
--   3. 两条路径各验一次：本地口令登录、找回密码改口令（含验证码该条）。
--
--  第 (1) 步是一条检查，不是动作：若不为 0 就停下，先补回填。

BEGIN;

-- (1) 检查：还有无「散列有值、密文为空」的行
SELECT count(*) AS rows_missing_hash_enc
FROM users
WHERE password_hash IS NOT NULL AND password_hash_enc IS NULL;

-- (2) 明文列退场（只在「停写旧列」该批上线之后执行）
ALTER TABLE users DROP COLUMN IF EXISTS password_hash;

COMMIT;

-- ---
-- 回滚
-- ---
-- 回滚不是一条命令，理由与邮箱该件相同：旧列删掉之后，要把其恢复出来必须
-- 用数据钥匙把 password_hash_enc 解开再写回明文 —— 该是应用侧的动作
-- （SQL 里无钥匙）。步骤：
--
--   1. ALTER TABLE users ADD COLUMN password_hash text;
--   2. 用一段一次性脚本遍历 users，对每行执行 openValue(password_hash_enc) 并写回
--      新增的明文列；
--   3. 确认新列已填满之后，再把代码回退到双写版本。
--
--  若第 2 步之前就把代码回退成双写版本，写入会因为「明文列刚加上、还是空的」
-- 而产生一批「明文列为空、密文列有值」的行 —— 此类行在旧代码下登不进来。
-- 顺序不能换：先补数据、再回退代码。
