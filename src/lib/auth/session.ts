import "server-only";

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, gt, lt } from "drizzle-orm";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";

import { db } from "@/lib/db";
import { sessions, users, type SessionScope, type User } from "@/lib/db/schema";
import { ensureBindingDeadline, ensureSelfIdentityLink } from "@/lib/identity/binding";
import {
  finishPasskeyAuthentication,
  startPasskeyAuthentication,
  verifySecondFactor,
  type RelyingParty,
} from "@/lib/identity/mfa";
import { getActiveSecondFactors } from "@/lib/identity/mfa/features";
import { logSystem } from "@/lib/logs/write";
import { secureCookies } from "@/lib/security/cookie-security.server";
import { cancelAccountDeletion } from "@/lib/services/users";

import { statusCanSignIn } from "./user-status";
import { cookieName, hashToken } from "./session-store";
import {
  abandonLoginChallenge,
  claimLoginChallengeAttempt,
  consumeLoginChallenge,
  readLoginChallenge,
  startLoginChallenge,
} from "./login-challenges";

/**
 * 会话管理。
 *
 * 两枚独立的 Cookie，前台与后台各一：
 *   - `space_session`  前台登录
 *   - `space_admin`    后台登录
 *
 * 分开的理由是两者的敏感度不同。用同一枚 Cookie 的话，在前台点「退出」会
 * 连带把自己踢出后台；而共享同一会话又意味着前台任意页面的脚本都能拿到
 * 后台凭证。
 *
 * 数据库只存令牌的 SHA-256 摘要。明文令牌只存在于用户的 Cookie 里，因此
 * 即使数据库被读取，也无法用它冒充任何人登录。
 */

/*
  ⚠️ 两枚 cookie 的名字、令牌的散列形态、以及两个作废函数**都不在这个文件里** ——
  它们在 `./session-store`。分出去的理由写在那个文件的头上（一句话：身份中心里
  要作废会话的地方必须 import 它，而这一半反过来 import 了身份中心，会成环）。

  下面按原路径把它们再导出一次，所以 `@/lib/auth/session` 这个入口对调用方不变。
*/
export {
  revokeSessionsExcept,
  revokeUserSessions,
} from "./session-store";

/**
 * 「**刚刚登录过**」的一次性信号。绑定缓冲期那个弹窗靠它判断该不该弹。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它 —— 光看「有没有过期」分不出「刚登录」和「开着三天了」
 * ══════════════════════════════════════════════════════════════════════════
 * 站主定的时机是「**登录之后**弹出；已登录的人刷新页面不该弹」。
 * 而 `getBindingState()` 对一个刚登录的人和一个三天前登录、页面一直开着的人
 * 给出**同一个答案**（`expired`）—— 因为它答的是「他现在该不该绑」，
 * 不是「他刚做了什么」。
 *
 * ⚠️ 这个区别不是锦上添花。没有它，那个弹窗会在**每一次页面渲染**时冒出来，
 * 包括他自己点进来的每一次导航 —— 而一个天天出现、又什么都不影响的东西，
 * 很快会被当成背景噪音，等到真该看它的那一次也不显眼了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么种在 `createSession()` 里
 * ══════════════════════════════════════════════════════════════════════════
 * 与上面 `ensureBindingDeadline()` 的理由**逐字相同**：它是所有登录路径的唯一
 * 出口（前台登录 / 注册 / 后台登录 / 联邦回调 / 用前台会话提权），种在这里意味着
 * 「新加一条登录路径时不需要记得种它」。另一种做法（登录跳转上带查询参数）要求
 * 每条路径各带一次 —— 而漏掉的那条不会报错，只会不弹。
 *
 * ⚠️ 反过来同样成立：**绕过 `createSession()` 自己签发会话的代码，这个信号不会
 * 被种下**，于是那些人永远不弹。不要绕过它。
 *
 * ── 它是什么、不是什么 ────────────────────────────────────────────────────
 * 值恒为 `"1"`，**不含任何用户信息**。它不是一个凭据，读到了也冒充不了谁 ——
 * 它只是一句「这一轮浏览器最近登录过一次」。所以它可以给客户端读，也不怕被伪造：
 * 伪造它最多让弹窗多弹一次，而该不该拦人**始终由服务端的 `getBindingState()`
 * 说了算**（前端显示从来不是安全边界）。
 *
 * TTL 只有 10 分钟：它要覆盖的是「登录 → 跳转 → 页面挂载」这一小段，
 * 而不是整个会话。留得久反而会误伤 —— 一个人登录后关掉浏览器、二十分钟后
 * 再打开，那时弹一个「请立即绑定」，与「刚登录」已经不是一回事了。
 */
export const FRESH_LOGIN_COOKIE = "space_fresh_login";

const FRESH_LOGIN_TTL_MS = 10 * 60 * 1000;

/**
 * 「**这一次登录顺带撤销了注销申请**」的一次性信号。
 *
 * 管理员 2026-09-18 定的规则：账号注销有 14 天冷静期，期间登录即自动取消注销，
 * 并给用户一条提示。取消那件事在 `createSession()` 里做（与上面两条同一个理由），
 * 这一枚 Cookie 负责的只是「**让用户知道**」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么走 Cookie，而不是把字段塞进登录结果
 * ══════════════════════════════════════════════════════════════════════════
 * 试过另一条路：给 `beginLogin()` 的返回加一个字段，一路带到前台登录表单。
 * 放弃了，因为**登录不止一条路径**：带第二因素的那一支走 `completeMfaLogin()`
 * 回来（形状是 `ActionResult<UserContract>`，没地方放它），而联邦回调那一支
 * 压根不经过 `beginLogin`。要么改三处返回类型并且仍然漏掉联邦，要么想一个
 * 所有路径都能用的载体。
 *
 * 而「登录时发生了一件事、要在页面上说一句」这件事，这个项目**已经解决过一次**：
 * 上面那枚 `space_fresh_login` 就是同一个问题，解法也已经被验证过。照它做，
 * 形状就与既有的那套一致，而不是为同一件事发明第二种机制。
 *
 * ⚠️ 与它一样：值恒为 `"1"`、不含任何用户信息、不是凭据。伪造它最多让人多看
 * 一条提示 —— 而「注销到底撤没撤销」**始终由服务端的 `deletion_requested_at`
 * 说了算**（`cancelAccountDeletion()` 才是真的把它清掉的那个动作，它不读 Cookie）。
 *
 * TTL 同样是 10 分钟，理由也一样：它要覆盖的是「登录 → 跳转 → 页面挂载」这一小段。
 */
export const DELETION_CANCELLED_COOKIE = "space_deletion_cancelled";

const DELETION_CANCELLED_TTL_MS = 10 * 60 * 1000;

/** 会话有效期：前台 30 天，后台 12 小时（更敏感，缩短暴露窗口）。 */
const SITE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000;

function ttl(scope: SessionScope): number {
  return scope === "admin" ? ADMIN_TTL_MS : SITE_TTL_MS;
}

/* -------------------------------------------------------------------------- */
/* 签发与销毁                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 为用户创建会话，并写入 Cookie。
 *
 * 同一 scope 的旧会话会被清除，避免一个人在多个浏览器里累积出无限多的有效
 * 会话 —— 换个说法：同一个账号在同一 scope 下只保留最近一次登录。
 */
/**
 * 登录的入口 —— **别直接调 `createSession()`**，先过这里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是另加一层，而不是把 `createSession()` 改成「有条件地签会话」
 * ══════════════════════════════════════════════════════════════════════════
 * `createSession()` 现在是一句实话：**「给这个人签一个会话」**。
 * 让它有时签、有时不签，等于把一个判据藏进一个名字读不出来的地方 ——
 * 而那个判据（过没过第二因素）**是安全性的全部**。
 *
 * 所以判据留在 `beginLogin` 这个名字里，`createSession()` 一个字不改，
 * 仍然是「签会话」那件事的唯一出口（没开 2FA 时它内部就调它）。
 *
 * ── 只有前台分半会话 ────────────────────────────────────────────────────
 * 站主 2026-09-12 定的原话：**后台现在只验证密码，不额外做 2FA；只有前台
 * 没有双重验证时，拒绝登录。**
 *
 * 所以 `scope === "admin"` 那一支**直接签正式会话**。这不是漏了，是口径 ——
 * 但它是一处**刻意的取舍**，把它写在这里而不是留给下一个人去猜。
 *
 * ── 联邦那一路不走这里 ──────────────────────────────────────────────────
 * `/api/identity/federation/callback` 用的是 `createSession()`。
 * 身份是**主站**给的，而主站那一侧应当已经做过它自己的第二因素 —— 本地再过一次
 * 就是问两遍。**代价是：本地开了 2FA 的人，走主站登录可以绕过它。**
 * 这是站主拍板的取舍（「第二因素属于『谁验明了这个人的身份』，而那是主站的事」），
 * 不是疏漏。
 */
export type LoginStart =
  | { kind: "session" }
  /**
   * 密码过了，但还没进去。`factors` 说清**他能用哪几种**。
   *
   * ⚠️ 这一格是这个类型存在的第二个理由，而它曾经漏掉过，代价是一次登录锁死：
   *
   * 此前这里只回一个 `mfa-required`，界面拿到它就画一个验证码输入框。于是一个
   * **只配了 Passkey、没配双重验证**的人，登录时被要求填一个他永远不会有的码 ——
   * 而 Passkey 那条路在界面上根本没有入口。他怎么试都进不去。
   *
   * 判据是：「这个人此刻能用哪几种第二因素」。它**不等于**「他名下有哪几种凭据」
   * （那是 `getMfaStatus`），也**不等于**「全站开了哪几种」（那是 `getMfaFeatures`）
   * —— 是两者的与，`getActiveSecondFactors` 算的就是这个。
   */
  | { kind: "mfa-required"; factors: { totp: boolean; passkey: boolean } };

export async function beginLogin(
  userId: string,
  scope: SessionScope = "site",
): Promise<LoginStart> {
  if (scope !== "site") {
    await createSession(userId, scope);
    return { kind: "session" };
  }

  /*
    ⚠️ **`getActiveSecondFactors`，不是 `getMfaStatus`。**

    差别在**全站那两个总开关**（后台 → 统一身份中心 → 安全 → 双重验证 / Passkey）：
    「全站关掉了双重验证」这件事必须对登录流程有影响，否则那两页上的开关就是
    没人读的摆设 —— 而这一页会承诺一件它做不到的事。这正是
    `identity-mode.tsx` 里那段「它看起来像一个总开关，实际不是」的教训。

    所以判据是「他此刻**实际生效**的第二因素」，不是「他名下有哪几种凭据」。
  */
  const active = await getActiveSecondFactors(userId);

  // 一枚都没在生效 —— 照旧直接签。这是绝大多数账号走的那条路。
  if (!active.totp && !active.passkey) {
    await createSession(userId, scope);
    return { kind: "session" };
  }

  /*
    开了（至少一枚）—— 发一枚**半会话**，**先不签任何会话**。

    ⚠️ 这里返回之后，调用方**必须**停下：不能顺手给一个「临时的」会话，
    也不能把用户当成已登录。半会话的唯一去处是第二因素那一步。

    📌 `factors` 一并带回去 —— 界面要按它能用的那几种画入口。只回一个
    `mfa-required` 的话，界面只知道「要问第二步」，不知道**问哪一步**。
  */
  await startLoginChallenge(userId, scope);

  return { kind: "mfa-required", factors: active };
}

export type MfaLoginOutcome =
  | { kind: "ok"; user: User }
  /** 码不对，还能再试。 */
  | { kind: "invalid" }
  /** 试完了（或那一枚已被作废）—— 要重新登录。 */
  | { kind: "exhausted" }
  /** 半会话过期了、或者压根没有。 */
  | { kind: "expired" };

/**
 * 走完半会话：验一次码，成了就签正式会话。
 *
 * 「一枚凭据都验不过」那件事在**这里**发生，而不是在 `beginLogin` —— 登录那一刻
 * 我们只知道「他开了 2FA」，不知道他手上还有没有能用的东西。站主定的是**严格**：
 * 验不过就是进不来，`invalid` 一路劝到 `exhausted` 为止。
 * 唯一的退路是冰糖那条宿主机脚本（`pnpm mfa:reset`），**不是**用户可以自助走的路。
 */
export async function completeMfaLogin(
  code: string,
): Promise<MfaLoginOutcome> {
  const challenge = await readLoginChallenge();
  if (!challenge) return { kind: "expired" };

  // ⚠️ 先记尝试再验：计数与判断在同一条 UPDATE 里，并发提交时不会少涨。
  if (!(await claimLoginChallengeAttempt(challenge.id))) {
    await abandonLoginChallenge();
    return { kind: "exhausted" };
  }

  try {
    await verifySecondFactor({ userId: challenge.userId, code });
  } catch {
    // 码不对。**不区分**「TOTP 错」与「恢复码错」—— 用户该做的事一样。
    return { kind: "invalid" };
  }

  // 用掉它，再签。顺序反过来的话，签完崩了会留下一枚还能用的半会话。
  await consumeLoginChallenge(challenge.id);
  /*
    ⚠️ **全项目唯一一处传 `mfaSatisfied: true` 的地方** —— 走到这一行就说明
    刚刚验过一枚 TOTP 或恢复码。别处都不该传（见 `createSession` 那个参数的说明）。
  */
  await createSession(challenge.userId, challenge.scope, { mfaSatisfied: true });

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, challenge.userId))
    .limit(1);

  return user ? { kind: "ok", user } : { kind: "expired" };
}

/**
 * 验不过时的那一下：记一次尝试，到顶就把这枚半会话作废。
 *
 * 两个调用点（密码学上验不过、以及凭据不属于这个人）共用它 —— 那两件事对用户是
 * 同一句话「这一步没成」，而对计数是同一件事「他试了一次」。
 */
async function recordFailedAttempt(halfId: string): Promise<MfaLoginOutcome> {
  if (!(await claimLoginChallengeAttempt(halfId))) {
    await abandonLoginChallenge();
    return { kind: "exhausted" };
  }

  return { kind: "invalid" };
}

/**
 * 第二步的**另一条路**：手上有 Passkey 的人拿它换会话，不必去输验证码。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么必须存在 —— 一次登录锁死
 * ══════════════════════════════════════════════════════════════════════════
 * 在它之前，第二步只有「输验证码」这一条路（`completeMfaLogin`，只认 TOTP 与恢复码）。
 * 而 `beginLogin` 判的是「有 totp **或** passkey 就要第二步」——
 * 于是一个**只配了 Passkey** 的人被要求填一个他永远不会有的码，而 Passkey 那条路
 * 在界面上根本没有入口。他怎么试都进不去（站主 2026-09-19 报的就是这个）。
 *
 * 不是「Passkey 没做」—— 凭据、挑战、端点全都做了。缺的是**把它接到登录上**那一根线，
 * 而 `passkeys/assertion` 那个端点的文件头里早就写着「真正的登录集成会直接调服务层的
 * `finishPasskeyAuthentication()`」。这一对函数就是那个集成。
 *
 * ── 为什么是「发选项」与「提交响应」两步 ────────────────────────────────
 * WebAuthn 的中间那一步（`navigator.credentials.get()`）跑在**浏览器**里，服务端
 * 发不了。所以第一趟把选项发下去，第二趟把响应收上来。
 */
export async function beginPasskeyLogin(input: { rp: RelyingParty }) {
  const half = await readLoginChallenge();
  if (!half) return { kind: "expired" as const };

  /*
    ⚠️ 身份取自**半会话**，不从请求里拿。

    半会话是密码那一步发的，它里面的 `userId` 是「刚验过密码的那个人」。从请求里
    拿一个 userId 等于让调用方决定这次登录是谁 —— 而它本来就可以随便填。
  */
  const started = await startPasskeyAuthentication({
    rp: input.rp,
    userId: half.userId,
  });

  return { kind: "ok" as const, ...started };
}

/**
 * 断言第二步：验响应，成了就把半会话换成正式会话。
 *
 * ⚠️ **两处身份必须对上**，而它们来自两个独立的方向：
 *
 *   半会话的 `userId`   密码那一步验出来的「你是谁」
 *   凭据反查的 `userId`  `credential_id` 查出来的「这枚凭据属于谁」
 *                       （见 `finishPasskeyAuthentication` 的注释：那个值**不是**
 *                       请求里的 `userHandle`，那是客户端自述）
 *
 * 对不上就拒。少了这一句，一个拿着自己 Passkey 的人可以把它当成**别人**那枚
 * 半会话的钥匙 —— 而那条半会话的主人刚在同一个浏览器上输过密码。
 */
export async function completeMfaLoginWithPasskey(input: {
  rp: RelyingParty;
  challenge: string;
  response: AuthenticationResponseJSON;
}): Promise<MfaLoginOutcome> {
  const half = await readLoginChallenge();
  if (!half) return { kind: "expired" };

  let verified: Awaited<ReturnType<typeof finishPasskeyAuthentication>>;

  try {
    verified = await finishPasskeyAuthentication({
      rp: input.rp,
      challenge: input.challenge,
      response: input.response,
    });
  } catch {
    /*
      ⚠️ 这里 catch 得**很宽**是有意的。

      `finishPasskeyAuthentication` 会抛好几种东西：凭据没登记过、挑战过期、
      签名验不过、计数器倒退。它们对**用户**是同一句话「这一步没成」——
      而把数据库里的约束名摊给他看，只会让他以为是自己填错了什么。
      区别记在服务端的日志里（那个函数自己会抛带名字的错误）。
    */
    return recordFailedAttempt(half.id);
  }

  if (verified.userId !== half.userId) return recordFailedAttempt(half.id);

  // 用掉它，再签。顺序反过来的话，签完崩了会留下一枚还能用的半会话。
  await consumeLoginChallenge(half.id);
  // ⚠️ 与 `completeMfaLogin` 同一条：全项目只有这两处传 `mfaSatisfied: true`。
  await createSession(half.userId, half.scope, { mfaSatisfied: true });

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, half.userId))
    .limit(1);

  return user ? { kind: "ok", user } : { kind: "expired" };
}

/** 用户主动放弃第二因素那一步（关掉对话框）。 */
export async function abandonMfaLogin(): Promise<void> {
  await abandonLoginChallenge();
}

/**
 * 作废**全部前台会话**，返回踢掉了几条。后台（`admin` scope）的**一条都不动**。
 *
 * ── 谁在用它，以及为什么 ────────────────────────────────────────────────
 * 开启统一身份中心时（`lib/identity/console/mode.ts`）。理由：现在登录着的
 * 那些会话是**用旧方式签的**（用户名密码，没有经过身份中心），不踢的话他们
 * 在整个会话有效期内看不到任何与身份中心有关的东西 —— 包括那条要求绑定的
 * 提示，而那条提示正是站长开这个功能的**全部目的**。
 *
 * ⚠️ **只踢 `scope = "site"`。** 后台是另一个 scope，踢掉它等于把站长自己
 * 关在门外 —— 而关掉这个开关的地方就在后台。这与 `(site)/layout.tsx` 里
 * 维护模式对管理员的豁免是同一条判断：**一个开关的作用范围不该包含
 * 「关掉它」这个动作本身。**
 *
 * ⚠️ 它**不区分被踢的是谁**（管理员在前台的那条会话照样会掉）。那是对的：
 * 前台会话与后台会话是两个身份，掉的是前台那个。站长重新在后台点一下
 * dashboard 就进来了。
 *
 * ⚠️ 调用它的地方**必须先确认这是一次真的变更**（见 mode.ts 里 `changed`
 * 那个守卫）—— 这个方法被误调一次就是全站被踢一次。
 */
export async function revokeAllSiteSessions(): Promise<number> {
  const removed = await db
    .delete(sessions)
    .where(eq(sessions.scope, "site"))
    .returning({ id: sessions.id });

  return removed.length;
}

export async function createSession(
  userId: string,
  scope: SessionScope = "site",
  options: {
    /**
     * 这一次登录**真的验过第二因素**了吗。
     *
     * ⚠️ 缺省是 `false`（写 NULL），而那是刻意的**保守**方向：
     * 一条会话被误标成「验过」会让提权少一道闸；被误标成「没验过」只会让人
     * 多登一次。**只有 `completeMfaLogin()` 会传 `true`** —— 那是全项目唯一
     * 一处「刚刚验过一枚第二因素」的地方。
     *
     * 见 `sessions.mfaSatisfiedAt` 那一列上面的长注释。
     */
    mfaSatisfied?: boolean;
  } = {},
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ttl(scope));

  // 顺手清掉该用户在这个 scope 下的旧会话。
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.scope, scope)));

  await db.insert(sessions).values({
    userId,
    tokenHash: hashToken(token),
    scope,
    expiresAt,
    mfaSatisfiedAt: options.mfaSatisfied ? new Date() : null,
  });

  await db
    .update(users)
    .set({ lastLoginAt: new Date() })
    .where(eq(users.id, userId));

  /*
    ⚠️ **绑定缓冲期的倒计时只在这里起算。**

    站主定的规则是「开启后用户从未重新登录则不计时」—— 所以触发点是**登录**，
    而不是开启开关那一刻，也不是「他访问了某个页面」。这个函数恰好是所有登录
    路径的唯一出口（前台登录、注册、后台登录、联邦回调、用前台会话提权），
    放在这里意味着新加一条登录路径时**不需要记得**来调它。

    反过来说：如果哪天有人绕过 `createSession` 自己签发会话，这条规则会静默
    失效（那些人永远不进入倒计时，也就永远不会被锁）—— 而症状是「某些账号
    不受约束」，几乎不可能被注意到。所以**不要绕过它**。

    ⚠️ 它只在从站模式下做事，而且幂等（第二次登录不改动已有截止时间），
    所以正常登录几乎不增加开销 —— 一次 `getFederation()` 查询而已。
  */
  await ensureBindingDeadline(userId);

  /*
 主站模式下：把该用户自动绑到本站自身。

 与上一条同一个触发点、同一个理由 —— 登录是该函数管的唯一出口。主站模式的
    绑定对象就是本站，而已经验过身份的人不需要再绕一趟自调用 OAuth 来证明同一件事
    （完整理由见 `ensureSelfIdentityLink()` 的注释）。

 其失败了也不能拦登录。 与下面撤销注销该段同一条判断：写不进绑定行
    只是「绑定状态没更新」，而登录进不来是用户看得见的故障。所以异常一律吞掉，
 只记一条系统日志 —— 日志写失败也不抛（`logSystem` 自身兜住了）。
  */
  try {
    await ensureSelfIdentityLink(userId);
  } catch (error) {
    await logSystem({
      level: "warning",
      event: "auth.selfIdentityLinkFailed",
      message: "登录时自动建立本站身份绑定失败，登录未受影响。",
      detail: { userId, error: error instanceof Error ? error.name : "unknown" },
    });
  }

  /*
    注销冷静期的撤销也在这里，与上面那条同一个理由 —— 这个函数是所有登录路径的
    唯一出口（前台登录、注册、后台登录、联邦回调、用前台会话提权），放这儿意味着
    新加一条登录路径时**不需要记得**来调它。

    ⚠️ **它失败了也不能拦登录。** 这两件事的重要性不对等：一次登录进不来是用户
    看得见的故障，而一次没撤销成功只是冷静期继续走（他下次登录还会再试一次）。
    所以失败与异常一律按「没撤销」处理，不往外抛。
  */
  let deletionCancelled = false;
  try {
    const cancelled = await cancelAccountDeletion(userId);
    deletionCancelled = cancelled.ok ? cancelled.data.cancelled : false;
  } catch {
    deletionCancelled = false;
  }

  const store = await cookies();
  // 只判一次：下面两枚 cookie 同属这一次请求，协议当然相同。
  const secure = await secureCookies();

  /*
    ⚠️ 这一枚是「后台登不进去」的直接原因，判据必须看**这一次请求的协议**。

    它原来写的是 `process.env.NODE_ENV === "production"`，于是正式测试栈
    （正式构建 + 明文 http）发出的是一枚 `Secure` 的会话 Cookie。Safari 会
    直接丢掉明文连接上带 `Secure` 的 cookie —— 密码正确、服务端也确实建了会话，
    但浏览器压根没存下这枚令牌，刷新一次就回到登录页。Chrome 与 Firefox 把
    localhost 当可信源，所以这条 Bug 只在 Safari 露头。完整判据见
    `lib/security/cookie-security.ts`。
  */
  store.set(cookieName(scope), token, {
    // 浏览器脚本拿不到，XSS 也就偷不走令牌。
    httpOnly: true,
    // 只在这条请求真是 https 时带 —— 见上面那段。
    secure,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });

  /*
    ★ 「刚刚登录过」的信号 —— 见上面那一大段的完整理由。

    ⚠️ 后台那次登录（`scope === "admin"`）**也种**。绑定要求覆盖整个站，
    包括后台：只在前台种的话，一个到期未绑定的用户**从后台正常进出**，
    而前台拦着 —— 那比完全不拦更让人费解。

    httpOnly 是**故意的**，与那枚会话令牌同款：这个值不需要被脚本读到，
    让脚本读不到就少一个能伪造的地方。需要它的组件是服务端组件。
  */
  store.set(FRESH_LOGIN_COOKIE, "1", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    expires: new Date(Date.now() + FRESH_LOGIN_TTL_MS),
  });

  /*
    ★ 「这一次登录撤销了注销申请」的信号 —— 见 `DELETION_CANCELLED_COOKIE` 那段。

    ⚠️ **只在真的撤销了的时候种。** 绝大多数登录都没什么可撤销的，种下去只会让
    下一个页面白读一次 Cookie。
  */
  if (deletionCancelled) {
    store.set(DELETION_CANCELLED_COOKIE, "1", {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      expires: new Date(Date.now() + DELETION_CANCELLED_TTL_MS),
    });
  }
}

/**
 * 这一轮浏览器最近登录过吗（**只读**，不销）。
 *
 * 给服务端组件用 —— 它要决定「弹不弹」。⚠️ 读完**不要**顺手在这里销：
 * 服务端组件不允许写 Cookie，调用点会炸。
 */
export async function hasFreshLogin(): Promise<boolean> {
  const store = await cookies();
  return store.get(FRESH_LOGIN_COOKIE)?.value === "1";
}

/**
 * 销掉那个信号 —— **必须在 Server Action 或 Route Handler 里调**。
 *
 * ⚠️ 它写 Cookie 这件事决定了它的调用位置：Next.js 不允许服务端组件改 Cookie，
 * 在组件里调会直接抛。所以「弹过了 → 销掉」这一步要走一次 Server Action
 * （客户端组件挂载时调，那是本弹窗的自然形状）。
 *
 * ⚠️ 它**返回有没有销到**，而不是返回 `void`。理由与 `ensureBindingDeadline`
 * 那边同族：调用方多半想知道「这次是我销的，还是别人先销了」——两个标签页
 * 同时挂载时，只有一个是第一个。返回 `void` 的话，调用点要么自己再查一次，
 * 要么当成「总是销掉了」而把一个竞态写成注释。
 */
export async function consumeFreshLogin(): Promise<boolean> {
  const store = await cookies();
  const present = store.get(FRESH_LOGIN_COOKIE)?.value === "1";

  if (present) store.delete(FRESH_LOGIN_COOKIE);

  return present;
}

/**
 * 「这次登录撤销了注销」那枚信号**只读不销**。
 *
 * 给服务端组件用 —— 它要决定「说不说这句话」。⚠️ 读完**不要**顺手在这里销：
 * 服务端组件不允许写 Cookie，调用点会炸。销那一下与 `consumeFreshLogin()` 同款，
 * 走一次 Server Action。
 */
export async function hasDeletionCancellation(): Promise<boolean> {
  const store = await cookies();
  return store.get(DELETION_CANCELLED_COOKIE)?.value === "1";
}

/**
 * 销掉它 —— **只应当由「已经把这句话说出来了」的那一处调用**。
 *
 * 返回有没有销到，`void` 不够用：两个标签页同时挂载时只有一个抢到第一次，
 * 而调用点需要知道这一点（照 `consumeFreshLogin()` 那条同样的理由）。
 */
export async function consumeDeletionCancellation(): Promise<boolean> {
  const store = await cookies();
  const present = store.get(DELETION_CANCELLED_COOKIE)?.value === "1";

  if (present) store.delete(DELETION_CANCELLED_COOKIE);

  return present;
}

/** 销毁当前会话并清除 Cookie。 */
export async function destroySession(
  scope: SessionScope = "site",
): Promise<void> {
  const store = await cookies();
  const token = store.get(cookieName(scope))?.value;

  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }

  store.delete(cookieName(scope));
}

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 当前会话对应的用户，未登录返回 null。
 *
 * 每次调用都查库（并顺带做一次过期判断），不做进程内缓存 —— 缓存会让「封禁
 * 用户」或「退出登录」在缓存过期前失效，那是一个安全问题，不是性能优化。
 */
export async function getCurrentSession(scope: SessionScope) {
  const store = await cookies();
  const token = store.get(cookieName(scope))?.value;
  if (!token) return null;

  const [row] = await db
    .select({ user: users, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        eq(sessions.scope, scope),
        // 过期的会话等同于不存在，不需要等到清理任务跑过。
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);

  if (!row) return null;

  /*
 「被锁定的账号立刻失效」，即使其手里还握着一枚未过期的令牌。

    判据走 `statusCanSignIn()`，不是 `status === "active"`：`pending`（待邮箱
    激活）也必须能读到用户 —— 否则注册完刚建出来的会话当场失效，用户会被踢回
 登录页，而看「去验证邮箱」该页正好需要登录状态。真正拦住 pending 用户的
    是前台布局里的邮箱验证门（见 `lib/auth/email-gate.ts`）。

    suspended / banned / deleted 一律当作未登录。
  */
  if (!statusCanSignIn(row.user.status)) return null;

  return row;
}

export async function getCurrentUser(
  scope: SessionScope = "site",
): Promise<User | null> {
  return (await getCurrentSession(scope))?.user ?? null;
}

/** 只取 id，供只需要判断"是否登录"的场景使用。 */
export async function getCurrentUserId(
  scope: SessionScope = "site",
): Promise<string | null> {
  const user = await getCurrentUser(scope);
  return user?.id ?? null;
}

/**
 * 当前这条会话**当初验过第二因素没有**。没登录返回 `null`。
 *
 * ⚠️ 它与 `getCurrentUser()` 是**两个问题**，别互相替代：
 *   · `getCurrentUser()` —— 这个请求是谁发的？（mfa_satisfied_at 完全不影响它）
 *   · 本函数 —— 他当初是把整条登录流程走完的，还是只走到了密码那一步？
 *
 * 📌 唯一的读者是提权那一步（`signInWithSiteSession()`）。**别拿它去做普通的
 * 访问控制** —— 那会让 `sessions` 里冒出一类「不算数的会话」，而每一处读会话的
 * 地方都得跟着判，漏一处不报错。这正是当初没给 `sessions` 加 `mfa_pending`
 * 那种列的理由（见 `loginChallenges` 上面那段）。
 */
export async function getCurrentSessionMfaSatisfied(
  scope: SessionScope = "site",
): Promise<boolean | null> {
  const store = await cookies();
  const token = store.get(cookieName(scope))?.value;
  if (!token) return null;

  const [row] = await db
    .select({ mfaSatisfiedAt: sessions.mfaSatisfiedAt })
    .from(sessions)
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        eq(sessions.scope, scope),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);

  if (!row) return null;

  return row.mfaSatisfiedAt !== null;
}


/**
 * 提权时该不该把这个人挡回去、让他重新登录。
 *
 * ⚠️ **抽成纯函数是为了让它可测。** 调用它的那一处（`signInWithSiteSession()`）
 * 要读 cookie、要写会话，在探针里跑不起来（`cookies()` 在请求作用域之外会抛）——
 * 而这条判据恰恰是整条链路里最该被钉住的一句：**判错的方向是「放行」**。
 *
 * 判据只有两个条件同时成立才拦：
 *
 *   1. 他**此刻**身上有第二因素（TOTP 或至少一枚 Passkey）；
 *   2. 这条会话**当初没验过**（`mfa_satisfied_at` 为空）。
 *
 * ── 为什么条件 1 必须有 ──────────────────────────────────────────────────
 * 少了它，一个从没开过 2FA 的人也会被拦 —— 而他没有任何东西可验，
 * 只会看到一个「请重新登录」的对话框，登完还是同一条路。**那不是更安全，是坏的。**
 *
 * ── 为什么 `!== true` 而不是 `=== false` ────────────────────────────────
 * `null` 的语义是「没登录」，也应当拦 —— 一个没有会话的人本来就走不到提权那一步，
 * 但万一走到了，答案必须是「拦」。
 */
export function requiresReverificationForElevation(input: {
  hasSecondFactor: boolean;
  sessionMfaSatisfied: boolean | null;
}): boolean {
  return input.hasSecondFactor && input.sessionMfaSatisfied !== true;
}

/* -------------------------------------------------------------------------- */
/* 清理                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 删除所有已过期的会话。
 *
 * 过期会话虽然校验时已被拒绝，但会一直占着行。
 *
 * ⚠️ 2026-09-18 起它由 `lib/scheduler.ts` 周期调用。此前这个项目**没有**调度器，
 * 于是这一句写的是「这里不接调度器」—— 那是当时的事实，现在作废了。
 * 同一个调度器还接走了令牌、限流窗口、友链检测与到期注销那几件。
 */
export async function pruneExpiredSessions(): Promise<number> {
  const deleted = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, new Date()))
    .returning({ id: sessions.id });

  return deleted.length;
}
