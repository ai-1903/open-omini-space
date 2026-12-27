import "server-only";

import { timingSafeEqual } from "node:crypto";

/**
 * 搜索插件上报的令牌校验。
 *
 * 一条上报记录归哪个 source，决定删除权限与索引里的来源前缀。若由请求体指定
 * source，一枚令牌就能以任意 source 写入与删除别的插件的记录。因此 source 只从
 * 令牌推导：令牌串与哪一个条目的值相等，就认哪个 source。
 *
 * 令牌从环境变量来：形如
 * `SEARCH_PLUGIN_TOKENS=notes=<token>,library=<token>`，逗号分隔，按第一个等号
 * 切成 source 与 token。站点规模下插件数量是个位数，每次请求线性比对即可。
 *
 * fail closed：变量缺失、为空、条目格式非法、token 过短，一律忽略该条目；一条都没
 * 解析出来时所有上报请求返回未授权。配置缺失不能变成「谁都能匿名写」。
 */

/** source 会进入索引 id 与 URL 路径段，限定为可打印的短标识。 */
const SOURCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** 过短的令牌与口令一样不构成保护，配置错误时按不存在处理。 */
const MIN_TOKEN_LENGTH = 16;

type TokenEntry = { source: string; token: string };

let cached: TokenEntry[] | null = null;

/**
 * 解析环境变量。结果按进程缓存：环境变量在进程启动后不会改变，而每次请求重新解析
 * 只是把同一段字符串再拆一遍。
 */
function tokens(): TokenEntry[] {
  if (cached !== null) return cached;

  const raw = process.env.SEARCH_PLUGIN_TOKENS ?? "";
  const entries: TokenEntry[] = [];

  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed === "") continue;

    const at = trimmed.indexOf("=");
    if (at <= 0) continue;

    const source = trimmed.slice(0, at).trim();
    const token = trimmed.slice(at + 1).trim();

    if (!SOURCE_PATTERN.test(source)) continue;
    if (token.length < MIN_TOKEN_LENGTH) continue;

    entries.push({ source, token });
  }

  cached = entries;

  return entries;
}

/** 等长时逐字节比较，避免比较过程泄漏前缀匹配长度。 */
function sameToken(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");

  if (a.length !== b.length) return false;

  return timingSafeEqual(a, b);
}

/**
 * 从 Authorization 头推出 source。无令牌、格式不对、令牌不认识时返回 null。
 */
export function resolvePluginSource(request: Request): string | null {
  const header = request.headers.get("authorization");

  if (header === null) return null;

  const matched = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (matched === null) return null;

  const token = matched[1];

  for (const entry of tokens()) {
    if (sameToken(token, entry.token)) return entry.source;
  }

  return null;
}
