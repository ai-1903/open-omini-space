"use client";

import { ExternalLinkIcon } from "lucide-react";

import {
  IdentityConsentPreview,
  type ConsentScope,
} from "@/components/dashboard/identity-consent-preview";
import {
  DEFAULT_CONSENT_THEME,
  isConsentTheme,
  safeAccentColor,
  type ConsentTheme,
} from "@/components/identity/consent-theme";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/**
 * 「外观设计」里的快速预览块。
 *
 * 两件事合并成一块：一个是去固定预览页的入口，另一个是跟着草稿走的即时示例。
 *
 * 入口指向的是固定路由，不是临时链接 —— 站长保存设置后在预览页按 Command-R 刷新
 * 即可看到最新样式，不必回到设置页重新点一次按钮。
 *
 * 即时示例跟着草稿走，因此改选项的当下就能看到结构变化；该示例拿不到站点图标
 * （图标在另一个设置分区里），所以图标层级以预览页为准。
 */

/** 预览的固定地址。 */
export const IDENTITY_AUTHORIZE_PREVIEW_HREF =
  "/dashboard/identity/preview/authorize";

/** 示例权限。数量取三项，让三套列表结构都能看出差别。 */
const SAMPLE_SCOPES: readonly ConsentScope[] = [
  { id: "openid", label: "确认你的身份", description: "读取账号标识。" },
  { id: "profile", label: "读取基本资料", description: "显示名与头像。" },
  {
    id: "email",
    label: "读取邮箱地址",
    description: "用于登录与通知。",
    sensitive: true,
  },
];

const SAMPLE_CLIENT = {
  name: "示例应用",
  origin: "https://app.example.com",
} as const;

export function IdentityAppearancePanel({
  layout,
  theme,
  showBranding,
  accentColor,
  footerNote,
}: {
  /** 下面几个都是表单草稿里的原值，因此收 `unknown` 再逐个收窄。 */
  layout?: unknown;
  theme?: unknown;
  showBranding?: unknown;
  accentColor?: unknown;
  footerNote?: unknown;
}) {
  const resolvedTheme: ConsentTheme = isConsentTheme(theme)
    ? theme
    : DEFAULT_CONSENT_THEME;

  return (
    <Card>
      <CardHeader>
        <CardTitle>快速预览</CardTitle>
        <CardDescription>
          在固定预览页查看授权屏的实际效果。保存设置后按 Command-R 刷新该页，
          即是最新样式；预览页不产生真实授权。
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={
            <a
              href={IDENTITY_AUTHORIZE_PREVIEW_HREF}
              target="_blank"
              rel="noreferrer"
            />
          }
        >
          打开预览页
          <ExternalLinkIcon data-icon="inline-end" />
        </Button>

        <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 p-4">
          <IdentityConsentPreview
            branding={{ displayName: "iCe ID", fallbackInitial: "i" }}
            client={SAMPLE_CLIENT}
            scopes={SAMPLE_SCOPES}
            theme={resolvedTheme}
            layout={layout === "split" ? "split" : "centered"}
            showBranding={showBranding !== false}
            accentColor={safeAccentColor(accentColor)}
            footerNote={typeof footerNote === "string" ? footerNote : undefined}
          />
        </div>
      </CardContent>
    </Card>
  );
}
