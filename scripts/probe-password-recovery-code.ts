/**
 * 自助找回密码的验证码：错误次数上限与散列命名空间。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-password-recovery-code.ts
 *
 * 会写库，但只碰两个固定邮箱的测试行（`probe-recovery@example.test` 与
 * `probe-recovery-link@example.test`），开头与结尾各清一次，结尾打印残留数。
 * 不新建账号行：测试行指向一个既有账号（外键要求）。
 *
 * 判红方式：去掉 checkRecoveryCode() 里达到上限即核销的处理，第三组会红 —— 错误
 * 次数耗尽之后，正确的验证码仍会被接受。
 */

import "dotenv/config";

import { eq } from "drizzle-orm";

import { db } from "../src/lib/db";
import { emailVerifications, users } from "../src/lib/db/schema";
import {
  RECOVERY_CODE_PREFIX,
  checkRecoveryCode,
  createRecoveryCode,
  hashRecoveryValue,
} from "../src/lib/email/recovery";
import {
  consumeVerification,
  hashVerificationToken,
} from "../src/lib/email/verification";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail === "" ? "" : `  ${detail}`}`);
  }
}

const PROBE_EMAIL = "probe-recovery@example.test";
const PROBE_LINK_EMAIL = "probe-recovery-link@example.test";
const CODE_LENGTH = 6;
const MAX_ATTEMPTS = 5;
const TTL_SECONDS = 600;

function expireAt(): Date {
  return new Date(Date.now() + TTL_SECONDS * 1000);
}

async function cleanup(): Promise<void> {
  await db
    .delete(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_EMAIL));
  await db
    .delete(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_LINK_EMAIL));
}

async function residue(): Promise<number> {
  const rows = await db
    .select({ email: emailVerifications.email })
    .from(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_EMAIL));
  const linkRows = await db
    .select({ email: emailVerifications.email })
    .from(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_LINK_EMAIL));

  return rows.length + linkRows.length;
}

async function activeCodeRow() {
  const rows = await db
    .select({
      id: emailVerifications.id,
      attempts: emailVerifications.attempts,
      consumedAt: emailVerifications.consumedAt,
    })
    .from(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_EMAIL));

  return rows.find((row) => row.consumedAt === null) ?? null;
}

/** 与正确验证码同长、但内容不同的一串数字。 */
function wrongCode(code: string): string {
  return `${code.startsWith("0") ? "1" : "0"}${code.slice(1)}`;
}

async function main(): Promise<void> {
  await cleanup();

  const [owner] = await db.select({ id: users.id }).from(users).limit(1);

  if (!owner) {
    console.log("跳过：库里无账号行，外键建不出测试数据。");
    process.exit(0);
  }

  console.log("\n一、发一枚验证码");

  const created = await createRecoveryCode({
    userId: owner.id,
    email: PROBE_EMAIL,
    codeLength: CODE_LENGTH,
    ttlSeconds: TTL_SECONDS,
  });

  ok("发码成功", created.ok, JSON.stringify(created));

  if (!created.ok) {
    console.log(`\n${pass} 通过 / ${fail} 失败`);
    process.exit(1);
  }

  const code = created.data.code;

  ok(
    `验证码是 ${CODE_LENGTH} 位数字`,
    new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code),
    code,
  );

  console.log("\n二、上限之前不失效，正确验证码可用");

  const rowBefore = await activeCodeRow();
  ok("发码之后存在有效行", rowBefore !== null);
  ok("新行的错误次数从 0 开始", rowBefore?.attempts === 0);

  const wrong = wrongCode(code);

  for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
    const result = await checkRecoveryCode({
      email: PROBE_EMAIL,
      code: wrong,
      maxAttempts: MAX_ATTEMPTS,
    });
    ok(`第 ${attempt} 次输错被拒`, result.ok === false);
  }

  const rowMid = await activeCodeRow();
  ok("错误次数已累加", rowMid?.attempts === MAX_ATTEMPTS - 1, String(rowMid?.attempts));
  ok("上限之前该行仍然有效", rowMid !== null && rowMid.consumedAt === null);

  console.log("\n三、达到上限即失效，之后正确的验证码也被拒");

  const lastWrong = await checkRecoveryCode({
    email: PROBE_EMAIL,
    code: wrong,
    maxAttempts: MAX_ATTEMPTS,
  });
  ok(`第 ${MAX_ATTEMPTS} 次输错被拒`, lastWrong.ok === false);

  const rowAfter = await activeCodeRow();
  ok("该行已经核销", rowAfter === null);

  const withCorrect = await checkRecoveryCode({
    email: PROBE_EMAIL,
    code,
    maxAttempts: MAX_ATTEMPTS,
  });
  ok("失效之后，正确的验证码也被拒（必须重新申请）", withCorrect.ok === false);

  console.log("\n四、散列命名空间：两条链路互相认不出对方的凭据");

  const codeOnly = "135790";
  await db.insert(emailVerifications).values({
    userId: owner.id,
    email: PROBE_LINK_EMAIL,
    tokenHash: hashRecoveryValue(RECOVERY_CODE_PREFIX, codeOnly),
    purpose: "reset",
    expiresAt: expireAt(),
  });

  const viaLink = await consumeVerification(codeOnly);
  ok(
    "邮件链接链路无法核销自助找回的验证码",
    viaLink.ok === false && viaLink.reason === "not_found",
    JSON.stringify(viaLink),
  );

  const linkToken = "probe-link-token-plain";
  await db.insert(emailVerifications).values({
    userId: owner.id,
    email: PROBE_LINK_EMAIL,
    tokenHash: hashVerificationToken(linkToken),
    purpose: "reset",
    expiresAt: expireAt(),
  });

  const viaRecovery = await checkRecoveryCode({
    email: PROBE_LINK_EMAIL,
    code: linkToken,
    maxAttempts: MAX_ATTEMPTS,
  });
  ok("自助找回链路无法核销邮件链接令牌", viaRecovery.ok === false);

  await cleanup();

  const left = await residue();
  ok("残留为 0", left === 0, String(left));

  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();
