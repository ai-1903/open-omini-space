"use client";

import { LogOutIcon, SettingsIcon, UserIcon, UserPlusIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { AuthDialog } from "@/components/auth/auth-dialog";
import { SsoButton } from "@/components/auth/sso-button";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { logoutAction } from "@/lib/actions/auth";
import { USER_CENTER_ROOT } from "@/lib/account-nav";
import { announceAuthChange } from "@/lib/auth/broadcast";
import { loginPageHref } from "@/lib/auth/login-next";
import { useMediaUrl } from "@/lib/media/url";
import { loginSummary } from "@/lib/settings/login-screen";
import type { UserContract } from "@/lib/data/collections";
import type { ClientChallenge } from "@/lib/security/challenge";
import type { SsoEntry } from "@/lib/sso-entry";

/**
 * 公开页面顶栏最右侧的用户入口。
 *
 * 未登录时点开是一个 Popover，里面提供登录与注册两条路；无论点哪个都会在
 * 页面正中弹出同一个对话框，只是初始标签页不同。已登录时同一个 Popover
 * 显示简要信息与操作。
 *
 * 用 Popover 而不是直接弹窗：用户点这个图标时，多数情况下只是想确认一下
 * "我现在是谁"或者找退出，不该每次都糊一整个对话框在脸上。
 */
export type UserMenuMembershipBadge = {
  badgeLabel: string;
  badgeIcon: string;
  badgeColor: string;
};

export function UserMenu({
  user,
  allowRegistration = true,
  allowPasswordReset = false,
  captchaEnabled,
  loginChallenge = null,
  registerChallenge = null,
  ssoEntry = null,
  identityName = "iCe ID",
  loginEntry = "dialog",
  checklist = null,
}: {
  user: UserContract | null;
  membershipBadge?: UserMenuMembershipBadge | null;
  /**
   * 站内入口的登录形态，取自服务端 `resolveLoginEntry()`。
   *
   * `"dialog"` 就地弹登录窗；`"page"` 跳到独立登录页。默认值保持既有行为，页头把判定结果传进来即可。
   */
  loginEntry?: "dialog" | "page";
  /** 打勾列表的条目，交给对话框生成说明文案。由页头在服务端读好传下来。 */
  checklist?: readonly string[] | null;
  /** Comes from the settings registry — see `users.allowRegistration`. */
  allowRegistration?: boolean;
  /**
   * 人机验证的总开关（`security.captcha.enabled`），由 `SiteHeader` 在服务端读好传入。
   *
   * 该开关决定登录窗中该格「本次无需验证时显示安全状态条，还是完全不显示」。
   * 本组件为客户端组件，读不到设置。验证挑战仍由下方两项决定。
   */
  captchaEnabled: boolean;
  /**
   * 人机验证，登录与注册各一份。由 `SiteHeader` 在服务端算好 —— 这个组件是客户端
   * 组件，它没法自己去问（问了就等于让客户端决定该摆哪一家）。
   */
  loginChallenge?: ClientChallenge | null;
  registerChallenge?: ClientChallenge | null;
  /**
   * 要不要在登录框里显示「忘记密码」。
   *
   * ⚠️ 判据是服务端的 `security.email.verifyOnReset`（默认关）。关着时那条链路会被
   * 服务端一律拒绝，摆一个点进去只看得到「此功能当前未启用」的链接比不摆更差。
   */
  allowPasswordReset?: boolean;
  /**
   * 统一身份登录入口。`null` = 这个站点没有这个功能 —— 浮窗里那一块不渲染。
   *
   * ⚠️ 同样必须由 `SiteHeader` 在服务端算好（见 `lib/identity/sso-entry.ts`）。
   * 客户端算不了：那要读库，而且「该信任哪台身份中心」是服务端的决定。
   */
  ssoEntry?: SsoEntry;
  /**
   * 身份中心的显示名（设置 → 统一身份中心 → 文本设置）。
   * **不写死 `"iCe ID"`** —— 那个设置项自己的说明就是「不一定叫 iCe ID」。
   */
  identityName?: string;
}) {
  const toast = useToast();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [tab, setTab] = React.useState<"login" | "register">("login");
  const [signingOut, setSigningOut] = React.useState(false);

  function openAuth(next: "login" | "register") {
    setTab(next);
    setDialogOpen(true);
  }

  async function handleLogout() {
    setSigningOut(true);
    try {
      const result = await logoutAction();
      if (result.ok) {
        toast.success("已退出登录");
        /*
          ⚠️ 通知**别的标签页**：那边右上角还写着你的昵称，而它自己不会知道。

          ⚠️ 它**不是**「在这一页执行退出」—— 退出是 `logoutAction` 做的事。
          这条通道唯一的用处是让别的标签页再问一次服务端。见 `broadcast.ts`。
        */
        announceAuthChange();
      }
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={user ? `已登录：${user.nickname}` : "登录或注册"}
            >
              <Avatar user={user} />
            </Button>
          }
        />

        <PopoverContent align="end" className="w-64 p-0">
          {user ? (
            <SignedIn
              user={user}
              onLogout={handleLogout}
              busy={signingOut}
            />
          ) : (
            <SignedOut
              onSelect={openAuth}
              allowRegistration={allowRegistration}
              ssoEntry={ssoEntry}
              identityName={identityName}
              loginEntry={loginEntry}
              checklist={checklist}
            />
          )}
        </PopoverContent>
      </Popover>

      <AuthDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        defaultTab={tab}
        allowRegistration={allowRegistration}
        allowPasswordReset={allowPasswordReset}
        captchaEnabled={captchaEnabled}
        loginChallenge={loginChallenge}
        registerChallenge={registerChallenge}
        ssoEntry={ssoEntry}
        identityName={identityName}
        checklist={checklist}
        key={tab}
      />
    </>
  );
}

/** 头像。没有图片时用首字母占位，比一个通用剪影更能区分用户。 */
function Avatar({ user }: { user: UserContract | null }) {
  const avatarUrl = useMediaUrl(user?.avatarUrl);

  if (!user) {
    return <UserIcon className="size-4" />;
  }

  if (user.avatarUrl) {
    return (
      // 用户上传的图片走普通 img：文件在 public/ 下，路径由服务端生成。
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        className="size-5 rounded-full object-cover ring-1 ring-foreground/10"
      />
    );
  }

  return (
    <span
      aria-hidden
      className="grid size-5 place-items-center rounded-full bg-muted text-[10px] font-medium uppercase"
    >
      {user.nickname.slice(0, 1)}
    </span>
  );
}

function SignedOut({
  onSelect,
  allowRegistration,
  ssoEntry,
  identityName,
  loginEntry,
  checklist,
}: {
  onSelect: (tab: "login" | "register") => void;
  allowRegistration: boolean;
  ssoEntry: SsoEntry;
  identityName: string;
  loginEntry: "dialog" | "page";
  checklist: readonly string[] | null;
}) {
  /*
    「关闭登录窗」时，登录与注册两条路都落到独立登录页：独立页里两个标签页都在，
    站内不必再摆两枚各开一次弹窗的按钮。
  */
  const toPage = loginEntry === "page";

  return (
    <div className="p-2">
      <div className="px-2 py-2">
        <p className="text-sm font-medium">还没有登录</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {loginSummary(checklist)}
        </p>
      </div>

      <div className="flex flex-col gap-1 pt-1">
        {toPage ? (
          <>
            <Button
              size="sm"
              className="justify-start"
              nativeButton={false}
              render={
                <Link href={loginPageHref()}>
                  <UserIcon data-icon="inline-start" />
                  登录
                </Link>
              }
            />
            {allowRegistration ? (
              <Button
                size="sm"
                variant="outline"
                className="justify-start"
                nativeButton={false}
                render={
                  <Link href={loginPageHref()}>
                    <UserPlusIcon data-icon="inline-start" />
                    注册新账号
                  </Link>
                }
              />
            ) : null}
          </>
        ) : (
          <>
            <Button
              size="sm"
              className="justify-start"
              onClick={() => onSelect("login")}
            >
              <UserIcon data-icon="inline-start" />
              登录
            </Button>
            {allowRegistration ? (
              <Button
                size="sm"
                variant="outline"
                className="justify-start"
                onClick={() => onSelect("register")}
              >
                <UserPlusIcon data-icon="inline-start" />
                注册新账号
              </Button>
            ) : null}
          </>
        )}
      </div>

      {/*
        ⚠️ 整块**按 `ssoEntry` 决定渲染与否**，不能让 `SsoButton` 自己返回
        `null` 而外面那圈边框照留 —— 那样一个没开身份中心的站点会看到一条
        悬空的横线。

        📌 内联模式下也整块不渲染：那种模式里上面那个「登录」按钮打开的窗子
        本身就是身份中心的表单，再摆一个「使用 XX 登录」等于给了同一个动作
        两个入口，而它们长得像是两件不同的事。
      */}
      {ssoEntry && ssoEntry.kind !== "inline" ? (
        <div className="mt-2 border-t border-border/60 pt-2">
          <SsoButton entry={ssoEntry} displayName={identityName} />
        </div>
      ) : null}
    </div>
  );
}

function SignedIn({
  user,
  onLogout,
  busy,
}: {
  user: UserContract;
  onLogout: () => void;
  busy: boolean;
}) {
  const avatarUrl = useMediaUrl(user.avatarUrl);

  return (
    <div className="p-2">
      <div className="flex items-center gap-2.5 px-2 py-2">
        {user.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            className="size-9 rounded-full object-cover ring-1 ring-foreground/10"
          />
        ) : (
          <span
            aria-hidden
            className="grid size-9 place-items-center rounded-full bg-muted text-sm font-medium uppercase"
          >
            {user.nickname.slice(0, 1)}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-sm font-medium">{user.nickname}</p>
          </div>
          <p className="truncate text-[11px] text-muted-foreground">
            @{user.username} · #{user.uid}
          </p>
        </div>
      </div>

      <Separator />

      <div className="flex flex-col gap-0.5 pt-1">
        {/*
          ⚠️ **对所有登录用户可见**，不带角色判断 —— 这一条与下面「管理后台」正相反。

          用户中心是「全站用户都能自助」的落点（普通用户进不了 `/dashboard`，
          那里限 admin/editor），所以把它也关进角色判断里，就等于**又把它藏起来一次**，
          而这次藏起来的恰好是它唯一的目标读者。
        */}
        {/*
          ⚠️ 它是**两个**入口，不是一个。

          「用户中心」去 `/account/user-center`（地址里不带 uid —— 那是谁由会话
          决定），「我的主页」去 `/account/id/<uid>`（那一页谁都能看）。此前它们
          是同一个地址，因为用户中心的根恰好就是那页主页 —— 而那个合并正是这次
          要拆掉的东西：别人的主页上不该挂着我自己的设置入口。
        */}
        <Button
          size="sm"
          variant="ghost"
          className="justify-start"
          nativeButton={false}
          render={
            <Link href={USER_CENTER_ROOT}>
              <UserIcon data-icon="inline-start" />
              用户中心
            </Link>
          }
        />

        <Button
          size="sm"
          variant="ghost"
          className="justify-start"
          nativeButton={false}
          render={
            <Link href={`/account/id/${user.uid}`}>
              <UserIcon data-icon="inline-start" />
              我的主页
            </Link>
          }
        />

        {(user.role === "admin" || user.role === "editor") && (
          /*
            新标签页打开是有意例外：站内导航默认沿用当前标签页，而后台是另一个
            工作区，保留前台页面便于在两边之间往返。
          */
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            nativeButton={false}
            render={
              <Link href="/dashboard" target="_blank" rel="noopener noreferrer">
                <SettingsIcon data-icon="inline-start" />
                管理后台
              </Link>
            }
          />
        )}

        <Button
          size="sm"
          variant="ghost"
          className="justify-start text-muted-foreground"
          onClick={onLogout}
          disabled={busy}
        >
          <LogOutIcon data-icon="inline-start" />
          {busy ? "退出中…" : "退出登录"}
        </Button>
      </div>
    </div>
  );
}
