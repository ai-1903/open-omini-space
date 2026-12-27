/**
 * 邮箱验证的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-email-verification.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是四件「错了也不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **库里存的是哈希。** 存了明文的话，一次库泄漏就等于「谁都能改那些账号的邮箱」——
 *    而这一列平时没人看，错了也看不出来。
 * 2. **一次性。** 用过的令牌再用一次必须被拒。漏了它的表现是「同一个链接能改两次邮箱」。
 * 3. **两条限流真的拦得住。** 60 秒冷却与每日 5 次 —— 它们防的是「拿本站当跳板轰炸别人
 *    的邮箱」，而那种事在日志里看起来完全正常。
 * 4. **过期与「用过了」分开报。** 合成一句「链接无效」的话，一个过期的人会反复点同一封
 *    邮件，而一个已经点过的人会以为没成功。
 *
 * ⚠️ **它不发信。** 发信那条路要真连一个 SMTP 服务器，放进探针里会让它依赖外部服务 ——
 * 而探针的红灯必须是「我们这边坏了」。这里只测令牌那一层（创建、限流、核销）。
 *
 * ⚠️ 夹具用固定前缀（`probe-email-verification`），跑完按前缀自清并打印残留。
 * 这是开发库（5433），多个协作者共用：只碰自己建的那些行。
 */

import "dotenv/config";

import { eq, like as sqlLike } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { emailVerifications, users } from "../src/lib/db/schema";
import {
  consumeVerification,
  createVerification,
  hashVerificationToken,
} from "../src/lib/email/verification";

/** ⚠️ 固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-email-verification";
const EMAIL = `${PREFIX}@example.test`;

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

let fixtureUserId = "";

async function createFixtureUser(): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      username: `${PREFIX}-user`,
      email: EMAIL,
      nickname: "探测用户",
    })
    .returning({ id: users.id });

  return row.id;
}

async function cleanup(): Promise<void> {
  await db.delete(emailVerifications).where(eq(emailVerifications.email, EMAIL));
  await db.delete(users).where(sqlLike(users.username, `${PREFIX}%`));
}

async function residue(): Promise<number> {
  const tokens = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(eq(emailVerifications.email, EMAIL));

  const people = await db
    .select({ id: users.id })
    .from(users)
    .where(sqlLike(users.username, `${PREFIX}%`));

  return tokens.length + people.length;
}

async function main(): Promise<void> {
  /* ⚠️ 先清残留，再建夹具（点赞那条探针踩过这个顺序）。 */
  await cleanup();

  fixtureUserId = await createFixtureUser();

  section("一、库里存的是哈希");

  const created = await createVerification({
    userId: fixtureUserId,
    email: EMAIL,
    purpose: "register",
  });

  ok("发一枚成功", created.ok);

  if (!created.ok) {
    console.log("  · 后面几条依赖它，跳过。");
    await cleanup();
    return;
  }

  const token = created.data.token;

  {
    const [row] = await db
      .select({ tokenHash: emailVerifications.tokenHash })
      .from(emailVerifications)
      .where(eq(emailVerifications.email, EMAIL))
      .limit(1);

    ok("库里那一行不是明文令牌", row?.tokenHash !== token);
    ok(
      "它等于令牌的 SHA-256",
      row?.tokenHash === hashVerificationToken(token),
    );
  }

  section("二、60 秒冷却");

  {
    const again = await createVerification({
      userId: fixtureUserId,
      email: EMAIL,
      purpose: "register",
    });

    ok("紧接着再发一封：被拒", !again.ok);
    ok(
      "而且理由说的是限流",
      !again.ok && again.code === "RATE_LIMITED",
      !again.ok ? again.code : "",
    );
  }

  section("三、一次性");

  {
    const first = await consumeVerification(token);
    ok("第一次核销成功", first.ok);
    ok(
      "带回了用途",
      first.ok && first.purpose === "register",
    );

    const second = await consumeVerification(token);
    ok("第二次被拒", !second.ok);
    ok(
      "理由是「已经用过」而不是别的",
      !second.ok && second.reason === "used",
      !second.ok ? second.reason : "",
    );
  }

  section("四、认不出的令牌");

  {
    const stranger = await consumeVerification("不是一枚令牌");
    ok("回 not_found", !stranger.ok && stranger.reason === "not_found");
  }

  section("五、过期");

  {
    /*
      直接造一条过期的行 —— 走 `createVerification()` 造不出过去的时间，而这里要验的
      正是「过期」那一个分支。
    */
    const expiredToken = "probe-email-verification-expired-token";

    await db.insert(emailVerifications).values({
      userId: fixtureUserId,
      email: EMAIL,
      tokenHash: hashVerificationToken(expiredToken),
      purpose: "reset",
      expiresAt: new Date(Date.now() - 1000),
    });

    const result = await consumeVerification(expiredToken);
    ok("回 expired", !result.ok && result.reason === "expired");
  }

  section("六、每日上限");

  {
    /*
      先把冷却绕开：把已有那几行的 createdAt 挪到一小时前，再把当日条数堆到上限。

      ⚠️ 上限数的是一个**24 小时的窗口**，所以这些行必须落在窗口内、又不能在 60 秒内 ——
      一小时前正好两头都满足。
    */
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    await db
      .update(emailVerifications)
      .set({ createdAt: anHourAgo })
      .where(eq(emailVerifications.email, EMAIL));

    for (let index = 0; index < 4; index += 1) {
      await db.insert(emailVerifications).values({
        userId: fixtureUserId,
        email: EMAIL,
        tokenHash: hashVerificationToken(`${PREFIX}-filler-${index}`),
        purpose: "register",
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: anHourAgo,
      });
    }

    const blocked = await createVerification({
      userId: fixtureUserId,
      email: EMAIL,
      purpose: "register",
    });

    ok("当日额度用完之后被拒", !blocked.ok);
    ok(
      "理由仍是限流（不是冷却）",
      !blocked.ok && blocked.code === "RATE_LIMITED",
    );
  }

  section("七、残留");

  {
    await cleanup();

    const left = await residue();
    ok("残留为 0", left === 0, `${left} 处`);
  }
}

main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (error) {
      console.error("⚠️ 兜底清理没跑成，开发库上可能留了痕迹：", error);
    }

    await closeDb();
  });

/* -------------------------------------------------------------------------- */

let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

process.on("beforeExit", () => {
  if (reported) return;

  reported = true;
  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
});
