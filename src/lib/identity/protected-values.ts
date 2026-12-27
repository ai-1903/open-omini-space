import "server-only";

import { and, eq, isNotNull, ne, notLike } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import { identityInterkeys, identityTotpCredentials } from "@/lib/db/schema";
import { openValue, sealValue } from "@/lib/keyring";
import { looksSealedData, readKeyId } from "@/lib/keyring/seal";

/**
 * 身份中心里**受蝴蝶锁保护的那两列** —— 清点与重写。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它是单独一个文件，而不是加在 `federation.ts` / `credentials.ts` 上
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 因为**这个动作横跨两个原来不相干的子域**：互联凭据（联邦 / 自托管）与
 * 双重验证的 TOTP 密钥。把它们各自的写入点留在原地是对的 —— 那里知道
 * 「一个互联凭据还该有什么字段」；而「把这一列换一代钥匙重写一遍」不需要知道
 * 那些，它只需要知道**这一列是密文**。
 *
 * ⚠️ 硬把它塞进任一边，就得让另一边 import 它 —— 而 `federation.ts` 与
 * `mfa/credentials.ts` 之间没有任何别的来往，为一次轮换造一条依赖不值得。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它必须待在 `lib/identity/` 下 —— 这一条由脚本强制
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `identity_*` 的表名只许出现在 `lib/identity/` 里（站主定的边界，
 * 见 `scripts/check-identity-boundary.ts` 的 `IDENTITY_DIR_PREFIX`）。
 * 所以「清点全站还有多少值挂在旧钥匙上」**不能是一个大查询** ——
 * 那正是它被拆成「每个域各自回答」的原因。
 */

/**
 * 身份中心这一域，每个 `keyId` 各还有几个值在用它。
 *
 * ⚠️ **只数密文。** `identity_interkeys` 的 `inbound` 行这一列是 `NULL`
 * （它只带哈希，见 schema 里那条 `secret_matches_direction` 约束），
 * 那些行不属于任何一代钥匙，也不该被重写。
 */
function bumpCount(
  counts: Map<string, number>,
  value: string | null,
): void {
  if (value === null || !looksSealedData(value)) return;

  const keyId = readKeyId(value);
  counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
}

/**
 * 互联凭据列：每个 `keyId` 各还有几个值。
 *
 * 与合计版分开，是因为受保护字段注册表按列登记 —— 界面上「互联凭据」与
 * 「双重验证密钥」是两条，注册表也各是一条。合计版由两者相加得到。
 */
export async function countInterkeySealedByKeyId(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  const rows = await db
    .select({ secretEncrypted: identityInterkeys.secretEncrypted })
    .from(identityInterkeys);

  for (const row of rows) bumpCount(counts, row.secretEncrypted);

  return counts;
}

/** 双重验证密钥列：每个 `keyId` 各还有几个值。 */
export async function countTotpSealedByKeyId(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  const rows = await db
    .select({ secretEncrypted: identityTotpCredentials.secretEncrypted })
    .from(identityTotpCredentials);

  for (const row of rows) bumpCount(counts, row.secretEncrypted);

  return counts;
}

/** 身份中心两列合计。 */
export async function countIdentitySealedByKeyId(): Promise<Map<string, number>> {
  const counts = await countInterkeySealedByKeyId();

  for (const [keyId, count] of await countTotpSealedByKeyId()) {
    counts.set(keyId, (counts.get(keyId) ?? 0) + count);
  }

  return counts;
}

/**
 * 把身份中心任一列里未用当前代钥匙封存的值，逐个改写成当前代。
 *
 * 两列各自一个函数（受保护字段注册表按列登记），合计版见下方
 * `reencryptIdentitySealedToCurrent`。
 *
 * 与设置域那一份（`services/settings.ts` 的 `reencryptSealedToCurrent`）
 * 是同一个形状、同三条性质：**逐条、幂等、可重跑**。
 *
 * ⚠️ 两列都是 `NOT NULL` 或「可为 NULL」的差别在这里要照顾到：
 *
 *   · `identity_totp_credentials.secret_encrypted` 是 `NOT NULL` —— 每一行都是一份密文。
 *   · `identity_interkeys.secret_encrypted` **可为 NULL** —— `inbound` 的行是 NULL。
 *     那些行**要跳过**，不能把 NULL 当成「读出来是空」去重写：写一个密文进去会撞上
 *     `identity_interkeys_secret_matches_direction` 那条约束
 *     （`inbound` 的行要求这一列**必须**为 NULL），而报出来是一句 `23514`。
 *
 * ⚠️ **只写这一列。** `updated_at` 之外什么都不碰 —— 尤其是
 * `identity_interkeys.keyId`（那列装的是**远端给的 client_id**，
 * 与密钥环的 `keyId` 同名但**是两回事**，别弄混）。
 */
export async function reencryptInterkeySealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  const rows = await db
    .select({
      id: identityInterkeys.id,
      secretEncrypted: identityInterkeys.secretEncrypted,
    })
    .from(identityInterkeys);

  for (const row of rows) {
    // `inbound` 行：该列本来就为 NULL，跳过，不写成密文。
    if (row.secretEncrypted === null) continue;
    if (!looksSealedData(row.secretEncrypted)) continue;

    if (readKeyId(row.secretEncrypted) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    const plaintext = await openValue(row.secretEncrypted);

    await db
      .update(identityInterkeys)
      .set({ secretEncrypted: await sealValue("data", plaintext) })
      .where(eq(identityInterkeys.id, row.id));

    rewritten += 1;
  }

  return { rewritten, alreadyCurrent };
}

/** 双重验证密钥列的重写。 */
export async function reencryptTotpSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  const rows = await db
    .select({
      id: identityTotpCredentials.id,
      secretEncrypted: identityTotpCredentials.secretEncrypted,
    })
    .from(identityTotpCredentials);

  for (const row of rows) {
    if (readKeyId(row.secretEncrypted) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    const plaintext = await openValue(row.secretEncrypted);

    await db
      .update(identityTotpCredentials)
      .set({ secretEncrypted: await sealValue("data", plaintext) })
      .where(eq(identityTotpCredentials.id, row.id));

    rewritten += 1;
  }

  return { rewritten, alreadyCurrent };
}

/** 身份中心两列的合计重写。逐条、幂等、可重复执行，与设置域同一形状。 */
export async function reencryptIdentitySealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  const interkeys = await reencryptInterkeySealedToCurrent(currentKeyId);
  const totp = await reencryptTotpSealedToCurrent(currentKeyId);

  return {
    rewritten: interkeys.rewritten + totp.rewritten,
    alreadyCurrent: interkeys.alreadyCurrent + totp.alreadyCurrent,
  };
}

/*
  旧形态的判定与迁移。

  旧形态的定义：非空，而且不是任何一种密文（enc:v1: 与 enc:v2: 都算已封存）。
  把 v1 排除在外是刻意的：该代的密文读起来直接抛（见 keyring/seal 里 readKeyId
  上的说明），其迁不动 —— 判定器认了其，后台就会被拦在一道永远过不去的门前。
  该类值该由「该行读不出来」本种更明确的机制暴露。

  存在性查询：limit 1，不做全表计数（该路径会出现在门槛判断上）。
*/
function pendingCondition(column: AnyPgColumn) {
  return and(isNotNull(column), ne(column, ""), notLike(column, "enc:v%"));
}

/** 互联凭据域还有无旧形态的值。 */
export async function interkeyHasPending(): Promise<boolean> {
  const [row] = await db
    .select({ id: identityInterkeys.id })
    .from(identityInterkeys)
    .where(pendingCondition(identityInterkeys.secretEncrypted))
    .limit(1);

  return row !== undefined;
}

/** 把互联凭据域里旧形态的值逐个加密。只加密，不改写已封存的值。 */
export async function migrateInterkeyPending(): Promise<number> {
  const rows = await db
    .select({
      id: identityInterkeys.id,
      value: identityInterkeys.secretEncrypted,
    })
    .from(identityInterkeys)
    .where(pendingCondition(identityInterkeys.secretEncrypted));

  let migrated = 0;

  for (const row of rows) {
    if (row.value === null || row.value === "") continue;

    await db
      .update(identityInterkeys)
      .set({ secretEncrypted: await sealValue("data", row.value) })
      .where(eq(identityInterkeys.id, row.id));

    migrated += 1;
  }

  return migrated;
}

/** 双重验证密钥域还有无旧形态的值。 */
export async function totpHasPending(): Promise<boolean> {
  const [row] = await db
    .select({ id: identityTotpCredentials.id })
    .from(identityTotpCredentials)
    .where(pendingCondition(identityTotpCredentials.secretEncrypted))
    .limit(1);

  return row !== undefined;
}

/** 把双重验证密钥域里旧形态的值逐个加密。 */
export async function migrateTotpPending(): Promise<number> {
  const rows = await db
    .select({
      id: identityTotpCredentials.id,
      value: identityTotpCredentials.secretEncrypted,
    })
    .from(identityTotpCredentials)
    .where(pendingCondition(identityTotpCredentials.secretEncrypted));

  let migrated = 0;

  for (const row of rows) {
    if (row.value === null || row.value === "") continue;

    await db
      .update(identityTotpCredentials)
      .set({ secretEncrypted: await sealValue("data", row.value) })
      .where(eq(identityTotpCredentials.id, row.id));

    migrated += 1;
  }

  return migrated;
}
