import "server-only";

import { headers } from "next/headers";

import { isSecureProtocol } from "./cookie-security";

/**
 * 这一次请求是不是 https —— 服务端的用法。
 *
 * 判据与理由全部写在 `cookie-security.ts`，这里只负责把请求头取出来喂给它。
 * 分成两个模块是**必需的**，不是风格：`proxy.ts`（中间件）要用同一个判据，
 * 而它 import 不了带 `next/headers` 的模块。判据只有一份，取法按运行时各有一份。
 *
 * 什么时候用它：任何要写 Cookie 的地方 —— Server Action、Route Handler都拿得到
 * `headers()`。`proxy.ts` 那一处走的是纯函数（它手里本来就有 `request`）。
 */
export async function secureCookies(): Promise<boolean> {
  const store = await headers();

  return isSecureProtocol(store.get("x-forwarded-proto"));
}
