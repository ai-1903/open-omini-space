import "server-only";

import { eq } from "drizzle-orm";

import { revokeUserSessions } from "@/lib/auth/session-store";
import { db } from "@/lib/db";
import {
  identityRecoveryCodes,
  identityTotpCredentials,
  identityWebauthnCredentials,
} from "@/lib/db/schema";
import { logOperation } from "@/lib/logs/write";
import { recordEvent } from "@/lib/services/security-events";

/**
 * 第二因素的**管理员路径**：清掉**别人**的凭据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `credentials.ts` 那套的根本差别，只有一条：**不要现场证明**
 * ══════════════════════════════════════════════════════════════════════════
 * `disableTotp()` 要求一个验证码，`removePasskey()` 拒绝删掉最后一道第二因素 ——
 * 两条都对，因为那套的调用者是**用户自己**，「你要先证明你是你」正是它们守的东西。
 *
 * 管理员的处境相反，而且是**两方面都相反**：
 *
 *   - 他**没有**对方的验证器，拿不出码来；
 *   - 他要清的**恰恰常常就是**「最后一道」—— 那个人手机丢了、Passkey 在旧机器上，
 *     而这是唯一能把他放回站里的路。
 *
 * 站主 2026-09-12 把这件事定成**死循环的出口**。冰糖原话：
 *
 * > 「要进后台才能重置 2FA、而进后台要先过 2FA」是个死循环。
 *
 * 所以它必须有，而且**不能**再要一次现场证明 —— 要了就等于把那把退路又锁上。
 *
 * ── ⚠️ 这一层不做鉴权，**每一个调用点都必须做** ──────────────────────────
 * 服务层不做鉴权是这个项目一贯的分法（`lib/auth/guard.ts` 顶部那张表列了三档授权，
 * 没有一档在这一层）。这两个函数的调用点只有两类：
 *
 *   1. 后台的 Server Action —— 那里必须先过 `requireEditor("admin")`；
 *   2. 宿主机脚本（`pnpm mfa:reset <用户名>`）—— 那本来就要求主机访问权。
 *
 * 新增调用点时请回到这里读一遍这段话。一个「反正登录过了」的顺手调用，
 * 让任何一个已登录用户凭空获得清掉别人第二因素的能力。
 *
 * ── 为什么与 `mfa:reset` 共用一个实现 ────────────────────────────────────
 * 冰糖排的宿主机脚本要做的是**同一件事**。两份实现迟早会分叉，而分叉的形状会
 * 特别难发现：脚本清得掉的，后台清不掉（或者反过来），而两边都「看起来在跑」。
 */

/**
 * 清掉某人**全部** Passkey，返回删掉几条。
 *
 * ⚠️ 这里**刻意不做** `removePasskey()` 那条「最后一道第二因素不能删」的判断。
 * 对用户自己那是对的，对管理员是**相反的** —— 那条判断保护的正是管理员此刻
 * 要打破的局面（用户开不了机、管理员替他降级一次）。
 *
 * 删 0 条**不是错误**：那个人本来就没有 Passkey。调用方按返回的条数决定说什么，
 * 别把「没有可删的」报成失败 —— 用户看到的是「操作没成功」，而他想要的
 * 结果（他名下没有 Passkey）其实是成立的。
 */
export async function clearPasskeysFor(input: {
  /** 被清的人。 */
  userId: string;
  /** 做这件事的人。只进审计，不参与判断 —— 权限是调用方的事。 */
  actorId: string;
}): Promise<number> {
  const removed = await db
    .delete(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.userId, input.userId))
    .returning({ id: identityWebauthnCredentials.id });

  await recordEvent({
    type: "identity.passkeysClearedByAdmin",
    userId: input.userId,
    metadata: { actorId: input.actorId, removed: removed.length },
  });

  await logOperation(input.actorId, {
    level: "success",
    event: "identity.passkeysClearedByAdmin",
    message: "清除了用户的 Passkey。",
    detail: { targetUserId: input.userId, removed: removed.length },
  });

  /*
    ⚠️ 第二因素被清掉之后，**那个人身上的会话要全断**（2026-09-16 补）。

    ── 为什么 ────────────────────────────────────────────────────────────
    与 `credentials.ts` 里用户自己开关双重验证时那条**是同一条理由**：
    那批会话是在「这个人还开着第二因素」的前提下建立起来的。管理员把凭据清掉之后
    继续让它们有效，等于让一批按更高门槛发出去的会话以更低门槛继续用 ——
    而那个人（手机丢了、找管理员救急的那位）根本不知道自己的登录状态变了。

    ── 为什么放在服务层，而不是像改口令那条放在 action 里 ────────────────
    `actions/users.ts` 的 `resetPasswordAction()` 把踢人写在 action 里，注释说
    那是为了避开循环依赖 —— **而那个环已经不成立了**：会话的作废函数这轮抽到了
    `lib/auth/session-store.ts`，它只依赖数据库与 cookie，不依赖 `lib/identity`。

    ⚠️ 更要紧的是**覆盖面**：这一对函数有两个入口 —— 后台的 Server Action，
    与宿主机脚本 `pnpm mfa:reset`。写在 action 里，脚本那条路就漏了；
    而「脚本清得掉、后台清得掉，登出却只有一个入口会做」正是这个文件头那段
    「两份实现迟早会分叉」说的那种分叉。

    ── 顺序 ──────────────────────────────────────────────────────────────
    放在 `recordEvent()` **之后**，与改口令那条同一个理由：先有「他为什么被登出」
    的记录，再动手。反过来的话，中断一次就留下「会话没了、没人知道为什么」。

    ⚠️ `revokeUserSessions()`（全撤），不是「保留当前浏览器」——
    这里是**管理员替别人**做，操作者不是被清凭据的那个人，没有「当前浏览器」可言。
    它也是请求无关的纯数据库操作，所以宿主机脚本那条路照样走得通。
  */
  await revokeUserSessions(input.userId);

  return removed.length;
}

/**
 * 关掉某人的双重验证（TOTP）并清掉他的恢复码。
 *
 * ── 为什么恢复码必须一起清 ──────────────────────────────────────────────
 * 与 `credentials.ts` 的 `disableTotp()` 同一条理由，一字不改地适用：
 * 恢复码是**能直接过第二因素**的东西。「关掉了 TOTP 但留着一批恢复码」等于
 * 第二因素还在，只是换了一种形式 —— 而用户以为自己已经关掉了。
 *
 * 两张表因此在一个事务里 —— 只删掉一张的中间态正是上面那个状态。
 *
 * ── 返回什么 ────────────────────────────────────────────────────────────
 * `totp` 表示这个人**原本有没有**已确认的双重验证（用来决定界面说什么）。
 * 一个只生成过密钥、没验过码的「待确认」记录同样会被删掉，但它不算「关掉了
 * 双重验证」—— 那个人从来没有真正开过。
 */
export async function disableTotpFor(input: {
  userId: string;
  actorId: string;
}): Promise<{ totp: boolean; recoveryCodes: number }> {
  const result = await db.transaction(async (tx) => {
    const [totpRows, codeRows] = [
      await tx
        .delete(identityTotpCredentials)
        .where(eq(identityTotpCredentials.userId, input.userId))
        .returning({ confirmedAt: identityTotpCredentials.confirmedAt }),
      await tx
        .delete(identityRecoveryCodes)
        .where(eq(identityRecoveryCodes.userId, input.userId))
        .returning({ id: identityRecoveryCodes.id }),
    ];

    return {
      // 删掉的行里有没有**已确认**的那一条。
      totp: totpRows.some((row) => row.confirmedAt !== null),
      recoveryCodes: codeRows.length,
    };
  });

  // 事件记在事务**外面**：`recordEvent` 自己内部有一个事务，套不进当前这个。
  await recordEvent({
    type: "identity.secondFactorClearedByAdmin",
    userId: input.userId,
    metadata: {
      actorId: input.actorId,
      totp: result.totp,
      recoveryCodes: result.recoveryCodes,
    },
  });

  await logOperation(input.actorId, {
    level: "success",
    event: "identity.secondFactorClearedByAdmin",
    message: "清除了用户的第二因素。",
    detail: {
      targetUserId: input.userId,
      totp: result.totp,
      recoveryCodes: result.recoveryCodes,
    },
  });

  // 断掉那个人的会话 —— 理由与顺序写在 `clearPasskeysFor()` 里，两处同一条。
  await revokeUserSessions(input.userId);

  return result;
}

/**
 * 把某人的第二因素**整个**清掉：Passkey + TOTP + 恢复码。
 *
 * 两个入口用它同一份实现：
 *
 *   - 宿主机脚本 `pnpm mfa:reset <用户名>`（冰糖排的）—— 丢了全部凭据的退路；
 *   - 后台用户管理里那两个独立的动作**不**用它，它们是分开的两件事
 *     （站主要的是「清除 Passkey」与「清除双重验证」两个菜单项，
 *     一次只做一件，做了哪件界面上说清哪件）。
 *
 * 所以它存在，但只有一个调用方 —— 这是有意的：脚本要的是「一次清干净」，
 * 后台要的是「清哪一样说哪一样」。两者的**产品语义**不同，共用一个实现，
 * 不共用同一个入口。
 */
export async function clearSecondFactorFor(input: {
  userId: string;
  actorId: string;
}): Promise<{ removedPasskeys: number; totpDisabled: boolean; recoveryCodesRemoved: number }> {
  // 先清 Passkey，再关 TOTP。顺序不影响结果，但失败时的中间态要好读：
  // 「Passkey 清了、TOTP 没清」比反过来更容易解释（用户至少还能用验证器登）。
  /*
    ⚠️ 这两步各自都会断一次那个人的会话（见 `clearPasskeysFor()` 里那段），
    所以这里会断两次。第二次是**空操作** —— 第一次之后已经没有会话可删了，
    而 `revokeUserSessions()` 删 0 行不是错误。

    不为了省这一次查询加一个「跳过踢人」的开关：那会多一个必须记得传的参数，
    而忘记传的后果是「某条路上那个人没被登出」—— 不报错，只在安全上少一道。
  */
  const removedPasskeys = await clearPasskeysFor(input);
  const { totp, recoveryCodes } = await disableTotpFor(input);

  return {
    removedPasskeys,
    totpDisabled: totp,
    recoveryCodesRemoved: recoveryCodes,
  };
}
