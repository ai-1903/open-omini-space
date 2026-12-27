import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { permanentRedirect } from "next/navigation";
import localFont from "next/font/local";

import { BrandConsoleMark } from "@/components/brand-console-mark";
import { ModalProvider } from "@/components/feedback/modal";
import { ToastProvider } from "@/components/feedback/toast";
import { SystemThemeSync } from "@/components/system-theme-sync";
import { ThemeProvider } from "@/components/theme-provider";
import { getAppearance } from "@/lib/appearance";
import { IS_INSIDER } from "@/lib/channel";
import { UiLogReporter } from "@/components/perf/ui-log-reporter";
import { TintHue } from "@/components/site/tint-hue";
import { tintHueFor } from "@/lib/site-tint";
import { themeStrengths } from "@/lib/theme/presets";
import { iconSources } from "@/lib/settings/chrome";
import { themeCss } from "@/lib/settings/theme";
import { getSiteConfig, getSiteIcons } from "@/lib/site-settings";
import { cn } from "@/lib/utils";
import { resolveCanonicalRedirect } from "@/lib/site-host";
import { browserEngine } from "@/lib/browser-engine";
import { PATHNAME_HEADER } from "@/proxy";
import "./globals.css";

/*
  全站默认英文字体 Lexend Deca（站主指定的参考项目 VermilionVoid 即采用该字体）。
  英文另有系统字体与 Inter 两档，标题、正文与控制台可分别选择。三档共用
  同一套系统回退链，中文与等宽字体的回退顺序各自独立，不随该设置项变化。

  中文字体与等宽字体的回退顺序不在 next/font 定义：next/font 仅负责把各套拉丁字面
  送到浏览器；完整 font-family 表在 globals.css 的 `--app-font-sans` /
  `--app-font-heading` / `--app-font-mono` 中，可在该处一次写清系统字体顺序。

  字面随仓库自带（`src/app/fonts/`），不再由构建期从 fonts.googleapis.com
  拉取。Docker 构建环境到 Google Fonts 的连接不稳定，构建期拉字体会让镜像构建
  偶发失败；自托管后构建不依赖外网。各套字体均为 SIL Open Font License 1.1，
  许可证原文在同目录的 `OFL-*.txt`。
*/
const lexendDeca = localFont({
  src: "./fonts/lexend-deca-latin.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-lexend-deca",
  display: "swap",
});
const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter",
  display: "swap",
});
const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "100 800",
  style: "normal",
  variable: "--font-jetbrains-mono",
  display: "swap",
});
const ibmPlexMono = localFont({
  src: [
    {
      path: "./fonts/ibm-plex-mono-latin-400.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/ibm-plex-mono-latin-500.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/ibm-plex-mono-latin-600.woff2",
      weight: "600",
      style: "normal",
    },
  ],
  variable: "--font-ibm-plex-mono",
  display: "swap",
});
const ibmPlexSans = localFont({
  src: "./fonts/ibm-plex-sans-latin.woff2",
  weight: "100 700",
  style: "normal",
  variable: "--font-ibm-plex-sans",
  display: "swap",
});
const outfit = localFont({
  src: "./fonts/outfit-latin.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-outfit",
  display: "swap",
});

/**
 * 站点级的 metadata，全部来自设置。
 *
 * ── 为什么这里必须是 `generateMetadata` 而不是一个常量 ──────────────────
 * 在它变成函数之前，`<title>` 与 `<meta name="description">` 取自 `lib/site.ts`
 * 里硬编码的那几个常量 —— 也就是说后台改「站点名称」只影响页头和页脚，浏览器标签页
 * 上纹丝不动。同一个站名在两个地方各有一个来源，正是这个文件要消掉的东西。
 *
 * ── 为什么可以放心在这里读库 ────────────────────────────────────────────
 * `getSiteConfig` 与 `getSiteIcons` 都会吞掉数据库错误并回退到默认值。这一点在这里
 * 比在任何地方都要紧：根布局在每个路由上都渲染，包括 `next build` 在**没有数据库的
 * 机器上**预渲染 `/_not-found` 的时候。让构建因为读不到一个站名而失败，是明显错误的
 * 取舍。
 *
 * 设置改动靠保存时那句 `revalidatePath("/", "layout")` 传播，那条路径从设置系统
 * 第一天起就在用。
 *
 * ⚠️ 这里**曾经**写着「读取链路里没有 `connection()` 也没有 `cookies()`，所以页面
 * 照旧可以静态生成」。那句话早就不成立了 —— 下面为了拿路径调了 `headers()`，而
 * `headers()` 一调，整个子树就只能按请求渲染。实测 98 个路由全部是 `ƒ`，没有一个 `○`。
 * 留着那句话的害处是：下一个想优化首屏的人会照着它去查为什么静态生成没生效。
 */
export async function generateMetadata(): Promise<Metadata> {
  const [config, icons] = await Promise.all([getSiteConfig(), getSiteIcons()]);

  /*
    两张 favicon 一次算出来 —— 同步开关与回退规则在 `iconSources` 里，页头页脚读的
    也是同一个函数。同步打开时这两个值相等，下面那个 `!==` 判断自然就不输出深色那条
    `<link>` 了，不需要为它单独写一个分支。
  */
  const { light: favicon, dark: faviconDark } = iconSources(icons, "favicon");

  return {
    /*
      没有它，og:image 与 favicon 这类相对地址会被 Next 原样输出，社交平台拿到一个
      自己解析不了的路径。`site-settings` 里的 `absoluteUrl` 已经保证这里永远是一个
      能被 `new URL` 解析的绝对地址 —— 这一步不能省，Next 拿到非法地址会直接抛错，
      一个填错的设置项不该让整个站点无法构建。
    */
    metadataBase: new URL(config.url),

    title: {
      default: config.title,
      template: `%s · ${config.title}`,
    },
    description: config.description,

    keywords: config.keywords
      ? config.keywords
          .split(/[,，]/)
          .map((word) => word.trim())
          .filter(Boolean)
      : undefined,

    /*
      关闭收录时输出 noindex。`undefined` 表示「用框架默认值」—— 也就是允许收录，
      这正是开关打开时的正确行为，所以这里不需要显式写 index: true。
    */
    robots: config.indexable ? undefined : { index: false, follow: false },

    /*
      只有真的配了 favicon 才输出 `icons`。留空时整个字段消失，浏览器退回它自己的
      默认行为 —— 那比给一个指向空地址的 `<link>` 好。
    */
    icons: favicon
      ? {
          icon: [
            { url: favicon, sizes: "any" },
            ...(faviconDark && faviconDark !== favicon
              ? [
                  {
                    url: faviconDark,
                    media: "(prefers-color-scheme: dark)",
                  },
                ]
              : []),
          ],
          // iOS 添加到主屏幕用的那张不支持按深浅色切换，固定用浅色那张。
          apple: favicon,
        }
      : undefined,

    openGraph: {
      type: "website",
      siteName: config.title,
      title: config.title,
      description: config.description,
      url: config.url,
      images: config.shareImage ? [{ url: config.shareImage }] : undefined,
    },

    /*
      Twitter/X 的卡片。不用 `summary_large_image` 却在设置里选了它也没关系 ——
      `cardType` 的值域由注册表的 select 限定，读出来只有两种可能。
    */
    twitter: {
      card: config.cardType,
      title: config.title,
      description: config.description,
      images: config.shareImage ? [config.shareImage] : undefined,
    },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  /*
   * The appearance settings are read here, in the root layout, because their
   * effects are global: the brand colour has to reach every page, including
   * ones that never ask for a setting.
   *
   * `getAppearance` degrades to defaults rather than throwing — this layout
   * renders on every route, including at build time on a machine with no
   * database, and failing to build because a colour could not be read would be
   * a poor trade. See the note in `lib/appearance.ts`.
   */
  const appearance = await getAppearance();

  /*
    这一页的色相。

    地址从中间件写的那个请求头读（见 `lib/site-tint.ts` 里「为什么在服务端算」）。
    读不到时退回根路径 —— 那给的是首页那一个色，而不是一个没有颜色的页面。
  */
  const requestHeaders = await headers();
  const pathname = requestHeaders.get(PATHNAME_HEADER) ?? "/";

  /*
    渲染引擎写在 `<html>` 上，供菜单栏底色的分流用。

    见 `lib/browser-engine.ts`：WebKit 保留滚动时间线，其余引擎改由滚动阈值加
    CSS 过渡完成同一件事。在服务端判、CSS 一次决定，组件本身不认识引擎。
  */
  const engine = browserEngine(requestHeaders.get("user-agent"));

  /*
    域名对不上就把人送回「站点地址」那个域名。

    ⚠️ 它必须在这里，也就是**所有页面之上** —— 布局是唯一一个每个页面都经过、
    而路由处理器（`/api/*`、`/.well-known/*`、`rss.xml`、`sitemap.xml`、上传的媒体）
    都不经过的地方。那正好是我们要豁免的那一批，天然免疫，不必逐个列出来。
    理由与判据见 `lib/site-host.ts`。

    ⚠️ `permanentRedirect` 会抛一个特殊错误，Next 接住它变成 308。所以它必须在
    任何会吞掉异常的东西**之外** —— 别把它包进 try/catch。
  */
  const canonical = await resolveCanonicalRedirect(pathname);

  if (canonical !== null) permanentRedirect(canonical);

  /*
    这一页的色相。**服务端这里永远是按地址算出来的那个确定值。**

    ⚠️ 随机**不在这里** —— 这里每渲染一次就调一次随机，而 RSC 刷新（实时通知、
    `router.refresh()`、保存后的 revalidate）也会重跑布局。后果是站主待在一个页面
    里不动，只要有一条实时消息进来，整页辉光就换一个色，看起来像坏了。

    晨昏主题那份「每次刷新换一个颜色」挪到了客户端的 `TintHue`：它只在挂载与
    路径变化时跑，两件都不是 RSC 刷新。那个组件会覆盖这个变量。
  */
  const tintHue = tintHueFor(pathname);

  /*
    把综合强度拆成各处要用的百分数，深浅两档**各算一遍**。

    ⚠️ 深浅两档都写成变量、由 CSS 去挑，而不是在这里判一次当前是哪一档。
    这里是服务端，而主题档位可以在客户端切换（跟随系统 / 强制浅色 / 强制深色）——
    在服务端判的话，用户一切换主题，那一整套强度就停在首屏那一刻的值上，
    而页面看起来「除了底色，别的都跟着变了」。

    ⚠️ 拆分比例只写在 `lib/theme/presets.ts` 一处。CSS 那边只做「按档位取值」，
    不重复一份比例 —— 两份迟早会对不上，而对不上的表现是「调了滑块，有一处不动」。
  */
  const tintLight = themeStrengths(appearance.tint.intensityLight);
  const tintDark = themeStrengths(appearance.tint.intensityDark);
  // `cache()` 包着，所以这里与 `generateMetadata` 里那次是同一个查询。
  const config = await getSiteConfig();

  return (
    <html
      /*
        从设置里读，而不是写死。这个属性是搜索引擎与读屏软件判断页面语言的依据 ——
        一个中文站点对外声明 "en" 会被持续误判，而它过去正是写死的。
      */
      lang={config.language}
      // `suppressHydrationWarning` is required by next-themes: the class it
      // writes is set before React hydrates, so the server and client markup
      // legitimately differ on that one attribute.
      suppressHydrationWarning
      /*
        Read by the rules at the bottom of `globals.css`. Attributes rather than
        classes, so they do not collide with the theme's `.dark`.

        `data-radius` is the one that also drives a structural rule: at the
        `pill` level, buttons and menu options go fully round while everything
        else keeps a finite radius derived from `--radius`.
      */
      data-blur={appearance.blurEnabled ? "on" : "off"}
      data-skeleton={appearance.skeletonEnabled ? "on" : "off"}
      data-latin-font={appearance.latinFont}
      data-heading-font={appearance.headingFont}
      data-body-font={appearance.bodyFont}
      data-mono-font={appearance.monoFont}
      /*
        ⚠️ 加载这三项也走 data 属性，与骨架屏那一条同一个理由：加载动画是
        **纯客户端**的东西（它出现在水合之前），在那儿再读一次设置就会有两个来源，
        而两个来源迟早不一致。挂在 `<html>` 上，CSS 一次决定，组件本身不认识设置。
      */
      data-loader={appearance.loaderStyle}
      data-loading-bar={appearance.loadingBar ? "on" : "off"}
      data-loading-quote={appearance.loadingQuote ? "on" : "off"}
      data-loading-brand={appearance.loadingBrandColor ? "on" : "off"}
      data-radius={appearance.radius}
      /* 引擎粗判，只给菜单栏底色分流用。见 lib/browser-engine.ts。 */
      data-engine={engine}
      data-tint={appearance.tint.presetId}
      style={
        {
          "--tint-hue": tintHue,
          /* 辉光强度：一个不带单位的数，CSS 那边除以一百当不透明度用。 */
          "--loading-glow": appearance.loadingGlow,
          "--tint-glow-light": `${tintLight.glow}%`,
          "--tint-glow-dark": `${tintDark.glow}%`,
          "--tint-wash-light": `${tintLight.wash}%`,
          "--tint-wash-dark": `${tintDark.wash}%`,
          "--tint-card-light": `${tintLight.card}%`,
          "--tint-card-dark": `${tintDark.card}%`,
          "--tint-modal-light": `${tintLight.modal}%`,
          "--tint-modal-dark": `${tintDark.modal}%`,
        } as React.CSSProperties
      }
      className={cn(
        "font-sans antialiased",
        lexendDeca.variable,
        inter.variable,
        jetbrainsMono.variable,
        ibmPlexMono.variable,
        ibmPlexSans.variable,
        outfit.variable,
      )}
    >
      <head>
        {/*
          The brand and semantic colours, as custom properties.
          `themeCss` only ever emits `#rrggbb` values — the `color` control and
          `getAppearance` both check, and neither trusts the other. That is what
          makes writing this into a <style> tag safe; raw settings never are.
        */}
        <style
          dangerouslySetInnerHTML={{ __html: themeCss(appearance.theme) }}
        />
      </head>

      <body className="min-h-dvh">
        {/* 晨昏那一份随机色相。只在挂载与路径变化时跑，见那个组件的文件头。 */}
        <TintHue enabled={appearance.tint.presetId === "morning"} />

        {/* 控制台品牌水印：每次整页加载打印一次，客户端导航不重复。 */}
        <BrandConsoleMark />

        {/*
          内测产物才收集前台日志。收的那一端在正式版里是 404，两端同一条判据：
          app/api/logs/ui/route.ts 开头那一段解释了三道闸。
        */}
        {IS_INSIDER ? <UiLogReporter /> : null}
        <ThemeProvider
          attribute="class"
          defaultTheme={appearance.themeMode}
          enableSystem
          disableTransitionOnChange
        >
          {/* 「跟随系统」那一档的实时同步。理由见那个组件的文件头。 */}
          <SystemThemeSync />
          {/* Toast and modal live at the root so both the dashboard and any
              future public-page interaction can reach them. */}
          <ToastProvider>
            <ModalProvider>{children}</ModalProvider>
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
