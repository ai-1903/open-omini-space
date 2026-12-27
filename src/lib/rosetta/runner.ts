/**
 * Rosetta 迁移执行器。
 *
 * 启动时读 App 注册表里登记的迁移声明，把旧版本留在设置里的数据迁移成新模型的数据。
 * 目前唯一的声明是 Linker 的 pages-v1：按旧地址设置建出两个页面，再删除两条设置。
 *
 * 四条不变量
 *
 * 一、只执行一次。台账（system.rosetta.<migrationId>）是唯一判据：有记录就直接返回，
 *     不读库里的页面，也不重算摘要。skipped 同样是终态。
 *
 * 二、App 未启用时写 skipped，不执行任何一步。未启用期间旧设置行保持原样；之后即使
 *     启用，迁移也不会再执行 —— 规格里「未启用也写台账标记跳过」的含义正是「以后不要
 *     突然补建一批页面」。
 *
 * 三、失败不写台账，下次启动重试。各步本身收敛：页面按地址查重（已存在则跳过），
 *     删除设置容忍「已经不存在」。因此重试不会重复建页面，只会补完未做完的部分。
 *
 * 四、删除旧设置是最后一步。顺序由声明 schema 强制；执行严格按声明顺序，中途失败
 *     立即停止。旧设置行在迁移完成前一直是重试的输入，不能先删。
 *
 * 事务
 * 「创建页面与台账尽量同事务」在跨服务调用下不成立：页面创建走页面服务，台账由本模块
 * 直接写库，两者拿不到同一个事务句柄。此处按「先建页面、最后写台账」排顺序，中断后
 * 下次启动靠地址查重收敛：页面已在则跳过该步，最后补写台账。
 *
 * 收尾的「删除旧设置 + 写台账」放在同一个事务里。两步分开会出现一个危险窗口：设置已
 * 删、台账未写，而下次启动已经读不到旧设置里的自定义地址 —— 重试会把页面建到声明里的
 * 默认地址，站点主原来配的地址旁边多出一页。
 *
 * 并发
 * 开发模式的热重载会让 register() 再执行一次，两个进程也可能同时启动。此处不做进程
 * 内锁：锁在进程重启后消失，而台账持久存在。两个执行者同时看到一个空台账时，页面创建
 * 由地址唯一约束兜底（后到的进程拿到 DUPLICATE_SLUG，视为已存在），收尾事务对同一条键
 * 的删除与覆盖写都会收敛 —— 合起来的结果与串行执行相同。
 */

import "server-only";

import { createHash } from "node:crypto";

import { eq } from "drizzle-orm";

import { listRegisteredRosettaMigrations } from "@/lib/apps/registry";
import { db } from "@/lib/db";
import { siteSettings } from "@/lib/db/schema";
import { invalidateTag } from "@/lib/cache/store";
import { SETTINGS_TAG } from "@/lib/cache/tags";
import { logSystem } from "@/lib/logs/write";
import { getSettingValue } from "@/lib/services/settings";
import { getSiteTokenValues } from "@/lib/services/site-tokens";
import { expandSiteTokens } from "@/lib/site-tokens";
import {
  readRosettaLedger,
  writeRosettaLedger,
  writeRosettaLedgerWith,
  type RosettaLedgerRecord,
  type RosettaStepRecord,
} from "@/lib/rosetta/ledger";
import { createMigratedPage, rosettaPageExists } from "@/lib/rosetta/pages";
import {
  isRosettaPagePath,
  parseRosettaDeclaration,
  type RosettaDeclaration,
  type RosettaStep,
} from "@/lib/rosetta/schema";

type CreatePageStep = Extract<
  RosettaStep,
  { action: "create-page-from-setting" }
>;
type DeleteSettingsStep = Extract<RosettaStep, { action: "delete-settings" }>;

/**
 * 注册表返回的一条已登记迁移。
 *
 * 类型从函数返回值取，不在注册表模块里另导出一个名字：注册表是 pt/registry 分支的
 * 产出，此处只依赖公开的函数签名，少一条跨分支的类型契约。
 */
type RegisteredRosettaMigration = Awaited<
  ReturnType<typeof listRegisteredRosettaMigrations>
>[number];

/** 一条迁移本次的结局。 */
export type RosettaOutcome =
  | "done"
  | "skipped"
  | "already"
  /** 声明不可用（摘要不匹配、YAML 非法、身份不符、台账无法识别）。不写台账。 */
  | "unavailable"
  | "failed";

export type RosettaMigrationResult = {
  migrationId: string;
  outcome: RosettaOutcome;
  detail?: string;
};

export type RosettaReport = {
  results: RosettaMigrationResult[];
};

/** SHA-256 摘要比对。注册表存的是 sha256:<hex>，此处容忍省略前缀的写法。 */
function matchesHash(recordedHash: string, yaml: string): boolean {
  const expected = recordedHash.toLowerCase().startsWith("sha256:")
    ? recordedHash.slice("sha256:".length).toLowerCase()
    : recordedHash.toLowerCase();

  const actual = createHash("sha256").update(yaml, "utf8").digest("hex");

  return expected === actual;
}

function describeError(error: unknown): { name: string; message: string } {
  return {
    name: error instanceof Error ? error.name : typeof error,
    message: error instanceof Error ? error.message : String(error),
  };
}

/** 把声明里的路径转成 pages.slug 的形状；不合法时该步失败，整条迁移重试。 */
function slugFromPath(path: string): string {
  if (!isRosettaPagePath(path)) {
    /*
      旧槽位的地址在保存时校验过，能走到此处多半是手工改库。此时不能猜一个地址建页面，
      也不能悄悄用默认地址：站点主曾在旧版配过的地址会永久丢失。抛出去让迁移停在日志里，
      待其改回合法值后下次启动自动继续。
    */
    throw new Error(`旧设置里的页面地址「${path}」不符合页面路径规则。`);
  }

  return path.slice(1);
}

/**
 * 页面副标题。
 *
 * 两种来源互斥（schema 已保证）：字面值 subtitle，或从旧设置 subtitleSetting 读。
 * 旧设置里的值可能是站点变量（例如默认值就是 {site.description}），迁移后页面展示
 * 展开后的文本 —— 副标题列存的是一段给人看的文字，不存变量语法。展开后为空（等于
 * 未配置）时写 null，页面不显示副标题。
 *
 * 长度上限取页面服务的校验值（300）。旧设置项自身未设长度约束时，展开结果可能超出，
 * 而页面创建会因校验失败进入「每次启动重试」的循环 —— 截断并记一条日志，让迁移能
 * 完成；被截掉的只是副标题尾部的文字，旧设置行本身不在此处改动。
 */
const PAGE_SUBTITLE_MAX_LENGTH = 300;

async function resolveSubtitle(step: CreatePageStep): Promise<string | null> {
  if (step.subtitle !== undefined) {
    if (step.subtitle === null) return null;
    const trimmed = step.subtitle.trim();
    return trimmed === "" ? null : trimmed;
  }

  if (step.subtitleSetting === undefined) return null;

  const raw = (await getSettingValue<string>(step.subtitleSetting, "")).trim();

  if (raw === "") return null;

  const expanded = expandSiteTokens(raw, await getSiteTokenValues()).trim();

  if (expanded === "") return null;

  if (expanded.length > PAGE_SUBTITLE_MAX_LENGTH) {
    await logSystem({
      level: "warning",
      event: "rosetta.subtitleTruncated",
      message: "副标题超出页面长度上限，已截断后写入。",
      detail: {
        setting: step.subtitleSetting,
        length: expanded.length,
        maxLength: PAGE_SUBTITLE_MAX_LENGTH,
      },
    });

    return expanded.slice(0, PAGE_SUBTITLE_MAX_LENGTH).trim();
  }

  return expanded;
}

async function runCreatePageStep(
  step: CreatePageStep,
): Promise<RosettaStepRecord> {
  const configured = (await getSettingValue<string>(step.setting, "")).trim();
  const path = configured === "" ? step.defaultPath : configured;
  const slug = slugFromPath(path);

  if (await rosettaPageExists(slug)) {
    return { action: step.action, status: "exists" };
  }

  const result = await createMigratedPage({
    slug,
    title: step.title,
    subtitle: await resolveSubtitle(step),
    templateId: step.template,
  });

  return { action: step.action, status: result };
}

/**
 * 收尾：删除旧设置并把台账写进同一个事务。
 *
 * 两步必须一起提交。分开做会出现「设置已删、台账未写」的窗口，而下次启动已经读不到
 * 旧设置里的自定义地址 —— 重试会改用声明里的默认地址，站点主原来配的地址旁边多出一页。
 * 放进一个事务后，要么两者都生效，要么两者都不生效，重试的输入始终完整。
 *
 * 删除直接写库，不调设置服务：事务句柄来自本模块，服务层的删除用的是另一条连接。
 * 代价是缓存失效需要本函数补（见末尾），换来的是两步的原子性。
 */
async function commitDeleteSettingsAndLedger(
  migrationId: string,
  step: DeleteSettingsStep,
  completedSteps: readonly RosettaStepRecord[],
): Promise<RosettaStepRecord> {
  const deleteRecord = await db.transaction(async (tx) => {
    let deleted = 0;

    for (const key of step.settings) {
      const removed = await tx
        .delete(siteSettings)
        .where(eq(siteSettings.key, key))
        .returning({ key: siteSettings.key });

      /*
        键已经不存在不算失败：上一次迁移可能停在删除之前，或站点主手工清理过。
        与「删掉了」分开记录，只为让台账反映本次实际动作。
      */
      if (removed.length > 0) deleted += 1;
    }

    const stepRecord: RosettaStepRecord = {
      action: step.action,
      status: deleted > 0 ? "deleted" : "absent",
    };

    const record: RosettaLedgerRecord = {
      status: "done",
      at: new Date().toISOString(),
      steps: [...completedSteps, stepRecord],
    };

    await writeRosettaLedgerWith(tx, migrationId, record);

    return stepRecord;
  });

  // 删除未走设置服务，缓存失效由本函数补上。
  invalidateTag(SETTINGS_TAG);

  return deleteRecord;
}

async function executeDeclaration(
  migration: RegisteredRosettaMigration,
  declaration: RosettaDeclaration,
): Promise<void> {
  const steps: RosettaStepRecord[] = [];

  /*
    schema 保证 delete-settings 只可能在最后一步。按声明顺序先执行创建步骤，再走收尾
    事务：中途任何一步抛错都会直接离开本函数，删除不会发生 —— 旧设置行在迁移完成前
    一直是重试的输入。
  */
  const lastStep = declaration.steps[declaration.steps.length - 1];

  for (const step of declaration.steps) {
    if (step.action === "create-page-from-setting") {
      steps.push(await runCreatePageStep(step));
    }
  }

  if (lastStep.action === "delete-settings") {
    steps.push(
      await commitDeleteSettingsAndLedger(
        migration.migrationId,
        lastStep,
        steps,
      ),
    );
  } else {
    await writeRosettaLedger(migration.migrationId, {
      status: "done",
      at: new Date().toISOString(),
      steps,
    });
  }

  await logSystem({
    level: "info",
    event: "rosetta.migrationCompleted",
    message: "Rosetta 迁移已完成。",
    detail: {
      migrationId: migration.migrationId,
      appId: migration.appId,
      steps: steps.map((step) => step.status),
    },
  });
}

async function runOneMigration(
  migration: RegisteredRosettaMigration,
): Promise<RosettaMigrationResult> {
  const { migrationId } = migration;

  const ledger = await readRosettaLedger(migrationId);

  if (ledger.state === "recorded") {
    return { migrationId, outcome: "already" };
  }

  if (ledger.state === "invalid") {
    /*
      台账存在但内容认不出。此时无法判断迁移是否已经执行过，而重新执行的代价可能是
      在站点主手工删过页面的情况下把页面补回来。宁可停在一步、把问题写进日志，等人
      处理该行 —— 与「失败后重试」不同，该状态本身不会自行恢复。
    */
    await logSystem({
      level: "error",
      event: "rosetta.ledgerInvalid",
      message: "Rosetta 台账内容无法识别，为避免重复写入本次不执行。",
      detail: { migrationId, reason: ledger.reason },
    });

    return { migrationId, outcome: "unavailable", detail: "ledger-invalid" };
  }

  if (!matchesHash(migration.hash, migration.yaml)) {
    /*
      注册表本应在摘要不匹配时不返回该迁移；走到此处说明注册表与生成产物之间还有一层
      未接上。按不可用处理、不写台账：修好之后下次启动可正常执行。
    */
    await logSystem({
      level: "error",
      event: "rosetta.migrationUnavailable",
      message: "Rosetta 迁移声明的 SHA-256 摘要与注册表不符，本次不执行。",
      detail: { migrationId, reason: "hash-mismatch" },
    });

    return { migrationId, outcome: "unavailable", detail: "hash-mismatch" };
  }

  const parsed = parseRosettaDeclaration(migration.yaml);

  if (!parsed.ok) {
    await logSystem({
      level: "error",
      event: "rosetta.migrationUnavailable",
      message: "Rosetta 迁移声明解析失败，本次不执行。",
      detail: {
        migrationId,
        reason: parsed.failure.kind,
        message:
          parsed.failure.kind === "too-large" ? "声明超过大小上限" : parsed.failure.message,
      },
    });

    return { migrationId, outcome: "unavailable", detail: parsed.failure.kind };
  }

  const declaration = parsed.declaration;

  if (
    declaration.id !== migrationId ||
    declaration.owner !== migration.appId ||
    declaration.version !== migration.version
  ) {
    await logSystem({
      level: "error",
      event: "rosetta.migrationUnavailable",
      message: "Rosetta 声明的身份与注册表记录不一致，本次不执行。",
      detail: {
        migrationId,
        declaredId: declaration.id,
        declaredOwner: declaration.owner,
        declaredVersion: declaration.version,
        appId: migration.appId,
        registeredVersion: migration.version,
      },
    });

    return { migrationId, outcome: "unavailable", detail: "identity-mismatch" };
  }

  if (!migration.enabled) {
    await writeRosettaLedger(migrationId, {
      status: "skipped",
      at: new Date().toISOString(),
      // 一步都未执行，因此无步骤结果。
      steps: [],
    });

    await logSystem({
      level: "info",
      event: "rosetta.migrationSkipped",
      message: "App 未启用，Rosetta 迁移已标记跳过，以后不再执行。",
      detail: { migrationId, appId: migration.appId },
    });

    return { migrationId, outcome: "skipped" };
  }

  try {
    await executeDeclaration(migration, declaration);
    return { migrationId, outcome: "done" };
  } catch (error) {
    const detail = describeError(error);

    /*
      失败不写台账。已经建好的页面留在库里，下次启动由地址查重跳过，因此重试的代价
      只是把未做完的步骤再做一遍。
    */
    await logSystem({
      level: "error",
      event: "rosetta.migrationFailed",
      message: "Rosetta 迁移执行失败，台账未写入，下次启动重试。",
      detail: { migrationId, errorName: detail.name, errorMessage: detail.message },
    });

    return { migrationId, outcome: "failed", detail: detail.message };
  }
}

/**
 * 执行全部已登记、已启用的迁移。
 *
 * 单条迁移失败不影响其余迁移：每条各自读台账、各自写结果。调用方（启动钩子）拿到
 * 报告后只做日志，不据此决定是否继续启动。
 */
export async function runRosettaMigrations(): Promise<RosettaReport> {
  const migrations = await listRegisteredRosettaMigrations();
  const report: RosettaReport = { results: [] };

  for (const migration of migrations) {
    try {
      report.results.push(await runOneMigration(migration));
    } catch (error) {
      /*
        单条迁移在台账读写、摘要计算等迁移之外的环节抛错时，仍只算该条失败：其余迁移
        可能完全正常，不该被牵连。启动钩子拿到的报告里两项都在。
      */
      const detail = describeError(error);

      await logSystem({
        level: "error",
        event: "rosetta.migrationFailed",
        message: "Rosetta 迁移执行失败，台账未写入，下次启动重试。",
        detail: {
          migrationId: migration.migrationId,
          errorName: detail.name,
          errorMessage: detail.message,
        },
      });

      report.results.push({
        migrationId: migration.migrationId,
        outcome: "failed",
        detail: detail.message,
      });
    }
  }

  return report;
}
