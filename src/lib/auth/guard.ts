import "server-only";

import { redirect, RedirectType } from "next/navigation";

import { ADMIN_EXPIRED_LOGIN_HREF } from "@/lib/auth/dashboard-routes";
import { emailActivationRequiredFor } from "@/lib/auth/email-gate";
import { hasWriteRole } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { fail, ok, type ActionResult } from "@/lib/errors";
import type { User } from "@/lib/db/schema";

/**
 * 后台写操作的鉴权关卡。
 *
 * 现在接的是真实会话（见 `session.ts`）。此前没有用户系统时这里靠一个
 * `ALLOW_ANONYMOUS_WRITES` 开关在开发环境放行 —— 那段代码已经删掉，因为有了真正的
 * 登录之后，「匿名也能写」的**默认**答案就是不行。
 *
 * 每个后台的 Server Action 和每个后台页面都从这里过。集中在一处意味着新增一个写接口
 * 时不可能忘记加检查 —— 没有第二个地方需要记得。
 *
 * ── 两处例外，而且是**两种**例外 ────────────────────────────────────────
 * 站内有两个写接口刻意不经过这里，都在前台、调用者都是访客：
 *
 *   1. `actions/views.ts` —— 记录文章观看。豁免理由是「它只 +1」那一套（写在那个文件
 *      里）：调用方无法指定写入什么值、只命中已发布文章、不返回内容、只保护一个展示计数。
 *   2. `services/comments.ts` 的 `createComment` —— 发表评论。它**不适用**上面那四条：
 *      评论能写入任意内容、是公开的用户生成内容、要回写并广播。它守的是完全不同的一组
 *      不变量（长度上限、匿名必填字段、回复对象的可见性、嵌套层级、状态由服务端算），
 *      列在那个函数上。
 *
 * ── 所以「再加一个」这件事的规矩是 ──────────────────────────────────────
 * 回到这里重新评估，而不是照着任何一个现成的抄。上面两种理由**互不通用**：一个「只能
 * +1」的接口和一个「接受任意正文」的接口，看起来都是「允许匿名写」，实际风险差着一个
 * 量级。照着抄的人会把前者的论证套到后者的风险上，而那正是这个文件想防的事。
 *
 * 注意这里**没有**一个共用的开关来一并放行 —— 那正是 `ALLOW_ANONYMOUS_WRITES` 当初的
 * 毛病：一个开关同时决定所有接口，于是新增接口时没有人会重新想一遍它该不该被放行。
 */

export type Actor = {
  id: string;
  uid: number;
  username: string;
  nickname: string;
  role: string;
};

function toActor(user: User): Actor {
  return {
    id: user.id,
    uid: user.uid,
    username: user.username,
    nickname: user.nickname,
    role: user.role,
  };
}

/*
  角色名单住在 `lib/auth/roles.ts`，那里是纯数据 + 纯函数，不拖请求上下文。

  这个文件只做一件事：把它用在「要求访问者具备编辑权限」这个关卡上。前台与前台的评论
  服务层也问同一个问题，它们直接从 `roles.ts` 取 —— 名单只有一份，见那个文件。
*/
export { hasWriteRole, WRITE_ROLES } from "@/lib/auth/roles";

/**
 * 要求当前访问者具备编辑权限。
 *
 * 一律在服务端调用，绝不依赖前端隐藏按钮。
 *
 * 其刻意不查邮箱验证（与下面的 `requireUser` 的区别所在）。编辑权限属于
 * 站点的运维身份，而后台不经过前台该道邮箱门：如果此处也拦未验证邮箱，一个
 * 「注册时打错邮箱」的编辑会同时进不了前台、也进不了后台，而唯一能改邮箱的地方
 * 就在后台 —— 等于把门锁死。需要他验证邮箱时，走用户中心的常规流程提示他，
 * 而不是让全后台不可用。判据见 `email-gate.ts` 文件头。
 */
export async function requireEditor(
  scope: "site" | "admin" = "admin",
): Promise<ActionResult<Actor>> {
  return editorResult(await getCurrentUser(scope));
}

function editorResult(user: User | null): ActionResult<Actor> {
  if (!user) {
    return fail("FORBIDDEN", "请先登录。");
  }

  if (!hasWriteRole(user.role)) {
    return fail("FORBIDDEN", "当前账号无编辑权限。");
  }

  return ok(toActor(user));
}

/** 用于后台表单和编辑操作，API 继续返回自身的鉴权协议。 */
export async function requireDashboardEditorAction(): Promise<ActionResult<Actor>> {
  const user = await getCurrentUser("admin");
  if (!user) redirectToLogin();
  return editorResult(user);
}

/**
 * 要求当前访问者**登录即可**，不要求编辑权限。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站内的第三档授权：访客 / 登录用户 / 编辑
 * ══════════════════════════════════════════════════════════════════════════
 * 在它出现之前只有两档 —— 「匿名」（两处被点名的例外，见文件头）与「编辑」
 * （`requireEditor`）。评论把中间那一档变成了真实的：**评论要登录用户能发，而他们不是
 * 编辑**。评论配图的上传走的就是这里。
 *
 * 它与 `requireEditor` 的差别是**只差一个角色判断**，所以两者共用同一份角色名单会让
 * 人以为它们差不多 —— 它们差的是「能改整站内容」与「能留下一条自己的内容」。这条界线
 * 必须清楚，所以它们是两个函数、各自说明。
 *
 * ── 默认读前台会话 ──────────────────────────────────────────────────────
 * 与 `requireEditor` 默认读后台会话相反，因为这一档的使用者在前台（评论区）。站主很可能
 * 只在前台登录着，用后台会话去要求他会把他当成未登录 —— 而他会以为是自己权限不够。
 *
 * ── 邮箱未激活时 fail
 * 「注册时强制验证」开着时，未验证邮箱的普通用户不能写。前台布局会把他引到等待
 * 页，但该只是界面引导 —— 写操作的入口是 Server Action，绕过界面直接构造请求就能
 * 到达。所以服务端该句才是真的关口。
 *
 * `allowUnactivated` 是给「重发验证信」开的一个极窄的口子：该是未激活用户
 * 唯一能做的写操作，否则他连「再申请一封」都做不到 —— 而收不到信是该条流程里最
 * 常见的一种卡住方式。除了该个动作，不应再有人传其。
 */
export async function requireUser(
  scope: "site" | "admin" = "site",
  options: { allowUnactivated?: boolean } = {},
): Promise<ActionResult<Actor>> {
  const user = await getCurrentUser(scope);

  if (!user) return fail("FORBIDDEN", "请先登录。");

  if (!options.allowUnactivated && (await emailActivationRequiredFor(user))) {
    return fail("FORBIDDEN", "请先完成邮箱验证。");
  }

  return ok(toActor(user));
}

/** 页面守卫进入独立登录页，避免继续复用已挂载的后台布局。 */
export function redirectToLogin(): never {
  redirect(ADMIN_EXPIRED_LOGIN_HREF, RedirectType.replace);
}

/** 是否具备编辑权限，供只需要布尔值的场景使用。 */
export async function canEdit(scope: "site" | "admin" = "admin"): Promise<boolean> {
  const result = await requireEditor(scope);
  return result.ok;
}
