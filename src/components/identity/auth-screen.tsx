import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { AuthBackdrop } from "@/components/identity/auth-backdrop";
import { SiteIcon } from "@/components/site-icon";
import type { SiteIcons } from "@/lib/settings/chrome";
import type { LoginBackground, LoginLayout } from "@/lib/settings/login-screen";

/**
 * 授权屏与独立登录页的外壳：一层背景、一块内容区、一条可选页脚。
 *
 * 授权两屏不在 `(site)` 路由组里，因此不渲染站点页头页脚。一块孤零零的卡片浮在纯色
 * 背景上，看起来像页面没加载完；而一个不像正经页面的授权页，用户的第一反应是不敢点
 * 「允许」。背景层与安全也有关系：真正要防的是钓鱼，而钓鱼页面往往做得很像，本站越像
 * 一个正常的产品界面，用户就越有依据去分辨。
 *
 * 不传 `screen` 时保持授权屏原有的样子：弥散渐变、居中卡片、页脚写身份中心的名字。
 * 传入 `screen` 时按登录屏幕的配置渲染两侧或中心布局。
 *
 * 渐变是「弥散」的：两个大半径的径向光斑叠在主题色上，都从 `--primary` 取色。站长换了
 * 主题色，背景跟着变，不会留下一块对不上的装饰。
 */
export type AuthScreenLayout = {
  /** 排版：两侧或中心。 */
  mode: LoginLayout;
  /** 站点标题。 */
  title: string;
  /** 正方形站点图标，取自「通用 - 站点图标」。 */
  icons: SiteIcons;
  /** 横版图标。null 表示使用正方形图标。 */
  wideIcons: SiteIcons | null;
  /** 隐藏标题。两种布局都生效。 */
  hideTitle: boolean;
  /** 打勾列表。空数组表示不渲染。 */
  checklist: readonly string[];
  /** 独立页脚文案。null 表示不渲染页脚。 */
  footerText: string | null;
};

export function AuthScreen({
  children,
  footerNote,
  footerSignature,
  background = null,
  screen = null,
}: {
  children: ReactNode;
  /** 页脚里的一行小字。不传就不渲染，有些屏没什么可承诺的。 */
  footerNote?: string;
  /** 页脚右下角的署名（身份中心的名字）。 */
  footerSignature: string;
  /** 背景样式。不传时用弥散渐变。 */
  background?: LoginBackground | null;
  /** 登录屏幕的排版。不传时是授权屏原有的居中卡片。 */
  screen?: AuthScreenLayout | null;
}) {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-muted/40">
      {/*
        `aria-hidden` 与 `pointer-events-none` 都在背景层里：它纯装饰，既不该被读屏
        念出来，也不该拦住上面卡片的点击。
      */}
      <AuthBackdrop background={background ?? { type: "diffuse" }} />

      {screen ? (
        <ScreenBody screen={screen}>{children}</ScreenBody>
      ) : (
        <main className="relative flex flex-1 items-center justify-center px-4 py-10">
          {children}
        </main>
      )}

      {screen ? (
        screen.footerText ? (
          <footer className="relative px-4 pb-7 text-center">
            <p className="mx-auto max-w-2xl text-[11px] leading-relaxed text-muted-foreground/70">
              {screen.footerText}
            </p>
          </footer>
        ) : null
      ) : (
        <footer className="relative px-4 pb-7 text-center">
          <p className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground/80 uppercase">
            {footerSignature}
          </p>

          {footerNote ? (
            <p className="mx-auto mt-1.5 max-w-sm text-[11px] leading-relaxed text-muted-foreground/70">
              {footerNote}
            </p>
          ) : null}
        </footer>
      )}
    </div>
  );
}

/** 两侧与中心两种排版。 */
function ScreenBody({
  screen,
  children,
}: {
  screen: AuthScreenLayout;
  children: ReactNode;
}) {
  if (screen.mode === "center") {
    return (
      <main className="relative flex flex-1 flex-col items-center justify-center px-4 py-10">
        {/*
          中心布局：图标在左、标题在右，同一行。字号取本仓页面标题那一档
          （`text-2xl`，与设置页的 h1 同档），比两侧布局的 `text-xl` 大一档。
        */}
        <div className="mb-8 flex items-center justify-center gap-3">
          <Brand screen={screen} size="large" />
        </div>

        <div className="w-full max-w-md">{children}</div>
      </main>
    );
  }

  return (
    <main className="relative mx-auto grid w-full max-w-6xl flex-1 items-center gap-10 px-6 py-12 lg:grid-cols-2 xl:gap-16">
      <section className="flex flex-col items-center gap-8 text-center lg:items-start lg:text-left">
        <div className="flex flex-col items-center gap-3 lg:items-start">
          <Brand screen={screen} />
        </div>

        {/*
          打勾列表按管理员的要求只出现在两侧布局；中心布局的排版里没有它的位置，
          因此上层把 `checklist` 传成空数组，此处自然不渲染。
        */}
        {screen.checklist.length > 0 ? (
          <ul className="hidden space-y-2.5 lg:block">
            {screen.checklist.map((item) => (
              <li
                key={item}
                className="flex items-center gap-2.5 text-sm text-muted-foreground"
              >
                <CheckIcon className="size-4 shrink-0 text-primary" />
                {item}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="flex justify-center">
        <div className="w-full max-w-md">{children}</div>
      </section>
    </main>
  );
}

/**
 * 站点标志。横版图标按开关替换正方形图标；两者都缺时退回用 CSS 画的方块。
 *
 * `size` 只管排版上的轻重：两侧布局用基准档，中心布局用放大档。两档的取值都写在
 * 调用点旁边的组件里，避免同一个图标在三处各有一套尺寸。
 */
function Brand({
  screen,
  size = "base",
}: {
  screen: AuthScreenLayout;
  size?: "base" | "large";
}) {
  const large = size === "large";

  return (
    <>
      <SiteIcon
        icons={screen.wideIcons ?? screen.icons}
        slot="header"
        className={
          large
            ? "h-12 w-auto max-w-[14rem] object-contain"
            : "h-10 w-auto max-w-[12rem] object-contain"
        }
        markClassName={large ? "size-12 rounded-xl" : "size-10 rounded-xl"}
        dotClassName={large ? "size-3.5 rounded-[3px]" : "size-3 rounded-[3px]"}
      />

      {screen.hideTitle ? null : (
        <h1
          className={
            large
              ? "text-2xl font-semibold tracking-tight"
              : "text-xl font-semibold tracking-tight"
          }
        >
          {screen.title}
        </h1>
      )}
    </>
  );
}
