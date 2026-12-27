import "server-only";

import { createHash } from "node:crypto";

import { and, eq, isNotNull, ne, notLike } from "drizzle-orm";

import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { db } from "@/lib/db";
import { essays } from "@/lib/db/schema";
import { looksSealedData, openValue, sealValue } from "@/lib/keyring";
import { readKeyId } from "@/lib/keyring/seal";

/**
 * 私密随笔的访问密码：怎么存、怎么验。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两层，不是一层
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   一、**scrypt 哈希** —— 挡住「拿到这一列就能直接读出密码」。
 *   二、**密钥环封存** —— 挡住「拿到整个库就能离线爆破那个哈希」。
 *
 * 第二层是这一处与站里别处密码（登录口令）不同的地方。登录口令只哈希：攻击者拿到
 * 库之后可以离线爆破，但那是他要付的代价。而这一栏装的是**一篇随笔的阅读密码**，
 * 它天然短、天然弱（没人会给一篇随笔设一个 20 位随机串），所以「拿到库就能慢慢
 * 试」这件事在这里比在登录口令上严重得多。
 *
 * 封存之后，爆破的前提从「拿到库」变成「同时拿到库与钥匙」—— 而那正是蝴蝶锁的
 * 全部意义（`docs/butterfly-lock.md` 原话：它**不是**「服务器被攻破也不怕」，
 * 而是「**库被单独拿走也不怕**」）。所以这一列属于蝴蝶锁保护的那些条目。
 *
 * ── 与设置系统那套 `secret` 控件的关系 ──────────────────────────────────
 * 同样是「封存写入、解开读出」，但**不复用那一套函数**：那边的判据是「这个设置的
 * 控件类型是不是 secret」，要走 `registry` 查描述符；而这里判据是「这一列自己」，
 * 没有描述符可查，也不需要用户层面的「留空表示不修改」那套语义。
 * 共用的是更下面那层原语（`sealValue` / `openValue`），那才是真正同源的地方。
 */

/** 密钥环里用的代。与设置系统同一代（`data`）—— 它们受同一把锁保护。 */
const KEYRING_NAME = "data";

/** 存一个密码：先哈希，再封存。返回值直接写进 `essays.private_password_hash`。 */
export async function sealEssayPassword(plain: string): Promise<string> {
  return sealValue(KEYRING_NAME, await hashPassword(plain));
}

/**
 * 验一个密码。
 *
 * ⚠️ **库里那一行不是本版本的密文格式时直接判否**，不试着把它当明文哈希去验。
 * 那种行只可能来自手工改库、或者一次失败的迁移，而「试着验一下」的后果是：一串
 * 谁都不知道是什么的东西被当成哈希用，`verifyPassword` 大概率返回 false ——
 * 于是它看起来只是「密码不对」，而真正的原因（这行数据是坏的）永远不会有人知道。
 *
 * ⚠️ 解封**失败会往上抛**，不在这里吞成 `false`。解不开意味着钥匙不对或那一代
 * 已经被删 —— 那是运维上的问题，不该伪装成「密码输错了」。伪装的话，作者会一直
 * 以为自己记错了密码，而其实那篇随笔的密码已经没人打得开。
 */
export async function verifyEssayPassword(
  plain: string,
  stored: string,
): Promise<boolean> {
  if (!looksSealedData(stored)) return false;

  return verifyPassword(plain, await openValue(stored));
}

/**
 * 这一篇有没有设密码。
 *
 * 判据是**那一列有没有值**，不需要解封 —— 列表与可见性过滤要的只是「锁着没有」，
 * 为此去解一次密是白花的代价（而且在锁定态下还会抛错）。
 * SQL 那边对应的判据是 `is not null`，与这里一致。
 */
export function hasEssayPassword(stored: string | null): boolean {
  return stored !== null && stored !== "";
}

/**
 * 这个密码是**哪一版**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它解决的是「改了密码，但已经放行的人还在读」
 * ══════════════════════════════════════════════════════════════════════════
 * 放行凭据（`essay-unlock.ts` 那枚 cookie）有一个天然的空档：它的签名若不覆盖
 * 「密码是哪一版」，那么作者**改了密码之后，此前拿到凭据的人仍然进得来**，一直到
 * 那枚 cookie 自己过期（最长 12 小时）。
 *
 * 那正是作者改密码时最不可能预期的事。所以凭据里要带上这个版本号：密码一改，
 * 封存值就变、版本随之变，**所有旧凭据当场失效**。
 *
 * ── 为什么从密文算而不是另存一列 ────────────────────────────────────────
 * 另存一列（比如 `password_changed_at`）要多一次迁移，而且那两列必然会漂移 ——
 * 总有某条写路径只更新其中一个。从「真正决定密码是什么」的那串密文直接算摘要，
 * 就不可能漂移：它**没有**独立的生命周期。
 *
 * ⚠️ 取的是摘要的前 16 个 base64url 字符（96 bit）。它不是秘密、也不需要是 ——
 * 它的用途只是「变了没有」。而它进了签名，所以别人也伪造不出一枚带新版本的凭据。
 */
export function passwordVersion(sealed: string): string {
  return createHash("sha256").update(sealed).digest("base64url").slice(0, 16);
}

/*
  轮换：本域的清点与重写。

  只数密文。未设密码的随笔列是 NULL，不属于任何一代钥匙，既不进计数，也不在
  重写范围内 —— 与 `identity_interkeys` 的 inbound 行同一条判据。

  列入受保护字段注册表（`services/settings-encryption.ts` 的 `PROTECTED_FIELDS`）
  之后，轮换的清点、重写与退役闸门都带上本域。在补上之前，带密码的随笔对轮换不可见，
  旧代钥匙因此永远删不掉。
*/

/** 本域里每个 `keyId` 各还有几个值。 */
export async function countEssayPasswordSealedByKeyId(): Promise<
  Map<string, number>
> {
  const counts = new Map<string, number>();

  const rows = await db
    .select({ privatePasswordHash: essays.privatePasswordHash })
    .from(essays);

  for (const row of rows) {
    if (row.privatePasswordHash === null) continue;
    if (!looksSealedData(row.privatePasswordHash)) continue;

    const keyId = readKeyId(row.privatePasswordHash);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }

  return counts;
}

/**
 * 把本域里未用当前代钥匙封存的值，逐个改写成当前代。
 *
 * 与设置域的实现同三条性质：逐条、幂等、可重复执行。只写 `private_password_hash` 列。
 */
export async function reencryptEssayPasswordSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  const rows = await db
    .select({
      id: essays.id,
      privatePasswordHash: essays.privatePasswordHash,
    })
    .from(essays);

  for (const row of rows) {
    if (row.privatePasswordHash === null) continue;
    if (!looksSealedData(row.privatePasswordHash)) continue;

    if (readKeyId(row.privatePasswordHash) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    /*
      顺序与设置域一致：先解开、再重新封存，两步都成功才写回。中途抛错时该行保持原样，
      仍然由旧代锁着，而旧代的行还在。属安全的失败方向。
    */
    const plaintext = await openValue(row.privatePasswordHash);

    await db
      .update(essays)
      .set({ privatePasswordHash: await sealValue(KEYRING_NAME, plaintext) })
      .where(eq(essays.id, row.id));

    rewritten += 1;
  }

  return { rewritten, alreadyCurrent };
}

/*
  旧形态的判定与迁移。

  旧形态 = 非空且不是任何一种密文（enc:v1: 与 enc:v2: 都算已封存）。v1 排除的理由
  与身份域同一处：该代读起来抛，迁不动，不能成为进后台的门槛。

  存在性查询：limit 1。
*/
const ESSAY_PASSWORD_PENDING = and(
  isNotNull(essays.privatePasswordHash),
  ne(essays.privatePasswordHash, ""),
  notLike(essays.privatePasswordHash, "enc:v%"),
);

/** 私密随笔访问密码域还有无旧形态的值。 */
export async function essayPasswordHasPending(): Promise<boolean> {
  const [row] = await db
    .select({ id: essays.id })
    .from(essays)
    .where(ESSAY_PASSWORD_PENDING)
    .limit(1);

  return row !== undefined;
}

/** 把私密随笔访问密码域里旧形态的值逐个加密。 */
export async function migrateEssayPasswordPending(): Promise<number> {
  const rows = await db
    .select({ id: essays.id, value: essays.privatePasswordHash })
    .from(essays)
    .where(ESSAY_PASSWORD_PENDING);

  let migrated = 0;

  for (const row of rows) {
    if (row.value === null || row.value === "") continue;

    await db
      .update(essays)
      .set({ privatePasswordHash: await sealValue("data", row.value) })
      .where(eq(essays.id, row.id));

    migrated += 1;
  }

  return migrated;
}
