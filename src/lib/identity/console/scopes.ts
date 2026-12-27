import "server-only";

import { asc } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityClients } from "@/lib/db/schema";
import { knownScopeIds } from "@/lib/identity/scopes";

/*
  scope 的**使用情况**。

  ══════════════════════════════════════════════════════════════════════════
  为什么这里只有「读」，没有「增删」
  ══════════════════════════════════════════════════════════════════════════
  scope 是**代码注册表**（`lib/identity/scopes.ts`），不是一张表 —— 冰糖定的，
  理由写在那个文件头上，这里只重复最要紧的一句：

      **scope 的语义由服务端代码决定。** 站长在后台建一个 `admin`，同意页会
      告诉用户「这个应用想要 admin 权限」，而**没有任何代码检查它** ——
      那是空承诺，比没有这个页面更坏。

  所以这一页是**只读**的：它展示注册表里有什么、谁在用它。没有 createScope /
  deleteScope，也不该有 —— 加一个 scope 要动代码、要重新部署，还要**同时把
  端点里的行为实现掉**。
*/

/** 一个 scope 被哪些应用登记在用。 */
export type ScopeUsage = {
  scopeId: string;
  /** 登记了这个 scope 的应用。按名字排，是因为这一列是给人扫的。 */
  clients: { id: string; clientId: string; name: string }[];
};

/**
 * 每个 scope 被哪些应用登记了。
 *
 * ⚠️ 这里是「**登记**」而不是「**实际授出去**」：`allowed_scopes` 说的是这个应用
 * 有权要什么，而用户实际同意过什么是 `identity_consents.scopes`。两者不一样 ——
 * 一个应用可以登记了 `email` 而没有任何用户授权过它。页面上的措辞要跟着这个区分走，
 * 否则「3 个应用在用」会被读成「3 个应用拿到了这个权限」。
 *
 * 实现上直接把客户端全取回来在内存里归并，没有写 SQL 去展开 jsonb：
 * 应用的数量是「站长手建的几十个」这个量级，一次全取比一段 jsonb 展开的 SQL
 * 更好读、也更好改。**真到了几千个再换**，那时这段代码的形状会很明显地需要变。
 */
export async function scopeUsage(): Promise<ScopeUsage[]> {
  const rows = await db
    .select({
      id: identityClients.id,
      clientId: identityClients.clientId,
      name: identityClients.name,
      allowedScopes: identityClients.allowedScopes,
    })
    .from(identityClients)
    .orderBy(asc(identityClients.name));

  const byScope = new Map<string, ScopeUsage["clients"]>();

  for (const scopeId of knownScopeIds()) byScope.set(scopeId, []);

  for (const row of rows) {
    for (const scopeId of row.allowedScopes) {
      /*
        注册表里没有的 scope **也建一条**，而不是丢掉。

        丢掉的话，一个「库里存着但代码已经不认」的 scope 会在这一页上**完全消失** ——
        而它恰恰是站长最需要看到的东西：某个应用登记着一个已经不存在的权限，
        它的授权请求会一直失败，而界面上一切正常。
      */
      const list = byScope.get(scopeId) ?? [];
      list.push({ id: row.id, clientId: row.clientId, name: row.name });
      byScope.set(scopeId, list);
    }
  }

  return [...byScope.entries()].map(([scopeId, clients]) => ({
    scopeId,
    clients,
  }));
}

/** 库里存着、但代码已经不认的 scope。空数组 = 一切正常。 */
export async function orphanedScopes(): Promise<
  { scopeId: string; clients: ScopeUsage["clients"] }[]
> {
  const usage = await scopeUsage();
  const known = new Set(knownScopeIds());

  return usage
    .filter((entry) => !known.has(entry.scopeId))
    .map((entry) => ({ scopeId: entry.scopeId, clients: entry.clients }));
}

/*
  📌 别把这个文件和 `scopes.ts` 里那两个函数搞混，它们问的是不同的问题：

  | 函数 | 问的是 |
  |---|---|
  | `unknownScopeIds(请求里的)` | 这次**请求**里有哪些我不认识 |
  | `orphanedScopes()` | **库里存着**哪些我不认识 |

  前者服务端点，后者服务这一页。拿前者去查库会得到空数组 —— 而「一切正常」和
  「我查错了东西」在界面上长得一模一样。
*/
