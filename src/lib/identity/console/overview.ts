import "server-only";

import {
  and,
  count,
  countDistinct,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  sql,
} from "drizzle-orm";

import { IDENTITY_NAME } from "@/lib/brand";
import { db } from "@/lib/db";
import {
  identityClients,
  identityInterkeys,
  identityLinks,
  identityProducts,
  securityEvents,
} from "@/lib/db/schema";
import { countIdentityProfiles } from "@/lib/identity/directory";
import { hasFederationRecord } from "@/lib/identity/federation";
import { MODE_ENABLED_KEY, MODE_ROLE_KEY } from "@/lib/identity/mode";
import { isSystemKeyConfigured } from "@/lib/identity/system-key";
import { getSettingValue } from "@/lib/services/settings";

/*
  仪表盘 —— 身份中心现在到底是什么状态。

  ══════════════════════════════════════════════════════════════════════════
  这一页的价值在 `warnings`，不在那几个数字
  ══════════════════════════════════════════════════════════════════════════
  数字谁都会看（几个用户、几个应用）。而「**配了一半**」是只有这里能说出来的：
  密钥没有、应用的回调地址是空的、主站模式开着但自调用那三件套缺一件 ——
  这几种状态**每一个功能单独看都正常**，只有把它们摆在一起才看得出问题。

  所以警告宁可少、不可凑：**空数组就是「一切正常」**，那是这一页最好看的样子。
  为了显得在干活而常驻一条警告，等于把「一切正常」这个信号毁掉。
*/

const RECENT_WINDOW_DAYS = 7;
/** 互联密钥还有几天到期就值得提一句。 */
const INTERKEY_EXPIRY_WARNING_DAYS = 30;

const MS_PER_DAY = 86_400_000;

/*
  「近 7 天的登录 / 授权 / 失败」各自数哪些事件。

  ⚠️ 契约只说了「全部来自 `security_events` 的 `identity.*` 事件」，**没说哪个事件
  算「登录」** —— 这一层映射是我定的，写成常量就是为了它只有一处可改。

    · 登录   `identity.tokenIssued` —— 换到令牌才算登录成功（同意页上点了「允许」
             但没有换到令牌的不算）
    · 授权   `identity.authorizeGranted` —— 与登录是两件事：同意一次可以换来多次
             登录（refresh）
    · 失败   三条合起来数。它们的原因不同（握手失败 / 回调地址不匹配 / 授权码被重放）
             但站主要的是「这几天有没有出过事」这一个数
*/
const LOGIN_EVENT = "identity.tokenIssued";
const AUTHORIZATION_EVENT = "identity.authorizeGranted";
const FAILURE_EVENTS = [
  "identity.handshakeFailed",
  "identity.redirectMismatch",
  "identity.codeReplayed",
] as const;

/*
  模式那两个键名与类型从 `lib/identity/mode.ts` import —— **同一个键字符串在一个
  仓库里只能有一个定义**，两处各写一遍迟早会不一样，而症状是「后台说开着、
  端点却是 404」。

  📌 这个文件原来在这里自己定义两个常量，还带着一段「模式那两个 key 还没在
  `settings/registry.ts` 里注册」的说明。**那段已经过期**：冰糖 `ddd74f0` 把它们
  注册了，运行模式页与 `lib/identity/mode.ts` 也落地了。随之作废的还有下面那条
  `mode_settings_missing` 告警 —— 它的判据是「注册表里有没有这个 key」，
  注册之后恒为假，也就是一段**永远不会触发的告警代码**。
*/

export type IdentityOverviewWarning = {
  code: string;
  message: string;
};

export type IdentityOverview = {
  mode: { enabled: boolean; role: "hub" | "spoke" };
  users: { total: number; linked: number };
  counts: { products: number; clients: number; interkeys: number };
  /** 近 7 天，全部来自 `security_events` 的 `identity.*` 事件。 */
  recent: { logins: number; authorizations: number; failures: number };
  /** 界面上要显示的异常提示。**空数组 = 一切正常。** */
  warnings: IdentityOverviewWarning[];
};

export async function getIdentityOverview(): Promise<IdentityOverview> {
  const now = Date.now();
  const since = new Date(now - RECENT_WINDOW_DAYS * MS_PER_DAY);
  const expiryHorizon = new Date(
    now + INTERKEY_EXPIRY_WARNING_DAYS * MS_PER_DAY,
  );

  const [
    modeEnabled,
    modeRole,
    totalUsers,
    linkedUsers,
    productRows,
    clientRows,
    interkeyRows,
    recentRows,
    expiringInterkeys,
    clientsWithoutRedirect,
    selfProduct,
    selfClient,
    selfInterkey,
  ] = await Promise.all([
    getSettingValue<boolean>(MODE_ENABLED_KEY, false),
    getSettingValue<string>(MODE_ROLE_KEY, "hub"),
    countIdentityProfiles(),
    /*
      `linked` 数的是**去重之后的人**，不是 `identity_links` 的行数。
      一个人可以同时绑着好几个远端身份中心，那时候行数是 2 而人数是 1 ——
      而这一格与它旁边的 `total` 是同一把尺子（都是「几个人」），
      对不上时站长会以为哪里重复了。
    */
    db.select({ total: countDistinct(identityLinks.userId) }).from(identityLinks),
    db.select({ total: count() }).from(identityProducts),
    db.select({ total: count() }).from(identityClients),
    /*
      ⚠️ **不含本站自身那条**（2026-09-12 补）。

      这一格界面上标的是「互联密钥」，而这个产品里「互联」指的是**站点与站点之间**
      （「站点互联」那一页）。本站自身那条是**自调用凭据** —— 它只是恰好与远端那条
      同表同 direction，不是一条「互联」。

      不排除的话，主站模式下这一格恒显示 1，而「站点互联」页是空的 ——
      两个界面互相打脸，而站长会去找那条不存在的「互联」。

      `hint` 那边也跟着加了一句，因为「含已停用与已撤销」这句已经不足以说清
      「这个数是怎么来的」了。
    */
    db
      .select({ total: count() })
      .from(identityInterkeys)
      .where(eq(identityInterkeys.isSelf, false)),
    db
      .select({ type: securityEvents.type, total: count() })
      .from(securityEvents)
      .where(
        and(
          gte(securityEvents.occurredAt, since),
          inArray(securityEvents.type, [
            LOGIN_EVENT,
            AUTHORIZATION_EVENT,
            ...FAILURE_EVENTS,
          ]),
        ),
      )
      .groupBy(securityEvents.type),
    /*
      只有 `active` 的才算 —— 一把 `revoked` 的密钥到期不是问题，它本来就不该再用。
      没有过期时间（`expires_at` 可空）的也不算：那种密钥的失效靠人工轮换，
      拿它报警会把一条正常的配置说成毛病。
    */
    db
      .select({
        label: identityInterkeys.label,
        expiresAt: identityInterkeys.expiresAt,
      })
      .from(identityInterkeys)
      .where(
        and(
          eq(identityInterkeys.direction, "outbound"),
          eq(identityInterkeys.status, "active"),
          isNotNull(identityInterkeys.expiresAt),
          lt(identityInterkeys.expiresAt, expiryHorizon),
        ),
      )
      .orderBy(identityInterkeys.expiresAt),
    /*
      回调地址是空数组的应用。它不是「配置得不好看」—— 是**这个应用现在根本没法用**
      （OAuth 走不完：没有回调地址就没地方送授权码），而它在列表里长得和别的
      active 应用一模一样。

      `coalesce` 是因为那一列可空；空值在这里与空数组同义（都走不完流程）。
    */
    db
      .select({ clientId: identityClients.clientId, name: identityClients.name })
      .from(identityClients)
      .where(
        sql`coalesce(jsonb_array_length(${identityClients.redirectUris}), 0) = 0`,
      )
      .orderBy(identityClients.clientId),
    db
      .select({ id: identityProducts.id })
      .from(identityProducts)
      .where(eq(identityProducts.isSystem, true))
      .limit(1),
    db
      .select({ id: identityClients.id })
      .from(identityClients)
      .where(eq(identityClients.isSystem, true))
      .limit(1),
    db
      .select({ id: identityInterkeys.id })
      .from(identityInterkeys)
      .where(eq(identityInterkeys.isSelf, true))
      .limit(1),
  ]);

  const enabled = modeEnabled === true;
  // 认不出的取值退回 "hub" 而不是原样带出去：契约里这个字段是二选一，
  // 库里/设置里出现第三个值时，界面不该因此渲染出一个不存在的模式。
  const role: "hub" | "spoke" = modeRole === "spoke" ? "spoke" : "hub";

  const recentByType = new Map(recentRows.map((row) => [row.type, row.total]));
  const sumOf = (types: readonly string[]) =>
    types.reduce((total, type) => total + (recentByType.get(type) ?? 0), 0);

  const warnings: IdentityOverviewWarning[] = [];

  if (!isSystemKeyConfigured()) {
    warnings.push({
      code: "system_key_missing",
      message:
        `SYSTEM_KEY 没有配置。${IDENTITY_NAME}的密钥派生与加密都无法运行，OAuth 端点会在用到它的那一刻失败。`,
    });
  }

  if (expiringInterkeys.length > 0) {
    const labels = expiringInterkeys
      .slice(0, 3)
      .map((row) => row.label)
      .join("、");
    const more =
      expiringInterkeys.length > 3
        ? ` 等 ${expiringInterkeys.length} 把`
        : "";

    warnings.push({
      code: "interkey_expiring",
      message: `有互联密钥已过期或将在 ${INTERKEY_EXPIRY_WARNING_DAYS} 天内过期：${labels}${more}。过期之后与那一站的身份互认会中断。`,
    });
  }

  /*
    主站模式下，本站自己也是一个接入方（`spec.md` 5.2）：一个 system 产品、
    一个 system 应用、一把 `isSelf` 的 interkey。三件缺任何一件，本站用户用
    统一身份登录自己都会失败 —— 而那时候在别处看起来只是「登录不上」。
  */
  if (enabled && role === "hub") {
    const missing: string[] = [];
    if (selfProduct.length === 0) missing.push("产品");
    if (selfClient.length === 0) missing.push("应用");
    if (selfInterkey.length === 0) missing.push("互联密钥");

    if (missing.length > 0) {
      warnings.push({
        code: "self_calling_incomplete",
        message: `主站模式已开启，但本站自身的${missing.join("、")}还没有建。本站用户通过统一身份登录会失败。`,
      });
    }
  }

  if (clientsWithoutRedirect.length > 0) {
    const names = clientsWithoutRedirect
      .slice(0, 3)
      .map((row) => row.name)
      .join("、");
    const more =
      clientsWithoutRedirect.length > 3
        ? ` 等 ${clientsWithoutRedirect.length} 个`
        : "";

    warnings.push({
      code: "client_without_redirect",
      message: `有应用没有填回调地址：${names}${more}。授权流程走不完，且在列表里与其余应用外观一致。`,
    });
  }

  /*
    ══════════════════════════════════════════════════════════════════════════
    模式开关与「站点互联」配的那台远端**对不上**时报警
    ══════════════════════════════════════════════════════════════════════════
    这两件事今天仍然是**两条各自独立的真相**：

    | 问题 | 谁回答 |
    |---|---|
    | 本站对外发证吗、以什么身份 | `identity.mode.*`（运行模式页） |
    | 本站登录跳不跳去别处、账号要不要绑定 | 有没有配远端（站点互联页） |

    它们可以各说各话，而**两种错法都不会报错**，只会让功能看起来坏掉：

      - 选了从站但没连远端 → 模式记下来了，但没有任何登录会跳到别处（空转）；
      - 连了远端但模式不是从站 → 绑定倒计时照跑，而站长以为自己没开身份中心。

    这一页是**唯一**会同时看到这两个事实的地方，所以由它来说。判据写在这里
    而不是靠人记得对齐，是因为「改一处忘一处」正是这整件事最容易发生的样子。
  */
  const remoteConfigured = await hasFederationRecord();
  const isSpoke = enabled && role === "spoke";

  if (isSpoke && !remoteConfigured) {
    warnings.push({
      code: "mode_spoke_without_remote",
      message:
        "运行模式选了「从站」，但「站点互联」里没有连远端。现在没有任何登录会跳到别处，这一档是空转。去「站点互联」填主站的地址与凭据。",
    });
  }

  if (remoteConfigured && !isSpoke) {
    warnings.push({
      code: "remote_without_spoke_mode",
      message:
        "「站点互联」里连了远端，但运行模式不是「从站」。账号绑定的缓冲期倒计时与跳转登录仍然按远端那条配置在跑。两处对齐一下，或者断开远端。",
    });
  }

  return {
    mode: { enabled, role },
    users: {
      total: totalUsers,
      linked: linkedUsers[0]?.total ?? 0,
    },
    counts: {
      products: productRows[0]?.total ?? 0,
      clients: clientRows[0]?.total ?? 0,
      interkeys: interkeyRows[0]?.total ?? 0,
    },
    recent: {
      logins: sumOf([LOGIN_EVENT]),
      authorizations: sumOf([AUTHORIZATION_EVENT]),
      failures: sumOf(FAILURE_EVENTS),
    },
    warnings,
  };
}
