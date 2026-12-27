/*
  缓存标签。

  标签是失效的单位，写在单独一个文件里是为了让读写两侧指向同一处定义。分散在各处
  写字符串的话，改名时少改一处就会清掉一个无人使用的命名空间，症状是缓存永不失效，
  而本机制要防的恰恰是此种情形。
*/

/** 站点配置。读写两侧都认同一个字面量。 */
export const SETTINGS_TAG = "settings";

/**
 * 开发模式的已发布快照。
 *
 * 与 SETTINGS_TAG 分开，因为失效时机不同：改一条设置要清的是配置本身，而应用或
 * 放弃工作副本改变的是「读哪一份」。
 */
export const COMMITTED_TAG = "settings-committed";

/**
 * 存储目标表。
 *
 * 与 SETTINGS_TAG 分开：改一条设置要清的是配置，而增删或改动一个存储目标要清的，
 * 是从别的表读出来的东西。混用一个标签会让「改了一条无关的设置」也把目标缓存清掉。
 *
 * 写入侧改完必须调 `invalidateTag(STORAGE_TARGETS_TAG)` —— 一致性靠写路径失效，
 * TTL 只是兜底。2026-09-22 的教训是：直接用 Drizzle 写表会绕开失效钩子，
 * 探针与后台动作都算写入侧。
 */
export const STORAGE_TARGETS_TAG = "storage-targets";
