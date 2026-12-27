/**
 * 去 iCerya ID 的登录入口地址 —— 纯逻辑，**不引任何东西**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么单独一个文件
 * ══════════════════════════════════════════════════════════════════════════
 * 「点一下去登录」这件事有三条链路在用（反馈面板、站内登录、以后别处），而地址的
 * 形状只有一个正确答案：
 *
 *     {activate}/portal/oauth/start?return_to={本站的一个页面}
 *
 * 各写一份的后果不是「少写一行」，而是**其中一处把 return_to 落成了根本站**。
 * 那个错误在界面上看不出来：用户点「使用 iCerya ID 登录」，浏览器确实到了
 * iCerya ID —— 只是停在它的首页上，没有带上「回来哪里」。看完首页自己回去，
 * 回来时本站还是没有登录。
 *
 * 与 `./update/routes` 同一个理由：地址是**同一份字面量**，调用方 import 它。
 * 这个文件不许引任何东西 —— 服务端路由与客户端组件都要用它，引一个顶
 * `server-only` 的模块会让构建失败（`typecheck` 与 `lint` 都看不出来）。
 *
 * ── 为什么不在这里判「这台站该不该用 iCerya ID」────────────────────────────
 * 那是 `./identity/sso-entry` 与 `./feedback/identity` 的事（要读库、读配置）。
 * 这里只回答一件事：**一个合法的发起地址长什么样**。
 */

/** activate 上那个发起端点。它是对方的路径，不是本站的路由。 */
export const IDENTITY_PORTAL_START_PATH = "/portal/oauth/start";

/**
 * 发起登录时用的地址不成立。
 *
 * 抛而不是返回 null：调用方只有一条正确的路可走（带着本站的回跳地址去发起），
 * 拿到一个空值之后再「兜底成根路径」正是要堵的那个行为。让它在这里炸掉，
 * 调用方只能显式地处理 —— 报一句人话，而不是把用户丢到对方首页。
 */
export class IdentityStartUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityStartUrlError";
  }
}

/** 绝对 http(s) 地址。相对路径、`javascript:`、`data:` 都不算。 */
function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);

    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * 这个地址能不能当 `return_to`。
 *
 * 两条判据：
 *
 *   1. **必须是绝对的 http(s) 地址。** activate 那边按字符串与白名单逐字符比对，
 *      一个相对路径（`/api/...`）永远比不中，用户会被扔回 activate 自己的登录页。
 *   2. **不能是根路径。** `https://site.example` 与 `https://site.example/` 都是
 *      「这台站的首页」，不是「一个能接住登录结果的地方」。把它交给 activate 与
 *      「回落根路径」是同一件事 —— 登录结果没有任何东西接着。
 *
 * ⚠️ 它只判形状，不判归属：**「是不是本站」由调用方给**（调用方手上才有 `site.url`
 * 与环境变量）。此处判归属的话，得先把本站地址传进来，那等于在纯模块里再造一份
 * 「本站是谁」的判定，而那个判定已经有主人了。
 */
export function isSiteReturnTo(value: string): boolean {
  const raw = value.trim();

  if (raw === "" || !isHttpUrl(raw)) return false;

  const { pathname } = new URL(raw);

  return pathname !== "" && pathname !== "/";
}

/**
 * 发起地址。
 *
 * @param activationBase activate 的服务器地址（可带尾斜杠）。
 * @param returnTo       登录完成后回到本站的哪个地址。**必须是本站的一个页面**，
 *                       见 `isSiteReturnTo`。
 *
 * 不满足条件时抛 `IdentityStartUrlError` —— 见那个类的说明：这里唯一的替代做法
 * 就是「回落根路径」，而那是要堵的行为。
 */
export function identityStartUrl(
  activationBase: string,
  returnTo: string,
): string {
  const base = activationBase.trim().replace(/\/+$/, "");

  if (base === "" || !isHttpUrl(base)) {
    throw new IdentityStartUrlError("没有配置可用的 iCerya ID 服务器地址。");
  }

  if (!isSiteReturnTo(returnTo)) {
    throw new IdentityStartUrlError(
      "回跳地址不是本站的一个页面，拒绝以此发起登录。",
    );
  }

  const query = new URLSearchParams({ return_to: returnTo.trim() });

  return `${base}${IDENTITY_PORTAL_START_PATH}?${query.toString()}`;
}
