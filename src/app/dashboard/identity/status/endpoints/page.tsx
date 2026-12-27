import { ExternalLinkIcon, InfoIcon } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";

import { CopyButton } from "@/components/ui/copy-button";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { buildDiscoveryDocument } from "@/lib/identity/discovery";
import { resolveIssuer } from "@/lib/identity/issuer";

/**
 * 端点信息 —— 把发现文档里的地址摆出来，站长接产品时直接抄。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页**不自己拼地址**，也不维护第二份常量
 * ══════════════════════════════════════════════════════════════════════════
 * 两个来源，都不是这里定的：
 *
 * - **地址**：`buildDiscoveryDocument()`（`lib/identity/discovery.ts`）——
 *   与 `/.well-known/openid-configuration` 那条路由**同一个函数**。
 * - **issuer**：`resolveIssuer()` —— 读站点地址设置，**不是**请求的 origin。
 *
 * ⚠️ 后半句是有来历的：这个站跑在容器里，Next 在容器内监听 `0.0.0.0:3000`，
 * 所以 `request.url.origin` 是一个**宿主根本访问不到**的地址（冰糖 2026-09-12
 * 冒烟时撞到过，302 指向 `0.0.0.0:3000`）。
 *
 * ── 为什么地址要在这一页上出现两次 ──────────────────────────────────────
 * 一个是**发现文档的地址**（接入方第一步去拉的那个），其余是**文档里写的各个端点**。
 * 前者是入口、后者是内容，站长两样都要抄，所以两样都摆出来。
 */

export const metadata: Metadata = { title: `端点信息 · ${IDENTITY_NAME}` };

export default async function IdentityEndpointsPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  /*
    `resolveIssuer` 收一个 `Request`，而这一页是服务端组件、手里没有真的请求。
    于是现造一个 —— 它的**唯一用途**是「站点地址没配时的回退」，所以这里用
    请求头里的 host，比容器内部的 `0.0.0.0:3000` 更接近真相。

    （站点地址配好了的话，这个参数根本不会被读到。）
  */
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost";
  const issuer = await resolveIssuer(new Request(`http://${host}`));

  const document = buildDiscoveryDocument(issuer);
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">端点信息</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          接入方所需的地址。取值与发现文档一致。
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          发现文档
        </h2>

        <EndpointRow
          label="接入方首先拉取的地址"
          value={discoveryUrl}
          external
        />
      </section>

      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          Issuer
        </h2>

        <EndpointRow label="令牌里 iss 字段的值" value={document.issuer} />
      </section>

      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          端点
        </h2>

        <ul className="space-y-2">
          {[
            { label: "授权", value: document.authorizationEndpoint },
            { label: "换令牌", value: document.tokenEndpoint },
            { label: "用户信息", value: document.userinfoEndpoint },
            { label: "公钥集（验 ID Token 用）", value: document.jwksUri },
          ].map((endpoint) => (
            <li key={endpoint.value}>
              <EndpointRow label={endpoint.label} value={endpoint.value} />
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          支持的参数
        </h2>

        <dl className="bg-card grid gap-3 rounded-xl border border-border/70 p-4 sm:grid-cols-2">
          <Fact label="权限" values={document.scopesSupported} mono />
          <Fact label="响应类型" values={document.responseTypesSupported} mono />
          <Fact
            label="换取方式"
            values={document.grantTypesSupported}
            mono
          />
          <Fact
            label="PKCE 方法"
            values={document.codeChallengeMethodsSupported}
            mono
          />
          <Fact
            label="ID Token 签名算法"
            values={document.idTokenSigningAlgValuesSupported}
            mono
          />
        </dl>

      </section>

      {/*
        ══════════════════════════════════════════════════════════════════════
        ⚠️ 这一段曾经是**反的** —— 它说「ID Token 与 JWKS 还没有」
        ══════════════════════════════════════════════════════════════════════
        写它的时候是真的（P1 还没做），冰糖 `7ede767` 把两者都做掉之后它就变成了假话，
        而且是最坏的那种假话：**它把一个已经能做的东西说成做不了** ——
        站长会据此不去接 ID Token，或者去找一个「为什么没有 jwks_uri」的原因，
        而那个原因不存在。

        没有东西会报错，因为一段解释性的文案没有判据可对。所以下面这段不再陈述
        「有没有」，而是只讲**规矩**，并且每一条都能在发现文档里当场核对。
      */}
      <div className="flex items-start gap-3 rounded-xl border border-dashed border-border/70 bg-card p-4">
        <InfoIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />

        <div className="min-w-0 text-xs leading-relaxed text-muted-foreground">
          <p>
            <strong className="font-medium">
              本页所列即为全部。未在此声明的能力即为不支持。
            </strong>
          </p>
          <p className="mt-1">
            本条规则为「只声明已实现的能力」：客户端按声明发起请求，
            声明而未实现将导致请求失败，并返回与根因无关的错误。
            发现文档中缺少一项，通常表示该能力不存在，而非配置遗漏。
          </p>
          <p className="mt-1">
            当前状态：ID Token 与 JWKS 均已实现。签名使用{" "}
            <code className="font-mono">
              {document.idTokenSigningAlgValuesSupported.join("、")}
            </code>
            ，公钥位于「端点」一节所列地址。{" "}
            <code className="font-mono">response_types_supported</code> 仅含{" "}
            <code className="font-mono">code</code>。implicit 与混合模式已在
            OAuth 2.1 中移除，而非尚未实现。两种情况形式相同、原因不同，
            故本页分别说明。
          </p>
        </div>
      </div>
    </div>
  );
}

/** 一条地址：说明 + 可复制的值 + 可点开。 */
function EndpointRow({
  label,
  value,
  external = false,
}: {
  label: string;
  value: string;
  external?: boolean;
}) {
  return (
    <div className="bg-card flex items-center gap-3 rounded-xl border border-border/70 p-3">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-muted-foreground">{label}</p>
        <p className="mt-0.5 break-all font-mono text-xs">{value}</p>
      </div>

      {external ? (
        <a
          href={value}
          target="_blank"
          rel="noreferrer"
          aria-label="在浏览器里打开"
          className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ExternalLinkIcon className="size-3.5" />
        </a>
      ) : null}

      <CopyButton value={value} label={`复制 ${label}`} className="shrink-0" />
    </div>
  );
}

function Fact({
  label,
  values,
  mono = false,
}: {
  label: string;
  values: readonly string[];
  mono?: boolean;
}) {
  return (
    <div>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd
        className={`mt-1 flex flex-wrap gap-1.5 text-xs ${mono ? "font-mono" : ""}`}
      >
        {values.map((value) => (
          <span
            key={value}
            className="rounded border border-border/70 px-1.5 py-0.5"
          >
            {value}
          </span>
        ))}
      </dd>
    </div>
  );
}
