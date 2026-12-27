import { redirect } from "next/navigation";

import { ConsentSignIn } from "@/components/auth/consent-sign-in";
import { IdentityConsentPreview } from "@/components/dashboard/identity-consent-preview";
import { AuthScreen } from "@/components/identity/auth-screen";
import { ConsentActions } from "@/components/identity/consent-actions";
import {
  CONSENT_APPEARANCE_KEYS,
  consentBackground,
  resolveConsentAppearance,
} from "@/components/identity/consent-theme";
import { getCurrentUser } from "@/lib/auth/session";
import {
  decideAuthorization,
  readAuthorizationRequest,
} from "@/lib/identity/oauth/authorize";
import { scopeById } from "@/lib/identity/scopes";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import {
  getCommittedSettingValue,
  getCommittedSettingValues,
} from "@/lib/services/settings";

export const dynamic = "force-dynamic";

export const metadata = { title: "授权" };

/*
  同意页 —— **OAuth 链路里唯一一个「人在场」的环节**。

  ⚠️ **它不在 `(site)` 路由组里**，而是根级路由。理由：`(site)` 那层会套上站点的
  页头页脚，而同意页是一块**独立的屏** —— 它的上下文是「某个应用想访问你的账号」，
  不是「你在浏览这个站点」。带上页头页脚会让用户在两个上下文之间来回切。

  ── 它自己再校验一遍 ────────────────────────────────────────────────────
  `authorize` 端点已经验过一次了，这里又验一次。不是重复劳动：这一页是**可直达的**
  （用户能直接打开这个 URL），所以它必须自己扛住「有人拼了一个链接发过来」。
  两次调用的是**同一个** `decideAuthorization`，所以不会出现两边规则不一致。

  ── 登录不在这一层拦 ────────────────────────────────────────────────────
  未登录时渲染登录入口而不是跳走 —— 因为登录完要**回到这里**继续授权。
  跳去别处再让用户自己找回来，是最容易丢掉用户的那一步。
*/

/** Next 把 searchParams 解成 `Record<string, string | string[]>`，转回 URLSearchParams。 */
function toSearchParams(
  raw: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") params.set(key, value);
    else if (Array.isArray(value) && typeof value[0] === "string") {
      params.set(key, value[0]);
    }
  }

  return params;
}

/** 每个错误出口都拼成同一个形状，免得三处各写一遍。 */
function errorUrl(error: string, description: string): string {
  const params = new URLSearchParams({ error, error_description: description });
  return `/identity/error?${params.toString()}`;
}

export default async function IdentityConsentPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = toSearchParams(await props.searchParams);
  const decision = await decideAuthorization(readAuthorizationRequest(params));

  if (decision.kind === "display-error") {
    // ⚠️ `decision.reason` 是 slug 不是句子 —— 见 `/identity/error` 的文件头。
    redirect(errorUrl(decision.error, decision.reason));
  }

  if (decision.kind === "redirect-error") {
    // 到这里 redirectUri 已经逐字符验过了，跳过去是安全的。
    const target = new URL(decision.redirectUri);
    target.searchParams.set("error", decision.error);
    target.searchParams.set("error_description", decision.description);
    if (decision.state !== null) target.searchParams.set("state", decision.state);
    redirect(target.toString());
  }

  /* ---- proceed ---------------------------------------------------------- */

  const user = await getCurrentUser("site");

  const displayName = await getCommittedSettingValue<string>(
    "identity.branding.displayName",
    "iCe ID",
  );

  /*
    外观设计的各项。一次批量读，而不是逐键调用单值读取器。

    批量读返回库里原样存着的值，因此只对非只写控件使用：下面七个键都不是
    `secret` 控件，不存在密文。取值逐个收窄，库里的坏值回落到注册表默认值。
  */
  const appearance = await getCommittedSettingValues(CONSENT_APPEARANCE_KEYS);

  /*
    取值链收在 resolveConsentAppearance() 里，与预览页共用同一份收窄规则。
    真页与预览页各写一遍的话，两边迟早对同一项设置有两种解释。
  */
  const view = resolveConsentAppearance(appearance);

  /* 背景图交给外壳组件，遮罩取自动，与登录屏的图片背景同一套处理。 */
  const background = consentBackground(view.backgroundImage);

  if (!user) {
    const [loginChallenge, registerChallenge] = await Promise.all([
      resolveClientChallenge("auth.login"),
      resolveClientChallenge("auth.register"),
    ]);

    return (
      <AuthScreen
        footerSignature={displayName}
        footerNote="登录只会用到你的账号信息。此刻还没有向对方授予任何权限。"
      >
        <ConsentSignIn
          appName={decision.client.name}
          loginChallenge={loginChallenge}
          registerChallenge={registerChallenge}
        />
      </AuthScreen>
    );
  }

  /*
    scope 的展示信息取自**代码注册表**（`lib/identity/scopes.ts`）。

    取不到的项**过滤掉而不是跳过不渲染** —— 取不到说明注册表与端点不一致，
    而那种情况下悄悄少显示一项权限，等于在用户看不见的地方放行它。
    （`decideAuthorization` 已经拦过未知 scope，所以这里正常不会发生。）
  */
  const scopes = decision.scopes.flatMap((id) => {
    const definition = scopeById(id);
    if (!definition) return [];
    return [
      {
        id: definition.id,
        label: definition.label,
        description: definition.description,
        sensitive: definition.sensitive,
      },
    ];
  });

  return (
    <AuthScreen footerSignature={displayName} background={background}>
      {/*
        `max-w-3xl` 与 `@container` 一起给：分栏按卡片自身的容器宽度判断（42rem），
        卡片宽度由该层限制。缺 `@container` 时组件里的容器变体不生效；限制成
        `max-w-md` 则永远到不了 42rem，分栏设置了也看不到。
      */}
      <div className="@container w-full max-w-3xl">
        <IdentityConsentPreview
            branding={{
              displayName,
              // 本站图标：此前从未传下来，于是顶部恒为字母兜底。
              logoUrl: view.logoUrl,
              fallbackInitial: displayName.slice(0, 1),
            }}
            client={{
              name: decision.client.name,
              // 显示来源域：防钓鱼最便宜、也最有效的一行字。
              origin: new URL(decision.redirectUri).origin,
              logoUrl: decision.client.logoUrl,
            }}
            scopes={scopes}
            theme={view.theme}
            layout={view.layout}
            showBranding={view.showBranding}
            accentColor={view.accentColor}
            footerNote={view.footerNote}
            /*
              ⚠️ 按钮是**客户端组件**，而且它拿到的是原始参数（action 会重新
              校验一遍，篡改没有意义 —— 改了就在校验那一步失败）。

              它自己调 action 再 `window.location.assign` 去目标地址 ——
              **不能用 `<form action={serverAction}>` 加 `redirect()`**：
              那走的是客户端导航，而回调种下的会话 cookie 会丢（完整理由见
              `components/identity/consent-actions.tsx` 的文件头）。
            */
            actions={<ConsentActions params={[...params.entries()]} />}
          />
      </div>
    </AuthScreen>
  );
}
