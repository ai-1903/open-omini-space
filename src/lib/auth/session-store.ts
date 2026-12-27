import "server-only";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, notInArray } from "drizzle-orm";

import { ADMIN_COOKIE, SITE_COOKIE } from "@/lib/auth/cookie-names";
import { db } from "@/lib/db";
import { sessions, type SessionScope } from "@/lib/db/schema";

/**
 * 会话的存储形态与作废。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么从 `session.ts` 里分出来
 * ══════════════════════════════════════════════════════════════════════════
 * 这一层是**叶子**：它只依赖数据库与 cookie，不依赖 `lib/identity/**`。
 * 而 `session.ts` 反过来要依赖身份中心（`verifySecondFactor`、
 * `ensureBindingDeadline`、`getActiveSecondFactors`）。
 *
 * 把这个方向定下来，是因为身份中心里**需要作废会话的地方**必须能 import 它：
 * 第二因素开与关之后要撤销别处的会话（见下面的 `revokeOtherSessions`）。
 * 那些调用点住在 `lib/identity/mfa/` 里，而 `session.ts` 又 import 了
 * `lib/identity/mfa` —— 直接 import `session.ts` 会成环：
 *
 *     mfa/credentials.ts -> auth/session.ts -> identity/mfa/index.ts -> mfa/credentials.ts
 *
 * ⚠️ **环本身在 ESM 下通常跑得起来**，所以它不是「会立刻报错」的那类问题 ——
 * 它会在某个后来者在模块顶层写下一句跨模块求值时才现形，而那时的症状与
 * 「这两处代码」看起来毫无关系。既然判据是「别留这种坑」，就不留。
 *
 * 📌 身份中心 import 会话层**有先例**：`lib/identity/console/mode.ts` 用
 * `revokeAllSiteSessions()`（它只依赖 `session.ts` 的另一半，不成环）。
 * 这一层分出来之后，那一条也走的是同一条方向 —— identity -> auth，单向。
 *
 * ── 什么留在了 `session.ts` ──────────────────────────────────────────────
 * 会话的**生命周期**：签发、读取、销毁、绑定缓冲期的倒计时。那边仍然把
 * 这两个作废函数按原路径再导出一次，所以 `@/lib/auth/session` 这个入口不变。
 */

/*
  ⚠️ 名字与取值在 `./cookie-names`，这里只是转出来给既有的引用方。

  挪出去的理由是 `proxy.ts` 要用它 —— 而这一层连着 `db`，不能整个被中间件拉进去。
  见那个文件。
*/
export { ADMIN_COOKIE, SITE_COOKIE };

export function cookieName(scope: SessionScope): string {
  return scope === "admin" ? ADMIN_COOKIE : SITE_COOKIE;
}

/**
 * 令牌的存储形式。
 *
 * SHA-256 而不是 scrypt：令牌是 32 字节的高熵随机值，不存在被字典攻击的
 * 风险，因此不需要慢哈希 —— 而每个请求都要校验一次，用慢哈希会拖垮性能。
 * 慢哈希是为低熵的口令准备的，两者用途不同。
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * 作废某个人的**全部**会话（两个 scope 都作废），返回踢掉了几条。
 *
 * ── 它与 `revokeAllSiteSessions()` 是两个方向 ────────────────────────────
 * 那一个是「**所有人**的前台会话」，用来在全站开关切换后让所有人重新登录；
 * 这一个只管**一个人**，用在「这个人的凭据刚刚变了」之后。
 *
 * ⚠️ **两个 scope 都要踢**，与那一个刻意只踢 `site` 的做法相反 —— 理由不同：
 * 那一个怕把站长自己关在门外（关掉开关的地方就在后台），而这里是
 * **同一个人的凭据变了**，他前后台一起失效才对。
 *
 * 📌 调用它的地方应当有**用户凭据真的变了**这件事作前提：改口令、开/关第二因素。
 * 误调一次就是把那个人踢下线（可恢复，但要重登）。
 *
 * ⚠️ **正在操作的那个浏览器也会一起掉线。** 由用户自己触发的动作（开/关第二因素）
 * 请用下面那个 `revokeOtherSessions()` —— 把人从他自己正在用的界面上踢出去，
 * 不是在保护他。
 */
export async function revokeUserSessions(userId: string): Promise<number> {
  const removed = await db
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ id: sessions.id });

  return removed.length;
}

/**
 * 作废某个人的会话，**但留住名单里那几枚**，返回踢掉了几条。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  用在「用户自己刚改了自己的凭据」之后
 * ══════════════════════════════════════════════════════════════════════════
 * 开启或关闭第二因素的人**正在某个浏览器上操作**。撤销全部会话等于把他自己
 * 踢出去，而他刚做完一件很正常的事 —— 那不是更安全，是坏的。
 *
 * 而「别处还登录着」这件事确实该断：账号开启双重验证时，用户通常以为其他设备
 * 上的登录已经一并作废了。断掉它们符合这个预期，也是这个函数存在的全部理由。
 *
 * ── ⚠️ 「哪些该留」是调用方给的，这个函数**不读请求** ────────────────────
 * 它此前叫 `revokeOtherSessions()` 并且自己调 `cookies()` —— 那让一个**账号级**
 * 的操作绑死在 HTTP 传输上：没有请求的调用方（脚本、cron、服务层探针）一调就抛
 * `cookies was called outside a request scope`。实测就是
 * `probe-identity-mfa-db` 崩在 `confirmTotpEnrollment()` 上。
 *
 * 现在拆成两半，各归其位：
 *
 *   · **这里**：只认 `keepTokenHashes`，纯数据库操作，任何上下文都能调；
 *   · `currentSessionTokenHashes()`：读这一次请求的两枚 cookie，**只有边缘**
 *     （Server Action / route handler）该用它。
 *
 * 「别处的会话要断」这条规则仍然住在服务层（`mfa/credentials.ts` 是唯一出口，
 * 它**必填**这个参数）—— 变的只是「哪些算别处」由知道请求的那一层回答。
 *
 * ── 名单为空就是「全撤」 ────────────────────────────────────────────────
 * 退化的方向是**更严**的：认不出该留谁时撤光，而不是因为认不出就谁都不撤 ——
 * 后者会静默地把这道防线变成空操作。
 */
export async function revokeSessionsExcept(
  userId: string,
  keepTokenHashes: readonly string[],
): Promise<number> {
  const removed = await db
    .delete(sessions)
    .where(
      keepTokenHashes.length > 0
        ? and(
            eq(sessions.userId, userId),
            notInArray(sessions.tokenHash, [...keepTokenHashes]),
          )
        : eq(sessions.userId, userId),
    )
    .returning({ id: sessions.id });

  return removed.length;
}

/**
 * 这一次请求身上那两枚会话 cookie 的**散列**（不是原文）。
 *
 * ⚠️ **只有边缘该调它。** 它是这一层里唯一与「当前请求」有关的函数，
 * 而请求相关的东西一旦往服务层里走，就会把服务绑死在 HTTP 上（见上面那段）。
 *
 * 返回**散列**而不是令牌原文：调用方要的只是「把这几条标出来别删」，
 * 而原文是凭据 —— 它没有必要为了这件事再往上游多走一层。
 *
 * ⚠️ **两枚都取**（`space_session` 与 `space_admin`）：用户可能前后台都登录着，
 * 而且**他正在操作的可能是后台的设置页**。只取一枚的话，另一枚会在下一次导航时
 * 把他弹回登录页，看起来像「设置页会把人踢出去」这种随机的毛病。
 */
export async function currentSessionTokenHashes(): Promise<string[]> {
  const store = await cookies();

  return [SITE_COOKIE, ADMIN_COOKIE]
    .map((name) => store.get(name)?.value)
    .filter((token): token is string => Boolean(token))
    .map(hashToken);
}
