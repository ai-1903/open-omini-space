import type { ReactNode } from "react";

import Image from "next/image";

import { Reveal } from "@/components/reveal";
import { SocialLinks } from "@/components/social-links";
import type { Hero as HeroConfig, HeroMedia } from "@/lib/settings/hero";
import type { SocialEntry } from "@/lib/settings/chrome";
import { cn } from "@/lib/utils";

/**
 * 首页 Hero。
 *
 * 首页与后台的 Hero 编辑器共用这一个组件 —— 编辑器顶部那块示意图就是它，只是换了
 * 容器尺寸。抄一份「看起来差不多」的预览会便宜一些，但 Hero 有「两种形态 × 两种媒体
 * × 两种底色」的组合，抄出来的那一份迟早会在某个组合上与真页面走散，而那种走散很难
 * 靠肉眼发现（要刚好切到那一组设置才知道）。
 *
 * ── 两种形态的版心不一样 ────────────────────────────────────────────────
 * 横幅自带版心（`max-w-5xl` 居中），全屏海报铺满视口宽度。所以首页把这个组件放在
 * `<main>` **之外** —— 否则全屏海报会被 `max-w-5xl` 夹住，靠负边距去撬出来又会在
 * 滚动条宽度上出错。横幅的版心由它自己负责，看上去与原来完全一样。
 */

export function Hero({
  hero,
  siteName,
  tagline,
  social = [],
  liveText,
  preview = false,
  showFullscreenMedia = true,
}: {
  hero: HeroConfig;
  siteName: string;
  tagline: string;
  /** 首屏海报底部那一排社交入口。横幅形态不用它。 */
  social?: readonly SocialEntry[];
  /**
   * 首屏海报上那一言，摆在社交图标**上方**。
   *
   * ⚠️ 是一段**已经渲染好的节点**，不是一个开关、也不是在这一层去取的数。
   * 这个组件同时是**后台 Hero 编辑器的示意图**（`preview` 那个开关）—— 在那一侧，
   * 编辑的是 Hero，不该顺带去查一次一言，更不该把一条真的一言摆进示意图里。
   * 所以数据由首页取、由首页组装，这里只负责把它摆在正确的位置上。不传就没有。
   */
  liveText?: ReactNode;
  /**
   * 后台示意图模式。
   *
   * 只改两处尺寸相关的东西：全屏海报的高度换成固定的一个值（否则它会在后台里占满
   * 一整个视口），以及图片不抢占加载优先级。**不改任何布局规则** —— 两种形态的排布、
   * 遮罩、底色在这个模式下与线上完全一致。
   */
  preview?: boolean;
  /** 块视图已提供全屏背景时，海报仅呈现遮罩与前景内容。 */
  showFullscreenMedia?: boolean;
}) {
  if (hero.form === "fullscreen") {
    return (
      <FullscreenPoster
        hero={hero}
        social={social}
        liveText={liveText}
        preview={preview}
        showMedia={showFullscreenMedia}
      />
    );
  }

  return (
    <Banner hero={hero} siteName={siteName} tagline={tagline} preview={preview} />
  );
}

/* -------------------------------------------------------------------------- */
/* 横幅                                                                        */
/* -------------------------------------------------------------------------- */

function Banner({
  hero,
  siteName,
  tagline,
  preview,
}: {
  hero: HeroConfig;
  siteName: string;
  tagline: string;
  preview: boolean;
}) {
  const hasBackdrop = hero.backdrop !== "none";

  return (
    /*
     * 底色铺在 **section 上**，而不是那张圆角卡片里。
     *
     * 卡片里的图片仍然是原来的裁切铺满（`object-cover`），底色是给整个栏目当背景的
     * —— 它在卡片四周的留白里显出来，像一层从画面里漫出来的光。铺进卡片里就看不到了
     * （图把卡片填满了），而做成「图片不铺满、露出底色」则等于换掉了原来那张图的呈现
     * 方式，那是另一回事。
     */
    <section
      className={cn(
        "relative isolate overflow-hidden px-4 pt-12 sm:px-6 sm:pt-16",
        // 底部这份留白是给底色留的：只留上面那点 `pt`，底色只会从卡片上方漏出来
        // 一条。没有底色时不留 —— 那样多出来的空白就真的只是空白。
        hasBackdrop && "pb-6 sm:pb-8",
      )}
    >
      <BannerBackdrop hero={hero} />

      <div className="relative mx-auto w-full max-w-5xl">
        <Reveal>
          {/* Squarer on phones, cinematic from `sm` up — a 21:9 banner is
              only ~150px tall at 390px wide, which crops the artwork badly. */}
          <div className="relative aspect-[3/2] overflow-hidden rounded-2xl ring-1 ring-foreground/10 sm:aspect-[21/9]">
            <HeroMediaBlock media={hero.media} preview={preview} />

            {/*
              Two overlays: a wash that ties the image to the page palette,
              and a bottom gradient so the caption stays legible no matter
              how bright that part of the artwork is.
            */}
            <div className="absolute inset-0 bg-foreground/[0.06]" />
            <div className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/55 to-transparent" />

            <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-2 p-5 sm:p-7">
              <p className="text-poster text-sm font-medium">{tagline}</p>
              <p className="text-poster-muted text-[11px] tracking-[0.14em] uppercase">
                {siteName}
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/**
 * 横幅所在栏目的通栏底色。
 *
 * 「弥散」是把同一份媒体放大、模糊后铺满整个 section。视频的弥散版取它的**封面图**
 * 而不是视频本身 —— 把同一段视频渲染两遍（一遍清晰一遍模糊）意味着两路解码，代价
 * 明显不值得。视频没有封面时退回纯色。
 */
function BannerBackdrop({ hero }: { hero: HeroConfig }) {
  // 「无效果」：什么都不铺，section 之外就是页面本身的底色。
  if (hero.backdrop === "none") return null;

  const diffuseSrc =
    hero.media.type === "video" ? hero.media.poster : hero.media.src;

  if (hero.backdrop === "color" || diffuseSrc === "") {
    return (
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ backgroundColor: hero.backdropColor }}
      />
    );
  }

  return (
    <div
      aria-hidden
      // `scale-125` 把模糊产生的透明软边推到 section 之外，否则边缘会透出页面底色。
      // 地址用 JSON.stringify 包住再拼进 url()：它已经过 `mediaSrcSchema` 的白名单
      // （站内路径或 http(s)），这是第二道 —— 一个带引号或括号的地址不该能改写这条
      // 声明的其余部分。
      className="absolute inset-0 scale-125 bg-cover bg-center blur-2xl saturate-150"
      style={{ backgroundImage: `url(${JSON.stringify(diffuseSrc)})` }}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* 全屏海报                                                                     */
/* -------------------------------------------------------------------------- */

function FullscreenPoster({
  hero,
  social,
  liveText,
  preview,
  showMedia,
}: {
  hero: HeroConfig;
  social: readonly SocialEntry[];
  liveText?: ReactNode;
  preview: boolean;
  showMedia: boolean;
}) {
  return (
    <section
      className={cn(
        "relative isolate flex w-full flex-col overflow-hidden",
        preview
          ? "h-72 rounded-xl"
          : /*
             * 减掉页头的高度，而不是整屏 `100svh`。
             *
             * 海报是页头的下一个兄弟节点，整屏高会连同页头一起超出视口 —— 首屏底部
             * 那截永远看不到，而社交入口正好在那里。
             *
             * 变量由 `(site)/layout.tsx` 挂在共同祖先上（兄弟节点之间不继承），
             * `globals.css` 的 `:root` 里另有一份兜底值，所以单独渲染这个组件时这条
             * `calc` 也不会算废。
             */
            "min-h-[calc(100svh_-_var(--site-header-h))]",
      )}
    >
      {showMedia ? (
        <div className="absolute inset-0">
          <HeroMediaBlock media={hero.media} preview={preview} />
        </div>
      ) : null}

      {/* 压暗 + 底部渐变：海报文字是白色的，底图亮度不可控。 */}
      <div className="absolute inset-0 bg-black/35" />
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/70 to-transparent" />

      {/*
        `flex-1` 让这一层吃掉页头与社交行之间的剩余高度，于是「左文字 / 右头像」在
        那片空间里垂直居中 —— 少了它，底部那排社交入口会把文字往上顶。
      */}
      <div className="relative mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-10 sm:px-10">
        {/*
          窄屏是一列居中，宽屏回到左右分列。

          头像在 DOM 里排在文字**之前**，所以 `flex-col` 时它天然落在最上面，
          正好是「头像 - 标题 - 副标题」那个自上而下的次序；宽屏用
          `sm:flex-row-reverse` 把它翻到右侧，DOM 顺序不必跟着视觉顺序改。
        */}
        <div className="flex w-full flex-col items-center gap-6 text-center sm:flex-row-reverse sm:items-center sm:justify-between sm:gap-8 sm:text-left">
          {/*
            文字用 `text-poster` / `text-poster-muted`，而不是 `text-white` /
            `text-white/80` —— 后两者会经过 `--color-white` 与一条 color-mix，变量一旦
            解析不出来，颜色会回退成继承值（浅色主题下就是黑色）。详见 globals.css 里
            那两个工具类的说明。
          */}
          {hero.avatar ? (
            <HeroAvatar src={hero.avatar} compact={preview} />
          ) : null}

          <div className="min-w-0">
            {hero.title ? (
              <h1 className="text-poster text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                {hero.title}
              </h1>
            ) : null}

            {hero.subtitle ? (
              <p className="text-poster-muted mt-3 max-w-xl text-base leading-relaxed text-pretty sm:text-lg">
                {hero.subtitle}
              </p>
            ) : null}

            {/*
              社交图标。

              ⚠️ 它在**文字这一栏里**，不是海报底部单独的一行 —— 站主 2026-09-15 定的。
              原先它和一言各占海报底部一行、都居中，于是整块版面被拉成三条横带；
              挪进这一栏之后，头像、标题、副标题、图标成为**同一组**，
              底下只剩一言那一块。

              窄屏（那张是自上而下居中排列的）跟着居中，宽屏才是左对齐 ——
              与上面两行文字用的是同一对断点。
            */}
            {social.length > 0 ? (
              <div className="mt-6 flex justify-center sm:justify-start">
                <SocialLinks
                  social={social}
                  variant="ring"
                  interactive={!preview}
                />
              </div>
            ) : null}

            {/* 两者都留空时什么都不显示 —— 这是用户明确关掉了文字。 */}
          </div>
        </div>
      </div>

      {/*
        一言。摆在社交图标**上方**，而且**不受有没有社交链接影响** —— 它是首屏的
        独立一块，不是那一排图标的一部分。
      */}
      {liveText ? (
        <div className="relative flex justify-center px-6 pb-4">{liveText}</div>
      ) : null}

    </section>
  );
}

/**
 * 圆形站点头像。
 *
 * 用原生 `<img>` 而不是 `next/image`：地址是设置里随时可改的，而 `next/image` 要求
 * 远端域名预先登记在 `next.config.ts` 的 `remotePatterns` 里 —— 为一个头像让每次换
 * 图床都改配置并重新部署不划算。项目里的用户头像也是同样的处理。
 */
function HeroAvatar({ src, compact }: { src: string; compact: boolean }) {
  /*
   * 尺寸要压得住左边那块文字，否则右侧看起来像贴了个小徽章。
   *
   * 不用 `w-*` 类：这两个值还要同时喂给 `width`/`height` 属性（避免头像加载完成时
   * 布局跳动），写两遍容易走散。示意图里等比缩小，否则它在 288px 高的预览里会把文字
   * 挤到没有位置。
   */
  const size = compact ? 96 : 176;

  /*
    窄屏缩到大约三分之一（176 的三分之一是 59，取 56），宽屏回到 176。

    用类名而不是内联的 width/height：那两个值要跟着断点变，而内联样式没法写断点。
    width/height 属性照旧带着原始尺寸 —— 它给的是**固有尺寸提示**，头像加载完成时
    不会因为还没有尺寸而让这一行跳一下。
  */
  const sizeClass = compact ? "size-24" : "size-14 sm:size-44";

  return (
    // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className={cn(
        "shrink-0 rounded-full object-cover ring-2 ring-white/30",
        sizeClass,
      )}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* 媒体                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一张图或一段视频，铺满调用方给的那个容器。
 *
 * 两种形态都用 `object-cover`：横幅那张卡片与全屏海报都是「一扇窗」，窗外的部分裁掉
 * 是正常的。底色不是靠「图不铺满」显出来的 —— 它铺在栏目上，见 `Banner`。
 */
function HeroMediaBlock({
  media,
  preview,
}: {
  media: HeroMedia;
  preview: boolean;
}) {
  const className = "size-full object-cover";
  if (!media.src.trim()) return null;

  if (media.type === "video") {
    return (
      <video
        src={media.src}
        poster={media.poster === "" ? undefined : media.poster}
        /*
         * `muted` 是自动播放的前提：浏览器一律拒绝自动播放带声音的视频，少写它这个
         * 视频就只是一张静止的封面。
         *
         * 不写 `controls` —— 播放控件正是「隐藏播放组件」要隐藏的东西。背景视频要
         * 表达的是「它是活的」，不是一个能被暂停的播放器。
         *
         * `playsInline` 挡住 iOS Safari 的强制全屏播放。
         */
        autoPlay
        muted
        loop
        playsInline
        // 只取元数据与首帧，不整段下载 —— 一段几十 MB 的视频不该在首屏就把带宽吃光。
        preload="metadata"
        className={className}
      />
    );
  }

  /*
   * 站内路径交给 `next/image` 做尺寸优化，远端地址用原生 `<img>`。
   *
   * `next/image` 要求远端域名先登记在 `next.config.ts` 的 `remotePatterns` 里，而媒体
   * 地址是管理员随时可改的 —— 为此每换一个图床就要改配置、重新部署并不合理。这与
   * 头像、自定义社交图标的处理一致。
   */
  if (!media.src.startsWith("/")) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
      <img
        src={media.src}
        alt=""
        // 后台示意图不该和真首页抢加载优先级。
        loading={preview ? "lazy" : "eager"}
        className={className}
      />
    );
  }

  return (
    <Image
      src={media.src}
      alt=""
      fill
      priority={!preview}
      sizes="(max-width: 1024px) 100vw, 1024px"
      className={className}
    />
  );
}
