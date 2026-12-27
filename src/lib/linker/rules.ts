/**
 * Linker 的判定规则 —— 全部是**纯函数**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这些判定不在服务层里
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现把「链接填得对不对」整段写在浏览器里（`js/inCheck.js`）。我们不能那样：
 * 前台只是状态，闸在服务端。但反过来，把判定**只**写在服务端也有一个代价 ——
 * 它变成一段要连库才跑得起来的东西，于是没人写它的测试。
 *
 * 所以判定写成纯函数：给一段输入、几个规则，返回一个结论。服务层负责把库里的规则
 * 取出来、把这些结论变成给用户看的响应；这里不认识数据库，也不认识 HTTP。
 *
 * 📌 `scripts/probe-linker-rules.ts` 直接引这个文件 —— 不需要库、不需要服务器。
 */

import { checkByteLength } from "@/lib/bytes";

import {
  LINKER_DESCRIPTION_MAX_BYTES,
  LINKER_ICON_EXTENSIONS,
  LINKER_NAME_MAX_BYTES,
  type LinkerRuleList,
} from "./model";

/* -------------------------------------------------------------------------- */
/* 字节长度                                                                    */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **实现不在这里，在 `@/lib/bytes`。**

  这两个函数原先就住在本文件里。Live Text 的字段上限同样按 UTF-8 字节算，而同样
  的算法在第二个地方重写一遍之后，两份会各自演化 —— 改了一处、另一处照旧，两边
  对同一个字符串给出不同结论时没有任何地方会报错。

  所以实现上移一层，这里**只做转出**：引 `lib/linker/rules` 的地方（含
  `scripts/probe-linker-rules.ts`）一字不改。

  📌 上限为什么用字节而不是字符，见 `model.ts` 的 `LINKER_NAME_MAX_BYTES`。
  📌 本文件里下面那两处校验用的是同一个 `checkByteLength`，从上面 import 进来。
*/
export {
  checkByteLength,
  countCharacters,
  utf8ByteLength,
} from "@/lib/bytes";

export function checkName(value: string): string | null {
  if (value.trim() === "") return "站点名称不能为空。";

  return checkByteLength(value, LINKER_NAME_MAX_BYTES, "站点名称");
}

export function checkDescription(value: string): string | null {
  return checkByteLength(value, LINKER_DESCRIPTION_MAX_BYTES, "站点描述");
}

/* -------------------------------------------------------------------------- */
/* 地址                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 从一个地址里读出主机名，读不出来时返回 `null`。
 *
 * 只承认 `https:`。**不收 `http:`** —— 参考实现强制 HTTPS，而我们没有理由放宽：
 * 友链是从别人的站链回我们这里的入口，明文的那一跳会把「谁点了哪个链接」暴露在
 * 路上，而站主完全看不到这件事。
 *
 * 📌 与 `lib/validation/links.ts` 那条「白名单而不是黑名单」同一个思路：这里先
 * 用 `URL` 解析、再看协议，而不是去列举坏协议 —— 列举总会漏掉下一个。
 */
export function hostOf(rawUrl: string): string | null {
  let url: URL;

  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (url.protocol !== "https:") return null;

  const host = url.hostname.toLowerCase();
  if (host === "") return null;

  return host;
}

/** 尾部斜杠之外还有没有路径 —— 参考实现要求链接是站点根，不带尾巴。 */
export function isBareOrigin(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl.trim());
    return url.pathname === "/" && url.search === "" && url.hash === "";
  } catch {
    return false;
  }
}

export function checkLinkUrl(value: string): string | null {
  const trimmed = value.trim();

  if (trimmed === "") return "站点链接不能为空。";

  const host = hostOf(trimmed);
  if (host === null) return "站点链接需要是以 https:// 开头的完整地址。";

  /*
    ⚠️ 与参考实现的一处**有意分歧**：它要求「无尾部 `/`」。
    那一条是给字符串比较用的 —— 它按地址去重，`a.com` 与 `a.com/` 会被当成两个站。
    我们按 `URL` 解析之后的 origin 判，两种写法本来就归一，所以只挡「带路径」的
    （`https://a.com/blog`）—— 那确实不是同一个站点根。
  */
  if (!isBareOrigin(trimmed)) {
    return "站点链接需要指向站点根，不要带路径、查询串或锚点。";
  }

  return null;
}

export function checkIconUrl(value: string): string | null {
  const trimmed = value.trim();

  // 图标是可选的：没填就不判。
  if (trimmed === "") return null;

  const host = hostOf(trimmed);
  if (host === null) return "图标地址需要是以 https:// 开头的完整地址。";

  const path = new URL(trimmed).pathname.toLowerCase();
  const matched = LINKER_ICON_EXTENSIONS.some((extension) =>
    path.endsWith(extension),
  );

  if (!matched) {
    return `图标需要是 ${LINKER_ICON_EXTENSIONS.join(" / ")} 之一。`;
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* 域名规则                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一条域名规则，判定用得着的那两个字段。
 *
 * ⚠️ 这里**不带 id、不带时间戳** —— 判定不需要它们，而带上之后，纯函数就得先
 * 认识一个数据库行的形状。服务层把行裁成这个样子再递进来。
 */
export type DomainRule = {
  list: LinkerRuleList;
  pattern: string;
};

/**
 * 一条规则匹不匹配一个主机名。
 *
 * 判据是「等于它，或者以 `.` + 它为结尾」——
 *
 *   `github.io`  匹配 `github.io` 与 `foo.github.io`
 *   `github.io`  **不**匹配 `notgithub.io`
 *
 * ⚠️ 那个点不能省。省掉就是 `endsWith("github.io")`，于是 `notgithub.io` 也被
 * 拒掉 —— 一个站无缘无故被挡下，而它的域名里那几个字母**看起来**确实像命中。
 */
export function ruleMatches(rule: DomainRule, host: string): boolean {
  const pattern = rule.pattern.trim().toLowerCase().replace(/^\./, "");
  if (pattern === "") return false;

  return host === pattern || host.endsWith(`.${pattern}`);
}

/** 判定一条链接的域名能不能收。 */
export type DomainVerdict = {
  /** 能不能收。 */
  allowed: boolean;
  /** 决定这一条结论的规则。没有规则命中时是 `null`。 */
  by: { list: LinkerRuleList; pattern: string } | null;
};

/**
 * 拿一个主机名去过一遍规则。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  黑名单优先 —— 这一条是要求，不是实现细节
 * ══════════════════════════════════════════════════════════════════════════
 * 「白名单 / 黑名单，其中黑名单覆盖级别更高。」落到判定上就是：**先看黑名单**。
 * 一个域名同时命中两条规则时，结论是拒绝。
 *
 * ⚠️ 所以白名单**不能**用来给黑名单开例外。它的用处是另一种：把「明确要收的」
 * 写下来，好与被规则挡下的区分开 —— 将来若加了「默认不收」那一档，它就是那张
 * 例外表。在默认收的今天，它不影响结论，但它是库里的数据，不是死代码。
 *
 * 一条规则都没命中时是**允许**：规则表的默认状态是「不管」。
 */
export function decideDomain(
  host: string,
  rules: readonly DomainRule[],
): DomainVerdict {
  const blocked = rules.find(
    (rule) => rule.list === "block" && ruleMatches(rule, host),
  );

  if (blocked) {
    return {
      allowed: false,
      by: { list: "block", pattern: blocked.pattern },
    };
  }

  const allowed = rules.find(
    (rule) => rule.list === "allow" && ruleMatches(rule, host),
  );

  if (allowed) {
    return {
      allowed: true,
      by: { list: "allow", pattern: allowed.pattern },
    };
  }

  return { allowed: true, by: null };
}
