import { EyeIcon } from "lucide-react";
import type { Metadata } from "next";

import { IdentityConsentPreview } from "@/components/dashboard/identity-consent-preview";
import { AuthScreen } from "@/components/identity/auth-screen";
import {
  CONSENT_APPEARANCE_KEYS,
  consentBackground,
  isConsentTheme,
  resolveConsentAppearance,
  safeAccentColor,
  safeImageSrc,
} from "@/components/identity/consent-theme";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { listScopes } from "@/lib/identity/scopes";
import { getCommittedSettingValues } from "@/lib/services/settings";

/**
 * 授权页预览。
 *
 * 用**假数据**渲染一眼真正的授权 / 同意页长什么样。它出现在侧边栏之外 ——
 * 只能从「外观设计」的预览按钮新窗口打开，地址本身不作入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠ 这一页不做任何写操作，也不产生任何真实授权
 * ══════════════════════════════════════════════════════════════════════════
 * 它不 import 任何 action、不碰 `lib/identity/console/**`。**客户端与 scope 是假的**
 * （见下），而「哪个是真的」这件事本身要说清楚：
 *
 * | 东西 | 真假 | 为什么 |
 * |---|---|---|
 * | 外观（卡片） | **真的** —— 与真页面同一个组件 | 预览的全部意义 |
 * | 外壳（背景 + 页脚） | **真的** —— 同一个 `AuthScreen` | 同上 |
 * | scope 列表 | **真的** —— 读 `scopes.ts` 注册表 | 让站长看到同意页真实的长度 |
 * | 应用名 / 来源域 | **假的** | 预览时还没有哪个应用在请求 |
 * | 按钮 | **死的**（`actions` 不传） | 预览不该有签发授权码的能力 |
 *
 * ── 外壳这一层是对齐过的 ────────────────────────────────────────────────
 * 2026-09-12 冰糖给真同意页（`/identity/consent`）加了 `AuthScreen`（弥散渐变背景 +
 * 独立页脚），而这一页当时还只渲染卡片本身 —— 于是**预览和真页面开始不一样了**，
 * 恰好是当初把外观抽成共享组件要防的那件事，只不过发生在**页面外壳**这一层。
 * 现在两边都套同一个 `AuthScreen`。
 *
 * 📌 仍然有一处**刻意的不一致**：真页面是一块**独立的屏**（不在后台外壳里），
 * 而这一页长在后台的主区域内 —— 左边有侧边栏、上边有顶栏，渐变背景也只铺满主区域。
 * 那是这一页**在哪**的差别，不是它**长什么样**的差别。要看成独立屏的样子，
 * 只能等真页面。
 *
 * Next 16：`searchParams` 是 Promise。
 */

export const metadata: Metadata = { title: `授权页预览 · ${IDENTITY_NAME}` };

/** 形状不对就当没传 —— 不纠正、不报错，回落到默认值。 */
function pickLayout(value: string | undefined): "centered" | "split" {
  return value === "split" ? "split" : "centered";
}

/** 主题的 query 覆盖。认不出来就返回 undefined，由调用方回落到已保存的值。 */
function pickTheme(value: string | undefined) {
  return isConsentTheme(value) ? value : undefined;
}

/** `searchParams` 的值可能是数组（同名参数出现多次）。只取第一个。 */
function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * 示例应用。**写死在这里是刻意的**，见文件头。
 *
 * 挑「示例应用」而不是「iCe ID」：同意页上要区分**两个主体** —— 上方是身份中心
 * （谁的账号），下方是请求方（谁要用）。两个都叫同一个名字时，这一页最要紧的那句
 * 「谁在问你要权限」就糊掉了。
 */
const EXAMPLE_CLIENT = {
  name: "示例应用",
  origin: "https://app.example.com",
} as const;

export default async function IdentityAuthorizePreviewPage(
  props: PageProps<"/dashboard/identity/preview/authorize">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const query = await props.searchParams;

  /*
    默认反映已保存的设置，query 只作临时覆盖。

    固定地址不带任何参数时，看到的就是设置里的样子，因此「保存后 Command-R」成立。
    此前该链路是断的：预览页不读设置，改设置不影响预览结果。

    批量读只用于非只写控件。下面各键都不是 `secret` 控件。
  */
  const settings = await getCommittedSettingValues([
    ...CONSENT_APPEARANCE_KEYS,
    "identity.branding.displayName",
    "identity.branding.description",
  ]);

  const textOf = (key: string): string => {
    const value = settings.get(key);
    return typeof value === "string" ? value : "";
  };

  /*
    取值链与真同意页共用 resolveConsentAppearance()。两条链各写一份收窄规则的
    话，同一项设置迟早有两种解释（logoUrl 曾经就是）。
  */
  const view = resolveConsentAppearance(settings);

  const theme = pickTheme(first(query.theme)) ?? view.theme;
  const layout = pickLayout(first(query.layout) ?? view.layout);

  /*
    accent 来自 URL，因此按不可信输入处理：取值最终会进内联 style，而能拼进样式表的
    东西比能拼进文本的东西危险（url()、expression() 之类）。认不出来就回落到设置值。
  */
  const accentColor = safeAccentColor(first(query.accent)) ?? view.accentColor;

  const displayName = textOf("identity.branding.displayName") || IDENTITY_NAME;
  const description = textOf("identity.branding.description");
  const background = consentBackground(view.backgroundImage);

  // scope 读的是**真注册表**：站长要在这里判断「这一屏在真实场景下会不会太长」，
  // 编几个假的长度会骗人。
  const scopes = listScopes();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <header className="flex items-start gap-3 rounded-xl border border-dashed border-border/70 bg-card p-4">
        <EyeIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />

        <div className="min-w-0">
          <h1 className="text-sm font-medium">授权页预览</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            接入方在此授权时所见的界面如下。站点图标与外观取自已保存的设置，
            应用名、来源域与授权应用图标为示例数据。
            <strong className="font-medium">
              本页不产生真实授权
            </strong>
            ，按钮不可点击。
          </p>
        </div>
      </header>

      {/*
        `AuthScreen` 是**真的那一个**（与 `/identity/consent` 同一个组件）。
        它自带 `min-h-dvh`，所以在这块主区域里会长过一屏 —— 那是刻意的：
        站长看到的正是「一整屏」的比例，而不是一张缩略图。

        卡片外壳带 `@container`：分栏按该层宽度判断，与真授权页同一套断点。
      */}
      <div className="@container bg-card overflow-hidden rounded-2xl border border-border/70">
        <AuthScreen footerSignature={displayName} background={background}>
          <IdentityConsentPreview
            branding={{
              displayName,
              description: description || undefined,
              logoUrl: view.logoUrl,
              fallbackInitial: displayName.slice(0, 1),
            }}
            client={{
              ...EXAMPLE_CLIENT,
              logoUrl: safeImageSrc(first(query.clientLogo)),
            }}
            scopes={scopes.map((scope) => ({
              id: scope.id,
              label: scope.label,
              description: scope.description,
              sensitive: scope.sensitive,
            }))}
            theme={theme}
            layout={layout}
            showBranding={view.showBranding}
            accentColor={accentColor}
            footerNote={view.footerNote}
          />
        </AuthScreen>
      </div>

      <p className="text-xs text-muted-foreground">
        外观在「全局设置 → 外观设计」中配置。实际授权页为独立页面，
        不含后台侧边栏；预览与实际的差异来自预览位于后台之内，与外观配置无关。
      </p>
    </div>
  );
}
