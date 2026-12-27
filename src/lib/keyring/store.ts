import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { keyringEntries } from "@/lib/db/schema";

/**
 * `keyring_entries` 的**唯一**读写口。
 *
 * ⚠️ 它是 `pnpm check:identity` 认的那张「敏感表只归某个目录」名单里的一员 ——
 * 只有 `lib/keyring/` 下能出现对这张表的直接查询。见那个脚本里
 * `KEYRING_DIR_PREFIX` 上面那段。
 *
 * 与 `services/settings.ts` 同一个形状：**所有 SQL 在这一层，业务在上面。**
 */

export type KeyringEntry = typeof keyringEntries.$inferSelect;

/** 一把钥匙的全部登记行（含已被取代的、含两种包法各一份的）。 */
export async function listEntries(name: string): Promise<KeyringEntry[]> {
  return db
    .select()
    .from(keyringEntries)
    .where(eq(keyringEntries.name, name))
    .orderBy(asc(keyringEntries.generation), asc(keyringEntries.wrapKind));
}

/**
 * **整张表。**
 *
 * ⚠️ 只有两件事需要它，而它们都不能按 `name` 切：
 *
 *   1. **体检** —— 要问的是「这张表里有没有哪一行打不开」，而那与它属于哪把钥匙无关；
 *   2. **主密钥轮换** —— 要问的是「哪些行是这一代主密钥包的」，而 `wrapped_by`
 *      同样与钥匙名无关。
 *
 * 📌 别拿它去替代 `listEntries(name)` —— 那些调用点要的是「这一把钥匙的各代」，
 * 用整表会让代价从「几行」变成「全站的行数」。
 */
export async function listAllEntries(): Promise<KeyringEntry[]> {
  return db
    .select()
    .from(keyringEntries)
    .orderBy(
      asc(keyringEntries.name),
      asc(keyringEntries.generation),
      asc(keyringEntries.wrapKind),
    );
}

/**
 * 按 `keyId` 找 —— 那是解密路径的入口。
 *
 * ⚠️ **一行可能不止一条**（两次合法的共存：主密钥轮换期间、保护级别切换期间），
 * 所以返回数组而不是单条。**这个函数不该替调用方挑一条** ——
 * 挑哪一条取决于「手上有什么钥匙」，而那是解密逻辑的事。
 */
export async function findEntriesByKeyId(keyId: string): Promise<KeyringEntry[]> {
  return db
    .select()
    .from(keyringEntries)
    .where(eq(keyringEntries.keyId, keyId));
}

/** 当前在用的那一代（`status = 'active'`）。没有就是还没建过。 */
export async function findActiveEntry(
  name: string,
): Promise<KeyringEntry | null> {
  const [row] = await db
    .select()
    .from(keyringEntries)
    .where(
      and(eq(keyringEntries.name, name), eq(keyringEntries.status, "active")),
    )
    .limit(1);

  return row ?? null;
}

/**
 * 插一行。**撞了唯一索引就当作「别人先插了」** —— 返回 `false` 而不是抛。
 *
 * ⚠️ 那是这个函数唯一被允许吞掉的错误，理由在调用点：`ensureKey` 是**并发安全**
 * 的必需品（两个请求同时到达一个新站点时会同时想建第一代钥匙）。让其中一个
 * 安静地输掉、再去读赢家那一行，比让请求 500 好得多。
 *
 * 其它错误照旧抛。
 */
export async function insertEntry(input: {
  name: string;
  generation: number;
  keyId: string;
  wrapped: string;
  wrapKind: "system" | "recovery";
  wrappedBy: string;
}): Promise<boolean> {
  const inserted = await db
    .insert(keyringEntries)
    .values(input)
    .onConflictDoNothing()
    .returning({ id: keyringEntries.id });

  return inserted.length > 0;
}

/** 标成退役。⚠️ 带上时间戳 —— 库里有条 check 要求这两件事同时成立。 */
export async function retireEntry(id: string): Promise<void> {
  await db
    .update(keyringEntries)
    .set({ status: "retired", retiredAt: new Date() })
    .where(eq(keyringEntries.id, id));
}

/** 真删一行。只该用在「这一代已经没有任何数据在用它」之后。 */
export async function deleteEntry(id: string): Promise<void> {
  await db.delete(keyringEntries).where(eq(keyringEntries.id, id));
}

/**
 * 删掉某一把钥匙里**某一种包法**的全部行。
 *
 * ⚠️ 这是**切换保护级别**用的，判据与上面那个不同：它删的是「这一份包法」，
 * 而不是「这一代钥匙」。切换时**必须一插一删成对出现**，而且顺序不能反 ——
 * 理由写在 `lib/keyring/index.ts` 的 `rewrapToRecovery` 上。
 */
export async function deleteEntriesByWrapKind(
  keyId: string,
  wrapKind: "system" | "recovery",
): Promise<void> {
  await db
    .delete(keyringEntries)
    .where(
      and(eq(keyringEntries.keyId, keyId), eq(keyringEntries.wrapKind, wrapKind)),
    );
}
