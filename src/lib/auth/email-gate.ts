import "server-only";

import type { User } from "@/lib/db/schema";
import { getEmailVerificationPolicy } from "@/lib/email/settings";

/**
 * 邮箱激活门 —— 「注册时强制验证」该档在服务端的唯一判据。
 *
 *
 * 其回答的问题，以及为什么不能各判一遍
 *
 * 「该人能不能用账号功能」。同一个答案有三个读者：
 *
 *   1. `(site)/layout.tsx` —— 把未激活的人送去等待页（界面引导）；
 *   2. `requireUser()`   —— 写操作直接拒绝（服务端边界）；
 *   3. `registerAction`  —— 决定新注册账号的初始状态与落点。
 *
 * 三处各写一句 `role === "user" && …` 的话，迟早会有一处漏掉 `role` 或漏掉
 * 策略开关，而漏掉的方向是「放行」—— 不报错、不崩溃，只是该道门不存在。
 * 所以判据只写在此处，别处 import 其。
 *
 *
 *  为什么只拦 `role === "user"`
 *
 * 管理员与编辑是站点的运维身份，而后台（`/dashboard`）不经过前台该门。
 * 如果把他们也算进去，结果会是：
 *
 *   · 前台把他们送去 `/verify-email/pending`（一个前台页面）；
 *   · 他们去后台改策略 —— 后台放行，于是「未验证」与「有权限改策略」同时成立；
 *   · 而站点只有一个管理员时，他既进不了前台，又不会因此失去后台 —— 两种状态
 * 并存，正是该类「看起来在拦、实际谁都拦不住」的实现。
 *
 * 所以口径是：普通用户必须验证，运维身份不因邮箱被锁。 他们自身需要验证时
 * 走用户中心的常规入口（`/account`），不经过此道门。
 *
 *
 *  为什么判据是 `emailVerifiedAt === null`，而不只是 `status === "pending"`
 *
 * `status` 回答的是「账号生命周期」，`emailVerifiedAt` 回答的是「邮箱真的验过吗」。
 * 两者会分叉：
 *
 *   · 换邮箱（`setUserEmail()`）会把 `emailVerifiedAt` 清回 `null`，但账号状态
 * 仍是 `active` —— 不按该列判的话，一个刚换成别人地址的账号可以继续用，
 * 而「换邮箱时验证」该开关等于没接上；
 * · 开启强制验证之前注册的存量账号也是 `active` + 未验证。按该判据，
 * 他们会被一并引导去验证 —— 此为「强制」应有的效果，也是把开关打开之后
 *     第一批会被看到的人。
 *
 * 从站（spoke）JIT 建出来的账号无本地验证记录，开启强制验证时会被一并拦住。
 * 他们的出路与本地用户相同：验证信发往资料里的地址，点开即可。若某个从站的邮箱
 * 不可达，此为该开关与 JIT 的组合本身的边界，不是此处判据能消掉的。
 */
export const EMAIL_VERIFICATION_PATH = "/verify-email/pending";

/**
 * 邮箱验证相关的路径前缀。
 *
 * 上述地址必须在门之外：等待页本身、以及邮件里的验证链接落点。把
 * `/verify-email/pending` 也拦住的话，用户会被无限重定向到其自身。
 */
const EMAIL_VERIFICATION_PREFIX = "/verify-email";

/** 该路径是否属于「邮箱验证自身的页面」。 */
export function isEmailVerificationPath(pathname: string): boolean {
  return (
    pathname === EMAIL_VERIFICATION_PREFIX ||
    pathname.startsWith(`${EMAIL_VERIFICATION_PREFIX}/`)
  );
}

/** 判据只需要用户行上的上述两列，不把全行拖进来（纯函数，便于探针直接调）。 */
export type EmailActivationSubject = Pick<User, "role" | "emailVerifiedAt">;

/**
 * 纯判据：用户是否因为邮箱未验证而不能使用账号功能。
 *
 * 三个条件同时成立才算：
 *
 * 1. 邮箱策略开着「注册时强制验证」（关着时该道门不存在）；
 *   2. 是普通用户（理由见文件头）；
 * 3. 未验证时刻（`null` 是唯一表示「没验过」的值；过期的验证记录不算数，
 * 上述情形由 `emailVerifiedAt` 的写入方负责清空）。
 *
 * 抽成纯函数是为了让探针能在无请求上下文、无数据库的情况下钉住上述三个条件
 * —— 尤其是第 1 条，该条最容易被写成「只要未验证就拦」，且策略关着时所有人
 * 都会被送去等待页。
 */
export function needsEmailActivation(
  user: EmailActivationSubject,
  policy: { requireOnRegister: boolean },
): boolean {
  return (
    policy.requireOnRegister &&
    user.role === "user" &&
    user.emailVerifiedAt === null
  );
}

/**
 * 读当前生效的邮箱策略，再判一次。
 *
 * 读的是已发布版本（`getEmailVerificationPolicy()` 内部走已提交设置），
 * 与前台的其它判定同一条口径：后台里还没应用的改动不该影响线上的人。
 */
export async function emailActivationRequiredFor(
  user: EmailActivationSubject,
): Promise<boolean> {
  const policy = await getEmailVerificationPolicy();

  return needsEmailActivation(user, policy);
}
