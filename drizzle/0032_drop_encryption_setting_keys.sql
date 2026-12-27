-- 删掉蝴蝶锁那三行设置。
--
-- 它们装的是这一套**已经作废**的机制：
--
--   security.encryption.enabled          —— 「加不加密」的开关
--   security.encryption.wrappedKey       —— 那把 DEK 被 SYSTEM_KEY 包住的一份
--   security.encryption.recoveryWrappedKey —— 同一把 DEK 被恢复密钥包住的一份
--
-- 2026-09-12 起，数据**永远加密**，而开关切的是**钥匙由谁保管**。于是：
-- 钥匙统一住在密钥环（`keyring_entries`），保护级别就是 `data` 那一代的
-- `wrap_kind` —— **不再另存一行设置**。存了就有两个真相，而它们迟早会不一致。
--
-- ⚠️ 不删也不行：读取侧现在按 `enc:v2:` 判密文，而后面两行装的正是 `enc:v1:` 的
-- 旧密文。它们一旦被读到会**当场抛错**（这是刻意的，见 `services/settings.ts`
-- 的 `openValue`）—— 那样连蝴蝶锁那一页都打不开。
--
-- ⚠️ 删掉它们**不会丢任何数据**：整个库里没有第二个值是用那把 DEK 加密的
-- （它只包了自己）。真有一批的话，那次重构会连带把值重新加密，而不是走这一步。
DELETE FROM "site_settings"
WHERE "key" IN (
  'security.encryption.enabled',
  'security.encryption.wrappedKey',
  'security.encryption.recoveryWrappedKey'
);
