import "server-only";

import { and, eq, isNotNull } from "drizzle-orm";

import { canEdit } from "@/lib/auth/guard";
import type { VerifiedEssay } from "@/lib/data/essay-read";
import { essayPasswordVersion } from "@/lib/db/essay-password-version";
import { db } from "@/lib/db";
import { essays } from "@/lib/db/schema";
import { isUnlocked } from "@/lib/security/essay-unlock";

// 密码门只适用于已发布且配置密码的私密随笔。门头、验密和版本查询均不读取正文。
function gated() {
  return and(
    eq(essays.status, "published"),
    isNotNull(essays.publishedAt),
    eq(essays.isPrivate, true),
    isNotNull(essays.privatePasswordHash),
  );
}

export type EssayGateHeader = {
  /**
   * ⚠️ 给的是 **slug**，不是 id。
   *
   * 表单要靠它把自己送回服务端（`unlockEssayAction` 按 slug 查）。给 id 的话那个
   * 动作查不到任何东西，而症状是「密码明明是对的却打不开」—— 排查时会先去怀疑
   * 密码或哈希，而真正的原因在这个字段上。
   */
  slug: string;
  title: string;
  recipient: string | null;
  sender: string | null;
};

/** 门要显示的那几项。可安全渲染。 */
export async function findEssayGateHeader(
  slug: string,
): Promise<EssayGateHeader | null> {
  const rows = await db
    .select({
      slug: essays.slug,
      title: essays.title,
      recipient: essays.recipient,
      sender: essays.sender,
    })
    .from(essays)
    .where(and(eq(essays.slug, slug), gated()))
    .limit(1);

  return rows[0] ?? null;
}

export type EssayGateSecret = {
  id: string;
  passwordHash: string;
};

/**
 * 验密码要的那个哈希。
 *
 * ⚠️ 返回值里的 `passwordHash` **只能进 `verifyEssayPassword`**，不要往下传、
 * 更不要渲染。它不是一个密码（是「哈希再封存」的串），但拿到它就等于拿到离线爆破的
 * 入口 —— 而那正是 `essay-password.ts` 里那层封存要挡住的事。
 */
export async function findEssayGateSecret(
  slug: string,
): Promise<EssayGateSecret | null> {
  const rows = await db
    .select({ id: essays.id, passwordHash: essays.privatePasswordHash })
    .from(essays)
    .where(and(eq(essays.slug, slug), gated()))
    .limit(1);

  const hit = rows[0];
  if (!hit?.passwordHash) return null;

  return { id: hit.id, passwordHash: hit.passwordHash };
}

// 仅用于验密成功后的同一次请求，条件必须绑定验密时的记录和密码版本。
export async function loadUnlockedEssay(key: VerifiedEssay) {
  const [row] = await db
    .select({ content: essays.content, contentFormat: essays.contentFormat })
    .from(essays)
    .where(and(
      gated(),
      eq(essays.id, key.id),
      eq(essays.slug, key.slug),
      eq(essayPasswordVersion, key.version),
    ))
    .limit(1);
  return row ?? null;
}

export async function findEssayPasswordVersion(slug: string): Promise<string | null> {
  const [row] = await db.select({ version: essayPasswordVersion })
    .from(essays)
    .where(and(eq(essays.slug, slug), gated()))
    .limit(1);
  return row?.version ?? null;
}

type EssayHeader = {
  id: string;
  slug: string;
  isPrivate: boolean;
};

// 详情查询传入门头的密码版本，并在读取正文时复核。评论路径按需查询版本。
export async function canReadEssay(
  essay: EssayHeader,
  headerVersion?: string | null,
): Promise<boolean> {
  if (!essay.isPrivate) return true;
  if (await canEdit("site")) return true;

  const version = headerVersion === undefined
    ? await findEssayPasswordVersion(essay.slug)
    : headerVersion;
  return version !== null && isUnlocked(essay.id, version);
}
