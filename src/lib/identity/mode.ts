import "server-only";

import { getCommittedSettingValue } from "@/lib/services/settings";

/*
  「统一身份中心现在开着吗、以什么身份开着」—— **对外的**那一份判定。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这个文件与 `console/mode.ts` 是**两个东西**，别合并
  ══════════════════════════════════════════════════════════════════════════
  它们读同样的两个键，但读的是**不同的那一份值**，而这个区别正是整个设置系统里
  最容易错的一处：

  | | 读哪一份 | 谁在用 |
  |---|---|---|
  | 这里（`identity/mode.ts`） | **已发布版本**（`getCommittedSettingValue`） | OAuth 端点 · 发现文档 · JWKS —— 对外的每一个判定 |
  | `console/mode.ts` | **工作副本**（`getSettingValue`） | 后台「运行模式」页的显示与写入 |

  分界写在 `services/settings.ts` 那段注释里：**「前台与对外的判定用已发布版本，
  后台与写入路径用工作副本」**。用错的后果是具体的：开发模式开着时，一份「还没应用」
  的改动会**立刻改变访客看到的东西** —— 站主在后台点一下、还没确认，外面的接入方
  就已经拿不到发现文档了。

  所以这两个函数**必须有不同的名字**，不能靠一个默认参数藏起来 ——
  与 `getSettingValue` / `getCommittedSettingValue` 分成两个名字是同一条理由。

  ══════════════════════════════════════════════════════════════════════════
  这一层是 2026-09-12 补的：在此之前，模式开关**没有任何对外后果**
  ══════════════════════════════════════════════════════════════════════════
  在那之前，`identity.mode.enabled` / `.role` 全仓只有仪表盘在读（显示几个字）：
  **关着模式，`/authorize` 照样发授权码**。现在它真的把对外那套关掉了。
*/

export const MODE_ENABLED_KEY = "identity.mode.enabled";
export const MODE_ROLE_KEY = "identity.mode.role";
export const MODE_INLINE_LOGIN_KEY = "identity.mode.inlineLogin";

export type IdentityRole = "hub" | "spoke";

export type IdentityMode = {
  enabled: boolean;
  role: IdentityRole;
  /**
   * 站内那个登录窗**本身就是**身份中心的登录 / 注册表单（不再是一个按钮）。
   *
   * ══════════════════════════════════════════════════════════════════════════
   * 它回答的是一个只有主站才有的怪问题
   * ══════════════════════════════════════════════════════════════════════════
   * 主站模式下本站**既是身份源、又是自己的第一个客户端**。于是「使用 XX 登录」
   * 这个按钮点下去，走的是自调用：把浏览器送去本站自己的 `/authorize`，那一屏
   * 再问一次用户名与密码。
   *
   * 对一个从站来说这完全正常（凭据在远端那台，本站当然得问）。但**对主站来说
   * 它是一段绕回自己的路**：用户在同一个域名上，刚在登录框里填完密码，再被问
   * 一次同一个密码，而两次之间隔着一整轮 OAuth 跳转。用户看到的是「我刚刚不是
   * 输过了吗」，而不是「哦，这是身份中心」。
   *
   * 打开这一项之后，站内那个登录窗就直接长成身份中心的表单 —— 同一个 `users`
   * 表、同一套口令校验（身份中心本来就读它，见 `lib/identity/directory.ts`），
   * 少的只是中间那趟往返。
   *
   * ── 只有主站能打开 ────────────────────────────────────────────────────
   * 从站的凭据在远端，本站**没有**可校验的口令，所以这个开关在从站下没有意义。
   * 判定那一层会让它只在 `hub` 下生效（见 `lib/sso-entry.ts`），而不是靠界面
   * 藏起来 —— 一个能存进库、却不生效的值迟早会被人配错。
   */
  inlineLogin: boolean;
};

/**
 * 已发布版本的运行模式。
 *
 * ⚠️ 认不出的 `role` 退回 `"hub"`，与 `console/overview.ts` 同一条判据：
 * 契约里这个字段是二选一，一个手改坏的值不该顺着往下传。
 */
export async function committedIdentityMode(): Promise<IdentityMode> {
  const [enabled, role, inlineLogin] = await Promise.all([
    getCommittedSettingValue<boolean>(MODE_ENABLED_KEY, false),
    getCommittedSettingValue<string>(MODE_ROLE_KEY, "hub"),
    getCommittedSettingValue<boolean>(MODE_INLINE_LOGIN_KEY, false),
  ]);

  return {
    enabled: enabled === true,
    role: role === "spoke" ? "spoke" : "hub",
    inlineLogin: inlineLogin === true,
  };
}

/**
 * 本站现在**作为身份源（IdP）对外服务**吗。
 *
 * 判据是 `enabled && role === "hub"`，两条都要 —— 从站**不是**身份源：
 * spec 第二、三节写得很明确，从站「**不持有**自己也当发证方的那套密钥」，
 * 它把发证那件事整个委托给远端。一个 mode 是 spoke 的站点如果还对外发令牌，
 * 那它同时是两个身份源，而两边签发的 `sub` 语义完全不同。

 * ── 它管的是哪七条地址 ──────────────────────────────────────────────────
 * authorize · token · userinfo · introspect · revoke
 * · `/.well-known/openid-configuration` · `/.well-known/jwks.json`
 *
 * 前三后二都是「身份中心作为服务端」的那一面。关掉的时候它们**返回 404，
 * 不是返回一个 OAuth 错误** —— 理由与 `discovery.ts` 里那条「只声明已经实现的
 * 东西」是同一条：一个 OAuth 错误意味着「这个端点存在，是你的请求有问题」，
 * 而事实上它此刻不存在。发现文档与 JWKS 也跟着 404，否则就是**声明了一套
 * 用不了的端点**，正是那条规矩要防的事。
 */
export async function isIdpLive(): Promise<boolean> {
  const mode = await committedIdentityMode();

  return mode.enabled && mode.role === "hub";
}

/**
 * 「这个端点此刻不存在」的统一应答。
 *
 * ⚠️ `cache-control: no-store` 是**必须的**，不是顺手加的：发现文档与 JWKS
 * 平时都带 `max-age=300`（见它们各自的路由），而模式是**会变**的。
 * 一次开启→关闭如果没有把那个 200 清掉，接入方会在最长五分钟里继续按
 * 「它是个身份中心」行事，然后撞上一串看不懂的失败。
 * 反过来也一样 —— 这里不缓存，下一次请求就得到新答案。
 */
export function idpOffResponse(): Response {
  return new Response(null, {
    status: 404,
    headers: { "cache-control": "no-store" },
  });
}
