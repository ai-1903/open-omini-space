import "server-only";

import { and, eq, ne, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { installedApps, pages } from "@/lib/db/schema";
import { getCommittedSettingValue, getSettingValue } from "@/lib/services/settings";
import {
  PATH_SLOTS,
  RESERVED_PREFIXES,
  collidesWith,
  currentPathOf,
  pathIsWithin,
  validatePathShape,
  type SlotPathValues,
} from "@/lib/site-paths";
import { SITE_ROUTES } from "@/lib/site-routes";
import { getAppPublicPaths, getWorkingAppPublicPaths, type PublicApp } from "@/lib/services/public-paths";
import { pageSlugShapeProblem } from "@/lib/validation/pages";

/**
 * 保存侧统一的地址占用判据。
 *
 * 一个地址可能撞上四类东西：代码注册的路由、系统保留前缀、某个地址槽位当前的值、
 * 已存在的独立页面 slug。此前判据分散在页面服务与槽位服务里，结果是两类地址
 * 互不认识：页面能保存、前台却永远轮不到页面渲染，或者两个功能抢同一个地址。
 *
 * 本模块是唯一入口。调用方给「候选地址 + 归属」，拿回可用性；冲突时带一个可展示的
 * 原因。判定只做读取，不写库。
 */

export type PathTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function lockPathClaims(tx: PathTransaction): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '5s'`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('public-path-claims'))`);
}

/** 谁会占一个地址。与 `PATH_SLOTS` 的 owner 对齐，页面是额外的第四类。 */
export type PathOwner = "page" | "liveText" | "linker" | PublicApp | "third-party-app";

/** 冲突种类。动作层据此选择错误码（页面重复 slug 用 DUPLICATE_SLUG，其余 VALIDATION）。 */
export type PathConflictKind =
  | "shape"
  | "route"
  | "reserved"
  | "slot"
  | "page"
  | "duplicate";

export type PathConflict = {
  kind: PathConflictKind;
  /** 冲突对方的归属，能在信息里说清时给出。 */
  owner?: PathOwner;
  /** 给人看的一句话。 */
  message: string;
};

export type PathConflictResult =
  | { available: true }
  | { available: false; conflict: PathConflict };

/**
 * 候选地址的规范化形式：去首尾空白；根路径保持 `/`，其余去掉末尾斜杠。
 *
 * 与 `lib/site-paths.ts` 的 `normalizePathname` 同一条判据，但不 import 该函数：
 * 前者面向浏览器 pathname，后者面向站主输入，输入里带查询串或空白的情况更多。
 */
function normalizeCandidate(value: string): string {
  const trimmed = value.trim();

  if (trimmed === "/") return "/";

  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

/** 读取全部槽位当前值（工作副本）。调用方已有快照时可以传进来，省一次读。 */
async function readSlotValues(committed: boolean, tx?: PathTransaction): Promise<SlotPathValues> {
  const read = committed ? getCommittedSettingValue : getSettingValue;
  const entries = await Promise.all(
    PATH_SLOTS.map(async (slot) => {
      const stored = await read<string>(
        slot.settingKey,
        slot.defaultPath,
        undefined,
        tx,
      );

      return [slot.id, stored] as const;
    }),
  );

  return Object.fromEntries(entries);
}

/** 代码注册的页面路由与保留前缀 —— 只取路由模式，不含自定义路径通配段。 */
const ROUTE_PATTERNS = Object.keys(SITE_ROUTES).filter(
  (route): route is string => route !== "/[...path]",
);

const PLATFORM_PREFIXES = ["/dashboard", ...RESERVED_PREFIXES];

const RESERVED_PAGE_SEGMENTS = new Set(
  [...ROUTE_PATTERNS, ...RESERVED_PREFIXES]
    .map((path) => path.split("/")[1])
    .filter((segment) => segment && !segment.startsWith("[")),
);

export function isReservedPageSegment(segment: string): boolean {
  return RESERVED_PAGE_SEGMENTS.has(segment.toLowerCase());
}

/**
 * 判一个候选地址能不能给某个归属使用。
 *
 * `ownCurrent` / `ownSlotId` / `ownPageId` 用于排除自身当前值：编辑时不改地址，
 * 本次保存不该被自身挡住。
 */
export async function checkPathConflicts(input: {
  /** 候选地址，以 `/` 开头。 */
  path: string;
  /** 谁在保存。 */
  owner: PathOwner;
  /** 正在编辑的槽位 id（仅槽位保存时给）。 */
  ownSlotId?: string;
  /** 正在编辑的页面 id（仅页面保存时给）。 */
  ownPageId?: string;
  /** 自身当前地址，用于排除自身。 */
  ownCurrent?: string;
  /** 已读出的槽位值快照。 */
  slotValues?: SlotPathValues;
  appRoots?: Record<PublicApp, string>;
  tx?: PathTransaction;
  ownAppId?: string;
}): Promise<PathConflictResult> {
  const candidate = normalizeCandidate(input.path);
  if (!candidate.startsWith("/")) {
    return { available: false, conflict: { kind: "shape", message: "地址须以斜杠开头。" } };
  }
  const thirdParty = input.owner === "third-party-app";
  const appOwner = input.owner === "travel" || input.owner === "romance" ? input.owner : null;

  const subtree = thirdParty || appOwner !== null;

  /*
    形状判据按归属分岔：页面 slug 允许父子路径、只收 ASCII 小写段，规则在
    `lib/validation/pages.ts`；槽位与 App 根地址走 `lib/site-paths.ts` 该条通用形状，
    两者上限与字符集不同，合成一份会让一侧的规则悄悄放宽。
  */
  const shapeProblem =
    input.owner === "page"
      ? pageSlugShapeProblem(candidate.replace(/^\//, ""))
      : appOwner
        ? (/^\/[a-z0-9][a-z0-9-]{0,62}$/.test(candidate) ? null : "根地址需要是一段小写路径，例如 /travel。")
        : thirdParty ? pageSlugShapeProblem(candidate.slice(1)) : validatePathShape(candidate);

  if (shapeProblem) {
    return { available: false, conflict: { kind: "shape", message: shapeProblem } };
  }

  const first = candidate.split("/")[1] ?? "";
  if (input.owner === "page" && isReservedPageSegment(first)) {
    return { available: false, conflict: { kind: "reserved", message: `${candidate} 的首段是系统保留地址。` } };
  }

  /* 保留前缀：候选落在该前缀下面也算被占。 */
  for (const prefix of PLATFORM_PREFIXES) {
    if (pathIsWithin(candidate, prefix) || (subtree && pathIsWithin(prefix, candidate))) {
      return {
        available: false,
        conflict: {
          kind: "reserved",
          message: `${prefix} 是系统保留的地址，不能占用。`,
        },
      };
    }
  }

  const appRoots = input.appRoots ?? await getWorkingAppPublicPaths(input.tx);
  const publishedRoots = await getAppPublicPaths(input.tx);
  for (const roots of [appRoots, publishedRoots]) {
    for (const [app, root] of Object.entries(roots)) {
      if (app !== appOwner && (pathIsWithin(candidate, root) || pathIsWithin(root, candidate))) {
        return { available: false, conflict: { kind: "route", message: `${candidate} 位于另一个 App 的地址范围内。` } };
      }
    }
  }

  const reader = input.tx ?? db;
  const [extensionTable] = await reader.execute<{ exists: boolean }>(
    sql`select to_regclass('public.installed_apps') is not null as exists`,
  );
  if (extensionTable?.exists) {
    const claimed = await reader.select({ root: installedApps.publicNamespace }).from(installedApps)
      .where(and(
        input.ownAppId ? ne(installedApps.appId, input.ownAppId) : undefined,
        sql`(${installedApps.publicNamespace} = ${candidate}
          or starts_with(${installedApps.publicNamespace}, ${candidate + "/"})
          or starts_with(${candidate}, ${installedApps.publicNamespace} || '/'))`,
      )).limit(1);
    if (claimed.length) {
      return { available: false, conflict: { kind: "route", message: `${candidate} 与已认领的 App 地址范围冲突。` } };
    }
  }

  const ownCurrent = input.ownCurrent ? normalizeCandidate(input.ownCurrent) : null;

  /* 路由：代码注册的页面。页面 slug 的公开地址是根下一段，与路由段数比较。 */
  for (const pattern of ROUTE_PATTERNS) {
    if (appOwner !== null && pathIsWithin(pattern, `/${appOwner}`) && candidate === `/${appOwner}`) continue;
    if (collidesWith(candidate, pattern) || (subtree && pathIsWithin(pattern, candidate))) {
      return {
        available: false,
        conflict: {
          kind: "route",
          message: `${candidate} 已经被另一个页面占用了，换一个地址。`,
        },
      };
    }
  }

  /* 槽位：另一个功能当前配置的地址。 */
  const [working, published] = await Promise.all([
    input.slotValues ?? readSlotValues(false, input.tx),
    readSlotValues(true, input.tx),
  ]);

  for (const slot of PATH_SLOTS) {
    if (slot.id === input.ownSlotId) continue;

    if (!input.ownSlotId && slot.owner === input.owner &&
        candidate === ownCurrent && currentPathOf(slot, working) === candidate) continue;

    const matches = [working, published].some((values) => {
      const path = normalizeCandidate(currentPathOf(slot, values));
      return path === candidate || (subtree && (pathIsWithin(path, candidate) || pathIsWithin(candidate, path)));
    });
    if (!matches) continue;

    return {
      available: false,
      conflict: {
        kind: slot.owner === input.owner ? "duplicate" : "slot",
        owner: slot.owner as PathOwner,
        message:
          slot.owner === input.owner
            ? `${candidate} 与同一功能下的另一个地址重复了，换一个地址。`
            : `${candidate} 已经被另一个功能占用了，换一个地址。`,
      },
    };
  }

  /*
    页面：候选整条路径与已存在的页面 slug 相撞。

    页面 slug 允许父子路径，因此要判两个方向：候选等于某条 slug；候选不是页面地址
    时（App 根地址、槽位地址），还要看是否有页面 slug 落在该地址之下。后一条防止
    先建页面、后把同名前缀改成 App 根地址，导致页面永远轮不到渲染。
  */
  const pageSlug = candidate.slice(1);
  const pageCondition =
    subtree
      ? or(eq(pages.slug, pageSlug), sql`starts_with(${pages.slug}, ${pageSlug + "/"})
        or starts_with(${pageSlug}, ${pages.slug} || '/')`)
      : eq(pages.slug, pageSlug);

  const rows = await reader
    .select({ id: pages.id })
    .from(pages)
    .where(and(
      pageCondition,
      input.owner === "page" ? eq(pages.isHomepage, false) : undefined,
      input.ownPageId ? ne(pages.id, input.ownPageId) : undefined,
    ))
    .limit(1);

  const row = rows[0];

  /*
    排除自身：页面保存侧传 ownPageId；实时判定只拿得到自身当前地址，因此
    与槽位分支同一形状 —— 候选等于自身当前值时不算冲突。
  */
  if (row) {
    return {
      available: false,
      conflict: {
        kind: "page",
        owner: "page",
        message: `${candidate} 已经被一个独立页面占用了，换一个地址。`,
      },
    };
  }

  return { available: true };
}
