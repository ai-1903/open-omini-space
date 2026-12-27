/**
 * Rosetta「Linker 页面迁移」探针。本探针会写开发库。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-rosetta-linker-pages.ts
 *
 * 验证目标，以及为何值得对真实库验证一次
 * 升级后的第一次启动会把旧 Linker 的两条地址设置迁移成两个页面记录，然后删除两条
 * 设置。该步骤只能发生一次：重复执行会在站点主的库里凭空多出页面，漏执行会让友链页
 * 彻底消失。两类结果都无法在编译期看出，因此本探针走真实服务与真实库。
 *
 * 五条判据：
 *
 *   1. 旧设置存在时建出两个页面，地址取设置里的值（声明里的默认值不生效），模板、
 *      标题、状态与表单值均正确。
 *   2. 台账只写一次。再执行一次不新增页面，台账的完成时刻不变。
 *   3. 删除的页面不重建。站点主迁移后手工删除的页面，重启不会被补回来。
 *   4. 未启用 Linker 时写 skipped，不建页面、不动旧设置；之后启用也不再执行。
 *   5. 旧设置行在迁移完成后删除；副标题按设置展开，为空时写 null。
 *
 * 环境与副作用
 * - 需要开发库（DATABASE_URL 由 .env 提供，脚本首行加载）。
 * - 写入范围：site_settings 的 linker.path.index、linker.path.apply、
 *   linker.self.description、apps.linker.enabled、system.rosetta.linker.pages-v1
 *   五条键，以及 system.appRegistry.* 全部行（syncBuiltinAppRegistry() 会覆盖）；
 *   pages 里两个以 probe-rosetta-links 开头的地址。
 * - 夹具页面在开始与结束时按精确 slug 删除；设置行在开始前整行快照，结束时逐行写回
 *   （键、值、分类、暴露域、owner、时间戳均还原）。
 * - 共享开发库：不要与其他写库探针并发执行。本探针按「先清夹具再写」执行，与另一个
 *   同时修改同批键的进程会互相覆盖。
 * - 强制终止（SIGKILL）后无法清理，重新执行一次即可 —— 夹具地址与键名固定，下一次
 *   启动会先清掉残留。
 *
 * 只改代码不执行：交付时不在分支上执行本文件，验收由 Lead 在集成阶段串行执行。
 */

import "dotenv/config";

import { eq, inArray, like } from "drizzle-orm";

import { db } from "@/lib/db";
import { pages, siteSettings, type SiteSetting } from "@/lib/db/schema";
import { invalidateTag } from "@/lib/cache/store";
import { SETTINGS_TAG } from "@/lib/cache/tags";
import {
  listRegisteredRosettaMigrations,
  setAppEnabled,
  syncBuiltinAppRegistry,
} from "@/lib/apps/registry";
import {
  emptyPageFormValue,
  LINKER_RULES_FORM_ROUTE,
} from "@/lib/apps/page-form-values";
import { rosettaLedgerKey, readRosettaLedger } from "@/lib/rosetta/ledger";
import {
  runRosettaMigrations,
  type RosettaMigrationResult,
  type RosettaReport,
} from "@/lib/rosetta/runner";
import { getPageForAdmin } from "@/lib/services/pages";
import { getSiteConfig } from "@/lib/site-settings";

/* 夹具常量                                                                    */

const APP_ID = "linker";
const MIGRATION_ID = "linker.pages-v1";

const SETTING_INDEX = "linker.path.index";
const SETTING_APPLY = "linker.path.apply";
const SETTING_SUBTITLE = "linker.self.description";
const ENABLED_KEY = `apps.${APP_ID}.enabled`;
const LEDGER_KEY = rosettaLedgerKey(MIGRATION_ID);
const REGISTRY_PREFIX = "system.appRegistry.";

/** 夹具地址。固定值，让上一次中断留下的残留能在本次开头被认出并清掉。 */
const PATH_INDEX = "/probe-rosetta-links";
const PATH_APPLY = "/probe-rosetta-links/apply";
const SLUG_INDEX = "probe-rosetta-links";
const SLUG_APPLY = "probe-rosetta-links/apply";
const FIXTURE_SLUGS = [SLUG_INDEX, SLUG_APPLY];

/** 会被写入、需要整行快照的设置键。 */
const WATCHED_KEYS = [
  SETTING_INDEX,
  SETTING_APPLY,
  SETTING_SUBTITLE,
  ENABLED_KEY,
  LEDGER_KEY,
];

/** 副标题夹具。带时间戳是为了区分「本次写入的值」与库里的旧值。 */
const SUBTITLE_PLAIN = `探针副标题 ${Date.now().toString(36)}`;

/* 断言与报告                                                                  */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string): void {
  console.log(`\n── ${title}`);
}

/** 在打印结果前退出，说明探针自身异常。退出码必须为非零。 */
let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("探针在打印结果前退出，按失败处理。");
  process.exitCode = 1;
});

/* 设置行快照与还原                                                             */

let savedSettings: SiteSetting[] = [];
let snapshotTaken = false;

/**
 * 快照本次会写到的全部设置行。
 *
 * 范围按本次动作能改到的内容定：迁移本身改五条键，而 syncBuiltinAppRegistry() 会
 * 覆盖 system.appRegistry.* 全部行 —— 后者不能漏，否则探针会给开发库留下一批不属于
 * 站点主的注册表记录。apps.<其它 App>.enabled 不动，因此不纳入快照。
 */
async function takeSnapshot(): Promise<void> {
  const watched = await db
    .select()
    .from(siteSettings)
    .where(inArray(siteSettings.key, WATCHED_KEYS));
  const registry = await db
    .select()
    .from(siteSettings)
    .where(like(siteSettings.key, `${REGISTRY_PREFIX}%`));

  const byId = new Map<string, SiteSetting>();
  for (const row of [...watched, ...registry]) byId.set(row.id, row);
  savedSettings = [...byId.values()];
  snapshotTaken = true;
}

function fingerprint(rows: readonly SiteSetting[]): string {
  return JSON.stringify(
    rows
      .map((row) => [
        row.key,
        row.value,
        row.domain,
        row.category,
        row.valueType,
        row.owner,
        row.exposure,
        row.description,
      ])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
  );
}

/**
 * 还原设置行并删除夹具页面。
 *
 * 顺序上有两处需要注意：
 * - 先删 system.appRegistry.* 与五条被监视的键，再把快照整行插回。逐行 upsert 无法
 *   表达「该行原来不存在」，先删后插可以。
 * - 插入使用快照里的原始行（含 id 与时间戳），还原之后连「看起来像新写入」都不会。
 */
async function restoreSettings(): Promise<void> {
  if (!snapshotTaken) return;

  await db.transaction(async (tx) => {
    await tx
      .delete(siteSettings)
      .where(like(siteSettings.key, `${REGISTRY_PREFIX}%`));
    await tx.delete(siteSettings).where(inArray(siteSettings.key, WATCHED_KEYS));

    if (savedSettings.length > 0) {
      await tx.insert(siteSettings).values(savedSettings);
    }

    await tx.delete(pages).where(inArray(pages.slug, FIXTURE_SLUGS));
  });

  // 设置读取有缓存，写入之后失效一次，避免同一进程里后续读到旧值。
  invalidateTag(SETTINGS_TAG);
}

/* 夹具                                                                        */

async function deleteFixturePages(): Promise<void> {
  await db.delete(pages).where(inArray(pages.slug, FIXTURE_SLUGS));
}

async function writeSettingRow(key: string, value: string): Promise<void> {
  await db
    .insert(siteSettings)
    .values({
      key,
      value,
      category: "general",
      description: "探针夹具，结束后整行还原。",
      exposure: "public",
      owner: "custom",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

async function removeSettingRow(key: string): Promise<void> {
  await db.delete(siteSettings).where(eq(siteSettings.key, key));
}

async function fixturePages() {
  return db.select().from(pages).where(inArray(pages.slug, FIXTURE_SLUGS));
}

/**
 * 把库准备成「旧版 Linker、启用、尚未迁移」的站点。
 *
 * 每个场景开始都从头执行一遍：删夹具页面与台账、写两条旧地址设置、同步注册表、设置
 * 启用状态。场景之间不互相借用状态。
 */
async function prepareLegacySite(options: {
  enabled: boolean;
  subtitle: string | null;
}): Promise<void> {
  await deleteFixturePages();
  await removeSettingRow(LEDGER_KEY);

  await writeSettingRow(SETTING_INDEX, PATH_INDEX);
  await writeSettingRow(SETTING_APPLY, PATH_APPLY);

  if (options.subtitle === null) {
    await removeSettingRow(SETTING_SUBTITLE);
  } else {
    await writeSettingRow(SETTING_SUBTITLE, options.subtitle);
  }

  await syncBuiltinAppRegistry();

  const enabled = await setAppEnabled(APP_ID, options.enabled);

  if (!enabled.ok) {
    throw new Error(`设置 Linker 启用状态失败：${enabled.message}`);
  }

  invalidateTag(SETTINGS_TAG);
}

async function registeredMigration() {
  const migrations = await listRegisteredRosettaMigrations();
  return migrations.find((migration) => migration.migrationId === MIGRATION_ID);
}

function migrationResult(report: RosettaReport): RosettaMigrationResult | undefined {
  return report.results.find((result) => result.migrationId === MIGRATION_ID);
}

/* 场景一：启用状态下的完整迁移                                                 */

async function scenarioHappyPath(): Promise<void> {
  section("场景一：旧设置存在、Linker 启用，建两个页面、删旧设置、写台账");

  await prepareLegacySite({ enabled: true, subtitle: SUBTITLE_PLAIN });

  const registered = await registeredMigration();
  check("注册表登记了 linker.pages-v1", registered !== undefined);
  check("注册表认为 Linker 已启用", registered?.enabled === true);
  check("台账在迁移前不存在", (await readRosettaLedger(MIGRATION_ID)).state === "absent");

  const first = await runRosettaMigrations();
  const firstResult = migrationResult(first);
  check("本次结局为 done", firstResult?.outcome === "done", firstResult?.outcome ?? "未出现");
  check(
    "本次运行里该迁移只出现一次",
    first.results.filter((result) => result.migrationId === MIGRATION_ID).length === 1,
  );

  const indexPage = await getPageForAdmin({ by: { slug: SLUG_INDEX } });
  const applyPage = await getPageForAdmin({ by: { slug: SLUG_APPLY } });

  check(
    "旧设置里的地址被用上（声明里的默认地址未生效）",
    indexPage !== null && indexPage.slug === SLUG_INDEX,
  );
  check("申请页也建出来了", applyPage !== null);

  check("友链页模板为 linker.index", indexPage?.templateId === "linker.index", String(indexPage?.templateId));
  check("申请页模板为 linker.apply", applyPage?.templateId === "linker.apply", String(applyPage?.templateId));
  check("友链页标题按声明", indexPage?.title === "友情链接", String(indexPage?.title));
  check("申请页标题按声明", applyPage?.title === "友链申请", String(applyPage?.title));
  check("两个页面均为已发布", indexPage?.status === "published" && applyPage?.status === "published");
  check("友链页副标题取旧设置并原样保留", indexPage?.subtitle === SUBTITLE_PLAIN, String(indexPage?.subtitle));
  check("申请页副标题为 null", applyPage?.subtitle === null, String(applyPage?.subtitle));
  /*
    友链页模板未声明表单，表单值保持空对象。
    申请页模板声明了规范表单，页面服务按模板补齐空值，属既定归一化行为；
    「表单为空不显示」由渲染层按空值判据处理，迁移本身仍写入空表单。
  */
  const expectedApplyFormData = {
    [LINKER_RULES_FORM_ROUTE]: emptyPageFormValue(LINKER_RULES_FORM_ROUTE),
  };
  check(
    "友链页表单值为空对象",
    JSON.stringify(indexPage?.formData) === "{}",
    JSON.stringify(indexPage?.formData),
  );
  check(
    "申请页表单值补齐为空规范列表",
    JSON.stringify(applyPage?.formData) === JSON.stringify(expectedApplyFormData),
    JSON.stringify(applyPage?.formData),
  );

  const ledger = await readRosettaLedger(MIGRATION_ID);
  check("台账状态为 done", ledger.state === "recorded" && ledger.record.status === "done");
  const steps = ledger.state === "recorded" ? ledger.record.steps : [];
  check("台账记了三步", steps.length === 3, `${steps.length} 步`);
  check(
    "台账步骤为「创建、创建、删除」",
    steps.map((step) => step.status).join(",") === "created,created,deleted",
    steps.map((step) => step.status).join(","),
  );

  const [leftoverSetting] = await db
    .select({ key: siteSettings.key })
    .from(siteSettings)
    .where(inArray(siteSettings.key, [SETTING_INDEX, SETTING_APPLY]));
  check("两条旧设置行均已删除", leftoverSetting === undefined);
  check(
    "副标题设置行保留（现行设置，不属于迁移范围）",
    (await db.select({ key: siteSettings.key }).from(siteSettings).where(eq(siteSettings.key, SETTING_SUBTITLE))).length === 1,
  );

  /* 判据二：再执行一次不新增页面，台账的完成时刻不变。 */
  const finishedAt = ledger.state === "recorded" ? ledger.record.at : "";
  const second = await runRosettaMigrations();
  check("重复执行时迁移不运行", migrationResult(second)?.outcome === "already", String(migrationResult(second)?.outcome));
  check("重复执行不新增页面", (await fixturePages()).length === 2);

  const ledgerAfterSecond = await readRosettaLedger(MIGRATION_ID);
  check(
    "台账完成时刻未被第二次执行改写",
    ledgerAfterSecond.state === "recorded" && ledgerAfterSecond.record.at === finishedAt,
  );

  /* 判据三：站点主删除页面后，重启不会补回来。 */
  await db.delete(pages).where(eq(pages.slug, SLUG_INDEX));
  const third = await runRosettaMigrations();
  check("删页面后重复执行仍为 already", migrationResult(third)?.outcome === "already");
  check(
    "被删掉的页面未重建",
    (await getPageForAdmin({ by: { slug: SLUG_INDEX } })) === null,
  );
}

/* 场景二：副标题里的站点变量展开                                               */

async function scenarioSubtitleToken(): Promise<void> {
  section("场景二：副标题设置是站点变量，展开后写入");

  await prepareLegacySite({ enabled: true, subtitle: "{site.title}" });

  const report = await runRosettaMigrations();
  check("本次结局为 done", migrationResult(report)?.outcome === "done");

  const config = await getSiteConfig();
  check("站点配置可读（展开依赖该配置）", config !== null);

  const indexPage = await getPageForAdmin({ by: { slug: SLUG_INDEX } });
  check(
    "副标题展开成站点标题，库里不存变量语法",
    config !== null && indexPage?.subtitle === config.title,
    `${String(indexPage?.subtitle)} / ${String(config?.title)}`,
  );
}

/* 场景三：副标题设置为空，页面副标题为 null                                     */

async function scenarioEmptySubtitle(): Promise<void> {
  section("场景三：副标题设置为空，页面副标题为 null");

  await prepareLegacySite({ enabled: true, subtitle: null });

  const report = await runRosettaMigrations();
  check("本次结局为 done", migrationResult(report)?.outcome === "done");

  const indexPage = await getPageForAdmin({ by: { slug: SLUG_INDEX } });
  check("友链页副标题为 null", indexPage?.subtitle === null, String(indexPage?.subtitle));
}

/* 场景四：Linker 未启用，写 skipped，不执行                                     */

async function scenarioDisabled(): Promise<void> {
  section("场景四：Linker 未启用，写 skipped，不建页面、不动旧设置");

  await prepareLegacySite({ enabled: false, subtitle: SUBTITLE_PLAIN });

  const before = await fixturePages();
  check("迁移前无夹具页面", before.length === 0);

  const first = await runRosettaMigrations();
  check("本次结局为 skipped", migrationResult(first)?.outcome === "skipped", String(migrationResult(first)?.outcome));
  check("未启用时不建页面", (await fixturePages()).length === 0);

  const ledger = await readRosettaLedger(MIGRATION_ID);
  check("台账状态为 skipped", ledger.state === "recorded" && ledger.record.status === "skipped");
  check("skipped 台账无步骤结果", ledger.state === "recorded" && ledger.record.steps.length === 0);

  const oldSettings = await db
    .select({ key: siteSettings.key })
    .from(siteSettings)
    .where(inArray(siteSettings.key, [SETTING_INDEX, SETTING_APPLY]));
  check("未启用时旧设置行原样保留", oldSettings.length === 2, `${oldSettings.length} 行`);

  /* 之后站点主启用 Linker：skipped 是终态，不补建页面。 */
  await setAppEnabled(APP_ID, true);
  const second = await runRosettaMigrations();
  check("之后启用也不执行", migrationResult(second)?.outcome === "already");
  check("之后启用也不补建页面", (await fixturePages()).length === 0);
}

/* 主流程                                                                      */

async function main(): Promise<void> {
  await takeSnapshot();

  try {
    await scenarioHappyPath();
    await scenarioSubtitleToken();
    await scenarioEmptySubtitle();
    await scenarioDisabled();
  } finally {
    section("清理：还原设置行、删除夹具页面");
    await restoreSettings();

    const restoredWatched = await db
      .select()
      .from(siteSettings)
      .where(inArray(siteSettings.key, WATCHED_KEYS));
    const restoredRegistry = await db
      .select()
      .from(siteSettings)
      .where(like(siteSettings.key, `${REGISTRY_PREFIX}%`));

    const expected = savedSettings;
    const actual = [...restoredWatched, ...restoredRegistry];

    check(
      "被写到的设置行已逐行还原",
      fingerprint(actual) === fingerprint(expected),
      `现在 ${actual.length} 行，执行前 ${expected.length} 行`,
    );
    check("夹具页面无残留", (await fixturePages()).length === 0);
  }

  reported = true;
  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures
          .map((failure) => `  ✗ ${failure}`)
          .join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error("\n探针异常退出：", error);
  try {
    await restoreSettings();
  } catch {
    console.error(
      "（还原同样失败，请手工检查 site_settings 的 linker.path.*、linker.self.description、apps.linker.enabled、system.rosetta.linker.pages-v1 与 system.appRegistry.*，以及 pages 里 probe-rosetta-links 开头的行）",
    );
  }
  process.exit(1);
});
