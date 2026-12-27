import { ArrowUpRightIcon, MapPinIcon } from "lucide-react";
import Image from "next/image";

import { OutboundAnchor } from "@/components/site/outbound-anchor";

import { Reveal } from "@/components/reveal";
import type { SiteProfile } from "@/lib/settings/profile";
import type { Social } from "@/lib/settings/chrome";
import { zoneOffsetLabel } from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * 首页那张「站长名片」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它同时是前台的展示件与后台的预览件
 * ══════════════════════════════════════════════════════════════════════════
 * 设置页里的预览是**同一段 JSX**，靠 `preview` 开关换掉三处只在前台成立的细节：
 *
 *   1. `Reveal`（入场动画）。那是滚动触发的，而设置页的预览框根本不滚动 ——
 *      留着它只会让预览看起来是一片空白。
 *   2. `next/image` 的 `priority`。预览不该跟真页面抢图片加载的优先级。
 *   3. 链接的可点性。预览里的按钮按下去不该跳走 —— 站主是在配置它，不是在使用它。
 *
 * 与 Hero 用的是同一条路子（`hero.tsx` 的 `preview`）。这样做而不是另画一份预览，
 * 是因为「预览与真页面不一致」恰恰是这类界面最常见的毛病，而不一致的根源永远是
 * 同一样东西画了两遍。
 */

/** 指示灯的颜色。`brand` 走主题的 `--primary`，其余三档是固定的交通灯语义色。 */
const INDICATOR_STYLE = {
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  brand: "bg-primary",
} as const;

export function ProfileCard({
  profile,
  social,
  preview = false,
}: {
  profile: SiteProfile;
  /** 站点的社交链接清单。`links.useSocial` 打开时名片从这里取数据。 */
  social: Social;
  preview?: boolean;
}) {
  const links = resolveLinks(profile, social);

  /*
    时区标签。没填就不显示 —— 一个空着的时区显示成 `UTC` 会让人以为站长在伦敦。
  */
  const zone = profile.timeZone.trim();
  const zoneLabel = zone === "" ? null : safeOffsetLabel(zone);

  return (
    <section
      className={cn(
        "flex flex-col gap-6 sm:flex-row sm:items-start sm:gap-8",
        // 页面上方留白是给真页面的（首屏海报之下）；预览里那段留白只是空荡。
        preview ? "" : "pt-8",
      )}
    >
      {profile.avatar ? (
        <Wrap preview={preview} delay={0}>
          <Image
            src={profile.avatar}
            alt={profile.name}
            width={112}
            height={112}
            priority={!preview}
            // 与首屏海报的圆角在视觉上对齐。
            className="size-20 shrink-0 rounded-2xl object-cover ring-1 ring-foreground/10 sm:size-28"
          />
        </Wrap>
      ) : null}

      <div className="flex-1">
        <Wrap preview={preview} delay={40}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              {profile.name}
            </h1>
            {profile.handle ? (
              <span className="text-sm text-muted-foreground">
                @{profile.handle}
              </span>
            ) : null}
          </div>
        </Wrap>

        {profile.bio ? (
          <Wrap preview={preview} delay={80}>
            <p className="mt-3 max-w-xl text-pretty leading-relaxed text-muted-foreground">
              {profile.bio}
            </p>
          </Wrap>
        ) : null}

        <Wrap preview={preview} delay={120}>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            {zoneLabel ? (
              <span className="flex items-center gap-1.5">
                <MapPinIcon className="size-3.5 text-muted-foreground" />
                <span className="text-muted-foreground">Based in</span>
                <span className="font-medium">{zoneLabel}</span>
              </span>
            ) : null}

            {profile.workingOn ? (
              <span className="flex items-center gap-1.5">
                <MapPinIcon className="size-3.5 text-muted-foreground" />
                <span className="text-muted-foreground">Working on</span>
                <span className="font-medium">{profile.workingOn}</span>
              </span>
            ) : null}

            {profile.indicator.text ? (
              <span className="flex items-center gap-2">
                <span className="relative flex size-2">
                  <span
                    className={cn(
                      "absolute inline-flex size-full animate-ping rounded-full opacity-60",
                      INDICATOR_STYLE[profile.indicator.tone],
                    )}
                  />
                  <span
                    className={cn(
                      "relative inline-flex size-2 rounded-full",
                      INDICATOR_STYLE[profile.indicator.tone],
                    )}
                  />
                </span>
                <span className="text-muted-foreground">
                  {profile.indicator.text}
                </span>
              </span>
            ) : null}
          </div>
        </Wrap>

        {links.length > 0 ? (
          <Wrap preview={preview} delay={160}>
            <div className="mt-6 flex flex-wrap gap-2">
              {links.map(({ label, href, note }) => {
                const body = (
                  <>
                    {label}
                    <ArrowUpRightIcon
                      className={cn(
                        "size-3.5 text-muted-foreground transition-transform",
                        !preview &&
                          "group-hover:-translate-y-0.5 group-hover:translate-x-0.5",
                      )}
                    />
                  </>
                );

                const shell = cn(
                  "group inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-3 py-1.5 text-sm transition-colors",
                  preview ? "cursor-default" : "hover:bg-muted",
                );

                /*
                  ⚠️ 预览里**不能**换成 `OutboundAnchor`。

                  它的 `preview` 分支靠「没有 href」来表达不可点，而 `OutboundAnchor`
                  一定会写一个 `href`（原地址或中转页）—— `href=""` 更糟，那会导航
                  到当前页。所以预览仍然走那个没有 href 的 `<a>`，两者各留一份。

                  预览里既去掉 href、也去掉 hover 的位移：一个按下去什么都不发生、
                  但看起来像能点的按钮，比一个明显不可点的更让人困惑。
                */
                return preview ? (
                  <a key={`${label}-${href}`} title={note} className={shell}>
                    {body}
                  </a>
                ) : (
                  <OutboundAnchor
                    key={`${label}-${href}`}
                    href={href}
                    title={note}
                    className={shell}
                  >
                    {body}
                  </OutboundAnchor>
                );
              })}
            </div>
          </Wrap>
        ) : null}
      </div>
    </section>
  );
}

/**
 * 前台的 `Reveal` 包裹，预览里原样透传。
 *
 * 抽成一个小函数而不是在三处写 `preview ? <>{x}</> : <Reveal>{x}</Reveal>`：那种写法
 * 会把「预览时不要动画」这条规则重复三遍，而漏掉一处的表现是「预览里某一整块不显示」
 * —— 一个看起来像数据没读到、实际上是动画没触发的问题。
 */
function Wrap({
  preview,
  delay,
  children,
}: {
  preview: boolean;
  delay: number;
  children: React.ReactNode;
}) {
  if (preview) return <>{children}</>;

  return <Reveal delay={delay}>{children}</Reveal>;
}

/**
 * 名片上那一排链接从哪儿来。
 *
 * `useSocial` 打开时用站点的社交链接，但**保持名片自己的按钮样式** —— 那是一个
 * 「不用重新录一遍地址」的便利开关，不是「把页脚那排圆形图标搬过来」。所以这里只做
 * 数据来源的切换：把 `SocialEntry` 转成名片要的 `{label, href, note}`。
 */
function resolveLinks(
  profile: SiteProfile,
  social: Social,
): { label: string; href: string; note: string }[] {
  if (!profile.links.useSocial) return profile.links.custom;

  const chosen = new Set(profile.links.social);

  return social
    .filter((entry) => chosen.has(entry.platform))
    .map((entry) => ({
      // 没填显示名称时退回地址本身 —— 一个空白的按钮比一个网址更难用。
      label: entry.label || entry.href,
      href: entry.href,
      note: entry.href,
    }));
}

/**
 * 时区名的偏移标签。
 *
 * 包一层 try/catch：`zoneOffsetLabel` 对非法时区会抛（`Intl` 构造失败）。这里读的是
 * 站主填的字符串，而库里可能存着一个旧版本的坏值 —— 一个坏掉的时区不该让整个首页
 * 白屏，它的正确降级是「这一条不显示」。
 */
function safeOffsetLabel(zone: string): string | null {
  try {
    return zoneOffsetLabel(zone, new Date());
  } catch {
    return null;
  }
}
