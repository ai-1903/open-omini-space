import "server-only";

import { getCommittedSettingValue } from "@/lib/services/settings";

import { relyingPartyUnconfigured } from "./errors";

/*
  WebAuthn 的「依赖方」（Relying Party）—— 也就是**本站在验证器眼里是谁**。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这里有一条硬安全边界，与 OIDC 的 issuer 完全不同
  ══════════════════════════════════════════════════════════════════════════
  `rpID` 决定「这条 Passkey **属于哪个域**」，而它同时是浏览器的一道强制：
  验证器只为匹配 rpID 的来源签发断言。

  于是 rpID 一旦取自**请求头**，攻击者就能用自己控制的 Host 让我们签发一个
  「属于他的域」的凭据 —— 或者反过来，让一次校验对着错误的 rpID 通过。

  📌 项目里 `resolveIssuer()` 对「站点地址没配」是**静默回退到请求 origin** 的，
  那个选择对 issuer 是对的（一个还没配地址的站点应该能起来）。
  **但这里不能照抄**：issuer 配错了只是发现文档里的地址难看，
  rpID 配错了是身份凭据绑到了别人家里。

  所以本模块**只认设置里的 `site.url`**，读不到就**拒绝工作**，
  而不是回退到请求头。代价是站长必须先填站点地址才能用 Passkey ——
  这是对的：一个还没决定自己域名的站点，本来就不该开始签发域绑定的凭据。
*/

/** 站点地址的设置键。与 `resolveIssuer` 读的是同一个键，行为却刻意不同（见上）。 */
const SITE_URL_KEY = "site.url";

export type RelyingParty = {
  /**
   * WebAuthn 的 `rpID`：**只有主机名**，没有协议、没有端口、没有路径。
   * `https://ice.example.com:8443/a` → `ice.example.com`。
   */
  id: string;
  /**
   * `clientDataJSON.origin` 要比对的完整来源，**含协议与端口**。
   * 校验时逐字符比对，所以尾部斜杠必须先去掉。
   */
  origin: string;
  /** 展示在验证器里的站点名。 */
  name: string;
};

/** 去掉末尾斜杠：`https://a.example/` 与 `https://a.example` 是同一个来源。 */
function normalize(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

/** 站点地址解析出来的三样东西。站点名可以是空串（未配标题）。 */
type SiteIdentity = {
  id: string;
  origin: string;
  configuredName: string;
};

/**
 * 从设置里解析站点地址。未配、解析不了、或者解析出来主机名为空，一律返回 null。
 *
 * 本层刻意不抛，因为要同时服务两种调用方（见下面 readRelyingParty() 与
 * resolveRelyingPartyForHost() 的分工）：一种需要布尔，一种需要抛出。
 * 判据（只认设置、绝不回退到请求头）只有此处一处，两边不会漂移。
 */
async function readSite(): Promise<SiteIdentity | null> {
  const configured = normalize(await getCommittedSettingValue<string>(SITE_URL_KEY, ""));

  if (configured.length === 0) return null;

  let url: URL;

  try {
    url = new URL(configured);
  } catch {
    /*
      解析不了的 site.url 在此处必须抛出（由 resolveRelyingPartyForHost() 负责），
      不能静默回退到请求头。回退的话，一个打错字的设置会让所有 Passkey 悄悄
      绑到 localhost 上：此类凭据在真实域名下永远验不过，用户看到的只是
      「登录失败」。
    */
    return null;
  }

  if (url.hostname.length === 0) return null;

  /*
    站点名走设置，读不到时由调用方决定兜底（只用于展示，不进任何判据）。
    与 console/shared.ts 的 currentSiteName() 同一套取值：后者的兜底是
    「本站」两个字，此处用 host 是因为验证器界面上给用户看的是域名更实用。
    两边都不影响任何安全判断。
  */
  const configuredName = (await getCommittedSettingValue<string>("site.title", "")).trim();

  return { id: url.hostname, origin: url.origin, configuredName };
}

/**
 * 解析出当前的依赖方；站点地址未配时返回 null，不抛。
 *
 * 为何要有一个「不抛」的版本：调用方要的东西不一样。
 *
 * - 走仪式的一侧（签发挑战、校验响应）必须拿到 rp，拿不到就只能拒绝。
 *   由 resolveRelyingPartyForHost() 负责，拿不到就抛。
 * - 只判断「本路径此刻能否可用」的一侧，需要的正是一个布尔。
 *   自助找回密码的策略要用该布尔决定 methods 里要不要放进 identity_key。
 *   让设置模块去包一层 try/catch 只为拿一个布尔，是把「抛」当成了控制流。
 *
 * 两边读同一份设置、同一套解析，所以「能否可用」与「用不用得上」永远一致。
 */
export async function readRelyingParty(): Promise<RelyingParty | null> {
  const site = await readSite();

  if (!site) return null;

  return {
    id: site.id,
    origin: site.origin,
    // 站点名未配时用主机名：验证器里总得显示一个能认出来的东西。
    name: site.configuredName || site.id,
  };
}

/**
 * 本站点此刻配得出依赖方否。
 *
 * 专门给「判断本路径能否可用」的调用方，免得各自去 try 一次
 * resolveRelyingPartyForHost()。
 */
export async function isRelyingPartyConfigured(): Promise<boolean> {
  return (await readSite()) !== null;
}

/**
 * 解析出当前的依赖方，不配站点地址就抛 relying_party_unconfigured。
 *
 * 收一个 host（来自请求头）只是为了拿一个「能给出站点名」的兜底：host
 * 不参与 rpID / origin 的推导（见文件头）。无需 Request 的调用方
 * （server action 从 headers() 里取 host）也能用。
 */
export async function resolveRelyingPartyForHost(
  host: string | null,
): Promise<RelyingParty> {
  const site = await readSite();

  if (!site) relyingPartyUnconfigured();

  return {
    id: site.id,
    origin: site.origin,
    name: site.configuredName || host || site.id,
  };
}

/** 路由处理器一侧的形状。与上面逐字同一条判据，只是 host 从请求头取。 */
export async function resolveRelyingParty(request: Request): Promise<RelyingParty> {
  return resolveRelyingPartyForHost(request.headers.get("host"));
}
