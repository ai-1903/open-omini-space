import { InfoIcon } from "lucide-react";
import type { Metadata } from "next";

import { IdentityFederation } from "@/components/dashboard/identity-federation";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { getFederation } from "@/lib/identity/federation";

/**
 * 站点互联 —— 本站**作为从站**连另一台身份中心。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页的含义在 2026-09-12 改过一次，界面文案跟着改了
 * ══════════════════════════════════════════════════════════════════════════
 * 冰糖原来给这一块设计过一套**自研的站点间协议**
 * （`interkey/handshake` / `directory` / `exchange`，HMAC 签名 + 时间戳防重放）。
 * **那三个端点取消了**，改走**标准 OIDC**。
 *
 * 所以他特别交代了一句：**页面文案别再往「站点之间同步什么」那个方向写** ——
 * 从站与主站之间**只走标准 OIDC 的授权码流程，没有别的通道**。
 * 这张表（`identity_interkeys`）现在的意思是「**我作为 RP 持有的凭据**」，
 * 不是「站点之间互通的一套协议」。
 *
 * 📌 也因此这一页**不再有「本站自身」那一条** —— 那条在「密钥管理」页上
 * （它锁着、不可删）。这里只管「连别人的那一条」。
 */

export const metadata: Metadata = { title: `站点互联 · ${IDENTITY_NAME}` };

export default async function IdentityInterkeysPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const federation = await getFederation();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">站点互联</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          站点委托给另一台{IDENTITY_NAME}时所用的凭据。
        </p>
      </header>

      <IdentityFederation federation={federation} />

      {/*
        ⚠️ 这一段是给「以为这里还有别的功能」的人看的。

        原来这一页的设想里有「互相同步用户目录」这类东西，而那条路被明确放弃了 ——
        不写清楚的话，站长（或者下一个读这段代码的人）会去找那些不存在的通道，
        或者更糟：**以为两边在同步，于是在一边改了数据等另一边出现**。
      */}
      <div className="flex items-start gap-3 rounded-xl border border-dashed border-border/70 bg-card p-4">
        <InfoIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />

        <div className="min-w-0 text-xs leading-relaxed text-muted-foreground">
          <p>
            <strong className="font-medium">
              两站之间仅使用标准 OIDC。
            </strong>
          </p>
          <p className="mt-1">
            连接后，用户登录将跳转至主站授权页，返回时携带授权码，
            站点据此换取令牌，即标准授权码流程。两站之间不同步用户目录：
            首次出现的用户按其身份标识创建本地账号（JIT），
            两侧数据相互独立。
          </p>
        </div>
      </div>
    </div>
  );
}
