import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { comments } from "@/lib/db/schema";

import {
  deleteUserRow,
  dueDeletionRowExists,
  listDueDeletions,
} from "./users";

/**
 * 注销的**执行**那一半。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  申请与执行分开
 * ══════════════════════════════════════════════════════════════════════════
 * `services/users.ts` 管「那一列现在是什么」（申请、撤销、读到没到期）。这个文件管
 * 「到期之后真的把人删掉」。分开的理由是后者的代价与前者差着一个量级：它在一个
 * 事务里动两张表，而且要按顺序做 —— 顺序错了会留下改不回来的半成品。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它照友链那套「惰性」写 —— 而调度器随后就来了
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `lib/linker/schedule.ts` 同一个处境、同一套办法：不另存「上次跑于」，判据直接问
 * 数据本身（有没有申请时刻早于到期线的行）。于是谁来问是一个单独的选择：
 *
 *   · `lib/scheduler.ts` —— 每五分钟问一次。这一条与这个文件同一天加的：它的第一版
 *     只借后台页面触发，写完当天就接上了调度器。
 *   · 后台的用户管理页打开时问一次（`runDueAccountDeletions()`）。留着当**兜底**，
 *     与友链那处同一个理由。
 *
 * 粒度因此是「五分钟」而不是「第 14 天的整点」。差别可以忽略：多留五分钟与按时
 * 删掉，在事实上没有区别 —— 他的会话在冷静期里照常、评论照常。
 */

/**
 * 注销之后，他留下的评论显示成什么。
 *
 * ⚠️ 为什么不是把 `comments.user_id` 置空就算完 —— 那个列**本来就允许为空**
 * （匿名评论一直是 NULL），所以置空之后分不出「匿名访客」与「原用户已注销」。
 * 能区分的只有 `author_name` 这一列，它是写入时的昵称快照，也是前台真正显示的那个值。
 */
export const DELETED_ACCOUNT_LABEL = "账号已注销";

/**
 * 真删一个账号。**自己带判据** —— 只有处于冷静期、且已经到期的账号会被删掉。
 *
 * 因此它不能拿来「管理员手动删一个人」，那是另一件事（要另开一个函数、另想一遍
 * 管理员删人时评论该挂给谁）。这里多一条条件不是为了防调用方，是因为**这一个函数
 * 就是那条判据的落点**：删账号是不可逆的，判据不该散在调用点上。
 *
 * 返回值表示这次调用是否真的删掉了什么。
 *
 * ── 顺序为什么是「先改评论、后删人」────────────────────────────────────────
 * 反过来做不到：删掉 `users` 行之后，外键会把 `comments.user_id` 置为 NULL，
 * 那时**再没有任何办法找出这个人发过哪些评论**。两条语句在同一个事务里，所以
 * 后一步失败会把前一步的改名一并回滚，不会留下「评论已改名但账号还在」的半成品。
 *
 * 至于其余的引用，交给外键自带的规则，一张表都不用手工碰：
 *
 *   连带删除   会话、登录挑战、身份中心那批（绑定、授权码、令牌、同意、TOTP、
 *              恢复码、Passkey 凭据与挑战）
 *   置空保留   评论（上面单独处理了作者名）、媒体（`uploaded_by`）、行为日志
 *              （`security_events` —— 审计记录**不该**因为人没了就消失）、
 *              身份应用（`created_by`）
 *
 * ⚠️ **媒体只清引用、不删文件**：那些图可能正被某条评论引用着，删掉它们会让
 * 留下来的评论出现破图 —— 而那种破损没有任何地方会报错。
 */
export async function deleteAccountNow(
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  /*
    ⚠️ **事务里的用户表访问全在 `./users` 里**，这里只做编排。

    判据是 `check:identity`：`users` 的直接查询只许出现在 `services/users.ts` 与
    `lib/auth/` 下。这个文件此前自己写了那两处（`select` 与 `delete`），被门槛打回 ——
    而门槛是对的：用户数据的读写收在一处，才谈得上「谁能拿到用户数据」。

    切法是「表格访问进服务层、事务边界留在这里」：`dueDeletionRowExists(tx, …)` 与
    `deleteUserRow(tx, …)` 都收那个 `tx`，不自己开事务 —— 让它们开事务会变成嵌套
    （外层已经在一个事务里），而嵌套的语义在各驱动之间并不一致。
  */
  return db.transaction(async (tx) => {
    /* 先确认这一行还在、而且确实到期了。 */
    if (!(await dueDeletionRowExists(tx, userId, now))) return false;

    /*
      ⚠️ 两列一起写，缺一不可：

        author_name    管**显示成什么**（前台画出来的就是这一列）
        author_deleted 管**它属于哪一种作者**

      只改名字的话，下一步删 `users` 行会把 `user_id` 置为 NULL，而那些评论就
      落进了「user_id 为空且没有邮箱」那一格 —— 被 `comments_anonymous_has_email`
      挡下，删除当场失败。`author_deleted` 正是给约束用来认出这一种情况的。

      📌 顺序也不能反：删掉那一行之后 `user_id` 就是 NULL 了，那时**再没有任何办法
      找出这个人发过哪些评论**。
    */
    await tx
      .update(comments)
      .set({ authorName: DELETED_ACCOUNT_LABEL, authorDeleted: true })
      .where(eq(comments.userId, userId));

    return deleteUserRow(tx, userId);
  });
}

export type DeletionRunSummary = {
  /** 这一轮真的删掉的账号 id。 */
  deleted: string[];
  /** 到期的总数。与 `deleted` 不相等时，差额是并发撤销或失败。 */
  due: number;
};

/**
 * 并发保护 —— 两个请求同时进来时只跑一轮。
 *
 * 与 `lib/linker/schedule.ts` 那份同款。它防的不是数据错（`deleteAccountNow` 自己
 * 幂等），而是同一个账号被两个事务同时处理时那些无谓的锁等待。
 */
let inFlight: Promise<DeletionRunSummary> | null = null;

/**
 * 把到期的注销跑掉。**多调无害**，没到期的账号一行都不会动。
 *
 * 这是这个文件对外的唯一入口，也是将来接调度器时唯一要挂的东西。
 */
export async function runDueAccountDeletions(
  now: Date = new Date(),
): Promise<DeletionRunSummary> {
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const due = await listDueDeletions(now);
    const deleted: string[] = [];

    for (const row of due) {
      /*
        逐个删而不是批量一条 SQL —— 每一个都要走那段「先改名、后删人」的事务，
        而那是逐行的。到期的账号在这个站上不会多到需要批量的地步。
      */
      if (await deleteAccountNow(row.id, now)) deleted.push(row.id);
    }

    return { deleted, due: due.length };
  })();

  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

/** 有没有到期的。给「打开后台时要不要跑」那个判断用，不做任何写。 */
export async function accountDeletionIsDue(
  now: Date = new Date(),
): Promise<boolean> {
  const due = await listDueDeletions(now);
  return due.length > 0;
}
