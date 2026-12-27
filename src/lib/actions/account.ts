"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/guard";
import {
  consumeDeletionCancellation,
  destroySession,
  revokeUserSessions,
} from "@/lib/auth/session";
import type { ActionResult } from "@/lib/errors";
import { guardLocalProfileWrite } from "@/lib/identity/profile-entry";
import {
  cancelAccountDeletion,
  changeUsername,
  requestAccountDeletion,
  setProfileVisibility,
  updateOwnProfile,
  type DeletionState,
  type ProfileDetails,
  type ProfileVisibility,
} from "@/lib/services/users";
import { PROFILE_EDIT_PATH } from "@/lib/account-nav";

/**
 * 账号注销 —— 用户自己走的那两个入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是「申请」，不是「删除」
 * ══════════════════════════════════════════════════════════════════════════
 * 这两个动作改的只是 `users.deletion_requested_at` 那一列，**一行数据都不会被删**。
 * 真删在 14 天之后，由 `lib/services/account-deletion.ts` 执行。
 *
 * 所以这里**不撤会话、不踢人、不禁止写** —— 冷静期里的人是一个正常的用户，他
 * 只是在某个时刻说过「把我删掉」。让他还能回来正是冷静期的意义：他登录一下，
 * 那件事就自动取消了（`createSession()` 里那一段）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  鉴权用前台会话
 * ══════════════════════════════════════════════════════════════════════════
 * `requireUser()` 默认读前台会话，与评论区那几个入口同一个档。这一条命令的对象
 * 是**他自己**，而账号设置页也是前台的一页 —— 用后台会话去要求他会把只在前台
 * 登录着的人当成未登录。
 *
 * ⚠️ 它只允许操作**调用者自己**：`userId` 取自会话，不从参数里来。这一点不是
 * 防御性写法，是这一对函数唯一正确的形状 —— 一个能传别人 id 的注销入口，
 * 迟早会有人从别处调它。
 */

export async function requestAccountDeletionAction(): Promise<
  ActionResult<DeletionState>
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const result = await requestAccountDeletion(auth.data.id);

  if (result.ok) {
    /*
      ★ 把他登出 —— 而且**在这里登出，不是在他下次操作时**。

      ══════════════════════════════════════════════════════════════════════
        为什么这一步是那个口径的全部实现
      ══════════════════════════════════════════════════════════════════════
      管理员 2026-09-18 定的：办完注销之后这个账号就进入注销程序了，而**进入注销程序
      的账号不该还在登录状态里**。他被登出，于是重新登录之前他是一个访客 —— 访客走
      访客的通道，该能做什么就做什么，不需要为「一个正在注销的账号」单独造一条中间通道。

      所以不需要在每一个写入口上加「这个人正在注销吗」的判据（那一轮一定会漏），
      也不需要界面上那条解释他状态的提示条 —— 按这条口径，**那些问题根本不存在**：
      他不再是那个账号了。

      而撤销注销的入口仍然只有一个：他重新登录（`createSession()` 里那一段）。
      那一步会把这个状态清掉并告诉他。

      ⚠️ 撤销**全部**会话而不是当前这一个：他是从某一台设备上办的这件事，但「不该还在
      登录状态里」说的是这个账号而不是这台浏览器。少撤的那些会话会在别处继续以一个
      「正在注销」的身份活动。
    */
    await revokeUserSessions(auth.data.id);
    await destroySession("site");
  }

  /*
    冷静期的状态显示在账户设置页上（「还有 N 天」），所以要让它重新渲染一次。
    这里是**唯一**会看到它的地方 —— 前台其余页面不显示这个状态。
  */
  revalidatePath("/account", "layout");
  revalidatePath("/", "layout");

  return result;
}

export async function cancelAccountDeletionAction(): Promise<
  ActionResult<{ cancelled: boolean }>
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const result = await cancelAccountDeletion(auth.data.id);

  if (result.ok) revalidatePath("/account", "layout");

  return result;
}

/**
 * 销掉「这次登录撤销了注销」那枚信号 —— 提示挂载时调一次。
 *
 * 与 `consumeFreshLoginAction()` 是同一件事的两次出现，那边的说明逐条都适用：
 * 它必须走 Action（服务端组件不能改 Cookie），不需要鉴权（删的是调用者自己的一枚
 * 标记，没有越权可言），返回「这次是不是我销的」（两个标签页同时挂载时只有一个
 * 拿到 `true`）。
 */
export async function consumeDeletionCancellationAction(): Promise<boolean> {
  return consumeDeletionCancellation();
}

/**
 * 改「我的主页上显示什么」这两个开关。
 *
 * ⚠️ **对象永远是自己**：`userId` 取自会话，不从参数里来 —— 与上面那一对注销动作
 * 同一条理由。一个能传别人 id 的入口，迟早会有人从别处调它，而它改的是**别人的
 * 主页长什么样**。
 *
 * ⚠️ 它**不是**一道访问控制：关掉之后那些评论仍然在各自的文章页上公开可读。
 * 这一条写在 `schema.ts` 那两列上，这里重申一次是因为「保存隐私设置」这个名字
 * 很容易让人以为它管的是「谁能看」。
 *
 * 不需要 `requireEditor`，也不需要别的档：它是全站用户自助的一部分，而用户中心
 * 的侧边栏那一栏正是为普通用户准备的（他们进不了后台）。
 */
export async function setProfileVisibilityAction(patch: {
  comments?: boolean;
  likes?: boolean;
}): Promise<ActionResult<ProfileVisibility>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const result = await setProfileVisibility(auth.data.id, patch);

  /*
    ⚠️ 要让主页重新渲染。

    主页是服务端渲染的，而这一次改动不经过它的任何取数路径（改的是 `users` 上
    两列，而主页读的是 `getAccountProfile`）。不 revalidate 的话，作者改完回去
    看自己的主页，看到的仍然是旧样子 —— 而他会以为没保存上。
  */
  if (result.ok) {
    revalidatePath(`/account/id/${auth.data.uid}`);
    revalidatePath(PROFILE_EDIT_PATH);
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* 公开档案                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 本人改自己的公开档案。
 *
 * ── 输入形状：八项全是字符串 ────────────────────────────────────────────
 * 七个可选项**都用空字符串表示「没填」**，而不是 `null` 或省略。这一条是给调用方
 * 定的：表单里没填的框读出来就是空串，让它在服务端归一成 `NULL`，比让每个调用方
 * 各自记得把空串换成 `null` 要可靠 —— 服务层那一步漏了的话，库里会留下空串，
 * 而空串不是 NULL，那两条跨字段的 CHECK 会走出一条谁都没想过的路。
 *
 * ── `username` 与 `email` 为什么不在这里 ────────────────────────────────
 * 它们各有一条自己的链路与各自的判据（一个有一年一次的限制，另一个要先验证新
 * 地址）。混进这张表单会变成「保存一下顺便把登录凭据也换了」。
 */
export async function updateProfileAction(input: {
  nickname: string;
  signature: string;
  gender: string;
  genderCustom: string;
  websiteName: string;
  websiteUrl: string;
  githubUsername: string;
  discordId: string;
}): Promise<ActionResult<{ nickname: string } & ProfileDetails>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const guard = await guardLocalProfileWrite();
  if (!guard.ok) return guard.result;

  const result = await updateOwnProfile({
    userId: auth.data.id,
    nickname: input.nickname,
    details: {
      signature: input.signature,
      gender: input.gender,
      genderCustom: input.genderCustom,
      websiteName: input.websiteName,
      websiteUrl: input.websiteUrl,
      githubUsername: input.githubUsername,
      discordId: input.discordId,
    },
  });

  if (result.ok) revalidateProfilePages(auth.data.uid);

  return result;
}

/**
 * 本人改 iCerya ID。
 *
 * ── 两处与改档案不同 ────────────────────────────────────────────────────
 * 一、它**走的是另一条判定链**，但同样要在服务端挡从站 —— 见 `guardLocalProfileWrite`。
 * 二、失败时的 `fieldErrors.username` 里带一句「下一次可修改时间」。前台把那句话
 *     直接显示出来就行，**不要自己去算那个日期**：那一天由服务层的
 *     `usernameChangeEligibleAt()` 算出来，两边各算一遍的话，界面说的与 `WHERE`
 *     判的迟早不是同一天。
 *
 * ⚠️ 成功之后旧 ID 立刻不能登录了。成功提示要把这件事说出来 —— 用户拿旧名字
 * 登录会得到那句为了防枚举必须保持通用的「用户名或密码不正确」，然后他会以为
 * 是自己的密码坏了。
 */
export async function changeUsernameAction(input: {
  username: string;
}): Promise<
  ActionResult<{ username: string; changedAt: Date; nextEligibleAt: Date }>
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const guard = await guardLocalProfileWrite();
  if (!guard.ok) return guard.result;

  const result = await changeUsername({
    userId: auth.data.id,
    username: input.username,
  });

  if (result.ok) revalidateProfilePages(auth.data.uid);

  return result;
}

/**
 * 改完之后要让那几页重新渲染。
 *
 * ⚠️ 这里**不写** `revalidatePath("/", "layout")`。那一下会把整站缓存清掉，而一次
 * 改签名不该让首页海报重新渲染。受影响的只有两页：他自己的公开主页，以及用户中心
 * 里那个设置面板（它显示昵称与 iCerya ID）。
 */
function revalidateProfilePages(uid: number): void {
  revalidatePath(`/account/id/${uid}`);
  revalidatePath(PROFILE_EDIT_PATH);
}
