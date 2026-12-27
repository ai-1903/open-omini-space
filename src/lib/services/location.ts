import "server-only";

import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  isLocationCapability,
  isLocationDecision,
  LOCATION_SETTING_KEYS,
  parseLocationGrants,
  type LocationCapability,
  type LocationDecision,
  type LocationGrant,
} from "@/lib/location/settings";
import { getDescriptor } from "@/lib/settings/registry";
import { getSetting, getSettingValue, upsertSetting } from "@/lib/services/settings";

/**
 * 位置服务的服务端存取。
 *
 * 授权记录存放在设置系统：`security.location.grants` 是一个 JSON 数组，元素形状见
 * `lib/location/settings.ts` 的 `LocationGrant`。因此本功能不新增数据表，运行
 * `db:migrate` 也不需要额外迁移；记录随站点设置一起备份与恢复。
 *
 * 读写都在服务端完成。客户端只拿到 Provider 递下去的只读快照，写入经 Server Action。
 */

/** 「启用集成定位」总开关。未启用时位置服务页盖蒙版。 */
export async function isLocationIntegrationEnabled(): Promise<boolean> {
  return getSettingValue<boolean>(
    LOCATION_SETTING_KEYS.enabled,
    false,
    (value) => (typeof value === "boolean" ? value : undefined),
  );
}

/** 全部授权记录。损坏的单条会被丢弃，其余照常返回。 */
export async function listLocationGrants(): Promise<LocationGrant[]> {
  const value = await getSettingValue<unknown>(
    LOCATION_SETTING_KEYS.grants,
    [],
    (candidate) => candidate,
  );

  return parseLocationGrants(value);
}

/**
 * 写入一条授权记录。
 *
 * 同一「App + 能力」只保留最后一次结果。写入前校验输入形状；存储失败返回失败结果，
 * 由调用方决定是否重试，不把失败当成成功。
 */
export async function saveLocationGrant(input: {
  appId: string;
  capability: LocationCapability;
  decision: LocationDecision;
}): Promise<ActionResult<LocationGrant>> {
  const appId = input.appId.trim();

  if (appId === "" || appId.length > 120) {
    return fail("VALIDATION", "来源 App 标识无效。");
  }

  if (!isLocationCapability(input.capability)) {
    return fail("VALIDATION", "位置能力无效。");
  }

  if (!isLocationDecision(input.decision)) {
    return fail("VALIDATION", "授权结果无效。");
  }

  const existing = await listLocationGrants();
  const grant: LocationGrant = {
    appId,
    capability: input.capability,
    decision: input.decision,
    updatedAt: new Date().toISOString(),
  };

  const next = [
    ...existing.filter(
      (item) =>
        !(item.appId === grant.appId && item.capability === grant.capability),
    ),
    grant,
  ];

  const saved = await writeGrants(next);
  return saved.ok ? ok(grant) : saved;
}

/** 撤销某一「App + 能力」的授权记录。记录已不存在时返回成功，表示当前无该记录。 */
export async function revokeLocationGrant(input: {
  appId: string;
  capability: LocationCapability;
}): Promise<ActionResult<{ removed: boolean }>> {
  const existing = await listLocationGrants();
  const next = existing.filter(
    (item) =>
      !(item.appId === input.appId && item.capability === input.capability),
  );

  if (next.length === existing.length) {
    return ok({ removed: false });
  }

  const saved = await writeGrants(next);
  return saved.ok ? ok({ removed: true }) : saved;
}

/** 变更「启用集成定位」总开关。 */
export async function setLocationIntegrationEnabled(
  enabled: boolean,
): Promise<ActionResult<{ enabled: boolean }>> {
  const descriptor = appDescriptor("enabled");

  const saved = await upsertSetting({
    key: LOCATION_SETTING_KEYS.enabled,
    value: enabled,
    category: "security",
    description: descriptor?.description,
    exposure: "protected",
    valueType: "boolean",
    owner: "system",
  });

  return saved.ok ? ok({ enabled }) : saved;
}

async function writeGrants(next: readonly LocationGrant[]) {
  const descriptor = appDescriptor("grants");

  return upsertSetting({
    key: LOCATION_SETTING_KEYS.grants,
    value: [...next],
    category: "security",
    description: descriptor?.description,
    exposure: "protected",
    valueType: "json",
    owner: "system",
  });
}

/** 读取本组描述项，写入时复用注册表里的统一说明文字。 */
function appDescriptor(key: "enabled" | "grants") {
  return getDescriptor(LOCATION_SETTING_KEYS[key]);
}

/** 设置行存在性检查，供页面决定是否显示「尚未初始化」提示。 */
export async function locationSettingsInitialized(): Promise<boolean> {
  const [enabledRow, grantsRow] = await Promise.all([
    getSetting(LOCATION_SETTING_KEYS.enabled),
    getSetting(LOCATION_SETTING_KEYS.grants),
  ]);

  return enabledRow !== null || grantsRow !== null;
}
