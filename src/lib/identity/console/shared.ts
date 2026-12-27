import "server-only";

import { headers } from "next/headers";

import { resolveIssuer } from "@/lib/identity/issuer";
import { getCommittedSettingValue } from "@/lib/services/settings";

/*
  后台控制台服务层的共同约定。

  ══════════════════════════════════════════════════════════════════════════
  这一层为什么存在，以及它和 `lib/identity/` 根下那些文件的区别
  ══════════════════════════════════════════════════════════════════════════
  `lib/identity/` 根下的（`codes` / `tokens` / `rate-limits` / `clients`）跑在
  **用户登录那一刻** —— 它们服务 OIDC 端点。这一层跑在**站长点鼠标那一刻** ——
  它服务后台页面。两条路径的性质完全不同：前者要快、要抗滥用，后者要**读得清楚、
  改得可靠、每一下都留痕**。

  放进 `console/` 子目录而不是摊在 `lib/identity/` 下，就是为了让这条界线在目录
  结构上看得见。`check:identity` 的白名单是 `lib/identity/` 前缀，子目录照旧。

  ⚠️ 这一层**不做安全决策**。它只做「按条件查、组装成界面要的形状」。
  真正的决策（scope 是不是子集、PKCE 怎么验、redirect_uri 怎么比）都在
  `oauth/` 下。唯一例外是那几条 🔒 —— 它们**必须**在这里强制，因为「界面不渲染
  那个按钮」不是安全边界。
*/

/* -------------------------------------------------------------------------- */
/* 分页                                                                        */
/* -------------------------------------------------------------------------- */

export type Paged<T> = {
  items: T[];
  total: number;
};

export type PageInput = {
  /** 从 1 开始。 */
  page?: number;
  pageSize?: number;
};

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

/**
 * 把入参规整成 `limit` / `offset`。
 *
 * ⚠️ **上限是必须的，不是体贴**：不给上限的话，一个手写的 `?pageSize=1000000`
 * 会把整张表拉进内存再渲染 —— 而这是在管理员的会话里发生的。
 * 同时把负数与 NaN 一并夹住，免得拼出 `LIMIT -1` 那种东西。
 */
export function normalizePaging(input: PageInput = {}): {
  page: number;
  pageSize: number;
  limit: number;
  offset: number;
} {
  const page = clampInt(input.page ?? 1, 1, Number.MAX_SAFE_INTEGER);
  const pageSize = clampInt(input.pageSize ?? DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);

  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

/* -------------------------------------------------------------------------- */
/* 错误                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 服务层抛出的错误的分类。
 *
 * 界面据此决定说哪句话 —— 所以它必须**稳定且有限**，不能是自由文本。
 * Server Action 层负责把它转成项目既有的 `fail()`。
 */
export type IdentityErrorCode =
  | "not_found"
  | "system_locked"
  | "invalid_input"
  | "conflict"
  | "mode_mismatch";

export class IdentityConsoleError extends Error {
  readonly code: IdentityErrorCode;

  constructor(code: IdentityErrorCode, message: string) {
    super(message);
    this.name = "IdentityConsoleError";
    this.code = code;
  }
}

export function notFound(what: string): never {
  throw new IdentityConsoleError("not_found", `${what}不存在。`);
}

/**
 * 试图改动 `is_system = true` 那一行。
 *
 * ⚠️ 这是 🔒 里最要紧的一条。站主要的「本站自身那条置顶 + 锁定」如果只由界面
 * 不渲染删除按钮来实现，那么任何一个绕过界面的调用（脚本、将来的 API、一个
 * 写错的 action）都能把**本站用户中心从身份中心上摘下来**。
 * 与 `admin-login.tsx` 那句「前端显示不是安全边界，服务端会再校验角色」同理。
 */
export function systemLocked(what: string): never {
  throw new IdentityConsoleError(
    "system_locked",
    `${what}由系统自动维护，不能删除。`,
  );
}

export function invalidInput(message: string): never {
  throw new IdentityConsoleError("invalid_input", message);
}

export function conflict(message: string): never {
  throw new IdentityConsoleError("conflict", message);
}

/* -------------------------------------------------------------------------- */
/* 小工具                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 列表的确定性排序键。
 *
 * ⚠️ **只按 `createdAt` 排是不够的。** 同一毫秒建出来的两条记录，数据库每次
 * 返回的顺序可以不同 —— 于是翻页时第 1 页的末尾和第 2 页的开头可能是同一条，
 * 也可能有谁被跳过去。加上 `id` 当次级键，顺序才是真的稳定。
 *
 * 用 `updatedAt` 排序的列表同理，所以这里给的是两个都在的元组。
 */
export function stableOrder(column: { createdAt: unknown; id: unknown }) {
  return [column.createdAt, column.id] as const;
}

/** 去掉首尾空白，空串归成 `null` —— 库里那几条 notBlank 约束要求显式处理 `\t\n`（见坑 14）。 */
export function trimmedOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/* -------------------------------------------------------------------------- */
/* 当前站点的对外地址                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 在没有真实 `Request` 的地方拿 issuer（服务端组件、Server Action）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ══════════════════════════════════════════════════════════════════════════
 * `resolveIssuer()` 收的是一个 `Request`，而它**只在站点地址没配时才用到**那个参数。
 * 服务端组件与 Server Action 手里都没有真的请求对象，所以现造一个 —— 用请求头的
 * host，那比容器内部的 `0.0.0.0:3000` 更接近真相。
 *
 * ⚠️ **站点地址配好了的话，这个参数根本不会被读到。** 它只兜「还没配地址」那种情况
 * （`resolveIssuer` 刻意做成静默回退，好让一个还没配地址的站点能正常起来）。
 *
 * 📌 抽在这里是因为**已经手写了两次**（端点信息页、自调用的配置动作）。
 * 第三处再抄一遍的话，迟早会有一处忘了它其实只是个回退 —— 而那种遗漏的表现是
 * 「某个页面上的地址指向容器内部」，看起来像配置问题，其实是这里少说了一句话。
 */
export async function currentIssuer(): Promise<string> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost";

  return resolveIssuer(new Request(`http://${host}`));
}

/** 上面那个函数的另一半：站点名字。 */
export async function currentSiteName(): Promise<string> {
  const name = await getCommittedSettingValue<string>("site.title", "");
  const trimmed = name.trim();

  return trimmed.length > 0 ? trimmed : "本站";
}
