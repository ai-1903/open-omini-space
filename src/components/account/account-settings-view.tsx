import Link from "next/link";
import { notFound } from "next/navigation";

import { AccountDeletionActions } from "@/components/account/account-deletion-actions";
import { AccountIdentity } from "@/components/account/account-identity";
import { AccountSecurity } from "@/components/account/account-security";
import { EmailVerificationPanel } from "@/components/account/email-verification-panel";
import { ProfileVisibilityPanel } from "@/components/account/profile-visibility-panel";
import { getAccountProfile, getAccountViewer } from "@/lib/account/profile";
import { requireUser } from "@/lib/auth/guard";
import { getOwnAccountDetails } from "@/lib/account/profile";
import { DELETION_GRACE_DAYS, getDeletionState } from "@/lib/services/users";
import {
  getEmailVerificationPolicy,
  isEmailVerificationAvailable,
} from "@/lib/email/settings";
import { getTimeContext } from "@/lib/site-settings";
import { formatDate } from "@/lib/time";

/**
 * 账户设置 —— 用户中心里唯一一块**私密**的地方。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它自己把关，不靠上一层
 * ══════════════════════════════════════════════════════════════════════════
 * 壳那一层（`id/[uid]/layout.tsx`）刻意**不做鉴权**，因为公开档案页与这一页的
 * 判据不同。所以「谁能看」写在这里：**本人，或管理员**。
 *
 * ⚠️ 不是本人也不是管理员时**渲染一张说明卡，不 `redirect`**。跳走的话，访问者
 * 只会看到地址变了一下，不知道自己是被挡了还是链接坏了 —— 而这一页的地址是可以
 * 猜出来的（`uid` 是自增的），所以「被挡住」这件事必须说出来。
 *
 * ── 五块的顺序按站主原话 ────────────────────────────────────────────────
 * 「账户信息、社交绑定、隐私与数据、账户注销（红色按钮）、账户安全（双重验证）」。
 * 把销毁性的那一块留在中间是有意的照办，不是排错 —— 要挪到最下面说一声，
 * 那是调一下 JSX 顺序的事。
 */


/**
 * 「账户设置 / 用户中心」的**正文**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么抽出来
 * ══════════════════════════════════════════════════════════════════════════
 * 同一份界面有两个入口：自己的用户中心（`/account/user-center/settings`，地址里
 * 没有 uid）与管理员查看他人（`/account/id/<uid>/settings`）。两份各写一遍的话，
 * 改一处漏一处**不会有任何报错** —— 而漏掉的那一份会静静停在旧样子上。
 *
 * 判据（本人 / 管理员）仍然由调用方算好传进来：那是「谁能看」的决定，与正文无关。
 */
export async function AccountSettingsView({ uid }: { uid: number }) {
  const user = await getAccountProfile(uid);
  const viewer = await getAccountViewer();

  if (!user) notFound();

  const isOwner = viewer?.uid === user.uid;
  const isAdmin = viewer?.role === "admin";

  /*
    注销的状态只有本人看得到，所以只有本人这一趟才去读。

    ⚠️ 读那一列要的是**内部 uuid**，而这一页手上只有对外编号 `uid`（`AccountProfile`
    与 `AccountViewer` 都刻意不带内部 id —— 见 `lib/account/profile.ts` 的投影）。
    所以本人这一趟再取一次会话，拿它里面那个 id。它只用来读：申请与撤销两个 Action
    从来不接受 `userId`，由服务端自己从会话里取。

    ⚠️ 天数**不在这里算**。`DELETION_GRACE_DAYS` 与到期时刻都在服务端，前台再算
    一遍就有第二份算法，而两份分叉的症状是「还剩 0 天但没被删」这种说不清的状态。
    这里只把 `dueAt` 按站点的时区设置格式化一次。
  */
  const self = isOwner ? await requireUser() : null;

  /*
    邮箱与验证状态单独取，不并进 user 那份投影。

    AccountProfile 是公开主页与设置页共用的，而它收的是一个任意的 uid —— 把邮箱
    塞进去，等于给一个能按 uid 取的东西顺手加上「也能读到别人的邮箱」。
    getOwnAccountDetails() 不收 uid，身份只来自会话，所以它在结构上读不到别人。
  */
  const details = isOwner ? await getOwnAccountDetails() : null;

  const [time, deletion, emailPolicy] = await Promise.all([
    getTimeContext(),
    self?.ok ? getDeletionState(self.data.id) : Promise.resolve(null),
    getEmailVerificationPolicy(),
  ]);

  /*
    更改邮箱的入口要判两件事：开关开着，且发信服务器已配置。

    只判开关的话，未配置发信时入口照常渲染，用户点进去才被服务端拒绝 ——
    而「界面能让点、点了说做不到」是最差的一种交互。判据与
    `requestEmailChangeAction` 中的同一道判据共用同一个函数，两边不会分叉。
  */
  const canChangeEmail = isOwner
    ? await isEmailVerificationAvailable(emailPolicy.onChange)
    : false;

  if (!isOwner && !isAdmin) {
    return (
      <div className="mx-auto w-full max-w-lg rounded-xl border border-dashed border-border/70 p-6 text-center">
        <h1 className="text-lg font-semibold tracking-tight">这不是你的账户</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          账户设置只有账号本人与管理员可以查看。
        </p>

        <Link
          href={`/account/id/${user.uid}`}
          className="mt-5 inline-block text-sm underline underline-offset-2 hover:no-underline"
        >
          查看公开主页
        </Link>
      </div>
    );
  }

  /*
    管理员看别人的设置时，只给一句边界说明，不铺开五块占位。

    ⚠️ 这里原来铺了五块虚线框，每块都写着「为什么还没做」—— 而那些理由是
    服务层的函数名、接口为什么不肯收 userId、以及「全仓零实现」这类话。
    那是写给改这个站的人看的，不是写给用这个站的人看的。

    更根本的问题是：**一个设置页不该把自己做不到的事列成一张清单。**
    人打开设置页是要改什么，不是来读缺口清单的。所以管理员这一侧只保留
    「能看、不能改」这一条事实 —— 那是他真正需要知道的，也是唯一的边界。
  */
  if (!isOwner) {
    return (
      <div className="space-y-6">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">账户设置</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {user.nickname} 的账户设置。
          </p>
        </header>

        <p className="rounded-xl border border-dashed border-border/70 p-4 text-sm leading-relaxed text-muted-foreground">
          你可以查看这些设置，但只有账号本人能够修改。
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/*
        ⚠️ 标题与侧边栏那一项必须同字（站主 2026-09-19 报过一次）。

        侧栏写「登录与安全性」，页头却写「账户设置」—— 同一个地方两个名字，读的人
        会以为走了两个地方。这一页的地址是 `/account/user-center/security`，装的是
        邮箱、统一身份绑定、第二因素、Passkey 与注销，标题就该是那一项的名字。

        📌 下面管理员那一支仍然叫「账户设置」：那是**另一个页面**
        （`/account/id/<uid>/settings`），读者与用途都不同。
      */}
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">登录与安全性</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          管理邮箱、统一身份绑定、双重验证与登录设备。
        </p>
      </header>

      {/*
        ⚠️ 这一页**只列能做的事**。

        原来这里有一块「账户信息」的虚线占位，写着「昵称、头像、邮箱、用户名」，
        底下列着「改昵称、换头像、改邮箱、用户名」四条 —— 而那四条一条也点不动。
        把做不到的事列出来，读的人要挨个试一遍才知道哪些是真的。

        少了它这一页不会缺什么：改得了的东西都在下面，一眼就能看见。
      */}

      <AccountIdentity />

      <EmailVerificationPanel
        email={details?.email ?? null}
        verifiedAt={details?.emailVerifiedAt?.toISOString() ?? null}
        /*
          仅本人可看到更改邮箱入口。

          管理员查看其他账号时 details 为 null（该投影不收 uid，身份只来自
          会话），因此本趟取不到邮箱，属有意为之：管理员可以查看设置，
          不能代改，代改会绕过「新地址须先证明归属」的校验。

          可用性由上方 canChangeEmail 判定，判据与服务端动作共用同一个函数。
        */
        allowChange={canChangeEmail}
      />

      <ProfileVisibilityPanel initial={user.visibility} />

      {deletion !== null ? (
        <section className="space-y-3 rounded-xl border border-border/70 p-5">
          <div>
            <h2 className="text-base font-medium">账户注销</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {/*
                天数从权威常量取，不在这里写死：`DELETION_GRACE_DAYS` 是冷静期
                判定口径的唯一来源（`lib/services/users.ts`），写死的话两边会分叉 ——
                改常量时忘了改文案，界面承诺的期限与实际删除时刻就会不一致，两边都看不出来。
              */}
              {deletion.kind === "pending"
                ? `注销申请已提交，账号将在 ${formatDate(deletion.dueAt, time)} 删除。`
                : `申请注销后，你的账户将进入注销流程。${DELETION_GRACE_DAYS} 天后自动注销，期间可重新登录并自动取消注销流程。`}
            </p>
          </div>

          <AccountDeletionActions
            pending={deletion.kind === "pending"}
            graceDays={DELETION_GRACE_DAYS}
          />
        </section>
      ) : null}

      <AccountSecurity />
    </div>
  );

}
