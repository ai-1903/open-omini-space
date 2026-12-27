"use server";

import { requireEditor } from "@/lib/auth/guard";
import { generateResetPassword } from "@/lib/auth/reset-password";
import { revokeUserSessions } from "@/lib/auth/session";
import { isUserStatus, type UserStatus } from "@/lib/auth/user-status";
import type { UserRole } from "@/lib/db/schema";
import type { UserContract } from "@/lib/data/collections";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { clearPasskeysFor, disableTotpFor } from "@/lib/identity/mfa";
import {
  changeUsernameByAdmin,
  createUserByAdmin,
  setPasswordByAdmin,
  setUserStatusByAdmin,
  updateUserProfile,
} from "@/lib/services/users";

/**
 * 后台**用户管理**的写入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层为什么存在（而它比别处薄）
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `actions/identity-console.ts`、`actions/categories.ts` 同一套分法：
 * **真正的逻辑在服务层**，这里只做两件服务层不该管的事：
 *
 *   1. **鉴权** —— 每一条都先过 `requireEditor("admin")`。服务层刻意不做鉴权，
 *      所以这一层是唯一的关口；少写一个就是一条真实越权。
 *   2. **把服务层的错误翻成 `ActionResult`**（见 `lib/errors.ts` 顶部：
 *      可预期的失败是返回值，不是异常）。
 *
 * ── ⚠️ 这一层比其他几处**更要紧** ────────────────────────────────────────
 * 它动的是**别人的账号**：改资料、改角色、改口令、清第二因素。后面那两条
 * 尤其重 —— 它们是「账号被接管」时最先被做掉的动作。所以：
 *
 *   - 每一条都必须有 `requireEditor`，**没有例外**（连只生成一个随机串的
 *     `generatePasswordAction` 也有 —— 它不写库，但一个不需要鉴权的入口
 *     没有任何理由存在）；
 *   - **口令与验证码绝不进日志**。下面没有一句 `console.log`，加之前请想一想。
 *
 * ── 为什么没有 `revalidatePath` ─────────────────────────────────────────
 * 与身份中心那批同样：这一片页面全是**动态渲染**（`/dashboard/layout.tsx` 里有
 * `await connection()`），没有 `"use cache"`、没有缓存标签。`revalidatePath` 在这里
 * **什么都不做**，而一个看起来在失效缓存、实际什么都没失效的调用比没有更坏。
 * 界面那边的做法是调用成功后 `router.refresh()`。
 */

/* -------------------------------------------------------------------------- */
/* 建号与改资料                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 管理员建一个账号。
 *
 * ⚠️ `role` 是**能传进来的**，所以这个 action 能把一个人直接建成管理员。
 * 那是有意的（站长可能就是要再建一个管理员），但它也是一条提权路径 ——
 * 权限判断全在 `requireEditor("admin")` 上。
 */
export async function createUserAction(input: {
  username: string;
  email: string;
  nickname: string;
  password: string;
  role: UserRole;
}): Promise<ActionResult<UserContract>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  return createUserByAdmin({ ...input, actorId: auth.data.id });
}

/**
 * 改一个人的昵称、邮箱与角色。
 *
 * ⚠️ **不含状态、不含口令**：前者全仓还没有写入方，后者走 `resetPasswordAction`。
 * 详见服务层 `updateUserProfile()` 上那段。
 */
export async function updateUserAction(input: {
  userId: string;
  nickname: string;
  email: string;
  role: UserRole;
  /**
   * 公开档案那七个字段。
   *
   * ⚠️ **可选**，不传就一个都不动。做成必填的话，在这一页接上它们之前的每一次保存
   * 都要先把七个值读回来再原样写回去，而「读回来再写回去」正是覆盖掉别人并发改动的
   * 经典写法。
   */
  details?: {
    signature: string;
    gender: string;
    genderCustom: string;
    websiteName: string;
    websiteUrl: string;
    githubUsername: string;
    discordId: string;
  };
}): Promise<ActionResult<UserContract>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  return updateUserProfile({ ...input, actorId: auth.data.id });
}

/**
 * 管理员替某人改 iCerya ID。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它与「保存」是两个动作
 * ══════════════════════════════════════════════════════════════════════════
 * 与编辑页里那三个凭据按钮同一条理由：它改的是**登录凭据**，而不是资料上的一个字
 * 段。混进那张表单会变成「保存一下顺便把用户名也换了」—— 而那个人可能根本没打算换。
 *
 * 两边的差别不止语义：这条路径**不受** 12 个月的限制（它是「注册时打错一个字母」
 * 的出口），也不占用用户自己那一次机会。把它塞进一个会一起提交的字段里，那两条
 * 判据就没有地方待了。
 *
 * ⚠️ 成功之后那个人旧的名字立刻登不进来。这一页上要有一句话说出来。
 */
export async function changeUserUsernameAction(input: {
  userId: string;
  username: string;
}): Promise<ActionResult<{ username: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  return changeUsernameByAdmin({
    userId: input.userId,
    username: input.username,
    actorId: auth.data.id,
  });
}

/* -------------------------------------------------------------------------- */
/* 口令                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 生成一个随机口令，**不写库**。
 *
 * 存在的理由只有一个：新建用户那张表单上有一个「随机生成」按钮，而随机的来源
 * 必须是 `node:crypto`（见 `lib/auth/reset-password.ts` 里那段「为什么不用
 * `Math.random`」）。所以生成这件事不能挪到浏览器里去 —— 那样就成了**两份实现**，
 * 而两份实现迟到会在字符表上分叉。
 *
 * 它顺带保证了「站主看到的那一串」与「将来重置时的那一串」来自同一个函数。
 */
export async function generatePasswordAction(): Promise<ActionResult<string>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  return ok(generateResetPassword());
}

/**
 * 重置某个人的口令。
 *
 * ── 两种模式，一个入口 ──────────────────────────────────────────────────
 * `password` 给了就用它（管理员手填），没给就**当场生成一个**并把明文返回
 * 给界面展示。站主要的正是这两条：「默认用随机密码」+「也支持手动输入重置密码值」。
 *
 * ⚠️ **返回的明文密码只在这一刻存在**：库里存的是散列，关掉这个弹窗就再也拿不到了
 * （这与恢复码、互联密钥是同一套「只显示一次」的约定）。界面上那句话必须说清，
 * 否则下一个人会以为还能回来查。
 *
 * ── ✅ 它**会**撤销那个人已有的会话（2026-09-13 补上的）─────────────────
 * 口令一改，那个人在所有设备、两个 scope 上的会话立刻作废，必须用新口令重新登录。
 * 这既是标准做法，也符合用户来重置口令时的预期。
 *
 * ⚠️ **这一下为什么在这里、不在 `setPasswordByAdmin()` 里**：那会形成循环依赖 ——
 *
 *     services/users → auth/session → identity/binding → services/users
 *
 * （最后那一跳是真的：`identity/binding.ts` 从 `services/users.ts` 取用户行。）
 * 而 action 层本来就同时 import 两边，没有环。
 */
export async function resetPasswordAction(input: {
  userId: string;
  /** 管理员手填的口令。不填则生成随机口令。 */
  password?: string;
}): Promise<ActionResult<{ password: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const password = input.password?.trim() ? input.password : generateResetPassword();

  const applied = await setPasswordByAdmin({
    userId: input.userId,
    password,
    actorId: auth.data.id,
  });

  if (!applied.ok) return applied;

  /*
    ⚠️ **在口令确实改成功之后**才踢。放在前面的话，一次失败的改口令会顺手把
    那个人从所有设备上踢下来 —— 而他什么都没做错。

    ⚠️ 顺序也重要：`setPasswordByAdmin()` 里已经记了 `user.passwordResetByAdmin`
    事件，所以「他为什么被登出」在审计里查得到。反过来先踢再记的话，
    中断一次就留下「会话没了、没人知道为什么」。
  */
  await revokeUserSessions(input.userId);

  return ok({ password });
}

/* -------------------------------------------------------------------------- */
/* 第二因素                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 清掉某人**全部** Passkey。
 *
 * 这两个动作（连同下面的双重验证）就是站主说的「死循环的出口」：那个人手机丢了、
 * Passkey 在旧机器上，除了管理员谁也放不回他。服务层那侧刻意**不做**现场证明
 * （管理员拿不出对方的验证器），所以这里那句 `requireEditor` 是唯一的关卡。
 *
 * ⚠️ 一处**服务层刻意放宽、这里也必须跟着放宽**的地方：`removePasskey()` 会拦住
 * 「删掉最后一道第二因素」，而这两个动作**恰恰经常就是在删最后一道**。
 * 详见 `lib/identity/mfa/admin.ts` 头部。
 */
export async function clearPasskeysAction(input: {
  userId: string;
}): Promise<ActionResult<{ removed: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const removed = await clearPasskeysFor({
    userId: input.userId,
    actorId: auth.data.id,
  });

  return ok({ removed });
}

/**
 * 关掉某人的双重验证，并清掉他的恢复码（两张表在一个事务里，见服务层）。
 *
 * 返回的 `disabled` 说的是「他原本**已经开了**双重验证吗」——
 * 一个只生成过密钥、没验过码的待确认记录同样会被删掉，但那不算「关掉过」，
 * 界面据此决定提示语（「已关闭」还是「他本来就没开」）。
 */
export async function clearTotpAction(input: {
  userId: string;
}): Promise<ActionResult<{ disabled: boolean }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await disableTotpFor({
    userId: input.userId,
    actorId: auth.data.id,
  });

  return ok({ disabled: result.totp });
}

/* */
/* 账号状态                                                                    */
/* */

/**
 * 改一个人的账号状态（五档，语义见 `lib/auth/user-status.ts`）。
 *
 * ── 为什么状态不并进 `updateUserAction()`
 * 与「新建 / 改资料」分开的理由：该张表单是「资料」，而状态决定的是该人的
 * 凭据还有无用。混在一起会变成「保存一下顺便把人停用了」，而保存的人可能
 * 根本没看见该格 —— 服务层 `setUserStatusByAdmin()` 上面该段写了同一句话。
 *
 * ── 状态校验在此处，也在服务层
 * 此处先挡一次是为了给界面一个明确的 `VALIDATION`（而不是让服务层去翻译），
 * 服务层再判一次是因为该条写入路径的后果是「一个人能不能登录」，不能只靠调用点
 * 记得校验 —— 与 `requireEditor` 每一条都必须有同一种「不靠单点」的思路。
 *
 * ── 命名
 * 按 `docs/api/README.md`「新增接口不使用 `Action` 后缀」与「第一个参数用标签
 * 对象」：`{ for, to }`。存量动作的 `*Action` 后缀不追改，新接口不沿用。
 */
export async function setUserStatus(input: {
  for: string;
  to: UserStatus;
}): Promise<ActionResult<{ status: UserStatus; changed: boolean }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (!isUserStatus(input.to)) {
    return fail("VALIDATION", "账号状态无效。");
  }

  return setUserStatusByAdmin({
    userId: input.for,
    status: input.to,
    actorId: auth.data.id,
  });
}
