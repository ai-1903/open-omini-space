"use client";

import { Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import * as React from "react";
import { useActionState } from "react";

import { useToast } from "@/components/feedback/toast";
import {
  CaptchaField,
  captchaFieldHasContent,
} from "@/components/security/captcha-field";
import { useChallenge } from "@/components/security/use-challenge";
import { SiteBackdrop } from "@/components/site-backdrop";
import { Input } from "@/components/ui/input";
import {
  adminLoginAction,
  signInWithSiteSession,
} from "@/lib/actions/auth";
import type { UserContract } from "@/lib/data/collections";
import type { ClientChallenge } from "@/lib/security/challenge";
import type { Background } from "@/lib/validation/background";
import { useMediaUrl } from "@/lib/media/url";
import { cn } from "@/lib/utils";

/**
 * 后台登录界面。
 *
 * 刻意做得极简：正中间一个头像，下面一个密码输入框，没有登录按钮，也没有
 * 用户名输入框 —— 回车即提交。理由是这个后台通常只有一两个管理员，让每个人
 * 每次都输入用户名只是噪音；而"后台入口"本身不该暴露谁拥有管理权限，所以
 * 用户名由服务端固定为第一个管理员（见 adminLoginAction）。
 *
 * 头像在未设置时用半透明占位，既是视觉锚点，也提示"这个账号还没设置头像"。
 */
/**
 * 玻璃面板的共用样式：半透明黑 + 大半径模糊 + 提高饱和度。
 *
 *
 * 用内联样式而不是 class，原因有二：
 *   1. `Input` 内置 `bg-transparent`，与自定义 utility 同处一层，胜负取决于
 *      CSS 源码顺序而非 class 属性顺序 —— 实测被它压掉。
 *   2. 颜色必须**与明暗主题无关**。这块玻璃压在一张背景图上，该深该浅由
 *      图片决定，不该被用户的主题偏好改写（之前用 `text-foreground` 就在
 *      深色主题下变成白字压白玻璃，直接读不出来）。
 *
 * 不加边缘高光：那种 `inset 0 1px 0` 的白色描边在深色玻璃上会显出一道亮边，
 * 反而脏；纯色块更干净。
 */
const GLASS: React.CSSProperties = {
  backgroundColor: "rgb(0 0 0 / 0.35)",
  backdropFilter: "blur(23px) saturate(180%)",
  WebkitBackdropFilter: "blur(23px) saturate(180%)",
};

export function AdminLogin({
  returnPath,
  admin,
  siteUser,
  background,
  challenge = null,
  captchaEnabled,
}: {
  /** 主管理员，用于显示头像与昵称。可能为 null（尚未设置）。 */
  admin: UserContract | null;
  /**
   * 当前**前台**会话的用户，可能与 `admin` 完全无关。
   * 只有它具备管理员角色时，才显示「使用 XX 登录」。
   */
  siteUser: UserContract | null;
  /** 站点背景配置。由服务端从 site_settings 读取。 */
  background: Background;
  /**
   * 这个入口要不要摆人机验证、摆哪一家。
   *
   * 后台登录的阈值出厂就比前台高（260 对 180）—— 它是这套东西里最值得护的一个入口：
   * 攻破它等于拿到整站。由 `dashboard/layout.tsx` 在服务端算好传下来。
   */
  challenge?: ClientChallenge | null;
  /**
   * 人机验证的总开关（`security.captcha.enabled`），由 `dashboard/layout.tsx` 在
   * 服务端读好传入。本组件为客户端组件，读不到设置。
   *
   * 该开关决定两件事，均只在「总开关开启」时与原有行为不同：
   *   1. 本格在本次无需验证时显示安全状态条（见 `CaptchaField` 的 `enabled`）；
   *   2. `flex justify-center` 包裹层是否出现。该层此前恒渲染，而验证控件在
   *      无验证要求时返回 null，中间因此空出一段（站主反馈的空行）。
   */
  captchaEnabled: boolean;
  returnPath: string;
}) {
  const toast = useToast();
  const searchParams = useSearchParams();
  const avatarUrl = useMediaUrl(admin?.avatarUrl);

  // 过期参数仅用于显示提示，是否可进入后台由服务端会话决定。
  const expiredNoticeShown = React.useRef(false);

  React.useEffect(() => {
    if (expiredNoticeShown.current) return;
    if (searchParams.get("session") !== "expired") return;

    expiredNoticeShown.current = true;

    toast.warning("登录状态已过期", "请重新登录后继续。");
  }, [searchParams, toast]);

  const [state, formAction, pending] = useActionState(adminLoginAction, null);
  const [siteUserBusy, setSiteUserBusy] = React.useState(false);

  const challengeState = useChallenge(
    challenge,
    state && !state.ok ? state.challenge : undefined,
  );

  /*
    本格是否渲染内容：判据与 `CaptchaField` 内部同一份（`captchaFieldHasContent`）。
    包裹层据此决定是否渲染，空行因此不再出现。
  */
  const showCaptchaField = captchaFieldHasContent(challengeState, captchaEnabled);

  // 整页进入后台，让服务端读取刚写入的后台会话。
  const handled = React.useRef(state);
  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;

    if (state?.ok) {
      toast.success("登录成功", "正在进入管理后台…");
      window.location.replace(returnPath);
    }
  }, [state, toast, returnPath]);

  const error = state && !state.ok ? state.message : null;

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center px-4">
      {/*
        背景来自 site_settings 里的 appearance.background —— 不写死图片地址，
        将来换成用户自定义背景时这里不用改。不叠遮罩层，对比度由前景的
        玻璃组件自己承担。
      */}
      <SiteBackdrop background={background} />

      {/*
        面板宽度：max-w-xs（20rem）。
        比 macOS 登录面板略宽 —— 那是桌面系统的原生尺寸感，搬到网页上偏窄，
        而输入框需要容纳足够多的字符。
      */}
      <div className="w-full max-w-xs">
        {/*
          头像：96px，是视觉重心。
          没有图片时显示玻璃圆框加首字母 —— 与输入框、按钮同一套质感。
        */}
        <div className="flex justify-center">
          <div
            style={GLASS}
            className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-full"
          >
            {admin?.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarUrl}
                alt=""
                className="size-full object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="text-3xl font-medium uppercase text-white/50"
              >
                {admin?.nickname.slice(0, 1) ?? "·"}
              </span>
            )}
          </div>
        </div>

        {/* 昵称：主要文字，用 P3 纯白。 */}
        {admin ? (
          <p className="text-p3-white mt-4 text-center text-[15px] font-medium">
            {admin.nickname}
          </p>
        ) : null}

        <form action={formAction} className="mt-5">
          {/*
            玻璃拟态输入框。

            高 h-10（40px）：比 macOS 的 36px 略高，适合网页上的触摸与鼠标
            操作，同时保持胶囊比例（20rem : 2.5rem = 8:1）。

            玻璃效果见文件顶部的 GLASS 常量：半透明黑底。文字用 P3 纯白
            （见 globals.css 的 text-p3-white），在暗玻璃上最亮。
            `rounded-full` 让两端成为半圆。
          */}
          <Input
            name="password"
            type="password"
            autoComplete="current-password"
            // 这是页面上唯一的输入框，自动聚焦省掉一次点击。
            autoFocus
            placeholder="密码"
            aria-label="密码"
            aria-invalid={Boolean(error)}
            style={GLASS}
            className={cn(
              "text-p3-white h-10 rounded-full border-transparent px-5 text-center text-sm",
              "focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-white/45",
              /*
                占位符（未激活的提示文字）用半透明白 + `lighten` 混合模式。

                `mix-blend-mode: lighten` 就是"提亮"：结果取背景与文字逐通道的
                较大值。压在暗玻璃上时，半透明白会被抬到更亮的一档，看起来像
                在发光，而不是一层灰蒙蒙的白。

                ::placeholder 能用这个属性 —— CSS 规范里它只允许少数字符属性，
                所以这点是实测确认过的（对同一样式分别渲染 normal 与 lighten，
                截图像素确实不同），不是想当然。
              */
              "placeholder:text-white/50 placeholder:mix-blend-lighten",
            )}
          />

          {/*
            没有登录按钮 —— 回车提交。用 form 的 action 而不是按钮，键盘用户
            在输入框里按 Enter 即可。加一个视觉隐藏的提交按钮只是为了满足
            浏览器的隐式提交行为。
          */}
          <button type="submit" className="sr-only" tabIndex={-1}>
            登录
          </button>

          {/*
            人机验证 / 安全状态条。

            它压在这块玻璃面板上，而三家控件的外观都不受我们控制（每家自己渲染一份
            自己的 iframe 或 Canvas）—— 所以它在这里是「一块方的东西贴在圆形玻璃上」。
            这是**刻意的取舍**：后台登录是这套东西里最该护住的入口，外观让位给它。
            站主也可以只给前台开验证、不给后台开（那是两个独立的开关）。

            包裹层只在内部确有内容时才渲染。该层此前恒渲染，而 `CaptchaField` 在
            「无验证要求」时返回 `null`，密码框与下方提示区之间因此空出一段（站主
            反馈的空行）。判据与内部共用 `captchaFieldHasContent`，不在此另写一份。
          */}
          {showCaptchaField ? (
            <div className="mt-3 flex justify-center">
              <CaptchaField
                state={challengeState}
                enabled={captchaEnabled}
              />
            </div>
          ) : null}

          {/* 错误与状态提示：次要信息，半透明白。 */}
          {error ? (
            <p
              role="alert"
              className="mt-3 flex items-start gap-1.5 px-1 text-xs text-white/75"
            >
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
              {error}
            </p>
          ) : null}

          {pending ? (
            <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-white/75">
              <Loader2Icon className="size-3.5 animate-spin" />
              验证中…
            </p>
          ) : null}
        </form>

        {/*
          前台已登录、且那个账号具备后台权限时，提供一个沿用该身份的入口 ——
          免去重复输入密码。

          条件看的是 `siteUser`（前台会话用户），不是 `admin`（主管理员）——
          这两者可能不是同一个人。服务端会再次校验角色，前端显示与否不构成
          安全边界。
        */}
        {siteUser && (siteUser.role === "admin" || siteUser.role === "editor") ? (
          <div className="mt-5 border-t border-white/20 pt-4">
            <SiteSessionButton
              nickname={siteUser.nickname}
              returnPath={returnPath}
              busy={siteUserBusy}
              setBusy={setSiteUserBusy}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 「使用 XX 登录」。
 *
 * 先查一次前台会话，有且具备管理员角色时才渲染 —— 否则按钮点下去必然失败，
 * 不如不显示。真正的判定仍在服务端。
 */
function SiteSessionButton({
  returnPath,
  nickname,
  busy,
  setBusy,
}: {
  nickname: string;
  returnPath: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const toast = useToast();

  async function handleClick() {
    setBusy(true);
    try {
      const result = await signInWithSiteSession();

      if (!result.ok) {
        toast.error("无法登录", result.message);
        return;
      }

      toast.success("登录成功", `以 ${result.data.nickname} 的身份进入后台。`);
      window.location.replace(returnPath);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2.5">
      <p className="text-center text-xs text-white/75">已检测到前台登录状态</p>
      {/*
        这里刻意用原生 <button> 而不是项目里的 <Button>。

        `<Button variant="outline">` 自带 `hover:bg-muted hover:text-foreground`，
        悬停时会把文字变成主题前景色 —— 在这块深色玻璃上就是"变黑"。而
        `cn()` 只拼接不做冲突合并，靠加 class 去覆盖它并不可靠（同层 utility
        的胜负取决于 CSS 源码顺序）。既然需求就是"不要任何悬停效果"，直接不继承
        那套样式最干净。
      */}
      <button
        type="button"
        style={GLASS}
        disabled={busy}
        onClick={() => void handleClick()}
        className={cn(
          "text-p3-white inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full text-sm font-normal",
          "border-0 outline-none",
          "focus-visible:ring-2 focus-visible:ring-white/45",
          "disabled:pointer-events-none disabled:opacity-60",
        )}
      >
        {busy ? <Loader2Icon className="size-4 animate-spin" /> : null}
        使用 {nickname} 登录
      </button>
    </div>
  );
}
