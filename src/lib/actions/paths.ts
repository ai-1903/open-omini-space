"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  checkPathConflicts,
  type PathConflictResult,
  type PathOwner,
} from "@/lib/services/path-conflicts";
import {
  getAppPublicPaths,
  getWorkingAppPublicPaths,
  saveAppPublicPaths,
  PUBLIC_APPS,
  type PublicApp,
} from "@/lib/services/public-paths";

/**
 * 路径可用性的实时判定。
 *
 * 只读接口：不写库、不改设置，只把「候选地址能不能用」与冲突原因交给控制台。
 * 判据与服务端保存共用 `services/path-conflicts.ts` 同一份内核，动作层不复制
 * 路由、保留前缀或页面清单。
 *
 * 权限：页面与设置编辑者共用 `requireEditor()`。
 */

const PATH_OWNERS: readonly PathOwner[] = ["page", "liveText", "linker", ...PUBLIC_APPS];
const CANDIDATE_MAX = 500;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export async function checkPathAvailability(input: {
  for?: string;
  in?: PathOwner;
  with?: { ownCurrentPath?: string; ownPageId?: string };
}): Promise<ActionResult<PathConflictResult>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  if (!options) return fail("VALIDATION", "参数无效。");

  const candidate = options.for;
  if (typeof candidate !== "string" || candidate.trim() === "" || candidate.length > CANDIDATE_MAX) {
    return fail("VALIDATION", "候选地址无效。");
  }

  const owner = options.in;
  if (!PATH_OWNERS.includes(owner as PathOwner)) {
    return fail("VALIDATION", "地址归属无效。");
  }

  const extra = options.with === undefined ? {} : asRecord(options.with);
  if (extra === null) return fail("VALIDATION", "参数无效。");

  const ownCurrentPath = extra.ownCurrentPath;
  if (
    ownCurrentPath !== undefined &&
    (typeof ownCurrentPath !== "string" || ownCurrentPath.length > CANDIDATE_MAX)
  ) {
    return fail("VALIDATION", "当前地址无效。");
  }

  const ownPageId = extra.ownPageId;
  if (ownPageId !== undefined && (owner !== "page" || !z.uuid().safeParse(ownPageId).success)) {
    return fail("VALIDATION", "页面标识无效。");
  }

  const result = await checkPathConflicts({
    path: candidate,
    owner: owner as PathOwner,
    ownCurrent: ownCurrentPath,
    ownPageId: typeof ownPageId === "string" ? ownPageId : undefined,
  });

  return ok(result);
}
/* 自定义根地址                                                                 */

export type PublicPathSettings = Record<PublicApp, string>;

function isPublicApp(value: string): value is PublicApp {
  return (PUBLIC_APPS as readonly string[]).includes(value);
}

/**
 * 读取两个 App 的前台根地址。
 *
 * site 档匿名可读（站点路由与 sitemap 需要知道访客实际看到的地址）；dashboard 档
 * 供设计/设置页核对，需要 editor。
 */
export async function fetchPublicPaths(input: {
  in?: "site" | "dashboard";
} = {}): Promise<ActionResult<PublicPathSettings>> {
  const scope = asRecord(input)?.in;

  if (scope === "dashboard") {
    const auth = await requireEditor();
    if (!auth.ok) return auth;
    return ok(await getWorkingAppPublicPaths());
  } else if (scope !== undefined && scope !== "site") {
    return fail("VALIDATION", "读取范围无效。");
  }

  return ok(await getAppPublicPaths());
}

/**
 * 保存自定义根地址。地址形状、保留前缀、静态路由、页面 slug 与两 App 互撞校验
 * 都在服务层（`saveAppPublicPaths`），动作层只做入参形状检查与缓存失效。
 */
export async function savePublicPaths(input: {
  with?: unknown;
}): Promise<ActionResult<PublicPathSettings>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const patch = asRecord(asRecord(input)?.with);
  if (!patch) return fail("VALIDATION", "参数无效。");

  const prepared: Partial<Record<PublicApp, string>> = {};

  for (const [key, value] of Object.entries(patch)) {
    if (!isPublicApp(key)) return fail("VALIDATION", "未知的 App。");

    if (typeof value !== "string") {
      return fail("VALIDATION", "地址无效。", { [key]: ["地址无效。"] });
    }

    prepared[key] = value;
  }

  const result = await saveAppPublicPaths(prepared);
  if (!result.ok) return result;

  revalidatePath("/travel");
  revalidatePath("/romance");
  revalidatePath("/dashboard/travel");
  revalidatePath("/dashboard/romance");
  revalidatePath("/sitemap.xml");

  return result;
}
