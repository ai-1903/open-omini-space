/**
 * Rosetta 台账：哪一条迁移已经处理过、处理成什么结果。
 *
 * 台账是「一条迁移只执行一次」的唯一判据，存在 site_settings 的
 * system.rosetta.<migrationId> 键下。启动时的迁移程序写入该行，后台与前台都不读，
 * 因此走直接写库，而不是配置项的 upsertSetting：后者的注册表校验面向可编辑配置，
 * 而台账是程序内部状态，键名还带连字符。
 *
 * 台账只有两个状态：
 * done    迁移执行完毕（含「页面已存在所以跳过该步」的收敛结果）。
 * skipped App 未启用，迁移以后不再执行 —— 与 done 一样是终态。
 *
 * 失败不写台账：下次启动重试。因此不存在 failed 状态；失败的迁移在库里看起来与
 * 从未执行一样，正是重试需要的语义。
 *
 * 读取时对值做运行时校验：该行可能被手工改过，也可能由旧版本写过。形状认不出就返回
 * invalid，runner 记日志后不执行 —— 与失败重试不同，无法识别的台账不能推断迁移是否
 * 已经完成，贸然重新执行可能在站点主手工删过页面时把页面补回来。
 */

import "server-only";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { siteSettings } from "@/lib/db/schema";
import { invalidateTag } from "@/lib/cache/store";
import { SETTINGS_TAG } from "@/lib/cache/tags";

/** 台账键的前缀。完整键为 system.rosetta.<migrationId>。 */
export const ROSETTA_LEDGER_PREFIX = "system.rosetta.";

/** 一步的执行结果。exists 表示该步要建的页面已在库里，该步不再写入。 */
const stepRecordSchema = z.strictObject({
  action: z.enum(["create-page-from-setting", "delete-settings"]),
  status: z.enum(["created", "exists", "deleted", "absent"]),
});

export const rosettaLedgerRecordSchema = z.strictObject({
  status: z.enum(["done", "skipped"]),
  /** 完成时刻，ISO 8601 字符串。 */
  at: z.iso.datetime(),
  /** 各步的结果。skipped 时为空数组：迁移一步都未执行。 */
  steps: z.array(stepRecordSchema),
});

export type RosettaStepRecord = z.infer<typeof stepRecordSchema>;
export type RosettaLedgerRecord = z.infer<typeof rosettaLedgerRecordSchema>;

export type RosettaLedgerRead =
  | { state: "absent" }
  | { state: "invalid"; reason: string }
  | { state: "recorded"; record: RosettaLedgerRecord };

/** 某条迁移的台账键。 */
export function rosettaLedgerKey(migrationId: string): string {
  return `${ROSETTA_LEDGER_PREFIX}${migrationId}`;
}

/** 读台账。不存在与「存在但认不出」是两种结果，调用方需要分开处理。 */
export async function readRosettaLedger(
  migrationId: string,
): Promise<RosettaLedgerRead> {
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, rosettaLedgerKey(migrationId)))
    .limit(1);

  if (!row) return { state: "absent" };

  const parsed = rosettaLedgerRecordSchema.safeParse(row.value);

  if (!parsed.success) {
    return {
      state: "invalid",
      reason: parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "<根>"}: ${issue.message}`)
        .join("; "),
    };
  }

  return { state: "recorded", record: parsed.data };
}

/** 迁移执行器的数据库事务句柄。delete-settings 与台账写在同一事务里提交。 */
export type RosettaTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];

function ledgerValues(migrationId: string, value: RosettaLedgerRecord) {
  return {
    key: rosettaLedgerKey(migrationId),
    value,
    category: "general",
    description:
      "Rosetta 迁移的完成台账。由启动时的迁移程序写入，通常无需手动修改。",
    // 内部状态：不进公开读，也不该出现在可编辑配置项里。
    exposure: "system" as const,
    owner: "app" as const,
  };
}

/**
 * 在调用方的事务里写台账。
 *
 * 删除旧设置与写台账需要一起提交：分开做会出现「设置已删、台账未写」的窗口，而下次
 * 启动已经读不到旧设置里的自定义地址 —— 重试会把页面建到默认地址上。页面创建走页面
 * 服务，拿不到同一个事务；删除与台账是迁移收尾里唯一能放进一个事务的一对。
 */
export async function writeRosettaLedgerWith(
  tx: RosettaTransaction,
  migrationId: string,
  record: RosettaLedgerRecord,
): Promise<void> {
  const value = rosettaLedgerRecordSchema.parse(record);

  await tx
    .insert(siteSettings)
    .values(ledgerValues(migrationId, value))
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

/**
 * 独立写台账。已存在时覆盖，因此重复调用是安全的。
 *
 * 不先读后写：并发启动的两个进程可能同时得出「无台账」，覆盖写让后到的进程以相同
 * 内容收尾，不会留下两行。onConflictDoUpdate 依赖键上的唯一索引。
 */
export async function writeRosettaLedger(
  migrationId: string,
  record: RosettaLedgerRecord,
): Promise<void> {
  // 写之前再校验一遍：调用方构造的对象来自运行时数据，类型对不代表值合法。
  const value = rosettaLedgerRecordSchema.parse(record);

  await db
    .insert(siteSettings)
    .values(ledgerValues(migrationId, value))
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value, updatedAt: new Date() },
    });

  /*
    配置项的读取有一层缓存（listSettings() 与按键读取共用），台账行也在该表里。
    失效一次，后续读到的才是刚写入的版本。
  */
  invalidateTag(SETTINGS_TAG);
}
