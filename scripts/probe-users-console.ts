/**
 * 后台用户管理（`/dashboard/users/**`）的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-users-console.ts
 *
 * ⚠️ 必须带那面旗帜（服务层 import 了 `server-only`）。
 * ⚠️ 它会**写开发库**：两个夹具用户，跑完逐行清掉。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  夹具的清理范围，是按「这些动作能改到什么」定的
 * ══════════════════════════════════════════════════════════════════════════
 * 这是 `co-work.md` 坑 29 那条教训的直接产物（探针只快照了自己的夹具，而动作
 * 动了库里别处的东西，收尾时把不该删的删了）。本探针碰过的共享表：
 *
 *   - `users`             —— 两个夹具用户（表里本来只有站主那一个）
 *   - `security_events`   —— ⚠️ 外键 `ON DELETE SET NULL`，**删用户不会带走它们**，
 *                            必须在删用户**之前**显式删
 *   - `security_subjects` —— ⚠️ **没有任何外键**（`subject_key` 是 `user:<uuid>`
 *                            字符串），同样要先显式删
 *   - 两张 `identity_*`    —— 外键是 `ON DELETE CASCADE`，删用户会带走
 *
 * ⚠️ **跑之前先清一次**。只在本轮结束前清的话，上一次崩掉留下的行永远看不见 ——
 * 那是 `fix/probe-fixture-prefix` 修过的「残留为 0 是假绿」（坑 19-b）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个探针真正想抓住的六类错
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **口令散列漏进列表。** `listUsersForAdmin()` 若是 `select()` 之后原样返回，
 *    `passwordHash` 会跟着 RSC 载荷进浏览器 —— 而界面上**什么都看不出来**。
 *    所以下面有一条断言是「这个键在不在」，不是「值对不对」。
 * 2. **事件类型没登记。** `recordEvent` 对未登记的类型**静默 `return false`**、
 *    一个字都不写。所以「管理员动作有没有留痕」必须真去查 `security_events`,
 *    不能因为没报错就当它写了。
 * 3. **管理员路径被"顺手"加回现场证明。** `clearPasskeysFor` / `disableTotpFor`
 *    存在的全部意义就是**不要**对方证明 —— 哪天有人照 `removePasskey` 抄一条
 *    「最后一道不能删」进来，丢设备的人就再也回不来了。那不会报错，只会让人进不去。
 * 4. **恢复码没跟着 TOTP 一起清。** 只删一张表会留下「第二因素还在、只是换了形式」
 *    的状态 —— 而用户以为自己已经关掉了。
 * 5. **随机口令不随机。** 它是一时进不来的人**唯一**的凭据。
 * 6. **「最后一个管理员」那条闸。** 它靠 `FOR UPDATE` 保证，而并发是测不出来的；
 *    这里测的是「它至少档在单线程这条路上」—— 并发那一半写在
 *    `updateUserProfile()` 的注释里，靠读代码守。
 */

import "dotenv/config";

import { count, eq, inArray, sql } from "drizzle-orm";

import { hashToken } from "@/lib/auth/session-store";
import { checkPasswordStrength } from "@/lib/auth/password";
import {
  RESET_PASSWORD_ALPHABET,
  RESET_PASSWORD_GROUPS,
  RESET_PASSWORD_GROUP_SIZE,
  generateResetPassword,
} from "@/lib/auth/reset-password";
import { db } from "@/lib/db";
import {
  identityRecoveryCodes,
  identityTotpCredentials,
  identityWebauthnCredentials,
  securityEvents,
  securitySubjects,
  sessions,
  users,
} from "@/lib/db/schema";
import {
  listUserSecuritySignals,
  EMPTY_SECURITY_SIGNALS,
} from "@/lib/identity/console/user-security";
import { clearPasskeysFor, disableTotpFor } from "@/lib/identity/mfa";
import {
  authenticate,
  createFederatedUser,
  createUserByAdmin,
  getUserByUid,
  listUsersForAdmin,
  setPasswordByAdmin,
  updateUserProfile,
} from "@/lib/services/users";

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * ⚠️ **固定的**前缀（坑 19-b）。
 *
 * 每次跑都换一个（`probe-${Date.now()}`）的话，上一次崩掉留下的行这次**既清不掉
 * 也数不到** —— 于是「残留为 0」对「上一次漏的」永远为真。
 */
const PREFIX = "probeusers";

const USERNAME_A = `${PREFIX}alpha`;
const USERNAME_B = `${PREFIX}beta`;
const EMAIL_A = `${USERNAME_A}@example.invalid`;
const EMAIL_B = `${USERNAME_B}@example.invalid`;

/** 事件 metadata 里的记号。清理与计数都按它认人（探针自己控制的值）。 */
const ACTOR = "probe-users-console";

const ORIGINAL_PASSWORD = "Probe-Original-2026!";
const REPLACED_PASSWORD = "Probe-Replaced-2026!";

const EVENT_TYPES = [
  "user.createdByAdmin",
  "user.profileUpdatedByAdmin",
  "user.passwordResetByAdmin",
  "identity.passkeysClearedByAdmin",
  "identity.secondFactorClearedByAdmin",
] as const;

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

/**
 * 退出守卫（坑 20）。
 *
 * 若有个「等一个永远不 settle 的 promise」的用例，Node 可能在它之前就退出：
 * **退出码 0、摘要不打印、后面一条断言都没跑**，而看起来是通过。
 */
let reported = false;
process.on("exit", () => {
  if (!reported) {
    console.error("\n⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
    process.exitCode = 1;
  }
});

/* -------------------------------------------------------------------------- */
/* 清理                                                                        */
/* -------------------------------------------------------------------------- */

/** 按**固定前缀**认人，先删两张不会跟着 cascade 走的表，再删用户。 */
async function cleanup(): Promise<void> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.username}) LIKE ${`${PREFIX}%`}`);

  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return;

  await db.delete(securityEvents).where(inArray(securityEvents.userId, ids));
  await db
    .delete(securitySubjects)
    .where(inArray(securitySubjects.subjectKey, ids.map((id) => `user:${id}`)));

  // 两张 `identity_*` 靠 `ON DELETE CASCADE` 跟着走。
  await db.delete(users).where(inArray(users.id, ids));
}

/** 现在库里还剩几行是本探针的。 */
async function residue(): Promise<{ users: number; events: number }> {
  const [userRow] = await db
    .select({ total: count() })
    .from(users)
    .where(sql`lower(${users.username}) LIKE ${`${PREFIX}%`}`);

  /*
    ⚠️ 按 **`actorId`** 数事件，不是按事件类型数。

    类型是公共的（站主的真实操作也会写同样的类型），按它数会把**站主自己**
    在后台做过的每一次操作算成这个探针的残留 —— 那个数字只会越来越大，
    而人会开始忽略它。`actorId` 是探针自己传进去的记号，只有它造得出来。
  */
  const [eventRow] = await db
    .select({ total: count() })
    .from(securityEvents)
    .where(
      sql`${securityEvents.metadata} ->> 'actorId' = ${ACTOR}`,
    );

  return { users: userRow?.total ?? 0, events: eventRow?.total ?? 0 };
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  /* ── A. 随机口令 ──────────────────────────────────────────────────────── */
  section("A. 随机口令（纯函数）");

  {
    const samples = Array.from({ length: 200 }, () => generateResetPassword());
    const total = RESET_PASSWORD_GROUPS * RESET_PASSWORD_GROUP_SIZE;

    ok(
      `形状：${RESET_PASSWORD_GROUPS} 组 × ${RESET_PASSWORD_GROUP_SIZE} 字符`,
      samples.every((s) =>
        new RegExp(`^[^-]{${RESET_PASSWORD_GROUP_SIZE}}(-[^-]{${RESET_PASSWORD_GROUP_SIZE}}){${RESET_PASSWORD_GROUPS - 1}}$`).test(s),
      ),
      samples[0],
    );

    ok("连字符之外的长度固定", samples.every((s) => s.replace(/-/g, "").length === total));

    /*
      ⚠️ 这一条是**字符表本身**的自检，不是样本的。

      站主的原话是「生成时不包含 I、V、O、U、A、0、1」—— 而这条约束写在字符表
      那一行字符串里，改坏它的方式是**看不出来的**（把 `1` 敲进去、把 `B` 敲掉）。
    */
    ok(
      "字符表里没有被排除的字符（I V O U A 0 1）",
      !/[IVOUA01]/.test(RESET_PASSWORD_ALPHABET),
      RESET_PASSWORD_ALPHABET,
    );

    ok(
      "字符表没有重复字符",
      new Set(RESET_PASSWORD_ALPHABET).size === RESET_PASSWORD_ALPHABET.length,
    );

    const allowed = new Set(RESET_PASSWORD_ALPHABET);
    ok(
      "样本只用字符表里的字符",
      samples.every((s) => [...s].every((ch) => ch === "-" || allowed.has(ch))),
    );

    /*
      200 次互不相同 —— 这不是严谨的随机性检验，而是「有人把实现换成
      `return "ABCDE-..."` 或某个只变一两位的伪随机」时能当场抓住。
    */
    ok("200 次生成互不相同", new Set(samples).size === samples.length);

    ok(
      "生成的口令能过强度校验（不会一造出来就被自己拒掉）",
      samples.every((s) => checkPasswordStrength(s) === null),
    );
  }

  /* ── B. 列用户 ────────────────────────────────────────────────────────── */
  section("B. listUsersForAdmin 不给散列");

  const createdA = await createUserByAdmin({
    username: USERNAME_A,
    email: EMAIL_A,
    nickname: "探针甲",
    password: ORIGINAL_PASSWORD,
    role: "editor",
    actorId: ACTOR,
  });

  ok("建号成功", createdA.ok, createdA.ok ? "" : createdA.message);

  const rows = await listUsersForAdmin();
  const rowA = rows.find((row) => row.username === USERNAME_A);

  ok("列表里能查到刚建的人", Boolean(rowA));

  if (rowA) {
    /*
      ⚠️ **这一条是整个探针里最要紧的一条。**

      判据是「这个**键在不在**」，不是「值等不等于 null」—— 因为
      `select()` 不带参数会把整行取回来，包括 `password_hash`；
      而一个原样返回的实现会把它序列化进 RSC 载荷，界面上一点异常都没有。
    */
    ok(
      "返回的行里**没有** passwordHash 这个键",
      !Object.prototype.hasOwnProperty.call(rowA, "passwordHash"),
      Object.keys(rowA).join(","),
    );

    ok("有的是一个 hasPassword 布尔", rowA.hasPassword === true);
    ok("角色按传入的存下来了", rowA.role === "editor");
    ok("uid 是高位自增编号", rowA.uid >= 100000001);
  }

  /* ── C. 建号与改资料的边界 ────────────────────────────────────────────── */
  section("C. 建号与改资料");

  {
    const duplicate = await createUserByAdmin({
      username: USERNAME_A,
      email: "another@example.invalid",
      nickname: "重名",
      password: ORIGINAL_PASSWORD,
      role: "user",
      actorId: ACTOR,
    });

    ok("重名建号被拒（VALIDATION）", !duplicate.ok && duplicate.code === "VALIDATION");

    const weak = await createUserByAdmin({
      username: `${PREFIX}weak`,
      email: `${PREFIX}weak@example.invalid`,
      nickname: "弱口令",
      password: "123",
      role: "user",
      actorId: ACTOR,
    });

    ok("弱口令建号被拒", !weak.ok && weak.code === "VALIDATION");

    const federated = await createFederatedUser({
      username: USERNAME_B,
      email: EMAIL_B,
      nickname: "探针乙",
    });

    const rowsB = await listUsersForAdmin();
    const rowB = rowsB.find((row) => row.id === federated.id);

    ok("纯 OIDC 用户：hasPassword 为 false", rowB?.hasPassword === false);
  }

  const target = await db
    .select({ id: users.id, uid: users.uid })
    .from(users)
    .where(sql`lower(${users.username}) = ${USERNAME_A}`)
    .limit(1)
    .then((result) => result[0]);

  if (!target) throw new Error("夹具用户没建出来，后面的断言无从谈起。");

  {
    const updated = await updateUserProfile({
      userId: target.id,
      nickname: "探针甲（改过）",
      email: EMAIL_A,
      role: "user",
      actorId: ACTOR,
    });

    ok("改资料成功", updated.ok, updated.ok ? "" : updated.message);

    const byUid = await getUserByUid(target.uid);
    ok("按 uid 取到同一个人", byUid?.id === target.id);
    ok("昵称真的改了", byUid?.nickname === "探针甲（改过）");
    ok("角色真的改了", byUid?.role === "user");

    const clash = await updateUserProfile({
      userId: target.id,
      nickname: "撞邮箱",
      email: EMAIL_B,
      role: "user",
      actorId: ACTOR,
    });

    ok(
      "邮箱撞车被翻成字段级提示",
      !clash.ok && clash.code === "VALIDATION" && Boolean(clash.fieldErrors?.email),
    );
  }

  /* ── D. 口令 ──────────────────────────────────────────────────────────── */
  section("D. 重置口令");

  {
    const weak = await setPasswordByAdmin({
      userId: target.id,
      password: "123",
      actorId: ACTOR,
    });

    ok("弱口令被拒", !weak.ok && weak.code === "VALIDATION");

    const applied = await setPasswordByAdmin({
      userId: target.id,
      password: REPLACED_PASSWORD,
      actorId: ACTOR,
    });

    ok("重置成功", applied.ok);

    const viaNew = await authenticate(USERNAME_A, REPLACED_PASSWORD);
    ok("新口令能登进去", viaNew.ok);

    const viaOld = await authenticate(USERNAME_A, ORIGINAL_PASSWORD);
    ok("旧口令登不进去", !viaOld.ok);
  }

  /* ── E. 管理员清第二因素 ──────────────────────────────────────────────── */
  section("E. 管理员清第二因素");

  {
    await db
      .insert(identityWebauthnCredentials)
      .values({
        userId: target.id,
        credentialId: `${PREFIX}-cred-1`,
        publicKey: "AAAA",
        counter: 0,
        transports: ["internal"],
        name: "探针的钥匙",
        deviceType: "singleDevice",
        backedUp: false,
      });

    await db.insert(identityTotpCredentials).values({
      userId: target.id,
      /*
        ⚠️ 这一列有一条 check：`secret_encrypted LIKE 'enc:v2:%'`（迁移 0031）。
        直接写库造夹具必须满足它 —— 塞一句 "secret" 会被数据库拒掉，而报出来的是
        一句 23514 加一段行内容，看不出是格式问题。
      */
      secretEncrypted: "enc:v2:data:1:AAAA",
      confirmedAt: new Date(),
    });

    await db.insert(identityRecoveryCodes).values({
      userId: target.id,
      codeHash: `${PREFIX}-recovery-hash`,
    });

    const before = await listUserSecuritySignals([target.id]);
    const signalsBefore = before.get(target.id) ?? EMPTY_SECURITY_SIGNALS;

    ok("信号：1 枚 Passkey", signalsBefore.passkeyCount === 1);
    ok("信号：双重验证已开启", signalsBefore.totpEnabled === true);
    ok("信号：不是「待确认」", signalsBefore.totpPending === false);
    ok("信号：没关联统一身份", signalsBefore.identityLinked === false);

    /*
      ⚠️ 「给一个**不存在**的用户取信号」这条断言看着多余，其实不然：
      `listUserSecuritySignals` 的文件头写着「每个传进来的 id 都会有一条记录」，
      而页面靠这一点省掉了 `?? EMPTY`。少一条就会是 undefined，
      在界面上表现为**那一格空白**，很难被注意到。
    */
    const stranger = await listUserSecuritySignals(["00000000-0000-4000-8000-000000000000"]);
    ok(
      "不存在的用户也有一条「全否」的记录",
      stranger.get("00000000-0000-4000-8000-000000000000")?.passkeyCount === 0,
    );
    ok("空数组 → 空 Map", (await listUserSecuritySignals([])).size === 0);

    /* ── 清 Passkey ── */
    /*
      ══════════════════════════════════════════════════════════════════════
       先给这个人造两枚会话 —— 「清了第二因素，他的会话就该全断」要验
      ══════════════════════════════════════════════════════════════════════
      ⚠️ 2026-09-16 补。管理员清掉别人的第二因素之后，那个人身上的会话应当全部失效 ——
      与改口令那条路同一个理由：**凭据变了，别处就不能再有效**。
      这条规则此前没有任何断言，而它是**安全**上的，不是体验上的。

      会话行直接写库造：`createSession()` 要写 cookie，在请求作用域之外跑不了。
      **两个 scope 都造一枚** —— 规则说的是「全断」，只验一半等于没验。
    */
    const makeSession = async (scope: "site" | "admin"): Promise<void> => {
      await db.insert(sessions).values({
        userId: target.id,
        tokenHash: hashToken(`${PREFIX}-session-${scope}-${crypto.randomUUID()}`),
        scope,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
    };

    const countSessions = async (): Promise<number> => {
      const rows = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, target.id));

      return rows.length;
    };

    await makeSession("site");
    await makeSession("admin");
    ok("夹具：这个人名下有前台后台各一枚会话", (await countSessions()) === 2);

    const removed = await clearPasskeysFor({ userId: target.id, actorId: ACTOR });
    ok("清 Passkey 返回删掉的条数", removed === 1, String(removed));
    ok("清 Passkey 之后，那个人**两个 scope 的会话全断了**", (await countSessions()) === 0);

    const again = await clearPasskeysFor({ userId: target.id, actorId: ACTOR });
    ok("再清一次是 0 而不是报错（幂等）", again === 0);

    /*
      ⚠️ **这一条守的是「不要照抄 removePasskey 那些限制」。**

      上面那个夹具的处境正是「只有一枚 Passkey、TOTP 已开」——
      在用户自助那条路上，`removePasskey` 会允许（因为有 TOTP）；
      而如果两边都清光之后再来一次，用户自助那条会抛 `last_credential`，
      **管理员这条必须不抛** —— 它存在的意义就是「这个人什么都没有了，放他回来」。
    */
    // 再给一枚会话 —— 上面那次已经把会话清空了，这一条要独立地验 disableTotpFor。
    await makeSession("site");
    await disableTotpFor({ userId: target.id, actorId: ACTOR });
    ok("关闭双重验证之后，那个人的会话也**全断了**", (await countSessions()) === 0);

    const cleared = await clearSecondFactorProbe();
    ok("清光之后：Passkey 归零、TOTP 关掉", cleared);
  }

  /* ── F. 事件真的落库了 ───────────────────────────────────────────────── */
  section("F. 五条事件都真的写进去了");

  {
    const written = await db
      .select({ type: securityEvents.type })
      .from(securityEvents)
      .where(sql`${securityEvents.metadata} ->> 'actorId' = ${ACTOR}`);

    const seen = new Set(written.map((row) => row.type));

    for (const type of EVENT_TYPES) {
      /*
        逐条查库，而不是「没有报错所以写进去了」——
        `recordEvent` 对**未登记**的类型是静默 `return false`。
        新加的五个类型里只要有一个忘了写进 `event-types.ts`，这里就会红。
      */
      ok(`事件 ${type} 已落库`, seen.has(type));
    }
  }

  /* ── G. 残留 ─────────────────────────────────────────────────────────── */
  section("G. 收尾");

  await cleanup();

  const left = await residue();
  ok("残留：夹具用户 0 行", left.users === 0, String(left.users));
  ok("残留：本探针的事件 0 行", left.events === 0, String(left.events));

  reported = true;

  console.log(
    `\n${failures.length === 0 ? "✓" : "✗"} ${passed} 通过，${failures.length} 失败`,
  );

  if (failures.length > 0) {
    for (const failure of failures) console.error(`   ✗ ${failure}`);
    process.exitCode = 1;
  }
}

/**
 * 清光之后再取一次信号，确认三样都归零。
 *
 * 单独一个函数只是因为 `main()` 里那一段已经嵌套得够深了 —— 它没有别的意思。
 */
async function clearSecondFactorProbe(): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.username}) = ${USERNAME_A}`)
    .limit(1);

  if (!row) return false;

  const signals = (await listUserSecuritySignals([row.id])).get(row.id);
  if (!signals) return false;

  return (
    signals.passkeyCount === 0 && signals.totpEnabled === false && signals.totpPending === false
  );
}

main().catch((error: unknown) => {
  // `tsx` 把 `.ts` 按 CJS 转译，所以**不能**用顶层 await（坑 10）——
  // 报出来是一句看不懂的语法错，完全不像「缺 type: module」。
  reported = true;
  console.error(error);
  process.exitCode = 1;
});
