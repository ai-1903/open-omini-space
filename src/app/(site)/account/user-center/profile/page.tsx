import type { Metadata } from "next";

import { AccountSignInGate } from "@/components/account/account-sign-in-gate";
import { ProfilePanel } from "@/components/account/profile-panel";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import { Button } from "@/components/ui/button";
import { getAccountProfile, getAccountViewer } from "@/lib/account/profile";
import { resolveProfileEdit } from "@/lib/identity/profile-entry";
import { usernameChangeEligibleAt } from "@/lib/services/users";

/**
 * 个人信息。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页有两种形态，判据来自 `resolveProfileEdit()`，不是本站自己说了算
 * ══════════════════════════════════════════════════════════════════════════
 * 本站可能只是一台从站 —— 那时**档案不在本地**，用户改不了，也不该看到一个改不了
 * 的界面。三态：
 *
 *   `{ kind: "local" }`  → 出编辑卡片（下面那个 `ProfilePanel`）。
 *   `{ kind: "remote" }` → 换成一个去身份中心改的入口。**仍然画出当前值**，
 *                          因为「我的签名现在是什么」这个问题与「在哪改」无关。
 *   `null`               → 连入口都没有，整块不渲染。摆一个点了没反应的按钮比
 *                          什么都不摆更差。
 *
 * ⚠️ 这**只是呈现**。真的闸在 `guardLocalProfileWrite()` 里，两个写 action 各自
 * 走了一遍 —— 一个从站上，任何人构造一次请求就能绕开这一页。
 *
 * ── 为什么「下一次可修改时间」在服务端算 ──────────────────────────────────
 * `usernameChangeEligibleAt()` 是纯函数、跑在 Node 上，而抽屉是一个客户端组件。
 * 把那句话交给客户端去算，用的是**访客机器上的时区**；同一份数据在两台机器上会
 * 显示成不同的日子，而它是一句关于资格的话。服务端算好再传下去。
 */
export const metadata: Metadata = { title: "个人信息 · 用户中心" };

function formatDay(at: Date): string {
  return `${at.getFullYear()} 年 ${at.getMonth() + 1} 月 ${at.getDate()} 日`;
}

export default async function UserCenterProfilePage() {
  const viewer = await getAccountViewer();

  if (viewer === null) return <AccountSignInGate />;

  const [profile, entry] = await Promise.all([
    getAccountProfile(viewer.uid),
    resolveProfileEdit(),
  ]);

  if (profile === null) return null;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">个人信息</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          以下内容将被显示在公开主页。
        </p>
      </header>

      {entry === null ? null : entry.kind === "remote" ? (
        /*
          ⚠️ 只给一个按钮，不解释（站主 2026-09-19 定）。

          此前这里是一段说明加一个链接，说的是「资料由身份中心管理」。站主的口径是
          那不需要提示 —— 从站上这一页本来就只有一件事可做，说清去哪儿是多出来的。
        */
        /*
          ⚠️ `system` 是必须的，而此前这里是一句裸的 `<a>`。

          它的**行为**一直是对的（裸 `<a>` 不会被外链检测碰到），但那是碰巧 ——
          没有任何一行代码在保证它。而这个入口指向的是**另一个域上的身份中心**，
          站主什么时候把那个域写进外链黑名单，它就会被拦下，而拦住它等于让人改不了
          自己的资料。

          `system` 把那条判据写成代码：不经过中转页、名单管不着、同标签页（流程的
          一步，用户要在那边做完再回来）。见 `OutboundOrigin`。本仓里另一处同样
          声明是登录按钮，将来 OAuth 与支付接口按同一条走。
        */
        <Button
          nativeButton={false}
          render={<OutboundAnchor href={entry.url} system />}
          className="w-full sm:w-auto"
        >
          编辑
        </Button>
      ) : (
        <ProfilePanel
          initial={{
            nickname: profile.nickname,
            username: profile.username,
            /*
              ⚠️ 没改过名时 `usernameChangedAt` 是 `null` —— 那时**没有**名额限制，
              任何人都能改一次。传 `null` 下去，面板据此不显示那句「下次可修改」。
            */
            usernameNextEligibleAt:
              profile.usernameChangedAt === null
                ? null
                : formatDay(usernameChangeEligibleAt(profile.usernameChangedAt)),
            signature: profile.signature,
            gender: profile.gender,
            genderCustom: profile.genderCustom,
            websiteName: profile.websiteName,
            websiteUrl: profile.websiteUrl,
            githubUsername: profile.githubUsername,
            discordId: profile.discordId,
          }}
        />
      )}
    </div>
  );
}
