import "server-only";

import { count, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityLinks,
  identityTotpCredentials,
  identityWebauthnCredentials,
} from "@/lib/db/schema";

/**
 * 后台用户列表要的三个安全信号，**按一批用户一次取回**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它在 `lib/identity/` 下，而页面在 `lib/services/users.ts` 那边取用户
 * ══════════════════════════════════════════════════════════════════════════
 * 这三样分别住在 `identity_totp_credentials` / `identity_webauthn_credentials` /
 * `identity_links` 上，而 `pnpm check:identity` 规定 **`identity_*` 表只能在这个
 * 目录下查**。用户行的字段在 `lib/services/users.ts`（那张表的主人），
 * 两边各自取自己那一半，由页面合并 —— 这不是绕远路，正是那条边界要求的形状。
 *
 *   const [users, signals] = await Promise.all([
 *     listUsersForAdmin(),          // lib/services/users.ts
 *     listUserSecuritySignals(ids), // 这里
 *   ]);
 *
 * ── 为什么是「一批」而不是「一个」 ────────────────────────────────────────
 * 列表页有 N 个人。逐个查就是 3N 次往返，而这里的三个查询都是
 * `WHERE user_id = ANY(...)` + 一次分组聚合 —— 无论 N 是 1 还是 500，
 * 都是三次往返。编辑页只有一个人时也走它（传长度为 1 的数组），
 * 于是「列表」与「单页」读的是同一份判据，不会两边算得不一样。
 *
 * ── ⚠️ 没查到行的人**仍然会出现在返回的 Map 里** ──────────────────────────
 * 每个传进来的 id 都有一条记录，值是全 false / 0。页面上因此不必写
 * `signals.get(id) ?? EMPTY` —— 那种写法会在某处漏掉一次，而漏掉的表现是
 * 「某个人本该显示未启用、却显示成空白」，很难被注意到。
 */

export type UserSecuritySignals = {
  /** 有**已确认**的 TOTP 凭据。生成过密钥但没验过码的不算。 */
  totpEnabled: boolean;
  /** 生成过密钥、还差最后一步。界面上与「已启用」要分开显示。 */
  totpPending: boolean;
  /** 登记了几枚 Passkey。 */
  passkeyCount: number;
  /**
   * 关联过统一身份。
   *
   * ⚠️ **判据是「`identity_links` 里有没有这个人的行」**，站主 2026-09-12 亲口定的
   * （「站点已开启统一身份，且该用户已关联统一身份」）。它**不看**那条链接对端是
   * 哪一台身份中心 —— 换过主站的站点上，一条指向旧主站的记录同样会让这一项为真。
   *
   * 收紧成「对端就是当前主站」是将来可以做的事（`currentIssuer()` 拿得到当前地址），
   * 但那要引入一次请求上下文的读取，而且判据会从「绑过没有」变成「绑的还是不是这一台」
   * —— 那是另一个问题，等站主遇到过再说。
   */
  identityLinked: boolean;
};

/** 一个人的空信号 —— 也是「这个 id 不在返回的 Map 里」时的兜底值。 */
export const EMPTY_SECURITY_SIGNALS: UserSecuritySignals = {
  totpEnabled: false,
  totpPending: false,
  passkeyCount: 0,
  identityLinked: false,
};

export async function listUserSecuritySignals(
  userIds: readonly string[],
): Promise<Map<string, UserSecuritySignals>> {
  const signals = new Map<string, UserSecuritySignals>();

  /*
    先把每个人的空信号放进去，再让下面三次查询往上盖。

    这样「一次都没查到」的人也在 Map 里（见文件头那段），而三次查询彼此独立 ——
    某个人只有 Passkey、没有 TOTP 时，后两次查询仍然会碰到他那一条。
  */
  for (const id of userIds) {
    signals.set(id, { ...EMPTY_SECURITY_SIGNALS });
  }

  if (userIds.length === 0) return signals;

  const ids = [...userIds];

  const [totpRows, passkeyRows, linkRows] = await Promise.all([
    db
      /*
        ⚠️ 只选「谁的、确不确认」两列，**不选 `secret_encrypted`**。

        那一列是密文，而且按蝴蝶锁的走向它将来只会更敏感。后台列表没有任何理由
        碰到它 —— 判断状态不需要解它。少选一列，就少一个它出现在某次
        `console.log` 或某个页面 props 里的机会。
      */
      .select({
        userId: identityTotpCredentials.userId,
        confirmedAt: identityTotpCredentials.confirmedAt,
      })
      .from(identityTotpCredentials)
      .where(inArray(identityTotpCredentials.userId, ids)),

    db
      .select({
        userId: identityWebauthnCredentials.userId,
        total: count(),
      })
      .from(identityWebauthnCredentials)
      .where(inArray(identityWebauthnCredentials.userId, ids))
      .groupBy(identityWebauthnCredentials.userId),

    db
      .select({
        userId: identityLinks.userId,
        total: count(),
      })
      .from(identityLinks)
      .where(inArray(identityLinks.userId, ids))
      .groupBy(identityLinks.userId),
  ]);

  for (const row of totpRows) {
    const current = signals.get(row.userId);
    if (!current) continue;

    // 一个人最多一条 TOTP 记录（`identity_totp_credentials_user_unique`），
    // 所以这里不用合并，直接按有没有 `confirmedAt` 落位即可。
    if (row.confirmedAt !== null) current.totpEnabled = true;
    else current.totpPending = true;
  }

  for (const row of passkeyRows) {
    const current = signals.get(row.userId);
    if (current) current.passkeyCount = row.total;
  }

  for (const row of linkRows) {
    const current = signals.get(row.userId);
    if (current && row.total > 0) current.identityLinked = true;
  }

  return signals;
}
