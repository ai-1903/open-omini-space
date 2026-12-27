import { IDENTITY_NAME } from "@/lib/brand";
import type { BindingState } from "@/lib/identity/binding";

/*
  绑定缓冲期弹窗的**纯数据**：文案、发起绑定的地址、以及「什么时候该挡」。

  ══════════════════════════════════════════════════════════════════════════
  为什么它在 `lib/` 根下，不在 `lib/identity/` 里
  ══════════════════════════════════════════════════════════════════════════
  与 `lib/identity-console.ts` 同一个理由：`lib/identity/**` 是**服务层**
  （数据表、令牌、OIDC 端点），归冰糖；而这里放的是**界面要说的话** ——
  一句文案、一个地址、一条「该不该挡」的判断，没有一条来自数据库。

  再往下一层看，这一份还必须是**能被非 React 代码 import 的纯模块**：
  探针要读它（`scripts/probe-identity-binding-prompt.ts`），而探针不能去 import
  一个 `"use client"` 的组件 —— 那会把整条 Base UI 依赖链拖进一个 Node 脚本。
  这个「纯数据与组件分居两处」的形状，项目里 `lib/nav.ts` + `nav-icons.ts`
  已经用过一次。
*/

/**
 * 发起绑定的地址。
 *
 * ⚠️ 它是**主站**上的一条 OIDC 授权流程，不是本站的路由 —— 本站这个 route handler
 * 收到请求后会 302 到远端身份中心。所以点「好」时要用**整页跳转**
 * （`window.location.assign`），不能用 `router.push`：后者是给站内导航用的，
 * 它拿一个 302 到站外的响应没有意义。
 *
 * 探针会断言这个常量指向的 route 文件**真的存在** —— 这个字符串一旦与目录名
 * 脱节，按钮点下去就是 404，而那种错在界面上看不出来（弹窗照常关掉，页面照常
 * 停在那里）。
 */
export const FEDERATION_LOGIN_PATH = "/api/identity/federation/login";

/**
 * 弹窗上那句话。
 *
 * ⚠️ **站主 2026-09-12 给的原文，一字不改。** 他同时说了「保持简洁」，所以这一句
 * 就是弹窗的**全部**文案 —— 没有小标题、没有第二段解释、没有道歉。
 * 弹窗的 `title` 直接用它（`title` 是必填的），这样一处添加都没有。
 */
export const BINDING_PROMPT_COPY = `本站已开启${IDENTITY_NAME}，为确保账号安全，请将你的账号绑定到${IDENTITY_NAME}`;

/**
 * 现在该挡住他吗。
 *
 * ⚠️ **只有 `expired` 挡。** `grace`（还在知情期内）**不弹任何东西** ——
 * 站主对那一段没提要求，而冰糖那句「可做个轻提示」是可选的。不做，是因为
 * 一个每天都出现、又什么都不影响的东西，很快就会被当成背景噪音；
 * 等到真过期那一次，它就不显眼了。
 *
 * 单独抽成一个函数而不是写成内联的 `=== "expired"`，是为了让这条规则**可测** ——
 * 它是这一件里唯一会悄悄错的地方（把 `grace` 也判成该挡，症状是「刚开启就把所有人
 * 挡在门外」，而那看起来像功能，不像 bug）。
 */
export function shouldBlockOnBinding(state: BindingState): boolean {
  return state.kind === "expired";
}
