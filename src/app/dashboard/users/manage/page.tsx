import { PlusIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";

import { UsersTable, type UserTableRow } from "@/components/dashboard/users-table";
import { Button } from "@/components/ui/button";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { isIdpLive } from "@/lib/identity/mode";
import {
  EMPTY_SECURITY_SIGNALS,
  listUserSecuritySignals,
} from "@/lib/identity/console/user-security";
import { runDueAccountDeletions } from "@/lib/services/account-deletion";
import { listUsersForAdmin } from "@/lib/services/users";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

/**
 * 用户管理：站上所有人的一张表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页**同时**是两个域的读者，而它们是分开取的
 * ══════════════════════════════════════════════════════════════════════════
 * 表面上只有一张表，实际上要两批数据：
 *
 *   | 要什么 | 从哪来 | 为什么不能合在一起查 |
 *   |---|---|---|
 *   | 用户名 / 邮箱 / 角色 / 有没有口令 | `lib/services/users.ts` | `users` 表只有它和 `lib/auth/` 能碰 |
 *   | Passkey / 双重验证 / 统一身份 | `lib/identity/console/user-security.ts` | `identity_*` 只有 `lib/identity/` 下能碰 |
 *
 * 中间那条线是 `pnpm check:identity` 强制的（站主的规矩：用户数据只能经用户中心
 * 自己的对外模块访问）。所以这里**合并两份数据**，而不是写一个 join 把两边一次查完
 * —— 那个 join 会被守卫当场拦下，而且拦得对：身份中心与用户中心是两个主体。
 *
 * ⚠️ 两次查询是**并行的**（`Promise.all`），但第二次要等第一次的 id 列表，
 * 所以实际是「先取用户，再并行取信号和模式」。三个人以内的站上，这点延迟看不出来。
 *
 * ── 为什么没有分页 ──────────────────────────────────────────────────────
 * 见 `listUsersForAdmin()` 上那段：这是个人站点，用户数以十计，而分页会带来
 * 「搜到的人在第几页」这一整类问题。筛选框在客户端做（`UsersTable`）。
 */

export const metadata: Metadata = { title: "用户管理" };

export default async function ManageUsersPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  /*
    把注销冷静期到了的账号清掉。

    调度器（`lib/scheduler.ts`）每五分钟会跑一次，这一页是**兜底** —— 与友链的活链
    检测同一个处境、同一套办法（见 `lib/services/account-deletion.ts` 的文件头）。

    ⚠️ 走 `after()` 而不是直接 await：一轮里可能真的删掉几个账号，连带改评论的作者名、
    撤会话、删身份绑定，而那不该让管理员等在这一页上。`after()` 是 Next 给「响应发完
    之后还要做的事」的钩子，与 `dashboard/linker/page.tsx` 那处同款。

    📌 没有到期的账号时它只多跑一条选择（`listDueDeletions()`），所以绝大多数访问里
    这一次调用是零代价的 —— 但「一条 SQL」不是「不 await 它」的理由，删账号本身才是。
  */
  after(() => runDueAccountDeletions());

  const [users, timeContext] = await Promise.all([
    listUsersForAdmin(),
    getTimeContext(),
  ]);

  /*
    ⚠️ `isIdpLive()`（站点是不是一台在工作的身份源）与「用户有没有关联过统一身份」
    是两件事，页面上要的判据是「**两个都**为真才显示那个胶囊」——
    站主 2026-09-12 的原话：「站点已开启统一身份，且该用户已关联统一身份。
    站点没开启则全部不显示」。
  */
  const [signals, identityLive] = await Promise.all([
    listUserSecuritySignals(users.map((user) => user.id)),
    isIdpLive(),
  ]);

  const rows: UserTableRow[] = users.map((user) => ({
    id: user.id,
    uid: user.uid,
    username: user.username,
    nickname: user.nickname,
    email: user.email,
    role: user.role,
    status: user.status,
    hasPassword: user.hasPassword,
    /*
      时间在**服务端**格式化（要读站点的时区设置），再交给客户端组件。
      传 Date 过去让浏览器自己格式化的话，显示的会是**访客的**时区 ——
      而这一列的读者是站长，他要的是「按本站的钟，这个人上次什么时候来的」。
    */
    lastLoginAt: user.lastLoginAt
      ? formatDateTime(user.lastLoginAt, timeContext)
      : null,
    /*
      `?? EMPTY_SECURITY_SIGNALS` 在正常路径上取不到 —— `listUserSecuritySignals`
      会给每个传进去的 id 都放一条记录（见那个文件的文件头）。留着它是为了
      「万一少了一条」时页面仍然渲染得出来，而不是整页崩在一个 undefined 上。
    */
    signals: signals.get(user.id) ?? EMPTY_SECURITY_SIGNALS,
  }));

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">用户管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            共 {rows.length} 个账号。
          </p>
        </div>

        {/*
          ⚠️ `nativeButton={false}` **必须是这一句** —— 这个 Button 渲染的是一个
          `<Link>`（也就是 `<a>`），而 Base UI 的 `Button` 默认按「原生按钮」处理，
          少了它会在运行时报：

            A component that acts as a button expected a native <button> because
            the `nativeButton` prop is true …

          项目里每一处「Button 当链接用」都写着它（`dashboard/page.tsx`、
          `articles/page.tsx`、`page-not-found.tsx`……），这里当初漏了。
        */}
        <Button nativeButton={false} render={<Link href="/dashboard/users/new" />}>
          <PlusIcon />
          新建用户
        </Button>
      </header>

      <UsersTable rows={rows} identityLive={identityLive} />
    </div>
  );
}
