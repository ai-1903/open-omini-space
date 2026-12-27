import "server-only";

import { cache } from "react";

import { getFederation } from "@/lib/identity/federation";
import {
  decideOutbound,
  isInternalUrl,
  parseHostList,
  type HostEntry,
  type OutboundDecision,
  type OutboundOrigin,
} from "@/lib/outbound-link";
import { SECURITY_DEFAULTS, SECURITY_SETTING_KEYS } from "@/lib/security/settings";
import { getCommittedSettingValues } from "@/lib/services/settings";

/**
 * 当前这台站上，一个外链该被怎么处理。
 *
 * 判定本身在 `lib/outbound-link.ts`（纯函数、可被探针喂任意输入），这里只负责把
 * 四个事实读出来交给它 —— 与 `lib/identity/profile-entry.ts`、`lib/identity/sso-entry.ts`
 * 是同一条分工。
 *
 * ── 读的是已发布版本 ─────────────────────────────────────────────────────
 * 三条设置都走 `getCommittedSettingValues`（那一份「已应用」的设置）。理由与运行模式、
 * 站点地址那些一致：**前台每一次点击撞上的检查，不该被后台一份还没「应用」的草稿
 * 改掉**。一份草稿能让黑名单临时失效，那正好是这个功能要防的事情的镜像。
 *
 * ── 一次查询 ────────────────────────────────────────────────────────────
 * 三个设置键加一个站点地址，压成一条 `IN (...)`。外面再包一层 `cache()`：一个页面
 * 上通常有几十个外链，接线之后每个都要问一次，而它们的答案只取决于同一个请求里的
 * 同一份设置。
 */
export type OutboundPolicy = {
  enabled: boolean;
  whitelist: readonly HostEntry[];
  blacklist: readonly HostEntry[];
  /** 站点地址（`site.url`）。用来判站内。可能是空串，见下。 */
  siteUrl: string;
};

async function readPolicy(): Promise<OutboundPolicy> {
  /*
    ⚠️ 站点地址与另外三条一起读，尽管它在设置界面上属于另一个分组。

    分开读会变成两次查询，而这一层是**每一次点击**都要走的。分组是界面结构，
    与这里读几次无关。
  */
  const values = await getCommittedSettingValues([
    SECURITY_SETTING_KEYS.outboundEnabled,
    SECURITY_SETTING_KEYS.outboundWhitelist,
    SECURITY_SETTING_KEYS.outboundBlacklist,
    "site.url",
  ]);

  /*
    开关判 `=== true`。

    与 `lib/security/policy.ts` 那条同一个理由：库里存的可能不是布尔（被手改过、
    旧版本写的字符串 `"true"`）。判 `=== true` 让所有「不是真正的 true」都落到关着
    那一档 —— 对一个**拦东西的功能**来说，设坏了应当是「不启用」，而不是「启用了一个
    行为不明的状态」。
  */
  const enabled = values.has(SECURITY_SETTING_KEYS.outboundEnabled)
    ? values.get(SECURITY_SETTING_KEYS.outboundEnabled) === true
    : SECURITY_DEFAULTS.outboundEnabled;

  const text = (key: string, fallback: string): string => {
    const raw = values.get(key);
    return typeof raw === "string" ? raw : fallback;
  };

  const siteUrl = values.get("site.url");

  return {
    enabled,
    /*
      名单**在读的时候解析**，不存解析结果。

      存成数组的话，改一次解析规则（比如将来要支持通配符）就得写一次数据迁移，
      而迁移是这份代码里最贵的动作。文本是站主自己能看懂、能直接改的形态，
      也是他在别处粘来粘去的形态。
    */
    whitelist: parseHostList(
      text(SECURITY_SETTING_KEYS.outboundWhitelist, SECURITY_DEFAULTS.outboundWhitelist),
    ),
    blacklist: parseHostList(
      text(SECURITY_SETTING_KEYS.outboundBlacklist, SECURITY_DEFAULTS.outboundBlacklist),
    ),
    /*
      ⚠️ 站点地址为空串是**可能的**（全新安装、还没跑过引导），而它在判定里的行为
      值得说清：`isInternalUrl` 解析不出 origin 时会退回「是不是以 `/` 开头」，
      所以绝对地址的站内链接会被判成**站外**。

      方向是对的 —— 认不出自己人的时候多检查一次，比漏检查一次好。代价只是站内
      链接多经过一次中转页，而那是能用设置修好的。
    */
    siteUrl: typeof siteUrl === "string" ? siteUrl : "",
  };
}

/** 上面那一份，同一个请求里只读一次。 */
export const outboundPolicy = cache(readPolicy);

/**
 * 一个地址该被怎么处理。
 *
 * 这是接线时唯一的入口 —— 渲染链接的组件调它，中转页也调它。两边各判一次是**对的**：
 * 链接那边判是为了知道「要不要把 href 指向中转页」，中转页那边判是为了知道「到了之后
 * 放不放行」。中间的这段路程里设置可能改了，而那时**以后者为准** —— 用户此刻真的
 * 站在中转页上。
 */
export async function decideOutboundFor(
  target: string,
  /**
   * 这个地址是谁产生的。省略即 `content`。
   *
   * ⚠️ 中转页**永远不传** `system` —— 它手上的地址来自 `?to=`，那是一个已经丢掉了
   * 「谁产生它」这个信息的字符串。而系统跳转在渲染那一刻就不该被指到这一页来，
   * 见 `transitHrefFor`。
   */
  origin: OutboundOrigin = "content",
): Promise<OutboundDecision> {
  const policy = await outboundPolicy();

  const decision = decideOutbound({
    enabled: policy.enabled,
    target,
    siteUrl: policy.siteUrl,
    whitelist: policy.whitelist,
    blacklist: policy.blacklist,
    origin,
  });

  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 第二道：被拦下的地址里，可能有**本站自己配置的**系统地址
    ══════════════════════════════════════════════════════════════════════════
    第一道在渲染侧 —— 调用方声明「这是系统跳转」，于是它根本不指向这一页。那一道
    管得住正常的代码，管不住「哪天有人把身份中心的入口当成普通链接接了进来」：
    那时用户会被送到这一页，看到一句「已阻止前往」，而那是登录或改资料的必经之路。

    所以这一道按**地址本身**再判一次：它是不是本站配置的那个身份中心。是就放行，
    无论名单怎么写 —— 这正是「强制白名单」里「强制」两个字的意思。

    ── 只在要被拦时才问 ─────────────────────────────────────────────────────
    `getFederation()` 要读库、还要解密一枚互联密钥，而这一页是每一次点击外链都会
    经过的地方。绝大多数地址根本不在黑名单里，也就不需要问这一句 —— 所以它写在
    `block` 那一支**里面**，不写在函数开头。

    📌 将来做 OAuth 与支付接口时，它们配的地址要一并加进这一句的判据里，否则那
    几处只有第一道防线。
  */
  if (decision.kind === "block") {
    const federation = await getFederation();

    if (federation !== null && isInternalUrl(target, federation.issuer)) {
      return { kind: "system" };
    }
  }

  return decision;
}
