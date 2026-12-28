import "server-only";

import { z } from "zod";

import { runtimeTemplates } from "./runtime-templates";
import { APP_IDS } from "@/lib/apps";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { getDescriptor } from "@/lib/settings/registry";
import {
  getCommittedSettingValues,
  getSetting,
  getSettingValue,
  getSettingsByPrefix,
  upsertSetting,
  upsertSettingsAtomically,
} from "@/lib/services/settings";

import { PAGE_TEMPLATE_BUNDLE, TEMPLATE_BUNDLE_APP_VERSION, type GeneratedTemplate } from "./templates.generated";
import {
  computeAppManifestHash,
  HASH_PATTERN,
  hashTemplateText,
  parseTemplateYaml,
  templateOwnershipError,
  type GeneratedPageTemplateEntry,
  type GeneratedRosettaEntry,
  type PageTemplate,
} from "./template-schema";

/**
 * App 注册表：谁是已安装的 App、各自声明了哪些页面模板与迁移、此刻能不能用。
 *
 * 写入边界：
 * 注册表存在 `site_settings` 的 `system.appRegistry.<appId>` 键上，写入点只有本文件
 * 的两个函数：
 *
 *   - `syncBuiltinAppRegistry()`  安装 / 更新后的同步（启动时调用）
 *   - `setAppEnabled()`           站主在后台启用或关闭一个 App
 *
 * 运行时、后台表单、外部请求都不应修改该键。以 `system.` 为前缀的行本就会被自定义
 * 配置项面板过滤掉，因此不会以「可编辑的自定义项」的形式出现在后台。
 *
 * 其余全是读：可用性判据集中在 `resolvePageTemplate` 与 `listPageTemplates`，其余
 * 模块不必各自实现一遍「模板能不能用」。
 *
 * 可用性判据（任一不满足即不可用）：
 *   1. 注册表里有该 App 的记录，且记录能被严格解析
 *   2. 记录里 `enabled` 为真
 *   3. 模板在记录的 `templates` 里
 *   4. 记录的模板 hash 与随包生成产物里同 id 的 hash 一致
 *   5. YAML 能通过模板 schema 校验，且 id / owner 与所属 App 一致
 *
 * 第 4 条是「内容未被替换」的判据，第 5 条是「内容本身合法」的判据。缺任一条，
 * 一份被改过的 YAML 就会以合法外观进入渲染器，而症状只是某块内容不对。
 */

/* 对外类型 */

/** 一条已注册模板。`status` 是此刻的可用性，后台列表据此标注。 */
export type TemplateSource = "builtin" | "store" | "developer" | "sideload";

export type RegisteredTemplate = {
  source: TemplateSource;
  appName?: string;
  trustDomain?: boolean;
  unavailableReason?: string;
  id: string;
  appId: string;
  label: string;
  description: string | null;
  version: number;
  hash: string;
  status: "available" | "unavailable";
};

/** 解析成功的模板：渲染器只需要三项字段。 */
export type ResolvedPageTemplate = {
  appOrigin?: string;
  template: PageTemplate;
  appId: string;
  hash: string;
};

/** 一条已登记的 Rosetta 迁移声明，交给启动迁移流程执行或写 skipped。 */
export type RegisteredRosettaMigration = {
  migrationId: string;
  appId: string;
  version: number;
  hash: string;
  /** 已登记且 hash 校验通过的原始 YAML。 */
  yaml: string;
  /** 注册表中该 App 当前是否启用。由调用方决定执行还是记 skipped。 */
  enabled: boolean;
};

export type ResolvePageTemplateResult =
  | { ok: true; data: ResolvedPageTemplate }
  | { ok: false; reason: "unknown" | "disabled" | "hash-mismatch" | "invalid" };

/* 存储形状 */

/** 注册表行键前缀。`system.` 前缀会被自定义配置项面板过滤。 */
export const APP_REGISTRY_KEY_PREFIX = "system.appRegistry.";

/** 系统域自身的 App id：对应三套内建页面模板。 */
const SYSTEM_APP_ID = "system";

const REGISTRY_SOURCE = "builtin";
const REGISTRY_CATEGORY = "apps";
const REGISTRY_DESCRIPTION = "由安装与更新流程写入的 App 注册表记录。";

const registryTemplateSchema = z.strictObject({
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(120),
  description: z.string().max(300).nullable(),
  version: z.number().int().min(1).max(1_000_000),
  hash: z.string().regex(HASH_PATTERN),
});

/**
 * 一行注册表记录。
 *
 * 用严格对象：认不出的形状按「无此记录」处理（fail-closed），下一次同步会重写该行。
 * 放松成 `passthrough` 的话，一条字段缺失的记录会以「存在」的身份放行，而缺失的
 * 字段在判据里正好落在「不满足」一侧。
 */
const appRegistryRecordSchema = z.strictObject({
  appId: z
    .string()
    .max(40)
    .regex(/^[a-z][a-zA-Z0-9]*$/, "appId 需为小写开头的标识。"),
  appVersion: z.string().min(1).max(120),
  source: z.literal(REGISTRY_SOURCE),
  enabled: z.boolean(),
  manifestHash: z.string().regex(HASH_PATTERN),
  templates: z.array(registryTemplateSchema).max(200),
});

type AppRegistryRecord = z.infer<typeof appRegistryRecordSchema>;

/* 随包产物的视图 */

type ExpectedApp = {
  appId: string;
  appVersion: string;
  templates: GeneratedPageTemplateEntry[];
  rosetta: GeneratedRosettaEntry[];
  manifestHash: string;
};

function generatedApp(appId: string): GeneratedTemplate | undefined {
  return PAGE_TEMPLATE_BUNDLE.find((app) => app.appId === appId);
}

/**
 * 本版产物里某个 App 应有的记录内容。
 *
 * 产物里无该 App 时返回空清单：该 App 仍属已注册（例如只由旧设置开关控制的音乐舱），
 * 只是不带页面模板。清单 hash 照样由版本号算出，升级时同样会更新记录。
 */
function expectedApp(appId: string): ExpectedApp {
  const generated = generatedApp(appId);
  const appVersion = generated?.appVersion ?? TEMPLATE_BUNDLE_APP_VERSION;
  const templates = generated?.templates ?? [];
  const rosetta = generated?.rosetta ?? [];

  return {
    appId,
    appVersion,
    templates,
    rosetta,
    manifestHash: computeAppManifestHash({
      appVersion,
      templates: templates.map((entry) => ({ id: entry.id, hash: entry.hash })),
      rosetta: rosetta.map((entry) => ({ id: entry.id, hash: entry.hash })),
    }),
  };
}

/**
 * 全部需要登记记录的 App。
 *
 * 来源有三处：系统域、`APP_NAMES` 里由 `apps.<id>.enabled` 控制的可选 App、以及本版
 * 产物里声明了模板 / 迁移的 App（Linker 等系统应用不在前两处）。
 */
function registryRoster(): string[] {
  const appIds = new Set<string>([SYSTEM_APP_ID, ...APP_IDS]);
  for (const app of PAGE_TEMPLATE_BUNDLE) appIds.add(app.appId);

  return [...appIds].sort((left, right) => {
    if (left === SYSTEM_APP_ID) return -1;
    if (right === SYSTEM_APP_ID) return 1;
    return left.localeCompare(right);
  });
}

function isRosterApp(appId: string): boolean {
  if (registryRoster().includes(appId)) return true;

  // 描述项由各 App 自行登记（例如 `apps.linker.enabled`）；有描述项即可视为内置 App。
  return getDescriptor(appEnabledSettingKey(appId)) !== undefined;
}

/** 旧读取方的启用键；无内置项时，该键查不到描述项。 */
function appEnabledSettingKey(appId: string): string {
  return `apps.${appId}.enabled`;
}

function recordFor(appId: string, expected: ExpectedApp, enabled: boolean): AppRegistryRecord {
  return {
    appId,
    appVersion: expected.appVersion,
    source: REGISTRY_SOURCE,
    enabled,
    manifestHash: expected.manifestHash,
    templates: expected.templates.map((entry) => ({
      id: entry.id,
      label: entry.label,
      description: entry.description,
      version: entry.version,
      hash: entry.hash,
    })),
  };
}

/* 读取 */

function parseRecord(appId: string, value: unknown): AppRegistryRecord | null {
  const parsed = appRegistryRecordSchema.safeParse(value);
  if (!parsed.success) return null;
  if (parsed.data.appId !== appId) return null;

  return parsed.data;
}

/** 单个 App 的记录；不存在或形状不合法时返回 null。 */
async function loadRecord(appId: string): Promise<AppRegistryRecord | null> {
  const row = await getSetting(`${APP_REGISTRY_KEY_PREFIX}${appId}`);
  if (!row) return null;

  return parseRecord(appId, row.value);
}

/** 全部记录，按 appId 索引；形状不合法的行按缺失处理。 */
async function loadRecords(): Promise<Map<string, AppRegistryRecord>> {
  const rows = await getSettingsByPrefix(APP_REGISTRY_KEY_PREFIX);
  const records = new Map<string, AppRegistryRecord>();

  for (const row of rows) {
    const appId = row.key.slice(APP_REGISTRY_KEY_PREFIX.length);
    const record = parseRecord(appId, row.value);
    if (record) records.set(appId, record);
  }

  return records;
}

/**
 * 一条模板此刻是否可用。判据顺序与文件头一致，任一不满足即不可用。
 */
function templateStatus(
  app: GeneratedTemplate,
  entry: GeneratedPageTemplateEntry,
  record: AppRegistryRecord | undefined,
): "available" | "unavailable" {
  if (!record || !record.enabled) return "unavailable";

  const registered = record.templates.find((template) => template.id === entry.id);
  if (!registered) return "unavailable";
  if (registered.hash !== entry.hash) return "unavailable";

  // 产物自身被手改过时，内嵌原文与声明的 hash 对不上，先挡在此处。
  if (hashTemplateText(entry.yaml) !== entry.hash) return "unavailable";

  const parsed = parseTemplateYaml(entry.yaml);
  if (!parsed.ok || parsed.kind !== "page-template") return "unavailable";
  if (parsed.data.id !== entry.id) return "unavailable";
  if (templateOwnershipError(parsed.data.id, parsed.data.owner, app.appId) !== null) {
    return "unavailable";
  }

  return "available";
}

function toRegisteredTemplate(
  app: GeneratedTemplate,
  entry: GeneratedPageTemplateEntry,
  record: AppRegistryRecord | undefined,
): RegisteredTemplate {
  return {
    id: entry.id,
    source: "builtin",
    appId: app.appId,
    label: entry.label,
    description: entry.description,
    version: entry.version,
    hash: entry.hash,
    status: templateStatus(app, entry, record),
  };
}

/* 对外读取 */

/**
 * 全部页面模板，按可用性分成两组。
 *
 * 清单来源是随包产物而非注册表：一条从产物里消失的模板不应继续出现在选择器里，
 * 否则选中之后才会发现解析不了。注册表决定其中哪些可用。
 *
 * 顺序：系统模板在最前（模板选择器的默认项），其余按 appId、模板 id 排序。
 */
export async function listPageTemplates(): Promise<{
  available: RegisteredTemplate[];
  unavailable: RegisteredTemplate[];
}> {
  const records = await loadRecords();
  const available: RegisteredTemplate[] = [];
  const unavailable: RegisteredTemplate[] = [];

  for (const app of PAGE_TEMPLATE_BUNDLE) {
    const record = records.get(app.appId);

    for (const entry of app.templates) {
      const template = toRegisteredTemplate(app, entry, record);
      if (template.status === "available") available.push(template);
      else unavailable.push(template);
    }
  }

  const builtin = new Set([...available, ...unavailable].map(({ id }) => id));
  for (const row of await runtimeTemplates()) {
    if (builtin.has(row.templateId)) continue;
    const item = {
      id: row.templateId,
      appId: row.appId,
      appName: row.appName,
      label: row.label,
      description: row.description,
      version: row.template.version,
      hash: row.hash,
      source: row.source === "trust-domain" ? "developer" : row.source,
      trustDomain: row.source === "trust-domain",
      status: row.available ? "available" : "unavailable",
      unavailableReason: row.problem === "APP_AUTHORIZATION_REQUIRED" ? "待授权"
        : row.problem === "DOMAIN_TRUST_MISMATCH" ? "站点信任域不匹配"
        : row.problem === "APP_REVOKED" ? "App 授权已撤销"
        : row.problem === "APP_SUSPENDED" ? "App 已暂停"
        : "模板当前不可用",
    } satisfies RegisteredTemplate;
    (row.available ? available : unavailable).push(item);
  }

  return { available, unavailable };
}

/**
 * 解析一个模板 id，渲染器与页面保存都走此入口。
 *
 * 失败原因分开返回，调用方据此显示不同提示：
 *   unknown        未随包分发，或未登记
 *   disabled       所属 App 被关闭
 *   hash-mismatch  注册表记录的 hash 与产物不一致（需要重新同步）
 *   invalid        YAML 不合法，或被改过
 */
export async function resolvePageTemplate(
  id: string,
  options?: { published?: boolean },
): Promise<ResolvePageTemplateResult> {
  const app = PAGE_TEMPLATE_BUNDLE.find((candidate) =>
    candidate.templates.some((template) => template.id === id),
  );
  if (!app) {
    const [row] = await runtimeTemplates(id);
    if (!row) return { ok: false, reason: "unknown" };
    if (!row.available || !row.origin) return { ok: false, reason: "disabled" };
    return { ok: true, data: { template: row.template, appId: row.appId, hash: row.hash, appOrigin: row.origin } };
  }

  const entry = app.templates.find((template) => template.id === id);
  if (!entry) return { ok: false, reason: "unknown" };

  const key = `${APP_REGISTRY_KEY_PREFIX}${app.appId}`;
  const record = app.plugin && options?.published
    ? parseRecord(app.appId, (await getCommittedSettingValues([key])).get(key))
    : await loadRecord(app.appId);
  const registered = record?.templates.find((template) => template.id === id);
  if (!record || !registered) return { ok: false, reason: "unknown" };
  if (!record.enabled) return { ok: false, reason: "disabled" };

  if (hashTemplateText(entry.yaml) !== entry.hash) return { ok: false, reason: "invalid" };
  if (registered.hash !== entry.hash) return { ok: false, reason: "hash-mismatch" };

  const parsed = parseTemplateYaml(entry.yaml);
  if (!parsed.ok || parsed.kind !== "page-template") return { ok: false, reason: "invalid" };
  if (parsed.data.id !== id) return { ok: false, reason: "invalid" };
  if (templateOwnershipError(parsed.data.id, parsed.data.owner, app.appId) !== null) {
    return { ok: false, reason: "invalid" };
  }

  return { ok: true, data: { template: parsed.data, appId: app.appId, hash: entry.hash } };
}

/** 某个 App 已登记的模板（含不可用项）；无登记记录时返回空数组。 */
export async function listRegisteredTemplates(appId: string): Promise<RegisteredTemplate[]> {
  const record = await loadRecord(appId);
  if (!record) return [];

  const generated = generatedApp(appId);

  return record.templates.map((registered) => {
    const entry = generated?.templates.find((template) => template.id === registered.id);
    const status =
      generated && entry ? templateStatus(generated, entry, record) : "unavailable";

    return {
      id: registered.id,
      source: "builtin",
      appId,
      label: registered.label,
      description: registered.description,
      version: registered.version,
      hash: registered.hash,
      status,
    };
  });
}

/**
 * 该 App 此刻是否可用：已登记、记录合法、且处于启用状态。
 *
 * 模板级的 hash / YAML 判据不在此处，由 `listPageTemplates` 与
 * `resolvePageTemplate` 回答。某条模板损坏不应让该 App 的入口消失。
 */
export async function isAppAvailable(appId: string): Promise<boolean> {
  const record = await loadRecord(appId);
  return record !== null && record.enabled;
}

/**
 * 已登记、且与随包产物一致的 Rosetta 迁移声明。
 *
 * 统计口径与模板相同：记录不存在、记录与产物不一致（说明尚未同步）、单条 hash 与
 * 原文不符、YAML 校验失败，上述条目一概不返回，并在此打一条日志。启动迁移流程拿到
 * 的是「可以执行的声明」，而非「需要自行再判一遍是否可信的清单」。
 *
 * `enabled` 原样交给调用方：未启用的 App 由 Rosetta 写 skipped，不在此处过滤掉。
 */
export async function listRegisteredRosettaMigrations(): Promise<RegisteredRosettaMigration[]> {
  const records = await loadRecords();
  const result: RegisteredRosettaMigration[] = [];

  for (const app of PAGE_TEMPLATE_BUNDLE) {
    if (app.rosetta.length === 0) continue;

    const record = records.get(app.appId);
    if (!record) {
      console.warn(`[app-registry] ${app.appId} 的迁移声明未登记，本次跳过。`);
      continue;
    }

    const expected = expectedApp(app.appId);
    if (
      record.appVersion !== expected.appVersion ||
      record.manifestHash !== expected.manifestHash
    ) {
      console.warn(
        `[app-registry] ${app.appId} 的注册表记录与随包产物不一致，迁移声明本次跳过（需先同步注册表）。`,
      );
      continue;
    }

    for (const entry of app.rosetta) {
      if (hashTemplateText(entry.yaml) !== entry.hash) {
        console.warn(`[app-registry] 迁移声明「${entry.id}」的内嵌原文与声明的 hash 不符，跳过。`);
        continue;
      }

      const parsed = parseTemplateYaml(entry.yaml);
      if (!parsed.ok || parsed.kind !== "rosetta") {
        const detail = parsed.ok ? "schema 不是 Rosetta 迁移声明" : parsed.message;
        console.warn(`[app-registry] 迁移声明「${entry.id}」校验失败：${detail}`);
        continue;
      }

      if (
        parsed.data.id !== entry.id ||
        templateOwnershipError(parsed.data.id, parsed.data.owner, app.appId) !== null
      ) {
        console.warn(`[app-registry] 迁移声明「${entry.id}」的 id 或 owner 与所属 App 不一致，跳过。`);
        continue;
      }

      result.push({
        migrationId: entry.id,
        appId: app.appId,
        version: entry.version,
        hash: entry.hash,
        yaml: entry.yaml,
        enabled: record.enabled,
      });
    }
  }

  return result;
}

/* 写入 */

function appRecordSetting(record: AppRegistryRecord) {
  return {
    key: `${APP_REGISTRY_KEY_PREFIX}${record.appId}`,
    value: record,
    category: REGISTRY_CATEGORY,
    description: REGISTRY_DESCRIPTION,
    exposure: "system",
    owner: "system",
  };
}

async function writeRecord(record: AppRegistryRecord): Promise<ActionResult<AppRegistryRecord>> {
  const result = await upsertSetting(appRecordSetting(record));
  return result.ok ? ok(record) : result;
}

/**
 * 该 App 的启用状态来自 `apps.<appId>.enabled` 设置。
 *
 * 除 system 恒启用外，一律读该键：
 *   - 有内置描述项时，缺省值取描述项的 `default`；
 *   - 无描述项时缺省为 true（Linker 等系统应用一直随站点提供，注册表只补一份
 *     可用性判据）。
 *
 * 显式登记为 false 的设置值优先于上述缺省值。同步在创建与重写记录时都取该值，
 * 因此注册表与设置不会分叉；升级重写也不会把站主关闭的 App 重新打开。
 */
async function enabledFromSetting(appId: string): Promise<boolean> {
  if (appId === SYSTEM_APP_ID) return true;

  const key = appEnabledSettingKey(appId);
  const descriptor = getDescriptor(key);

  return getSettingValue<boolean>(key, descriptor ? descriptor.default === true : generatedApp(appId)?.plugin !== true);
}

/**
 * 安装 / 更新之后同步内建 App 注册表。
 *
 * 判据是「本版产物算出的 appVersion + 清单 hash」与库里记录是否一致：一致就不写
 * （避免每次启动都改动 `updated_at`），不一致才更新；首次运行创建记录。
 *
 * 记录的 `enabled` 始终来自 `enabledFromSetting`：重写时若站主已关闭某个 App，
 * 设置里的 false 会原样写回注册表；system 恒 true。启停的即时同步在
 * `saveSettingsAction` 的钩子里完成，同步层负责重启后的状态对齐。
 */
export async function syncBuiltinAppRegistry(): Promise<{ updated: string[] }> {
  const records = await loadRecords();
  const updated: string[] = [];

  for (const appId of registryRoster()) {
    const expected = expectedApp(appId);
    const existing = records.get(appId);

    const changed =
      !existing ||
      existing.appVersion !== expected.appVersion ||
      existing.manifestHash !== expected.manifestHash ||
      !sameTemplates(existing, expected);

    if (!changed) continue;

    const enabled = await enabledFromSetting(appId);
    const result = await writeRecord(recordFor(appId, expected, enabled));

    if (!result.ok) {
      /*
        同步失败必须让调用方看见：启动流程只记录日志，而静默跳过会让站点带着一份
        过期的注册表继续运行，症状是「模板全部不可用」。
      */
      throw new Error(`App 注册表写入失败（${appId}）：${result.message}`);
    }

    updated.push(appId);
  }

  return { updated };
}

function sameTemplates(existing: AppRegistryRecord, expected: ExpectedApp): boolean {
  if (existing.templates.length !== expected.templates.length) return false;

  return expected.templates.every((entry) => {
    const registered = existing.templates.find((template) => template.id === entry.id);
    if (!registered) return false;

    return (
      registered.label === entry.label &&
      registered.description === entry.description &&
      registered.version === entry.version &&
      registered.hash === entry.hash
    );
  });
}

/**
 * 启用或关闭一个 App，同时维护注册表记录与旧的 `apps.<id>.enabled` 设置。
 *
 * 旧设置继续写，因为现存读取方（侧边栏、搜索、内容服务）都还在读该值；注册表成为
 * 页面模板可用性的判据。两边在同一次调用里写，避免出现「入口已经打开、模板仍然关闭」
 * 的中间态。
 *
 * 记录缺失时按当前产物补建（值取本次要设的启用状态）—— 与「按旧设置补建」属同一
 * 件事：本次调用会先把旧设置写成同一个值。
 *
 * 接受范围按通用键判断：只要存在 `apps.<appId>.enabled` 描述项，或该 App 出现在
 * 当前产物 / 内置 App 清单里，即接受。因此 Linker 等系统应用由 pt/renderer 补上
 * `apps.linker.enabled` 描述项后，保存该开关就能同步注册表；即使本版产物尚未带上
 * 其模板，记录也先以空清单建立，待随包产物更新后由同步补齐。
 *
 * 部分成功会如实返回：注册表写成功、旧设置写失败时返回失败并说明注册表已更新。
 */
export async function setAppEnabled(
  appId: string,
  enabled: boolean,
): Promise<ActionResult<void>> {
  if (!isRosterApp(appId)) {
    return fail("NOT_FOUND", `找不到名为「${appId}」的内置 App。`);
  }

  if (appId === SYSTEM_APP_ID && !enabled) {
    return fail(
      "FORBIDDEN",
      "系统域始终启用：关闭后全部页面的默认模板都会不可用。",
    );
  }

  const record = recordFor(appId, expectedApp(appId), enabled);
  const settings: unknown[] = [appRecordSetting(record)];
  const settingKey = appEnabledSettingKey(appId);
  const descriptor = getDescriptor(settingKey);
  if (descriptor) {
    settings.push({
      key: settingKey,
      value: enabled,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
    });
  }

  const result = await upsertSettingsAtomically(settings);
  return result.ok ? ok() : result;
}
