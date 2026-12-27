import "server-only";

import { getCommittedSettingValue } from "@/lib/services/settings";

/*
  本站作为身份中心的标识符（OIDC 的 `issuer`）。

  ── 它必须是**稳定**的 ────────────────────────────────────────────────────
  `issuer` 会写进 ID Token 的 `iss` 声明，而接入方会拿它做校验：
  「这张令牌是不是我信任的那个身份中心签的」。所以它不能一次一个样 ——
  同一个部署从两个地址访问时给出两个 issuer，接入方的校验就会时好时坏。

  ⚠️ **因此不能用 `new URL(request.url).origin` 当主来源。** 那个值跟着
  请求的 Host 头走，而 Host 是请求方给的。它只作为**兜底**：站点还没配地址时，
  总得有个能用的值，否则站点起不来。

  ── 为什么读的是设置而不是 `lib/site.ts` ─────────────────────────────────
  `lib/site.ts` 里那个 `url` 是**代码里的默认值**（写死 `localhost:5500`），
  而正式部署跑在别的地址上。设置系统里的 `site.url` 才是站长配的那个 ——
  与 `README` 里「站点地址」指的是同一处。

  读不到就回退到请求的 origin。**静默回退，不报错** —— 一个还没配地址的
  站点应该能正常起来，而不是因为「issuer 解析不了」整个身份中心不可用。
*/

/** 站点地址的设置键。与设置系统里那一项同名。 */
const SITE_URL_KEY = "site.url";

/** 去掉末尾斜杠：`https://a.example/` 与 `https://a.example` 是同一个 issuer。 */
function normalize(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export async function resolveIssuer(request: Request): Promise<string> {
  const configured = await getCommittedSettingValue<string>(SITE_URL_KEY, "");
  const normalized = normalize(configured);

  if (normalized.length > 0) return normalized;

  return new URL(request.url).origin;
}
