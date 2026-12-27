"use client";

import { FingerprintIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import * as React from "react";

import {
  ssoButtonLabel,
  ssoHref,
  type SsoEntry,
} from "@/lib/sso-entry";
import { cn } from "@/lib/utils";

/*
  「使用 XX 登录」—— 登录对话框与用户浮窗**共用同一个按钮**。

  ⚠️ **两处必须是同一个组件，不能各写一份。** 它们背后是同一条链路、
  同一句文案、同一个判据；分开写的第一天看不出问题，第二天改文案时就会漏一处，
  而漏掉的那处不会有任何报错 —— 只是某一处的名字与设置里那个对不上。

  ══════════════════════════════════════════════════════════════════════════
  为什么 `entry === null` 时渲染 `null`，而不是渲染一个灰按钮
  ══════════════════════════════════════════════════════════════════════════
  这两种状态说的不是一件事：

    · `null`        —— **这台站没有这个功能**（身份中心关着／没配好）。不摆。
    · 一个灰按钮     —— 「功能做了一半」。那是开发中的说法。

  ⚠️ 还有第三种：`entry.kind === "inline"` —— 功能**是好的**，只是它不走按钮
  这条路（见下面 `go()` 之前那一段）。三种状态各要各的处理，所以这里按 `kind`
  分支，而不是只判 `entry` 在不在。

  原来那两处占位（「使用统一账号登录 / 即将推出」）正是把这两件事混成了一件。
  一个开着身份中心的站长看到灰按钮，会以为是自己没配对；一个访客看到它，
  会以为这站还在施工。两种都是错的，而且都不好查。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 必须整页跳转，不能用 `router.push`
  ══════════════════════════════════════════════════════════════════════════
  `ssoHref()` 指向的是一个 **route handler**，它会 302：主站模式下去本站自己的
  `/authorize`，从站模式下**去站外**。`router.push` 是给站内导航用的，它拿一个
  302 到站外的响应没有意义。同一条注释见 `lib/binding-prompt.ts` 的
  `FEDERATION_LOGIN_PATH`。

  ── `return_to` 取当前路径 ──────────────────────────────────────────────
  用户是在读某一篇文章时被要求登录的，登完该回到那一篇。值本身在服务端还会被
  校验一遍（只接受站内相对路径）—— 客户端这里只是别让用户白跑一趟。
*/

export function SsoButton({
  entry,
  displayName,
  className,
}: {
  /**
   * 服务端算好的「该走哪条链路」。`null` = 这个站点没有这个功能。
   *
   * ⚠️ 它是 props 而不是在这里算的：判定要读库，而且「该信任哪台身份中心」
   * 是**服务端**的决定 —— 与 `loginChallenge` 同一条穿法（见 `site-header.tsx`
   * 里那段「为什么在顶栏算，而不是让对话框自己去问」）。
   */
  entry: SsoEntry;
  /** 设置 → 统一身份中心 → 文本设置 → 显示名。默认 `"iCe ID"`。 */
  displayName: string;
  className?: string;
}) {
  const pathname = usePathname();

  if (!entry) return null;

  /*
    ⚠️ **内联模式下没有按钮** —— 站内那个登录窗自己就是身份中心的表单。

    它返回 `null` 而不是一个「已内联」的说明，理由与下面 `entry === null` 那一段
    是同一条：这个组件是一个**按钮**，而那种状态下没有一个动作可做。要说的那句话
    属于登录窗（`AuthDialog` 会把标题与说明换掉），不属于一个按钮。

    📌 调用方**仍然要按 `entry` 判断整块渲不渲染**（见 `auth-dialog.tsx` 与
    `user-menu.tsx`）—— 不能让这里返回 `null` 而外面那圈分隔线照留。
  */
  if (entry.kind === "inline") return null;

  /*
    ⚠️ **`return_to` 必须是一个「人该落回来的页面」，不是 API 地址。**

    2026-09-13 实测撞到：日志里出现

        /api/identity/federation/login?return_to=%2Fapi%2Fidentity%2Ffederation%2Fcallback

    于是流程走通之后，回调把用户送回**它自己**（那时候参数已经没了）——
    又跑一次回调，判定「缺少必要参数」，用户看到一句莫名其妙的报错。
    而且他会陷在那里：那一步再点一次按钮，`return_to` 还是那个地址。

    上一个版本直接拿 `usePathname()` 当返回值，没有任何判据 —— 而它确实可能
    是 `/api/...`（从回调或错误页返回时落在那里）。**一个界面上的按钮不该把
    用户送回一个 route handler。**

    服务端那一半（`federation/login` 的 `safeReturnTo`）也补了同一条规则 ——
    两处都要，因为 `return_to` 是用户（或一个骗他点链接的人）能控制的参数。
  */
  const returnTo = pathname.startsWith("/api/") ? "/" : pathname;

  /*
    ⚠️ 这条链**不进外链检测**，而且是有判据的，不是碰巧。

    `ssoHref()` 拼出来的是本站的一个 route handler（`SSO_LOGIN_PATH`），所以渲染侧
    本来就不会把它当中转对象 —— 而**它 302 出去的那一跳**（到身份中心）属于
    `OutboundOrigin` 里的 `system`：站主把身份中心写进黑名单，意思不是「让我这个站
    登录不了」，所以那一类地址强制放行、名单管不着。

    两处落地：判定里 `system` 那一档先于名单，探针里钉着「系统地址进黑名单也照常
    放行」。将来做 OAuth 与支付接口时，那些入口按同一条处理 —— 用 `OutboundAnchor`
    的话传 `system`。
  */
  function go() {
    // 见上：这是整页跳转，不是站内导航。
    window.location.assign(ssoHref(returnTo));
  }

  return (
    <button
      type="button"
      onClick={go}
      className={cn(
        "flex w-full items-center justify-center gap-2 rounded-lg border border-border px-3 py-2",
        "text-xs font-medium text-foreground transition-colors",
        "hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        className,
      )}
    >
      {/*
        指纹图标是身份中心自己的图标（`lib/identity-console.ts` 那个
        `IconName` 里就是它），所以这里它与「统一身份」是同一个符号 ——
        而不是随便挑一个像登录的图标。
      */}
      <FingerprintIcon aria-hidden className="size-3.5" />
      {ssoButtonLabel(displayName)}
    </button>
  );
}
