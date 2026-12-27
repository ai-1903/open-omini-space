import "server-only";

import { cache } from "react";

import { getCommittedSettingValue } from "@/lib/services/settings";

/**
 * 登录入口的判据。
 *
 * 三处调用点读同一个函数：站点页头的登录按钮、需要登录才能继续的跳转，以及 OAuth /
 * SSO 一类不经过站点主页的流程。判定写在服务端，客户端组件只接结果 —— 与
 * `resolveSsoEntry()`、`subNavEnabled()` 同一条口径。
 *
 * 开关的两种取值：
 *
 * - 打开：站内交互入口弹登录窗。
 * - 关闭：站内交互入口跳独立登录页。
 *
 * 两类入口的区别要说清：`"flow"` 不是「一律跳」，而是「该流程无可弹形态」——
 * 该流程要从外部地址回到本站，登录窗在其中不成立。反过来，就地入口（例如需要登录
 * 才能继续的一块）在开关打开时仍就地渲染并开窗，只有判定为 `"page"` 时才整页跳。
 *
 * 登录页的地址与回跳目的地拼装在 `./login-next`（纯模块，客户端也能用）。
 */

/** 登录窗开关的设置键。与设置注册表里的描述符逐字一致。 */
export const LOGIN_DIALOG_ENABLED_KEY = "users.loginDialogEnabled";

/**
 * 登录窗开关的兜底值。
 *
 * 必须与设置注册表里该描述符的 `default` 一致。两处写同一个值是有意的：注册表
 * 管后台的初值，本模块管读不到该行时的兜底，改一处要同时改另一处。探针会比对。
 */
export const LOGIN_DIALOG_ENABLED_FALLBACK = true;

/** 登录入口的形态。 */
export type LoginEntry = "dialog" | "page";

/**
 * 本次判定问的是哪一类入口。
 *
 * - `"inline"` —— 站内交互入口：页头按钮、需要登录才能继续的就地提示。
 * - `"flow"` —— 无可弹形态的流程：OAuth、SSO，以及必须整页跳转的场合。
 */
export type LoginEntryReason = "inline" | "flow";

/**
 * 登录窗是否打开。
 *
 * 读已发布副本（`getCommittedSettingValue`），与 `subNavEnabled()` 同源：前台看到的
 * 形态不该被后台一份还没应用的草稿改掉。
 *
 * `cache()` 包一层：同一请求里页头与页面各问一次，不必查两次库。
 */
export const loginDialogEnabled = cache(
  async (): Promise<boolean> =>
    getCommittedSettingValue<boolean>(
      LOGIN_DIALOG_ENABLED_KEY,
      LOGIN_DIALOG_ENABLED_FALLBACK,
    ),
);

/**
 * 本次该弹登录窗还是该跳独立登录页。
 *
 * 调用点直接按返回值分支，不要各自再读一遍开关 —— 两处各判一次，迟早会出现
 * 「页头弹窗、页面跳转」一类自相矛盾的组合。
 */
export async function resolveLoginEntry(
  reason: LoginEntryReason = "inline",
): Promise<LoginEntry> {
  if (reason === "flow") return "page";

  return (await loginDialogEnabled()) ? "dialog" : "page";
}
