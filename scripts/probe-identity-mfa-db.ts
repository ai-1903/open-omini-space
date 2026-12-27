/**
 * 统一身份中心 · 第二因素的**落库**探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-mfa-db.ts
 *
 * ⚠️ 必须带那面旗帜（`lib/identity/` 下都 import 了 `server-only`）。
 * ⚠️ 它会**写开发库**（两个夹具用户 + 跑完逐行还原）。
 * 纯函数那一半在 `probe-identity-mfa.ts`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  夹具的清理范围，是按「这个流程能改到什么」定的
 * ══════════════════════════════════════════════════════════════════════════
 * 这是 `co-work.md` 坑清单第 29 条那条教训的直接产物（探针的快照只覆盖了自己的
 * 夹具，而动作迁移了库里所有行，收尾时删掉了别处的密钥）。所以这里列清楚
 * **本探针碰过的每一张共享表**：
 *
 *   - `users`               —— 两个夹具用户（表里本来只有站主那一个）
 *   - `security_events`     —— ⚠️ 外键是 `ON DELETE SET NULL`，**删用户不会带走它们**，
 *                              必须显式按 user_id 删（而且要在删用户**之前**删）
 *   - `security_subjects`   —— ⚠️ **没有任何外键**（`subject_key` 是 `user:<uuid>`
 *                              字符串），同样要先显式删
 *   - 四张 `identity_*`      —— 外键是 `ON DELETE CASCADE`，删用户会带走
 *
 * ⚠️ 而且**跑之前先清一次**。只在本轮结束前清的话，上一次崩掉留下的行永远
 * 看不见 —— 那是 `fix/probe-fixture-prefix` 修过的「残留为 0 是假绿」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个探针真正想抓住的五类错
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **事件类型没登记。** `recordEvent` 对未登记的类型**静默 `return false`**、
 *    什么也不写。所以「开关 TOTP 有没有留痕」必须真的去查 `security_events`，
 *    不能因为没报错就当它写了。
 * 2. **防重放没生效。** 同一个六位数在它 30 秒的窗口里能被用第二次 ——
 *    这是「自己跟自己往返测永远绿」的那一类。
 * 3. **挑战能被用两次。** 消费必须是原子的（判据写进 `WHERE`）。
 * 4. **删掉最后一道第二因素。** 服务层那道闸必须有，不能只靠界面不渲染按钮。
 * 5. **越权改别人的凭据。** 归属校验要在 SQL 的 `WHERE` 里，不是先查后改。
 */

import "dotenv/config";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityRecoveryCodes,
  identityTotpCredentials,
  identityWebauthnChallenges,
  identityWebauthnCredentials,
  securityEvents,
  securitySubjects,
  sessions,
  users,
} from "@/lib/db/schema";
import { hashToken, revokeSessionsExcept } from "@/lib/auth/session-store";
import { openValue } from "@/lib/keyring";
import {
  IdentityMfaError,
  beginTotpEnrollment,
  confirmTotpEnrollment,
  consumeChallenge,
  disableTotp,
  finishPasskeyAuthentication,
  getMfaStatus,
  issueChallenge,
  listPasskeys,
  regenerateRecoveryCodes,
  removePasskey,
  renamePasskey,
  startTotpEnrollment,
  verifySecondFactor,
} from "@/lib/identity/mfa";
import { totpCode } from "@/lib/identity/mfa/totp";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/** 断言一段代码抛出的 `IdentityMfaError.code` 等于 `code`。断码不断消息。 */
async function rejects(label: string, code: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
    ok(label, false, "没有抛错");
  } catch (error) {
    if (error instanceof IdentityMfaError) {
      ok(label, error.code === code, `抛出的是 ${error.code}`);
    } else {
      ok(label, false, `抛的不是 IdentityMfaError：${String(error)}`);
    }
  }
}

/** 断言一段代码**没有**抛错。 */
async function accepts(label: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
    ok(label, true);
  } catch (error) {
    ok(label, false, error instanceof IdentityMfaError ? error.code : String(error));
  }
}

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 探针**没有请求**，所以「该留住哪几枚会话」这个问题在这里的答案是空。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这个参数是必填的，而那不是麻烦，是这一条探针崩过之后换来的
 * ══════════════════════════════════════════════════════════════════════════
 * `confirmTotpEnrollment()` / `disableTotp()` 成功之后会作废该账号**别处**的会话。
 * 曾经那件事由服务层自己读 cookie 完成，于是这个探针（在请求作用域之外）一调就抛
 * `cookies was called outside a request scope` —— 崩在打印结果之前。
 *
 * 现在「哪些算别处」由调用方声明：读到请求的只有 route handler（它用
 * `currentSessionTokenHashes()`），探针没有请求，于是**没有要留的**，
 * 传空数组 = 把这个夹具账号的会话全撤掉。那是这条路径在无请求上下文里唯一说得通的答案。
 *
 * 📌 空数组的语义是「全撤」而不是「谁都不撤」—— 方向朝严，见 `session-store.ts`。
 */
const NO_SESSIONS_TO_KEEP: readonly string[] = [];

const PREFIX = "probe-mfa-";
const USERNAMES = [`${PREFIX}alice`, `${PREFIX}bob`];

async function fixtureIds(): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.username, USERNAMES));

  return rows.map((row) => row.id);
}

/**
 * 清掉本探针能造出来的一切。
 *
 * ⚠️ **顺序不能换**：`security_events` / `security_subjects` 都要在删用户**之前**
 * 清 —— 前者的外键是 `SET NULL`（删用户只把 `user_id` 置空，日志还留着，
 * 而那时已经查不出它们是谁的了），后者根本没有外键。
 *
 * ⚠️ 先按 `username` 找回 id、再按 id 清，而不是按某个前缀字段猜 ——
 * 我**没有**在任何事件里塞 `probe` 标记，所以「按标记数残留」会恒为 0，
 * 那正是假绿。判据必须是「这两个夹具用户的 id 底下还剩什么」。
 */
async function cleanup(): Promise<void> {
  const ids = await fixtureIds();

  if (ids.length === 0) return;

  await db.delete(securityEvents).where(inArray(securityEvents.userId, ids));
  await db
    .delete(securitySubjects)
    .where(inArray(securitySubjects.subjectKey, ids.map((id) => `user:${id}`)));
  await db.delete(users).where(inArray(users.id, ids));
}

/**
 * 这四张表此刻各有多少行。
 *
 * ⚠️ 它是给**开工前**与**收尾后**各拍一次用的 —— 判据是两次相等，
 * 不是「收尾时是 0」。理由见 `main()` 里那段。
 */
async function countSecondFactorRows(): Promise<{
  totp: number;
  passkey: number;
  recovery: number;
  challenge: number;
}> {
  const [totp, passkey, recovery, challenge] = await Promise.all([
    db.select({ id: identityTotpCredentials.id }).from(identityTotpCredentials),
    db.select({ id: identityWebauthnCredentials.id }).from(identityWebauthnCredentials),
    db.select({ id: identityRecoveryCodes.id }).from(identityRecoveryCodes),
    db.select({ id: identityWebauthnChallenges.id }).from(identityWebauthnChallenges),
  ]);

  return {
    totp: totp.length,
    passkey: passkey.length,
    recovery: recovery.length,
    challenge: challenge.length,
  };
}

let reported = false;

process.on("exit", () => {
  if (!reported) {
    console.error("\n⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
    process.exitCode = 1;
  }
});

async function main(): Promise<void> {
  await cleanup();

  /*
    ── 开工前的基线 ──────────────────────────────────────────────────────────

    ⚠️ 这四张表的收尾判据是「**回到开工前的数量**」，不是「等于 0」。

    2026-09-13 它真的红过一次，而红的原因**不是探针漏清** —— 是站主自己在 admin
    账号上开了双重验证：库里 1 条 TOTP 行、10 条恢复码行，夹具那两份早已随用户
    级联删净。当时那四条断言写的是全局 `length === 0`（前一位作者在注释里预言过
    这一刻：「等 UI 接上之后，这四条要改成按夹具 user_id 数」）。

    ⚠️ **危险的是它给出的那个「修法」。** 一条红的断言 + 一句「库里有残留」，
    最顺手的动作就是去删那几行 —— 而那几行是站主的**第二因素凭据**（TOTP 密钥
    与十枚恢复码，删了他就进不去自己的后台）。这与坑 29 是同一个形状：
    断言的范围要按「这个动作能改到什么」定，不能按「我以为我在改什么」定。

    改成两次相等之后，这个探针保证的正是它真正能做到的事：**它只还原自己动过的
    东西，别人的行一行不碰。**
  */
  const baseline = await countSecondFactorRows();

  const [alice] = await db
    .insert(users)
    .values({
      username: USERNAMES[0],
      email: `${PREFIX}alice@example.invalid`,
      nickname: "探针甲",
    })
    .returning({ id: users.id });

  const [bob] = await db
    .insert(users)
    .values({
      username: USERNAMES[1],
      email: `${PREFIX}bob@example.invalid`,
      nickname: "探针乙",
    })
    .returning({ id: users.id });

  const ids = [alice.id, bob.id];

  /* ---------------------------------------------------------------------- */
  section("A. TOTP 生命周期");

  {
    const before = await getMfaStatus(alice.id);
    ok("初始：没开", before.totp.enabled === false && before.totp.pending === false);
    ok("初始：没有 Passkey", before.passkeys === 0);
    ok("初始：没有恢复码", before.recoveryCodesRemaining === 0);
  }

  const enrollment = await beginTotpEnrollment(alice.id);

  {
    ok(
      "拿到 base32 密钥（32 字符）",
      enrollment.secret.length === 32,
      String(enrollment.secret.length),
    );
    ok("拿到分组后的密钥", enrollment.formattedSecret.includes(" "));
    ok("拿到 otpauth 链接", enrollment.otpauthUri.startsWith("otpauth://totp/"));
    ok("链接里带密钥", enrollment.otpauthUri.includes(enrollment.secret));

    const status = await getMfaStatus(alice.id);
    ok("生成之后：pending 为真", status.totp.pending === true);
    ok("生成之后：**enabled 仍为假**（没验过码不算开）", status.totp.enabled === false);
  }

  await rejects("未确认时校验第二因素 → not_confirmed", "not_confirmed", () =>
    verifySecondFactor({ userId: alice.id, code: "000000" }),
  );

  await rejects("确认时用错的码 → conflict", "conflict", () =>
    confirmTotpEnrollment({
      userId: alice.id,
      code: "000000",
      keepSessionHashes: NO_SESSIONS_TO_KEEP,
    }),
  );

  /*
    ⚠️ 重新发起一次开户是允许的（上一条未确认的行会被覆盖）。
    不允许的话，用户扫码失败一次就永远开不了这一页 —— 而那是个死循环：
    他必须先开成功才能重来，又必须先重来才能开成功。
  */
  const enrollment2 = await startTotpEnrollment({
    userId: alice.id,
    accountName: "alice",
    issuer: "探针",
  });

  ok("重新发起开户会换一把新密钥", enrollment2.secret !== enrollment.secret);

  const confirmed = await confirmTotpEnrollment({
    userId: alice.id,
    code: totpCode(enrollment2.secret),
    keepSessionHashes: NO_SESSIONS_TO_KEEP,
  });

  {
    ok("确认后发下 10 枚恢复码", confirmed.recoveryCodes.length === 10);
    ok(
      "恢复码形状正确",
      confirmed.recoveryCodes.every((code) => /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/.test(code)),
    );

    const status = await getMfaStatus(alice.id);
    ok("确认后：enabled 为真", status.totp.enabled === true);
    ok("确认后：pending 为假", status.totp.pending === false);
    ok("确认后：恢复码剩 10 枚", status.recoveryCodesRemaining === 10);
  }

  await rejects("已开启时再开一次 → already_enrolled", "already_enrolled", () =>
    startTotpEnrollment({ userId: alice.id, accountName: "alice", issuer: "探针" }),
  );

  /* -- 防重放 -------------------------------------------------------------- */

  const secret = await readSecret(alice.id);

  {
    /*
      ⚠️ 确认那一步已经把 `last_used_step` 写成了当时那一步。所以**同一个码**
      在这里必然被拒 —— 这不是 bug，正是防重放。
      先断言它被拒，再手工把 `last_used_step` 清掉（模拟「过了 30 秒」），
      断言那时它通过。两步缺一不可：只测「被拒」的话，
      一个「任何码都不通过」的实现照样全绿。
    */
    const currentCode = totpCode(secret);

    /*
      ⚠️ 断的是 `code_already_used` 而不是笼统的 `conflict`。
      这两件事要分得开：码**对**但是用过了 → 用户该等下一个；
      码**不对** → 用户该去核对验证器。报成同一句话会让他在一个
      无论如何也走不通的动作上反复重试（登录之后马上做个敏感动作就会撞上）。
    */
    await rejects("刚用过的码立刻再用 → code_already_used", "code_already_used", () =>
      verifySecondFactor({ userId: alice.id, code: currentCode }),
    );

    await db
      .update(identityTotpCredentials)
      .set({ lastUsedStep: null })
      .where(eq(identityTotpCredentials.userId, alice.id));

    const verified = await verifySecondFactor({ userId: alice.id, code: currentCode });
    ok("时间推进之后同一个码可以通过", verified.method === "totp", verified.method);

    await rejects("通过之后立刻再用 → 又被挡下", "code_already_used", () =>
      verifySecondFactor({ userId: alice.id, code: currentCode }),
    );

    // 清掉，免得影响后面的「关闭」—— 那里要用一个没被用过的步。
    await db
      .update(identityTotpCredentials)
      .set({ lastUsedStep: null })
      .where(eq(identityTotpCredentials.userId, alice.id));
  }

  /* -- 恢复码 -------------------------------------------------------------- */

  {
    const [first] = confirmed.recoveryCodes;

    const used = await verifySecondFactor({ userId: alice.id, code: first });
    ok("用恢复码能通过", used.method === "recovery", used.method);

    await rejects("同一枚恢复码用第二次 → 被拒", "conflict", () =>
      verifySecondFactor({ userId: alice.id, code: first }),
    );

    const status = await getMfaStatus(alice.id);
    ok(
      "用掉一枚之后剩 9 枚",
      status.recoveryCodesRemaining === 9,
      String(status.recoveryCodesRemaining),
    );

    // 分隔符、大小写、易混字符都不该影响结果 —— 用户抄写时一定会混用。
    const messy = confirmed.recoveryCodes[1].toLowerCase().replace(/-/g, " ");
    const used2 = await verifySecondFactor({ userId: alice.id, code: messy });
    ok("带空格、小写的写法仍然认得出", used2.method === "recovery", used2.method);
  }

  /* -- 重发恢复码要带码 ---------------------------------------------------- */

  await rejects("重发恢复码用错的码 → 被拒", "conflict", () =>
    regenerateRecoveryCodes({ userId: alice.id, code: "000000" }),
  );

  const regenerated = await regenerateRecoveryCodes({
    userId: alice.id,
    code: confirmed.recoveryCodes[2],
  });

  {
    ok("重发之后又是 10 枚", regenerated.recoveryCodes.length === 10);
    ok(
      "新的一批与旧的不重叠",
      regenerated.recoveryCodes.every((code) => !confirmed.recoveryCodes.includes(code)),
    );

    // 旧的那批必须当场失效 —— 否则上一轮发出去那张纸还有用。
    await rejects("旧恢复码在重发之后失效", "conflict", () =>
      verifySecondFactor({ userId: alice.id, code: confirmed.recoveryCodes[3] }),
    );
  }

  /* ---------------------------------------------------------------------- */
  section("B. 挑战的签发与消费");

  {
    const { challenge, expiresAt } = await issueChallenge({
      userId: alice.id,
      ceremony: "registration",
    });

    ok("拿到挑战值", challenge.length > 20);
    ok("有效期在未来", expiresAt.getTime() > Date.now());

    await accepts("第一次消费成功", () =>
      consumeChallenge({ userId: alice.id, ceremony: "registration", challenge }),
    );

    await rejects("同一个挑战再消费 → challenge_consumed", "challenge_consumed", () =>
      consumeChallenge({ userId: alice.id, ceremony: "registration", challenge }),
    );
  }

  {
    // 签发新的会把旧的**删掉**（不是标记消费）—— 良性多标签不该撞上重放检测。
    const first = await issueChallenge({ userId: alice.id, ceremony: "registration" });
    const second = await issueChallenge({ userId: alice.id, ceremony: "registration" });

    ok("第二次签发的挑战与第一次不同", first.challenge !== second.challenge);

    await rejects("被顶掉的旧挑战 → 按过期处理", "challenge_expired", () =>
      consumeChallenge({
        userId: alice.id,
        ceremony: "registration",
        challenge: first.challenge,
      }),
    );

    await rejects("用途对不上 → challenge_mismatch", "challenge_mismatch", () =>
      consumeChallenge({
        userId: alice.id,
        ceremony: "authentication",
        challenge: second.challenge,
      }),
    );
  }

  {
    const { challenge } = await issueChallenge({ userId: alice.id, ceremony: "registration" });

    await rejects("别人的挑战 → 按过期处理（不泄露它存在过）", "challenge_expired", () =>
      consumeChallenge({ userId: bob.id, ceremony: "registration", challenge }),
    );
  }

  /* ---------------------------------------------------------------------- */
  section("C. Passkey 的「最后一条」与归属");

  const [aliceKey] = await db
    .insert(identityWebauthnCredentials)
    .values({
      userId: alice.id,
      credentialId: `${PREFIX}cred-alice-1`,
      publicKey: "AAAA",
      counter: 0,
      transports: ["internal"],
      name: "探针的钥匙",
      deviceType: "singleDevice",
      backedUp: false,
    })
    .returning({ id: identityWebauthnCredentials.id });

  const [bobKey] = await db
    .insert(identityWebauthnCredentials)
    .values({
      userId: bob.id,
      credentialId: `${PREFIX}cred-bob-1`,
      publicKey: "AAAA",
      counter: 0,
      transports: ["internal"],
      name: "乙的钥匙",
      deviceType: "singleDevice",
      backedUp: false,
    })
    .returning({ id: identityWebauthnCredentials.id });

  {
    const listed = await listPasskeys(alice.id);
    ok("只列自己的凭据", listed.length === 1 && listed[0].id === aliceKey.id);
    ok("列表里没有凭据 ID 与公钥", !("credentialId" in listed[0]) && !("publicKey" in listed[0]));
  }

  await rejects("改名改别人的凭据 → 被拒", "conflict", () =>
    renamePasskey({ userId: alice.id, passkeyId: bobKey.id, name: "偷来的" }),
  );

  await rejects("改不存在的凭据 → 被拒", "conflict", () =>
    renamePasskey({
      userId: alice.id,
      passkeyId: "00000000-0000-4000-8000-000000000000",
      name: "查无此条",
    }),
  );

  await rejects("空名字 → 被拒", "conflict", () =>
    renamePasskey({ userId: alice.id, passkeyId: aliceKey.id, name: "   " }),
  );

  await accepts("改名成功", () =>
    renamePasskey({ userId: alice.id, passkeyId: aliceKey.id, name: "我的 MacBook" }),
  );

  {
    const afterRename = await listPasskeys(alice.id);
    ok("名字真的改了", afterRename[0].name === "我的 MacBook", afterRename[0].name);
  }

  /* -- 「最后一条」的判据 -------------------------------------------------- */

  await accepts("**开了 TOTP 时**能删掉最后一条 Passkey", () =>
    removePasskey({ userId: alice.id, passkeyId: aliceKey.id }),
  );

  ok("删掉之后列表为空", (await listPasskeys(alice.id)).length === 0);

  {
    // 关掉 TOTP，再放一条凭据 —— 这回它成了**唯一的**第二因素，删不得。
    await rejects("关闭 TOTP 用错的码 → 被拒", "conflict", () =>
      disableTotp({
        userId: alice.id,
        code: "000000",
        keepSessionHashes: NO_SESSIONS_TO_KEEP,
      }),
    );

    await accepts("关闭 TOTP 用正确的码", () =>
      disableTotp({
        userId: alice.id,
        code: totpCode(secret),
        keepSessionHashes: NO_SESSIONS_TO_KEEP,
      }),
    );

    const afterDisable = await getMfaStatus(alice.id);
    ok("关闭之后 TOTP 不再生效", afterDisable.totp.enabled === false);
    ok("关闭之后恢复码也一并清掉", afterDisable.recoveryCodesRemaining === 0);

    const [only] = await db
      .insert(identityWebauthnCredentials)
      .values({
        userId: alice.id,
        credentialId: `${PREFIX}cred-alice-2`,
        publicKey: "AAAA",
        counter: 0,
        transports: ["internal"],
        name: "唯一的一条",
        deviceType: "singleDevice",
        backedUp: false,
      })
      .returning({ id: identityWebauthnCredentials.id });

    await rejects("**没有 TOTP 时**删掉唯一的 Passkey → last_credential", "last_credential", () =>
      removePasskey({ userId: alice.id, passkeyId: only.id }),
    );

    // 清掉这一条，别让它影响后面的残留断言（它是直接写库造的）。
    await db
      .delete(identityWebauthnCredentials)
      .where(eq(identityWebauthnCredentials.id, only.id));
    await db
      .delete(identityWebauthnCredentials)
      .where(eq(identityWebauthnCredentials.id, bobKey.id));
  }

  {
    /*
      ⚠️ 未登记的凭据要**在消费挑战之前**就被拒 —— 因为挑战绑在某个 user_id 上，
      而这一刻我们还不知道是谁的。硬猜一个的后果比留一条五分钟就过期的行严重。
    */
    await rejects("未登记凭据的断言 → 被拒", "conflict", () =>
      finishPasskeyAuthentication({
        rp: { id: "localhost", origin: "http://localhost", name: "探针" },
        challenge: "probe-mfa-never-issued",
        response: {
          id: `${PREFIX}never-registered`,
          rawId: `${PREFIX}never-registered`,
          type: "public-key",
          clientExtensionResults: {},
          response: {
            clientDataJSON: "",
            authenticatorData: "",
            signature: "",
          },
        },
      }),
    );
  }

  /* ---------------------------------------------------------------------- */
  section("D. 审计事件真的落库了");

  /*
    ⚠️ 这一段是**必须**的：`recordEvent` 对未登记的类型**静默返回 false**、
    不写库也不抛错。所以「开关 TOTP 有没有留痕」不能因为「没报错」就当它写了。

    在清理**之前**取快照 —— 事件的外键是 SET NULL，删完用户就查不出它们是谁的了。
  */
  const eventTypes = new Set(
    (
      await db
        .select({ type: securityEvents.type })
        .from(securityEvents)
        .where(inArray(securityEvents.userId, ids))
    ).map((row) => row.type),
  );

  for (const type of [
    "identity.totpEnabled",
    "identity.totpDisabled",
    "identity.totpFailed",
    "identity.recoveryCodeUsed",
    "identity.recoveryCodesRegenerated",
    "identity.passkeyRemoved",
    "identity.passkeyRenamed",
    "identity.challengeReplayed",
  ]) {
    ok(`${type} 有落库`, eventTypes.has(type));
  }

  /* ---------------------------------------------------------------------- */
  section("E. 撤销别处会话的两条分支");

  /*
    ══════════════════════════════════════════════════════════════════════════
     ⚠️ 这一节是 2026-09-16 加的，补的是一个**当时没人覆盖**的分支
    ══════════════════════════════════════════════════════════════════════════
    开/关双重验证之后要作废该账号**别处**的会话，而「哪些算别处」由调用方给
    （`keepSessionHashes`）。上面几节调这个函数时传的都是空数组 ——
    那条路只走得到「全撤」，而**「留住名单里那几枚」那条分支一条断言都没有**。

    一条刚挪过位置的规则，主干分支没有覆盖，是不能就这么放着的。

    ⚠️ 会话行**直接写库**造：`createSession()` 要写 cookie，在请求作用域之外跑不了 ——
    这一整条探针当初崩掉的就是这件事。这里只需要行，不需要那次写 cookie。

    📌 不用收拾这些行：`sessions.userId` 是 `onDelete: "cascade"`（见 `schema.ts`），
    夹具用户被删时它们一起走。这与本文件末尾那几条「行数回到开工前」是同一件事。
  */
  {
    const makeSession = async (label: string): Promise<string> => {
      // 令牌只要够随机即可 —— 这里验的是删除范围，不是令牌强度。
      const token = `${PREFIX}${label}-${crypto.randomUUID()}`;
      const tokenHash = hashToken(token);

      await db.insert(sessions).values({
        userId: alice.id,
        tokenHash,
        scope: "site",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });

      return tokenHash;
    };

    const keepA = await makeSession("keep-a");
    const keepB = await makeSession("keep-b");
    const doomed = await makeSession("doomed");
    // 后台那一枚也要按同样的规矩对待 —— 它也是「别处」。
    const doomedAdminToken = `${PREFIX}doomed-admin-${crypto.randomUUID()}`;
    const doomedAdmin = hashToken(doomedAdminToken);
    await db.insert(sessions).values({
      userId: alice.id,
      tokenHash: doomedAdmin,
      scope: "admin",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const remaining = async (): Promise<Set<string>> => {
      const rows = await db
        .select({ tokenHash: sessions.tokenHash })
        .from(sessions)
        .where(eq(sessions.userId, alice.id));

      return new Set(rows.map((row) => row.tokenHash));
    };

    const removed = await revokeSessionsExcept(alice.id, [keepA, keepB]);
    const left = await remaining();

    ok("撤掉了名单以外的会话", removed === 2, `实际撤了 ${removed} 条`);
    ok("名单里那两枚**留住了**", left.has(keepA) && left.has(keepB));
    ok("名单外那两枚都没了（前台那枚）", !left.has(doomed));
    ok("名单外那两枚都没了（**后台 scope 那枚**）", !left.has(doomedAdmin));

    /*
      另一条分支：名单为空 = **全撤**。
      退化的方向朝严 —— 认不出该留谁时撤光，而不是因为认不出就谁都不撤。
    */
    const afterEmpty = await revokeSessionsExcept(alice.id, []);
    ok("名单为空时**全撤**（不是谁都不撤）", afterEmpty === 2, `实际撤了 ${afterEmpty} 条`);
    ok("撤完确实一条不剩", (await remaining()).size === 0);
  }

  /* ---------------------------------------------------------------------- */
  section("F. 残留");

  await cleanup();

  /*
    ⚠️ 判据是「**这两个夹具用户的 id 底下**还剩什么」，不是「按一个标记字段数」。
    我没有任何地方往事件里塞过 `probe` 标记，所以按标记数会恒为 0 —— 那是假绿。
  */
  const [leftoverEvents, leftoverSubjects, leftoverUsers] = await Promise.all([
    db.select({ id: securityEvents.id }).from(securityEvents).where(inArray(securityEvents.userId, ids)),
    db
      .select({ key: securitySubjects.subjectKey })
      .from(securitySubjects)
      .where(inArray(securitySubjects.subjectKey, ids.map((id) => `user:${id}`))),
    db.select({ id: users.id }).from(users).where(inArray(users.id, ids)),
  ]);

  ok("夹具用户的事件清干净", leftoverEvents.length === 0, String(leftoverEvents.length));
  ok("夹具用户的主体键清干净", leftoverSubjects.length === 0, String(leftoverSubjects.length));
  ok("夹具用户本身清干净", leftoverUsers.length === 0, String(leftoverUsers.length));

  /*
    ⚠️ 这四条比的是**开工前那份基线**，不是 0。

    前一位作者在这里写过「等 UI 接上之后，这四条要改成按夹具 user_id 数」——
    这一天在 2026-09-13 到了：站主自己在 admin 上开了双重验证，于是全局计数
    再也不可能是 0。**基线的道理与上面那三条是同一条**（判据按「这个探针能改到
    什么」定），只是这几张表上别人的行没法按夹具 id 认，只能按「有没有变多」认。
  */
  const after = await countSecondFactorRows();

  ok(
    "TOTP 行回到开工前的数量",
    after.totp === baseline.totp,
    `${baseline.totp} → ${after.totp}`,
  );
  ok(
    "Passkey 行回到开工前的数量",
    after.passkey === baseline.passkey,
    `${baseline.passkey} → ${after.passkey}`,
  );
  ok(
    "恢复码行回到开工前的数量",
    after.recovery === baseline.recovery,
    `${baseline.recovery} → ${after.recovery}`,
  );
  ok(
    "挑战行回到开工前的数量",
    after.challenge === baseline.challenge,
    `${baseline.challenge} → ${after.challenge}`,
  );
}

/** 读出夹具用户的 TOTP 密钥明文。探针才有这个需要。 */
async function readSecret(userId: string): Promise<string> {
  const [row] = await db
    .select({ secretEncrypted: identityTotpCredentials.secretEncrypted })
    .from(identityTotpCredentials)
    .where(eq(identityTotpCredentials.userId, userId))
    .limit(1);

  return openValue(row.secretEncrypted);
}

main()
  .then(() => {
    console.log(
      `\n结果：${passed + failures.length} 条断言 —— ${passed} 通过，${failures.length} 失败。`,
    );

    if (failures.length > 0) {
      console.log("\n失败清单：");
      for (const failure of failures) console.log(`  ✗ ${failure}`);
    }

    reported = true;
    process.exit(failures.length === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n⚠️ 探针抛错，尽力清理后退出：", error);

    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("⚠️ 清理也失败了：", cleanupError);
    }

    reported = true;
    process.exitCode = 1;
  });
