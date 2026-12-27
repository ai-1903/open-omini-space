import { fail, ok, type ActionResult } from "@/lib/errors";

type EssayIdentity = { id: string; slug: string; isPrivate: boolean };
type EssayReadKey = EssayIdentity & { version: string | null };

// 正文查询必须延迟到授权完成，并且使用门头对应的身份、可见性和密码版本。
export async function readEssayBody<T>(
  { id, slug, isPrivate, version }: EssayReadKey,
  authorize: (essay: EssayIdentity, version: string | null) => Promise<boolean>,
  load: (key: EssayReadKey) => Promise<T | null>,
): Promise<T | null> {
  if (isPrivate && !version) return null;
  if (!(await authorize({ id, slug, isPrivate }, version))) return null;
  return load({ id, slug, isPrivate, version });
}

export type VerifiedEssay = { id: string; slug: string; version: string };

export type UnlockedEssayPayload = {
  id: string;
  slug: string;
  content: string;
  contentFormat: "markdown" | "lexical";
};

function denied() {
  return fail("FORBIDDEN", "此信未向收件人开放。");
}

export async function verifyEssayGate(
  slug: string,
  password: string,
  gate: { id: string; passwordHash: string } | null,
  verify: (password: string, hash: string) => Promise<boolean>,
  versionOf: (hash: string) => string,
): Promise<ActionResult<VerifiedEssay>> {
  if (!gate || !(await verify(password, gate.passwordHash))) return denied();
  return ok({ id: gate.id, slug, version: versionOf(gate.passwordHash) });
}

export async function finishInlineUnlock(
  verified: ActionResult<VerifiedEssay>,
  load: (key: VerifiedEssay) => Promise<Pick<UnlockedEssayPayload, "content" | "contentFormat"> | null>,
  grant: (id: string, version: string) => Promise<void>,
): Promise<ActionResult<UnlockedEssayPayload>> {
  if (!verified.ok) return verified;
  const key = verified.data;
  const body = await load(key);
  if (!body) return denied();
  await grant(key.id, key.version);
  return ok({
    id: key.id,
    slug: key.slug,
    content: body.content,
    contentFormat: body.contentFormat,
  });
}
