-- 人工切换迁移：邮箱列（批次 2）
--
--  文件名刻意不带自动迁移的序号：本文件跟随的是自动迁移 0066
-- （users/email_verifications 的 email_enc 与 email_index），
-- 与自动序列里同期的 0067 无任何对应关系 —— 序号只属于该条自动序列，
-- 人工件按名字读、按内容执行，不参与编号。
--
-- 该文件刻意不在 drizzle/meta/_journal.json 里，因此 drizzle-kit migrate
-- 永远不会执行其 —— 其带 drop，按本项目的规矩必须由人挑时间执行。
--
-- 执行前的四条前置条件（缺一条都不要动手）：
--   1. 新代码已上线：写入端双写（旧列 + email_enc + email_index），读取端两段式
--      （先按 email_index 查，未命中再按旧列查）；
--   2. 回填已执行完：scripts/backfill-user-protected-fields.ts --apply，
--      并报告「剩余未回填 0」；
--   3. 三条路径各验一次：按邮箱登录、找回密码（含验证码该条）、后台用户列表；
--   4. 写入端已停写旧列 —— 该条今天还不成立，见下面该段。
--
-- ---
-- 该文件不负责「停写旧列」：只执行其会留下仍在累积的明文
-- ---
-- 截至提交 8b265a0（以及其后 38aea87 的订正），七处写入点都还在双写旧明文列：
--
--   users 表（4 处）
--     · services/users.ts  registerUser（建号）
--     · services/users.ts  createFederatedUser（身份中心 JIT 建号）
--     · services/users.ts  setUserEmail（本人换邮箱）
--     · services/users.ts  updateUserProfile（管理员改档）
--
--   email_verifications 表（3 处）
--     · email/verification.ts  createVerification（发信验证）
--     · email/recovery.ts      createRecoveryCode（找回密码验证码）
--     · email/recovery.ts      createRecoveryTicket（找回密码票据）
--
--  第三处（票据）在 38aea87 之前漏了双写：该行只写明文列，平时靠消费端
-- 回退照常可用，停写、删旧列之后才会暴露。现在七处都已双写，探针里有一条按插入
-- 点枚举的台账判据看着其（去掉任意一处的双写即红）。所以：
--
--   · 只执行该文件的效果 = 放开 NOT NULL、删旧唯一索引与旧明文索引；
--   · 其不会让明文停止累积 —— 旧列照旧被写，库里照旧看得到邮箱。
--
-- 「停写旧列」是另一批代码的事（把七处写入点的 `email:` 从 set/values 里去掉，
-- 改为只写 email_enc / email_index），至今尚未实现。在该批代码上线之前执行该
-- 文件，收益只有「旧索引退场」，加密效果并不完整。
--
--  另有一条判据：前置条件 1 说「双写」是过渡期的形态，其必须一直保持到
-- 停写该批落地为止。中途有人把双写当成多余的代码删掉，回滚就会失败、明文也
-- 会断档。
--
-- 顺序不能颠倒：新唯一索引 users_email_index_unique 在加列时就已经建好，
-- 所以「删旧索引」该步执行时，唯一性保障已经在位，中途不存在空窗。
--
--  第 (1) 步是一条检查，不是动作：索引值要用主密钥算，SQL 算不出来。
-- 若结果不为 0，先执行回填脚本，不要继续。

BEGIN;

-- (1) 检查：还有无只存在于旧列、索引为空的用户行
SELECT count(*) AS rows_missing_index FROM users WHERE email_index IS NULL;

-- (2) 旧唯一索引退场（其的位置由 users_email_index_unique 接管）
DROP INDEX IF EXISTS users_email_lower_unique;

-- (3) 旧明文列与「非空 + 非空串」约束退场；改由 email_enc / email_index 承担
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_not_blank;

-- (4) email_verifications 的旧明文索引退场（该张表的限流判据改走 email_index）
DROP INDEX IF EXISTS email_verifications_email_idx;
ALTER TABLE email_verifications ALTER COLUMN email DROP NOT NULL;

COMMIT;

-- ── 旧列的删除留到下一轮（本文件不做）---
-- 切换之后旧列已经停写，但里面的历史明文还在。删其要等一段观察期：
--
--   ALTER TABLE users DROP COLUMN email;
--   ALTER TABLE email_verifications DROP COLUMN email;
--
-- 只有执行了上面两步，「库被单独拿走时看不出邮箱」才真正成立。
--
-- ── 回滚 ---
-- 回滚的前提是旧列还在（若已执行上面的删列，先从前一版备份恢复该列）。
--
-- 分两种情况，取决于「停写旧列」该批代码有无上线：
--
--   (a) 还没上线（今天的状态）：写入端仍在双写，旧列里每一行都有值，所以
--       回滚就是下面该段，直接可执行，无数据缺口。
--
--   (b) 已经上线：此后新增的行旧列是空的，回滚前必须先按 email_enc 解开、
--       把旧列补回来（scripts/backfill-user-protected-fields.ts 的反向脚本，
--       本批次未提供）——否则重建 NOT NULL 会失败在半途，而该时新索引已经被
--       drop 掉，站点处在「无唯一性保障」的状态里。
--
--   BEGIN;
--   -- 情况 (b) 才需要该句；情况 (a) 下其是空操作。
--   UPDATE users SET email = (旧列的值) WHERE email IS NULL;
--   CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));
--   ALTER TABLE users ALTER COLUMN email SET NOT NULL;
--   ALTER TABLE users ADD CONSTRAINT users_email_not_blank
--     CHECK (email IS NULL OR length(btrim(email)) > 0);
--   CREATE INDEX email_verifications_email_idx ON email_verifications (email);
--   ALTER TABLE email_verifications ALTER COLUMN email SET NOT NULL;
--   COMMIT;
--
--   该段把「切换之后不要轻易回滚」的原因写在此处，免得有人以为一条命令能退。
