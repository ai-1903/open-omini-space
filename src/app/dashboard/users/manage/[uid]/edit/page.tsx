import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { UserCredentialPanel } from "@/components/dashboard/user-credential-panel";
import { UserForm } from "@/components/dashboard/user-form";
import { UserSecurityBadges } from "@/components/dashboard/user-security-badges";
import { UserStatusPanel } from "@/components/dashboard/user-status-panel";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { ROLE_LABELS } from "@/lib/auth/role-labels";
import { isIdpLive } from "@/lib/identity/mode";
import {
  EMPTY_SECURITY_SIGNALS,
  listUserSecuritySignals,
} from "@/lib/identity/console/user-security";
import { hasLocalPassword } from "@/lib/services/user-protected-fields";
import { getUserByUid } from "@/lib/services/users";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

/**
 * 编辑一个用户。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么在 `/manage/<uid>/edit` 而不是 `/users/<uid>/edit`
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-12 定的是：「用户管理里点编辑后，不要弹窗、**也不要跳转到
 * 新建用户那个页面**（那样路由太奇怪了），跳转到**用户管理的子页面**里的
 * 『编辑用户』独立页面」。
 *
 * 所以它挂在「用户管理」下面 —— 层级就是「你从哪儿来」：
 * `用户 → 用户管理 → 某个人`。挂在 `/dashboard/users/<uid>` 的话，
 * 「用户」那一层的四个兄弟（新建 / 管理 / 消息 / 举报）里会多出一个不是同级的东西。
 *
 * ⚠️ 它**不在侧边栏里**（站主明说「不在 SideBar 有」）：一个人一个地址的页面
 * 不是「后台有哪些功能」的一部分。侧边栏在那时亮着的是「用户管理」——
 * 靠 `lib/nav.ts` 里那一项 `match: "prefix"`。
 *
 * ── 地址里用的是 `uid`，不是 uuid ───────────────────────────────────────
 * `uid` 是给人读的自增编号（从 100000001 起）。这一页的地址会被复制进聊天记录、
 * 被念出来、被写进工单 —— uuid 在那些地方都是灾难。
 */

/**
 * 标题带上昵称。
 *
 * 与瞬息编辑页同一条做法（那边文件头写着理由）：这里再读一次库，代价是一次查询，
 * 换来的是标签页上写清「在编辑谁」，而不是所有用户共用一个「编辑用户」。
 */
export async function generateMetadata(
  props: PageProps<"/dashboard/users/manage/[uid]/edit">,
): Promise<Metadata> {
  const { uid } = await props.params;
  const user = await getUserByUid(Number(uid));

  return { title: user ? `编辑 — ${user.nickname}` : "未找到用户" };
}

export default async function EditUserPage(
  props: PageProps<"/dashboard/users/manage/[uid]/edit">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const { uid } = await props.params;

  /*
    `Number(uid)` 对 `/manage/abc/edit` 这样的地址给出 `NaN`，而 `getUserByUid`
    对非整数一律返回 null（它自己不抛）—— 两种「不存在」因此走到同一个 404。
    这与 `getMomentById` 那条「不是 uuid 与查不到一律 null」是同一个形状。
  */
  const user = await getUserByUid(Number(uid));
  if (!user) notFound();

  const [signals, timeContext, identityLive] = await Promise.all([
    listUserSecuritySignals([user.id]),
    getTimeContext(),
    isIdpLive(),
  ]);

  const security = signals.get(user.id) ?? EMPTY_SECURITY_SIGNALS;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <Link
          href="/dashboard/users/manage"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5" />
          用户管理
        </Link>

        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          {user.nickname}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          <span>@{user.username}</span> · #{user.uid} ·{" "}
          {ROLE_LABELS[user.role]} · 注册于{" "}
          {formatDateTime(user.createdAt, timeContext)} · 最后登录{" "}
          {user.lastLoginAt ? formatDateTime(user.lastLoginAt, timeContext) : "从未"}
        </p>
      </div>

      {/*
        顶部这三个胶囊与列表页里那一列是**同一个组件**。

        放在这里，是因为编辑页上做的正是「清掉第二因素」这类事 ——
        而做之前和做之后都该看得见「他现在到底有什么」。列表页那一列要滚动才看得全，
        这一页是「看一个人」的地方，它该在最上面。
      */}
      <UserSecurityBadges signals={security} identityLive={identityLive} />

      {/*
        状态放在资料表单**之前**：它是「这个人现在能不能用账号」的答案，比资料
        更该先被看见。`actorIsSelf` 传下去是为了让界面别摆一个点了必然失败的
        「停用自己」—— 服务层也拦（`setUserStatusByAdmin()`），两边各一道是故意的：
        界面那道不让人白点，服务层那道是真正的边界。
      */}
      <UserStatusPanel
        userId={user.id}
        name={user.nickname}
        status={user.status}
        actorIsSelf={auth.data.id === user.id}
      />

      <UserForm
        mode="edit"
        userId={user.id}
        initial={{
          username: user.username,
          usernameChangedAt: user.usernameChangedAt,
          signature: user.signature,
          gender: user.gender,
          genderCustom: user.genderCustom,
          websiteName: user.websiteName,
          websiteUrl: user.websiteUrl,
          githubUsername: user.githubUsername,
          discordId: user.discordId,
          email: user.email,
          nickname: user.nickname,
          role: user.role,
        }}
      />

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-medium">登录凭据</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            用于账号本人设备丢失、无法登录时。三项操作均记入系统日志。
          </p>
        </div>

        <UserCredentialPanel
          userId={user.id}
          name={user.nickname}
          hasPassword={hasLocalPassword(user)}
          passkeyCount={security.passkeyCount}
          totpEnabled={security.totpEnabled}
          totpPending={security.totpPending}
        />
      </section>
    </div>
  );
}
