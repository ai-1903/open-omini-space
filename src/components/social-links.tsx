import type { ComponentProps, ComponentType } from "react";

import { OutboundAnchor } from "@/components/site/outbound-anchor";

import {
  BilibiliIcon,
  DiscordIcon,
  GitHubIcon,
  MailIcon,
  QQIcon,
  XIcon,
} from "@/components/icons";
import {
  socialEntryLabel,
  type SocialEntry,
  type SocialPlatform,
} from "@/lib/settings/chrome";
import { cn } from "@/lib/utils";

/**
 * 社交链接的渲染 —— 图标，以及包在外面的那个锚点。
 *
 * 页脚（显示全部）与顶栏（挑一个显示）共用这里的实现。两处各写一遍锚点标签的话，
 * `rel`、无障碍名称、「`mailto:` 不该开新标签页」这类细节迟早会在其中一处走样，
 * 而且不会有人注意到 —— 它们只在特定平台 + 特定浏览器下才表现异常。
 */

/** 有内置图形的平台。`custom` 不在此列 —— 它的图标是用户自己上传的图片。 */
type BuiltInPlatform = Exclude<SocialPlatform, "custom">;

/**
 * 平台 → 图形。
 *
 * 用 `Record<BuiltInPlatform, …>` 而不是松散的对象字面量，是为了拿到一个编译期
 * 保证：往 `SOCIAL_PLATFORMS` 里加了平台却忘了在这里给图形，tsc 会直接报缺键，
 * 而不是等到页面上出现一个空白图标。
 */
const GLYPHS: Record<BuiltInPlatform, ComponentType<ComponentProps<"svg">>> = {
  github: GitHubIcon,
  x: XIcon,
  bilibili: BilibiliIcon,
  qq: QQIcon,
  discord: DiscordIcon,
  email: MailIcon,
};

/**
 * 一个社交项的图标。
 *
 * `custom` 用原生 `<img>` 而不是 `next/image`：地址是用户填的任意 URL，而
 * `next/image` 要求远端域名预先登记在 `next.config.ts` 的 `remotePatterns` 里 ——
 * 那意味着每换一个图床都要改配置并重新部署。为一个 16px 的装饰性图标付这个代价
 * 不值得。
 */
export function SocialIcon({
  entry,
  className,
}: {
  entry: SocialEntry;
  className?: string;
}) {
  if (entry.platform === "custom") {
    if (entry.icon === "") return null;

    return (
      // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
      <img
        src={entry.icon}
        // 空 alt 是刻意的：紧邻的锚点已经带了 aria-label，这个图标是纯装饰，
        // 再读一遍名字只会让屏幕阅读器念两遍。
        alt=""
        loading="lazy"
        className={cn("object-contain", className)}
      />
    );
  }

  const Glyph = GLYPHS[entry.platform];
  return <Glyph className={className} />;
}

/** 一个社交入口：图标 + 链接。名称只来自 `title` / `aria-label` —— 图标没有文字。 */
export function SocialLink({
  entry,
  className,
  iconClassName,
  interactive = true,
}: {
  entry: SocialEntry;
  className?: string;
  iconClassName?: string;
  /**
   * 传 `false` 时渲染成一个 `<span>` 而不是 `<a>`。
   *
   * 后台的示意图用它：那里是**在编辑**，不是在浏览。一个看起来能点、点下去却把管理员
   * 送去 GitHub 的按钮，是编辑界面里最容易误触的东西。样式一层不变，所以悬停反馈还在
   * —— 看到的就是前台的样子，只是点不动。
   */
  interactive?: boolean;
}) {
  const label = socialEntryLabel(entry);

  if (!interactive) {
    return (
      <span title={label} className={className}>
        <SocialIcon entry={entry} className={iconClassName} />
      </span>
    );
  }

  /*
    ⚠️ 这里原先自己算 `opensInNewTab()` 再挂 `target` 与 `rel`。现在那件事归
    `OutboundAnchor` —— 这一处是**外链检测漏掉的第一个地方**：它的 `rel` 顺序与
    `SiteLink` 不同，所以照着「谁在写 rel」去搜是搜不到它的。

    判据没有变宽也没有变窄：`OutboundAnchor` 对非 http(s) 的地址同样不挂 `target`，
    与原先那句 `external ? "_blank" : undefined` 一致。
  */
  return (
    <OutboundAnchor
      href={entry.href}
      title={label}
      ariaLabel={label}
      className={className}
    >
      <SocialIcon entry={entry} className={iconClassName} />
    </OutboundAnchor>
  );
}

/**
 * 一整行社交入口。
 *
 * 空列表渲染成 `null` 而不是一个空 `<ul>` —— 后者会在页脚留下一段没有内容的间距，
 * 而且从无障碍树里看是一个空列表，比什么都不渲染更糟。
 */
export function SocialLinks({
  social,
  className,
  variant = "plain",
  interactive = true,
}: {
  social: readonly SocialEntry[];
  className?: string;
  /**
   * 两种外观，因为两处的背景完全不同。
   *
   * `plain` 给页脚：图标直接排开，悬停时给一层底色 —— 页脚是浅色（或深色）的实底，
   * 加圆环只会显得碎。
   *
   * `ring` 给首屏海报：每个图标套一个圆环。海报的底图亮度不可控，没有环的图标压在
   * 一张亮画面上会糊掉；环同时给了它们一个统一的边界，让一排在视觉上成组。
   */
  variant?: "plain" | "ring";
  /** 见 `SocialLink` —— 后台示意图传 `false`，让它点不动。 */
  interactive?: boolean;
}) {
  if (social.length === 0) return null;

  const item =
    variant === "ring"
      ? "grid size-10 place-items-center rounded-full border border-white/35 text-white/90 transition-colors hover:border-white/70 hover:bg-white/10"
      : "grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

  return (
    <ul className={cn("flex flex-wrap items-center gap-2", className)}>
      {social.map((entry) => (
        <li key={entry.platform}>
          <SocialLink
            entry={entry}
            className={item}
            iconClassName="size-4"
            interactive={interactive}
          />
        </li>
      ))}
    </ul>
  );
}
