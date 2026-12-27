/**
 * 登录页的回跳目的地。
 *
 * 本模块是纯模块：不 import `server-only`、不读库、不碰 React。客户端组件与服务端
 * 组件都要拼同一个地址，而判定的一半在 `login-entry.ts`（带 `server-only`）——
 * 与 `lib/sso-entry.ts` 加 `lib/identity/sso-entry.ts` 是同一条分法。
 */

/** 独立登录页的地址。 */
export const LOGIN_PAGE_PATH = "/login";

/** 回跳目的地查询参数的名字。 */
export const LOGIN_NEXT_PARAM = "next";

/**
 * 把回跳目的地收成一个安全的站内路径。
 *
 * 属安全边界，宁可多拒。判据：
 *
 * - 必须以单个 `/` 开头，且不是 `//` —— 协议相对地址会把用户送去外站
 * - 任何反斜杠都拒（`/\evil.com` 在部分浏览器里等同于 `//evil.com`）
 * - 绝对 URL、带协议的形式，以及不以 `/` 开头的值一律拒
 * - 含控制字符（含换行）的一律拒 —— 该值最终会进 `Location` 响应头
 * - 含空白的一律拒 —— 未编码的空白进响应头会被截断，路径里的空格走编码形式即可
 * - 空串、`null`、`undefined` 一律拒
 *
 * 不合法时返回 `null`，调用方据此退回不带参数的形式。
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (raw === "") return null;
  if (!raw.startsWith("/")) return null;
  if (raw.startsWith("//")) return null;
  if (raw.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (/\s/.test(raw)) return null;

  return raw;
}

/**
 * 去登录页的地址，带上回跳目的地。
 *
 * 目的地不合法时不带参数 —— 该参数会原样出现在地址栏与响应头里，拼错一次就是一处
 * 开放跳转。
 */
export function loginPageHref(next?: string | null): string {
  const safe = safeNextPath(next);

  if (safe === null) return LOGIN_PAGE_PATH;

  return `${LOGIN_PAGE_PATH}?${LOGIN_NEXT_PARAM}=${encodeURIComponent(safe)}`;
}
