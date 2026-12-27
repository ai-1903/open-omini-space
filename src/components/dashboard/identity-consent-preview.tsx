import type { ReactNode } from "react";

import { CheckIcon, LinkIcon, ShieldAlertIcon } from "lucide-react";

import {
  DEFAULT_CONSENT_THEME,
  consentThemeTokens,
  type ConsentScopeLayout,
  type ConsentTheme,
  type ConsentThemeTokens,
} from "@/components/identity/consent-theme";
import { cn } from "@/lib/utils";

/**
 * OAuth 授权 / 同意页的**外观**，纯展示。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它是「展示组件」而不是一整个页面
 * ══════════════════════════════════════════════════════════════════════════
 * 这一屏将来会出现两次，而两次的**行为完全不同**：
 *
 *   1. **真授权** —— 冰糖那条 OIDC 端点（`/api/identity/oauth/authorize`）渲染，
 *      按钮真的签发授权码。**归他。**
 *   2. **预览** —— 控制台「外观设计」里看效果，**按钮什么都不做**。**归我。**
 *
 * 行为分开、外观共用。否则两边各画一遍，改一处配色要记得改两处 —— 而漏掉的那次
 * 不会报错，只会让站长看到的预览和用户看到的东西慢慢不一样。
 *
 * ── 它没有任何状态 ──────────────────────────────────────────────────────
 * 按钮**一律 disabled**：预览不产生授权，而一个能按下去的「允许」按钮会让站长以为
 * 自己刚刚授了个权。这与 `auth-dialog.tsx` 里那个 SSO 占位的处理是同一个道理。
 *
 * ── 它也不读任何数据 ────────────────────────────────────────────────────
 * 所有内容由调用方传进来。所以它既能被「外观设计」的实时预览驱动（客户端状态），
 * 也能被真页面用真数据驱动，两边都不需要改这个文件。
 */

/** 一个 scope 在同意页上要显示的三样东西。 */
export type ConsentScope = {
  id: string;
  /** 给用户看的一句话，不是给开发者看的。 */
  label: string;
  /** 补充说明。可以没有。 */
  description?: string;
  /**
   * 敏感项。会**换一种视觉**（虚线边框 + 警示图标 + 单独说明），
   * 而不是混在普通项里 —— 用户跳过阅读时，至少颜色还在替他说一次。
   */
  sensitive?: boolean;
};

export type ConsentPreviewProps = {
  /** 身份中心自己：名字与图标。 */
  branding: {
    displayName: string;
    description?: string;
    logoUrl?: string;
    /** 没配图标时用站点名的首字兜底，避免出现一个空洞。 */
    fallbackInitial?: string;
  };
  /** 在请求授权的那个应用。 */
  client: {
    name: string;
    /** 白名单域。显示出来是为了让用户能核对「它真的是那个站」。 */
    origin: string;
    logoUrl?: string | null;
  };
  scopes: readonly ConsentScope[];
  /** 页脚那行小字。空则不渲染。 */
  footerNote?: string;
  /** 结构与显示形式。`split` 在宽屏上把品牌与授权内容分成两栏。 */
  layout?: "centered" | "split";
  /** 强调色。空则跟随站点主题。 */
  accentColor?: string;
  /** 是否显示身份中心的标识。 */
  showBranding?: boolean;
  /**
   * 主题。决定品牌区结构、scope 列表结构与按钮外形，见 `consent-theme.ts`。
   *
   * 不传时用现代简约，因此既有调用方不必改一个字节。
   */
  theme?: ConsentTheme;
  /**
   * 底部按钮区。
   *
   * ── 不传 = 永远不能按 ──────────────────────────────────────────────────
   * 不传时渲染的还是那两个**写死的 disabled 按钮** —— 预览这条路径拿不到写
   * 能力，连一个能按的按钮都没有。真页面（`/identity/consent`）把真的
   * 同意 / 拒绝按钮从这里传进来。
   *
   * 这样「外观改一次两边都变」仍然成立，而**行为**各自独立：预览那条路径
   * 在调用形状上就没有办法让按钮生效。
   *
   * （2026-09-12 冰糖加。原设计里按钮写死在组件内，真页面接进去时会出现
   * 「一组死按钮 + 一组活按钮」并排。加插槽是纯追加，预览的行为一个字没变。）
   */
  actions?: ReactNode;
  className?: string;
};

export function IdentityConsentPreview({
  branding,
  client,
  scopes,
  footerNote,
  layout = "centered",
  accentColor,
  showBranding = true,
  theme = DEFAULT_CONSENT_THEME,
  actions,
  className,
}: ConsentPreviewProps) {
  const tokens = consentThemeTokens(theme);
  /*
    `split` 只对竖排品牌区成立：横条与徽记本身就是横向或居中的结构，分不出左右两栏。
    设置项因此只影响现代简约。

    分栏判据同时要求 `showBranding`：品牌区不显示时无左右两栏可言，强行分栏会留出
    空白。

    断点由外层卡片外壳的 `@container` 提供，按容器宽度而非视口宽度判断：卡片在后台
    预览与独立授权页里占的宽度不同，按视口判断会在窄容器里仍然分成两栏。
    `pointer-fine` 变体保证触摸设备始终单栏。
  */
  const split =
    layout === "split" && tokens.brandLayout === "column" && showBranding;

  return (
    <div
      className={cn(
        "w-full overflow-hidden bg-background",
        tokens.card,
        split
          ? "pointer-fine:@2xl:grid pointer-fine:@2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]"
          : "",
        className,
      )}
      // 强调色只作为 CSS 变量下传，具体用到哪几处由下面决定 ——
      // 不把它拼进 className（Tailwind 扫不到运行期拼出来的类名）。
      style={
        accentColor
          ? ({ "--consent-accent": accentColor } as React.CSSProperties)
          : undefined
      }
    >
      {showBranding ? (
        <BrandBlock
          branding={branding}
          client={client}
          tokens={tokens}
          split={split}
        />
      ) : null}

      <div className={cn("min-w-0", tokens.spacing)}>
        <header className="text-center sm:text-left">
          <h1 className={tokens.heading}>
            <span className="text-muted-foreground">{client.name}</span>
            <span className="text-muted-foreground"> 请求访问账号</span>
          </h1>

          {/* 显示来源域，让用户能核对「它真的是那个站」——
              这是防钓鱼最便宜、也最有效的一行字。 */}
          <p className="mt-1 font-mono text-xs text-muted-foreground">
            {client.origin}
          </p>
        </header>

        <section className="mt-6 space-y-2">
          <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
            允许后，此应用将获得
          </h2>

          <ScopeList layout={tokens.scopeLayout} scopes={scopes} />
        </section>

        {actions ?? (
          /*
            没传 `actions` —— 这是**预览**，按钮是死的。
            `disabled` 而不是「点了没反应」：一个看起来能按的按钮，比一个明确
            按不动的按钮更容易让人以为自己授权成功了。
          */
          /*
            按钮的 hover / focus-visible / active 响应走 Tailwind 工具类，不用内联
            `var(...)`：Tailwind v4 会裁掉 `@theme` 里未被任何工具类引用的变量，
            而内联样式的 `var(--x)` 不构成引用，变量一旦被裁，响应就静默消失。
            强调色例外：`--consent-accent` 由本组件的 style 下传，不属于主题变量。
          */
          <div className="mt-7 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled
              className={cn(
                tokens.button,
                "cursor-not-allowed border border-border px-4 py-2 text-sm text-muted-foreground opacity-60 transition-colors hover:border-foreground/30 hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--consent-accent,var(--primary))] active:bg-muted",
              )}
            >
              拒绝
            </button>

            <button
              type="button"
              disabled
              style={accentColor ? { backgroundColor: accentColor } : undefined}
              className={cn(
                tokens.button,
                "cursor-not-allowed px-4 py-2 text-sm font-medium opacity-60 transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--consent-accent,var(--primary))] active:opacity-70",
                accentColor
                  ? "text-white"
                  : "bg-primary text-primary-foreground",
              )}
            >
              允许
            </button>
          </div>
        )}

        <p className="mt-5 text-center text-xs text-muted-foreground sm:text-left">
          {footerNote ??
            "授权后你可以随时在账户设置中撤销此应用的访问权限。"}
        </p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Pieces                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 品牌区。三套主题走三段不同的结构，而不是同一段结构换类名。
 */
function BrandBlock({
  branding,
  client,
  tokens,
  split,
}: {
  branding: ConsentPreviewProps["branding"];
  client: ConsentPreviewProps["client"];
  tokens: ConsentThemeTokens;
  split: boolean;
}) {
  const marks = (
    <BrandPair branding={branding} client={client} tokens={tokens} />
  );
  const names = (
    <div className="min-w-0">
      <p className="text-sm font-medium">{branding.displayName}</p>
      {branding.description ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {branding.description}
        </p>
      ) : null}
    </div>
  );

  if (tokens.brandLayout === "bar") {
    return (
      <div className="flex items-center gap-3 border-b border-border bg-muted/30 px-5 py-4">
        {marks}
        {names}
      </div>
    );
  }

  if (tokens.brandLayout === "hero") {
    return (
      <div className="relative flex flex-col items-center gap-4 px-6 pt-10 pb-8 text-center">
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-28 bg-[color:var(--consent-accent,var(--primary))]/10"
        />
        <span className="relative">{marks}</span>
        <div className="relative min-w-0">{names}</div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 bg-muted/40 px-6 py-8 text-center",
        split
          ? "pointer-fine:@2xl:justify-center pointer-fine:@2xl:border-r pointer-fine:@2xl:border-border/60"
          : "",
      )}
    >
      {marks}
      {names}
    </div>
  );
}

/** 三套主题下图标与字母兜底的尺寸。 */
const BRAND_MARK_SIZES: Record<
  ConsentThemeTokens["brandLayout"],
  { box: string; text: string }
> = {
  column: { box: "size-12 rounded-xl", text: "text-lg" },
  bar: { box: "size-9 rounded-md", text: "text-sm" },
  hero: { box: "size-16 rounded-full", text: "text-2xl" },
};

/**
 * 敏感项的警示配色。三套主题共用同一组，因此只写一处 —— 抄三遍会让硬编码色值
 * 的数量翻上去，而 check:colors 按文件计数。
 *
 * 两个色值是既有值，改动属于换配色，须先把色值加进 `@theme` 的 token。
 */
const SENSITIVE_ICON = "text-[#9e6a03] dark:text-[#d29922]";
const SENSITIVE_BOX =
  "border-dashed border-[#9e6a03]/40 bg-[#9e6a03]/5 dark:border-[#d29922]/40 dark:bg-[#d29922]/5";

/**
 * 图标层级：本站图标，中间一个连接图标，再到请求授权的应用图标。
 *
 * 应用图标缺省时只渲染本站图标；本站图标也缺时落到字母兜底。
 */
function BrandPair({
  branding,
  client,
  tokens,
}: {
  branding: ConsentPreviewProps["branding"];
  client: ConsentPreviewProps["client"];
  tokens: ConsentThemeTokens;
}) {
  const size = BRAND_MARK_SIZES[tokens.brandLayout];

  return (
    <div className="flex items-center gap-2">
      <BrandMark
        src={branding.logoUrl}
        initial={branding.fallbackInitial}
        size={size}
      />

      {client.logoUrl ? (
        <>
          <LinkIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <BrandMark
            src={client.logoUrl}
            initial={client.name.slice(0, 1)}
            size={size}
          />
        </>
      ) : null}
    </div>
  );
}

function BrandMark({
  src,
  initial,
  size,
}: {
  src?: string | null;
  initial?: string;
  size: { box: string; text: string };
}) {
  if (src) {
    return (
      // 用 img 而不是 next/image：这里的 src 来自设置、可能是任意远端地址，
      // 而 `next/image` 要对每个域配 remotePatterns —— 站长改一次图标就要改一次配置。
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" className={cn(size.box, "shrink-0 object-cover")} />
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        size.box,
        size.text,
        "grid shrink-0 place-items-center bg-foreground font-semibold text-background",
      )}
    >
      {initial ?? "i"}
    </span>
  );
}

/** scope 列表。三套主题分别是带框条目、密排细线行、胶囊块。 */
function ScopeList({
  layout,
  scopes,
}: {
  layout: ConsentScopeLayout;
  scopes: readonly ConsentScope[];
}) {
  const items = scopes.map((scope) => (
    <ScopeRow key={scope.id} scope={scope} layout={layout} />
  ));

  if (layout === "rows") {
    return (
      <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border">
        {items}
      </ul>
    );
  }

  if (layout === "chips") {
    return <ul className="flex flex-wrap gap-2">{items}</ul>;
  }

  return <ul className="space-y-1.5">{items}</ul>;
}

function ScopeRow({
  scope,
  layout,
}: {
  scope: ConsentScope;
  layout: ConsentScopeLayout;
}) {
  const icon = (
    <span
      aria-hidden
      className={cn(
        "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full",
        scope.sensitive
          ? SENSITIVE_ICON
          : "text-[color:var(--consent-accent,var(--primary))]",
      )}
    >
      {scope.sensitive ? (
        <ShieldAlertIcon className="size-3.5" />
      ) : (
        <CheckIcon className="size-3.5" />
      )}
    </span>
  );

  if (layout === "chips") {
    return (
      <li
        className={cn(
          "flex max-w-[18rem] items-start gap-2 rounded-full border px-3 py-1.5",
          scope.sensitive
            ? SENSITIVE_BOX
            : "border-border/70",
        )}
      >
        {icon}
        <span className="min-w-0">
          <span className="block text-xs">{scope.label}</span>
          {scope.description ? (
            <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
              {scope.description}
            </span>
          ) : null}
        </span>
      </li>
    );
  }

  if (layout === "rows") {
    return (
      <li
        className={cn(
          "flex items-start gap-3 px-3 py-2.5",
          scope.sensitive
            ? "bg-muted/40"
            : "bg-background",
        )}
      >
        {icon}

        <span className="min-w-0 flex-1">
          <span className="block text-sm">{scope.label}</span>

          {scope.description ? (
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {scope.description}
            </span>
          ) : null}

          <span className="mt-1 block font-mono text-[10px] text-muted-foreground/70">
            {scope.id}
          </span>
        </span>
      </li>
    );
  }

  return (
    <li
      className={cn(
        "flex items-start gap-3 rounded-lg border p-3",
        scope.sensitive
          ? SENSITIVE_BOX
          : "border-border/70",
      )}
    >
      {icon}

      <span className="min-w-0 flex-1">
        <span className="block text-sm">{scope.label}</span>

        {scope.description ? (
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {scope.description}
          </span>
        ) : null}

        {/* scope 的机器名也显示出来：站长调试接入时，对着它比对着中文快。 */}
        <span className="mt-1 block font-mono text-[10px] text-muted-foreground/70">
          {scope.id}
        </span>
      </span>
    </li>
  );
}
