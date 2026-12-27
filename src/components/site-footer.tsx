import Link from "next/link";

import { FooterNavigation } from "@/components/footer-navigation";

import { SiteIcon } from "@/components/site-icon";
import { mediaUrl } from "@/lib/media/url";
import { SiteLink } from "@/components/site-link";
import { SocialLinks } from "@/components/social-links";
import { expandFooterText, type Footer } from "@/lib/settings/chrome";
import {
  getFooter,
  getSiteConfig,
  getSiteIcons,
  getSocial,
  getTimeContext,
} from "@/lib/site-settings";
import { instantToZonedParts } from "@/lib/time";

/**
 * 公开站点的页脚。
 *
 * 内容全部来自「外观 → 显示布局」下的两个设置项：页脚自己管站名、描述、链接与版权，
 * 社交图标行读的是那份唯一的社交链接清单 —— 页脚是消费它的其中一处，顶栏是另一处。
 *
 * 版权文案里的 `{year}` 与 `{site_name}` 在这里展开。展开结果是一个文本节点，React
 * 会转义它，所以没有 XSS 面 —— 这也是那边只提供两个固定占位符、不引入表达式求值的
 * 原因。
 */
/**
 * 页脚右下角那个自由区域（备案号的常见用法只是它的一种）。
 *
 * ⚠️ **两种模式都渲染它** —— 备案区不是「更多空间」独有的，差别只在它落在哪一行。
 * 抽成组件就是为了这一条：两处各写一遍的话，图标与链接的处理会分叉，而分叉的症状
 * 是「切了模式之后备案号点不动了」这种说不清的东西。
 */
function LegalArea({ items, baseUrl }: { items: Footer["legal"]; baseUrl: string }) {
  if (items.length === 0) return null;

  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:ml-auto">
      {items.map((item) => (
        <span
          key={`${item.text}-${item.href}`}
          className="inline-flex items-center gap-1"
        >
          {item.iconUrl ? (
            /*
              图标走媒体库（`iconUrl` 是媒体地址），与页脚别处的自定义图标同一条路。
              用原生 `img` 而不是 `next/image`：后者要求显式尺寸或 fill，而这里是
              站主自己填的一个小图标、尺寸由这一行的字号决定。
            */
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mediaUrl(item.iconUrl, baseUrl)} alt="" className="size-3.5 shrink-0 object-contain" />
          ) : null}

          {item.href ? (
            <SiteLink href={item.href} className="transition-colors hover:text-foreground">
              {item.text}
            </SiteLink>
          ) : (
            <span>{item.text}</span>
          )}
        </span>
      ))}
    </span>
  );
}

/** 更多空间将站点导航、品牌与辅助信息分区呈现。 */
function ExpandedFooter({
  footer,
  config,
  icons,
  social,
  copyright,
}: {
  footer: Footer;
  config: { title: string; url: string };
  icons: Parameters<typeof SiteIcon>[0]["icons"];
  social: Parameters<typeof SocialLinks>[0]["social"];
  copyright: string;
}) {
  return (
    <div className="space-y-10 md:space-y-12">
      <div className="flex flex-col gap-12">
        <FooterNavigation columns={footer.columns} />
        {footer.showTitle ? (
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <TitleBlock footer={footer} config={config} icons={icons} />
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-6 border-t border-border/60 pt-6 text-xs text-foreground md:flex-row md:flex-wrap md:items-center md:gap-x-8">
        <SocialLinks social={social} className="-ml-2 [&_a]:text-foreground [&_a]:size-11 [&_a]:focus-visible:outline-2 [&_a]:focus-visible:outline-offset-2 [&_a]:focus-visible:outline-ring [&_svg]:size-5 [&_img]:size-5" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{copyright}</span>
        <div className="min-w-0 [overflow-wrap:anywhere] md:ml-auto [&_span]:min-w-0">
          <LegalArea items={footer.legal} baseUrl={config.url} />
        </div>
      </div>
    </div>
  );
}

/** 站点图标 + 站名 + 一句话描述。两种模式共用。 */
function TitleBlock({
  footer,
  config,
  icons,
}: {
  footer: Footer;
  config: { title: string; url: string };
  icons: Parameters<typeof SiteIcon>[0]["icons"];
}) {
  if (!footer.showTitle) return null;

  return (
    <div>
      <Link href="/" className="flex items-center gap-2 text-sm font-medium tracking-tight">
        {/* 页脚用的也是「通用 → 站点图标」里那一套，只是小一号。 */}
        <SiteIcon
          icons={icons}
          slot="footer"
          baseUrl={config.url}
          className="size-5"
          markClassName="size-5 rounded"
          dotClassName="size-1.5 rounded-[2px]"
        />
        {config.title}
      </Link>

      {footer.description ? (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {footer.description}
        </p>
      ) : null}
    </div>
  );
}

export async function SiteFooter() {
  const [config, footer, social, icons, time] = await Promise.all([
    getSiteConfig(),
    getFooter(),
    getSocial(),
    getSiteIcons(),
    getTimeContext(),
  ]);

  const copyright = expandFooterText(footer.copyright, {
    // 按**站点**时区取年份。跨年那一刻，服务器的年份和访客看到的年份可能不是同一个
    // —— 一个每年只错几分钟、但确实会错的差别。
    year: instantToZonedParts(new Date(), time.zone).year,
    siteName: config.title,
  });

  return (
    <footer data-site-footer="" className="mt-8 border-t border-border/60">
      <div className={footer.mode === "expanded"
        ? "mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 md:py-14 lg:px-10"
        : "mx-auto w-full max-w-5xl px-4 py-8 sm:px-6"}>
        {footer.mode === "expanded" ? (
          <ExpandedFooter
            footer={footer}
            config={config}
            icons={icons}
            social={social}
            copyright={copyright}
          />
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-6">
          <TitleBlock footer={footer} config={config} icons={icons} />

          {footer.links.length > 0 ? (
            <nav
              aria-label="页脚链接"
              className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs"
            >
              {footer.links.map((link) => (
                <SiteLink
                  key={`${link.label}-${link.href}`}
                  href={link.href}
                  className="text-muted-foreground transition-colors hover:text-foreground"
                >
                  {link.label}
                </SiteLink>
              ))}
            </nav>
          ) : null}

          {/* 空列表渲染成 null，不会在这里留下一个空盒子。 */}
          <SocialLinks social={social} />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/60 pt-4 text-xs text-muted-foreground">
          <span>{copyright}</span>

            <LegalArea items={footer.legal} baseUrl={config.url} />
            </div>
          </>
        )}
      </div>
    </footer>
  );
}
