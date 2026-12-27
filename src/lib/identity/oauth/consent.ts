import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityConsents } from "@/lib/db/schema";

/**
 * 用户对某个应用的授权记录。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这张表此前**从来没有被写过**
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 2026-09-18 发现：`identity_consents` 有表、有索引、有控制台页面在读它，
 * 但全仓库没有任何一处写它。后果是三重的：
 *
 *   1. 后台「授权记录」那一页永远是空的；
 *   2. 「撤销授权」撤销的是一条不存在的记录；
 *   3. 每次走 OAuth 都要重新同意一遍 —— 因为系统不记得你同意过。
 *
 * 第 3 条正是这次要修的东西。前两条是同一个根因的另外两面，修好写入之后一起成立。
 *
 * ── 一个用户对一个应用，只有一条**有效**记录 ──────────────────────────────
 *
 * 表上那条部分唯一索引（`identity_consents_active_unique`）只约束
 * `revoked_at IS NULL` 的行。所以「当前有没有授权」的判据是唯一的，而撤销之后
 * 可以重新授权、历史记录留着 —— 这是那张表的原设计，下面两个函数按它写。
 */

/**
 * 记下这次同意。
 *
 * ── 已有有效记录时**取并集**，不是覆盖 ────────────────────────────────────
 *
 * 用户先后同意过 `read` 与 `read write` 两次，那两条都成立，合起来是
 * `read write`。覆盖的话会出现一个反直觉的结果：第二次只请求 `read` 时，
 * 记录会从 `read write` **退回**到 `read` —— 而用户并没有撤销过什么。
 *
 * 权限的累积语义与 `scope` 的语义一致：同意过的东西不会因为一次较窄的请求消失。
 *
 * ── 撤销过的话是**新插一行**，不是把旧行改活 ──────────────────────────────
 *
 * 「什么时候授权的、什么时候撤的」是这一页存在的意义。把旧行改活会擦掉那段历史，
 * 而事后就没法回答「他上次是什么时候撤的」。
 *
 * ── 关于并发 ──────────────────────────────────────────────────────────────
 *
 * 这里是「先查再写」，两个同时到达的同意请求可能都查到「没有有效记录」，
 * 于是都去插 —— 此时那条部分唯一索引会让其中一个失败。
 *
 * 这是**有意的**：宁可让一个罕见的重叠报错，也不要为了它在这里加一层只有
 * 那一种情况下才有用的重试。真撞上时表现出来是一次失败，用户再点一次就过了
 * （第二次会走更新那一支）。低频的人类动作，这个代价可以接受。
 *
 * ⚠️ 但它意味着**调用方不要吞掉这里的异常**：吞掉的话，那条记录就没写成，
 * 而下一次这个人还要再同意一遍 —— 症状是「授权记不住」，与根因隔得很远。
 */
export async function recordConsent(input: {
  userId: string;
  clientId: string;
  scopes: string[];
}): Promise<void> {
  const requested = [...new Set(input.scopes)].sort();

  const active = await db
    .select({ id: identityConsents.id, scopes: identityConsents.scopes })
    .from(identityConsents)
    .where(
      and(
        eq(identityConsents.userId, input.userId),
        eq(identityConsents.clientId, input.clientId),
        isNull(identityConsents.revokedAt),
      ),
    )
    .limit(1);

  if (active.length > 0) {
    const merged = [...new Set([...active[0].scopes, ...requested])].sort();

    await db
      .update(identityConsents)
      .set({ scopes: merged })
      .where(eq(identityConsents.id, active[0].id));

    return;
  }

  await db.insert(identityConsents).values({
    userId: input.userId,
    clientId: input.clientId,
    scopes: requested,
  });
}

/**
 * 这个人对这个应用，是不是已经同意过**这些**权限。
 *
 * ⚠️ **判据是「被覆盖」，不是「相等」。**
 *
 * 已授权 `read` 又来请求 `read write` 时，答案是 false —— 多出来的那一项必须
 * 重新征询。写成相等同样错，方向相反：已授权 `read write` 而这次只要 `read`，
 * 相等会判成「没同意过」，于是每次都要再问一遍，而那正是这次要消掉的毛病。
 *
 * 也不看撤销与否之外的东西：`revoked_at` 非空的那条（部分唯一索引允许存在多行
 * 历史）不算数，所以这里必须带 `isNull(revokedAt)`。
 */
export async function coveringConsentExists(input: {
  userId: string;
  clientId: string;
  scopes: string[];
}): Promise<boolean> {
  if (input.scopes.length === 0) {
    /*
      一个权限都不要的请求，不需要征询 —— 同意页上本来也没有什么可同意的。
      它仍然会走到发码那一步，只是不必停下来问。
    */
    return true;
  }

  const rows = await db
    .select({ scopes: identityConsents.scopes })
    .from(identityConsents)
    .where(
      and(
        eq(identityConsents.userId, input.userId),
        eq(identityConsents.clientId, input.clientId),
        isNull(identityConsents.revokedAt),
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    return false;
  }

  const granted = new Set(rows[0].scopes);

  return input.scopes.every((scope) => granted.has(scope));
}
