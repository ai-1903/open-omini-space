import "server-only";

import { db } from "@/lib/db";
import { getDescriptor } from "@/lib/settings/registry";
import { valueSchemaFor } from "@/lib/settings/schema";
import {
  getCommittedSettingValue,
  getSettingValue,
  upsertSettingsAtomically,
  invalidateSettings,
} from "@/lib/services/settings";
import { pathIsWithin } from "@/lib/site-paths";
import { checkPathConflicts, lockPathClaims, type PathTransaction } from "./path-conflicts";
import { fail, ok, type ActionResult } from "@/lib/errors";

/* 可自定义根地址的 App                                                         */

export const PUBLIC_APPS = ["travel", "romance"] as const;
export type PublicApp = (typeof PUBLIC_APPS)[number];

export const PUBLIC_PATH_KEYS = {
  travel: "apps.travel.publicPath",
  romance: "apps.romance.publicPath",
} as const;

export const DEFAULT_PUBLIC_PATHS: Record<PublicApp, string> = {
  travel: "/travel",
  romance: "/romance",
};

function normalizePath(value: string): string {
  const trimmed = value.trim();

  if (trimmed === "") return "";

  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;

  return withSlash.endsWith("/") && withSlash.length > 1
    ? withSlash.slice(0, -1)
    : withSlash;
}

async function readPath(app: PublicApp, committed = true, tx?: PathTransaction): Promise<string> {
  const read = committed ? getCommittedSettingValue : getSettingValue;
  const stored = await read<string>(
    PUBLIC_PATH_KEYS[app],
    DEFAULT_PUBLIC_PATHS[app],
    undefined,
    tx,
  );
  const normalized = normalizePath(stored);

  return normalized === "" ? DEFAULT_PUBLIC_PATHS[app] : normalized;
}

/** 读取两个 App 的前台根地址（已发布读）。 */
export async function getAppPublicPaths(tx?: PathTransaction): Promise<Record<PublicApp, string>> {
  const [travel, romance] = await Promise.all([
    readPath("travel", true, tx),
    readPath("romance", true, tx),
  ]);

  return { travel, romance };
}

export async function getWorkingAppPublicPaths(tx?: PathTransaction): Promise<Record<PublicApp, string>> {
  const [travel, romance] = await Promise.all([readPath("travel", false, tx), readPath("romance", false, tx)]);
  return { travel, romance };
}

/** 单个 App 的前台根地址（已发布读，非法/空回退默认）。 */
export async function resolveAppPublicPath(app: PublicApp): Promise<string> {
  return readPath(app);
}

/**
 * 判断一个请求路径是否落在某个 App 的自定义根地址下。
 *
 * 返回 App 与去掉根地址后的剩余部分（以 `/` 开头；根地址本身返回空串）。`[...path]`
 * 兜底路由据此决定渲染哪个 App 的页面。两个 App 的根地址在保存时已保证不冲突。
 */
export async function matchAppPublicPath(
  pathname: string,
): Promise<{ app: PublicApp; rest: string } | null> {
  const paths = await getAppPublicPaths();
  const normalized = normalizePath(pathname);

  for (const app of PUBLIC_APPS) {
    const root = paths[app];

    if (pathIsWithin(normalized, root)) {
      return { app, rest: normalized.slice(root.length) };
    }
  }

  return null;
}

/* 保存                                                                        */

/** 按注册表的元数据写一条设置（与其它写入路径同一口径）。 */
function registeredSetting(key: string, value: string) {
  const descriptor = getDescriptor(key);

  if (descriptor === undefined) {
    throw new Error(`设置注册表里不存在 "${key}"。`);
  }

  const parsed = valueSchemaFor(descriptor).safeParse(value);

  if (!parsed.success) {
    throw new Error(`「${descriptor.label}」的值不合法。`);
  }

  return {
    key,
    value: parsed.data,
    category: descriptor.group,
    description: descriptor.description,
    exposure: descriptor.exposure,
  };
}

/**
 * 保存自定义根地址。
 *
 * 两个 App 可以一起保存：先整体校验（含彼此冲突），全部通过后再写库，避免出现
 * 「前一条写进去、后一条被拒」的半套状态。
 */
export async function saveAppPublicPaths(
  patch: Partial<Record<PublicApp, string>>,
): Promise<ActionResult<Record<PublicApp, string>>> {
  const result = await db.transaction(async (tx) => {
    await lockPathClaims(tx);
    return saveClaims(patch, tx);
  });
  if (result.ok) invalidateSettings();
  return result;
}

async function saveClaims(
  patch: Partial<Record<PublicApp, string>>,
  tx: PathTransaction,
): Promise<ActionResult<Record<PublicApp, string>>> {
  const current = await getWorkingAppPublicPaths(tx);
  const next: Record<PublicApp, string> = { ...current };
  const fieldErrors: Record<string, string[]> = {};

  for (const app of PUBLIC_APPS) {
    const value = patch[app];

    if (value === undefined) continue;

    const normalized = normalizePath(value);

    if (normalized === "") {
      fieldErrors[app] = ["请填写根地址。"];
      continue;
    }

    next[app] = normalized;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail("VALIDATION", "地址不可用。", fieldErrors);
  }

  for (const app of PUBLIC_APPS) {
    if (patch[app] === undefined) continue;

    const result = await checkPathConflicts({ path: next[app], owner: app, appRoots: next, tx });
    if (!result.available) fieldErrors[app] = [result.conflict.message];
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail("VALIDATION", "地址不可用。", fieldErrors);
  }

  const settings = PUBLIC_APPS.filter((app) => patch[app] !== undefined)
    .map((app) => registeredSetting(PUBLIC_PATH_KEYS[app], next[app]));
  const saved = await upsertSettingsAtomically(settings, tx);
  if (!saved.ok) return saved;

  return ok(next);
}
