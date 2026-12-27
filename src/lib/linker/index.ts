/**
 * Linker 的公开面（一）：**纯数据与纯判定**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两个入口，不是一个 —— 那是有意的
 * ══════════════════════════════════════════════════════════════════════════
 *   `@/lib/linker`          ← **这个文件**。零依赖、无 `server-only`。
 *                             客户端组件与服务端组件都能引。
 *   `@/lib/linker/service`  取数与写入。带 `server-only`，**只能在服务端引**。
 *
 * 为什么不合成一个 barrel：`service.ts` 带着 `server-only`，而 barrel 只要
 * `export * from "./service"`，**任何一个客户端组件 import 这个文件的任何一个值**
 * 都会把那条链路带进客户端包 —— 于是「想在客户端显示一句状态文案」会引起一次
 * 构建失败，而那句文案与数据库没有半点关系。
 *
 * 合成一个也能绕（`import type` 会被编译期擦除），但那要求每个调用方都记得
 * 「哪些 export 是安全的」—— 那条规则没有任何东西强制，而记错的表现是一次
 * **构建报错**，不是一次可读的失败。分成两个入口之后，类型系统直接回答这个问题。
 *
 * 📌 需要类型（`PublicLinkerLink` 之类）的客户端组件从这里引；需要数据的服务端组件
 * 从 `service` 引。两边的名字不重叠，所以引错时编译器会立刻说。
 */

/* -------------------------------------------------------------------------- */
/* 取值与形状                                                                  */
/* -------------------------------------------------------------------------- */

export {
  LINKER_BASE_PATH,
  LINKER_DESCRIPTION_MAX_BYTES,
  LINKER_DOMAIN_BLOCKED_MESSAGE,
  LINKER_ICON_EXTENSIONS,
  LINKER_NAME_MAX_BYTES,
  LINKER_PRESET_BLOCKED_DOMAINS,
  LINKER_REACHABILITY,
  LINKER_REACHABILITY_LABELS,
  LINKER_REVIEW_STATUSES,
  LINKER_REVIEW_STATUS_LABELS,
  LINKER_RULE_LISTS,
  LINKER_RULE_LIST_LABELS,
  type LinkerReachability,
  type LinkerReviewStatus,
  type LinkerRuleList,
} from "./model";

/* -------------------------------------------------------------------------- */
/* 连接检测的判定（纯函数）                                                     */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 只转**判定**这一半（延迟档位、状态机、缓存判据），**不转 `./probe`** ——
  后者带 `server-only`，它去连网络、写数据库。真正要发请求的地方从
  `@/lib/linker/service` 引（它转出了 `probeLinksNow`）。

  为什么这一半分开放：界面要显示「偏慢」「很慢」这类档位，那是一次纯计算，
  不该为了它把整个服务端模块拉进客户端包。
*/
export {
  latencyTierOf,
  LINKER_LATENCY_TIERS,
  LINKER_PROBE_TTL_MS,
  OFFLINE_AFTER_FAILURES,
  type LinkerLatencyTier,
  type LinkerProbeOutcome,
  type LinkerProbeState,
} from "./connectivity";

/* -------------------------------------------------------------------------- */
/* 纯判定                                                                      */
/* -------------------------------------------------------------------------- */

export {
  checkByteLength,
  checkDescription,
  checkIconUrl,
  checkLinkUrl,
  checkName,
  decideDomain,
  hostOf,
  isBareOrigin,
  ruleMatches,
  utf8ByteLength,
  type DomainRule,
  type DomainVerdict,
} from "./rules";

/*
  ⚠️ **`service.ts` 的导出刻意不在这里。** 它是服务端的取数与写入，
  入口在 `@/lib/linker/service`。理由见文件头。
*/
