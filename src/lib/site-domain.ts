/**
 * 从「站点地址」里取出用于比对的主机名。
 *
 * ── 为什么是 `URL.host` 而不是自己拆一遍 ────────────────────────────────────
 *
 * 因为**激活时提交给服务器的就是这个值**（`lib/actions/activation.ts` 与
 * `lib/actions/oobe.ts` 都这么算），而服务器把它原样存下、签进令牌的 `dom`。
 * 判定时用同一个推导，两边才逐字对得上 —— 自己再写一套「去掉协议、去掉路径」
 * 的规则，就等于把两个来源摆在那里等着分叉。
 *
 * `URL.host` 会：转小写、带上非默认端口、丢掉默认端口（`https://a.com:443` → `a.com`）。
 * 这三条正好都是我们想要的。
 *
 * ⚠️ **单独一个文件，不并进 `lib/site-host.ts`** —— 那个模块 import 了
 * `next/headers`，而这里要能被判定层（`lib/activation/status.ts`）与它的探针引用。
 */

/**
 * 读不出来、空、解析不了 —— 一律给 `null`。
 *
 * ⚠️ 给 `null` 与「给一个空串」是两件事，调用方要分清：空串会被当成一个域名去比，
 * 那永远比不上；`null` 表示「根本不知道本站叫什么」。
 */
export function siteDomainOf(configured: string | null | undefined): string | null {
  if (configured === null || configured === undefined) {
    return null;
  }

  const trimmed = configured.trim();

  if (trimmed === "") {
    return null;
  }

  try {
    const url = new URL(trimmed);

    return url.host === "" ? null : url.host;
  } catch {
    return null;
  }
}
