import "server-only";

import { and, asc, eq, inArray, or } from "drizzle-orm";

import { db } from "@/lib/db";
import { pages, siteSettings } from "@/lib/db/schema";
import { getCommittedSettings } from "@/lib/services/dev-mode";
import { ok, type ActionResult } from "@/lib/errors";
import {
  AIR_CODE_JS_DEFAULT,
  AIR_CODE_JS_KEY,
  AIR_CODE_MAX_LENGTH,
  AIR_CODE_MAX_PAGES,
  AIR_CODE_PAGE_SLUG_PATTERN,
  CUSTOM_CSS_KEY,
  CUSTOM_JS_KEY,
  isAirCodeSurface,
} from "@/lib/settings/air-code";

/**
 * Air Code：自定义配置项里一种带作用域的代码值类型（0.40）。
 *
 * 执行边界
 *
 * 1. 只在浏览器执行，不经过服务端。服务端只负责校验、存储与投递字符串；永远不
 *    `eval`、不 `new Function`、不 `require` 此类内容。
 * 2. 只在前台投递。`/dashboard`、`/api`、`/_next`、`/oobe`、`/setup` 一律不注入。
 *    控制台是工作界面，一段坏 CSS 就能让站主进不去后台；协议端点不该有 DOM。
 * 3. 只有管理员可通过设置动作写入代码。
 * 4. 脚本继承访客浏览器当前来源的访问能力。宿主不会额外传入服务端私有数据。
 * 5. 作用域显式。要么全局（前台所有页面），要么列出一组已发布页面 slug。页面用
 *    slug 标识：未发布页面不生效；不是页面的详情地址（文章、随笔等）不在页面作用域里，
 *    要覆盖此类地址请用全局作用域。
 * 6. 失败即不执行（fail-closed）。JSON 解析失败、语言不认识、作用域非法、代码里出现
 *    `</script>` 或 `</style>`（内联注入的逃逸口），任意一条不满足就整条跳过。
 * 7. JavaScript 受站点开关控制，默认关闭（`AIR_CODE_JS_KEY`）。CSS 不受影响。
 * 8. CSS 由服务端输出样式标签，JavaScript 由客户端以文本创建脚本节点。
 *
 * 值形状
 *
 * 存储层是一段 JSON 文本（自定义配置项的 `value` 是 JSONB，而 `parseValueForType`
 * 对未知类型原样存字符串）。`parseAirCode` 同时接受 JSON 文本与已解析对象：
 *
 * ```json
 * {
 *   "language": "css",
 *   "scope": { "kind": "page", "paths": ["about", "friends"] },
 *   "code": "body { letter-spacing: 0.01em; }"
 * }
 * ```
 */

/** 语言。只有浏览器端两种投放方式。 */
export type AirCodeLanguage = "css" | "js";

/**
 * 作用域：全局，或一组已发布页面 slug。
 *
 * 字段名 `paths` 保持接口目录登记的既有形状；值为页面 slug（不含斜杠与前缀）。
 */
export type AirCodeScope =
  | { kind: "global" }
  | { kind: "page"; paths: string[] };

export type AirCode = {
  language: AirCodeLanguage;
  scope: AirCodeScope;
  code: string;
};

/** 一条已登记（或登记失败）的 Air Code。后台列表用。 */
export type AirCodeEntry = {
  /** 设置键（点分）。 */
  key: string;
  description: string | null;
  /** 解析失败时为 `null`，该条不会被执行。 */
  airCode: AirCode | null;
  /** 解析失败的原因（给人看的一句话）。 */
  error: string | null;
};

/* 校验 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 解析并校验一段 Air Code 值。
 *
 * 返回 `{ ok: false, message }` 时调用方必须整条跳过（不执行、不部分执行）。
 */
export function parseAirCode(
  value: unknown,
): { ok: true; value: AirCode } | { ok: false; message: string } {
  let candidate: unknown = value;

  if (typeof candidate === "string") {
    const trimmed = candidate.trim();

    if (trimmed === "") {
      return { ok: false, message: "Air Code 不能为空。" };
    }

    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return { ok: false, message: "Air Code 需要是一段合法的 JSON。" };
    }
  }

  if (!isRecord(candidate)) {
    return { ok: false, message: "Air Code 需要是一个 JSON 对象。" };
  }

  const language = candidate.language;

  if (language !== "css" && language !== "js") {
    return { ok: false, message: "Air Code 的语言只能是 css 或 js。" };
  }

  const scope = candidate.scope;

  if (!isRecord(scope)) {
    return { ok: false, message: "Air Code 缺少作用域。" };
  }

  let parsedScope: AirCodeScope;

  if (scope.kind === "global") {
    parsedScope = { kind: "global" };
  } else if (scope.kind === "page") {
    const paths = scope.paths;

    if (!Array.isArray(paths) || paths.length === 0) {
      return { ok: false, message: "Air Code 的页面作用域至少要有一个页面。" };
    }

    if (paths.length > AIR_CODE_MAX_PAGES) {
      return {
        ok: false,
        message: `Air Code 的页面作用域最多 ${AIR_CODE_MAX_PAGES} 个页面。`,
      };
    }

    if (
      !paths.every(
        (entry) =>
          typeof entry === "string" && AIR_CODE_PAGE_SLUG_PATTERN.test(entry),
      )
    ) {
      return {
        ok: false,
        message: "Air Code 的页面作用域需要填写页面 slug，例如 about。",
      };
    }

    parsedScope = { kind: "page", paths: [...paths] };
  } else {
    return { ok: false, message: "Air Code 的作用域种类无效。" };
  }

  const code = candidate.code;

  if (typeof code !== "string" || code.trim() === "") {
    return { ok: false, message: "Air Code 的代码不能为空。" };
  }

  if (code.length > AIR_CODE_MAX_LENGTH) {
    return {
      ok: false,
      message: `Air Code 的代码不能超过 ${AIR_CODE_MAX_LENGTH} 个字符。`,
    };
  }

  /*
    内联注入的逃逸口：渲染层把此段文本直接放进 `<style>` 或 `<script>`。一旦出现
    结束标签，后面的内容就变成 HTML。解析侧拒绝是 fail-closed 的一道；渲染侧的转义
    是第二道。
  */
  if (language === "js" && /<\/script/i.test(code)) {
    return {
      ok: false,
      message: "Air Code 的 JavaScript 里不能出现 </script。",
    };
  }

  if (language === "css" && /<\/style/i.test(code)) {
    return { ok: false, message: "Air Code 的 CSS 里不能出现 </style。" };
  }

  return { ok: true, value: { language, scope: parsedScope, code } };
}

/* 作用域匹配 */

/**
 * 当前路径对应的页面 slug。
 *
 * 页面公开地址是根下的整条路径：`/about` 的 slug 是 `about`，`/links/apply` 的
 * slug 是 `links/apply`。调用方按 slug 精确比对 Air Code 的页面作用域。
 */
function pageSlugOfPathname(pathname: string): string | null {
  const normalized =
    pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

  if (!normalized.startsWith("/")) return null;

  const segments = normalized.slice(1).split("/").filter((segment) => segment !== "");

  return segments.length === 0 ? null : segments.join("/");
}

/** 一条 Air Code 的形状是否命中当前路径（页面是否发布由读取侧再查库）。 */
export function airCodeApplies(airCode: AirCode, pathname: string): boolean {
  if (!isAirCodeSurface(pathname)) return false;

  if (airCode.scope.kind === "global") return true;

  const slug = pageSlugOfPathname(pathname);

  return slug !== null && airCode.scope.paths.includes(slug);
}

/* 读取 */

/** 全部 Air Code 条目（含解析失败的），按设置键排序。后台列表用。 */
export async function listAirCodeEntries(): Promise<AirCodeEntry[]> {
  const rows = await db
    .select()
    .from(siteSettings)
    .where(
      and(
        eq(siteSettings.valueType, "air-code"),
        eq(siteSettings.owner, "custom"),
      ),
    )
    .orderBy(asc(siteSettings.key));

  return rows.map((row) => {
    const parsed = parseAirCode(row.value);

    return {
      key: row.key,
      description: row.description,
      airCode: parsed.ok ? parsed.value : null,
      error: parsed.ok ? null : parsed.message,
    };
  });
}

/**
 * 当前路径要投递的 Air Code，按设置键升序组合。
 *
 * 返回值分开 CSS 与 JS：两者投放的标签不同，混成一个数组会让调用方再分一次类型。
 * 顺序稳定（按键排序）：两段 CSS 的先后会影响覆盖关系，而每次刷新顺序不同是最难
 * 复现的此类样式问题。
 *
 * 解析失败、作用域不命中、页面未发布的条目一律跳过；JavaScript 在站点开关关闭时
 * 不返回。该处理是 fail-closed：宁可少一段自定义代码，也不执行一段来路不明的代码。
 */
export async function getAirCodeForPath(pathname: string): Promise<{
  css: string[];
  js: string[];
  scopedCSS: string[];
  scopedJS: string[];
}> {
  if (!isAirCodeSurface(pathname)) return { css: [], js: [], scopedCSS: [], scopedJS: [] };

  const snapshot = await getCommittedSettings();
  const keys = [CUSTOM_CSS_KEY, CUSTOM_JS_KEY, AIR_CODE_JS_KEY];
  const rows = snapshot ?? await db
    .select({
      key: siteSettings.key,
      value: siteSettings.value,
      owner: siteSettings.owner,
      valueType: siteSettings.valueType,
    })
    .from(siteSettings)
    .where(or(
      inArray(siteSettings.key, keys),
      and(eq(siteSettings.valueType, "air-code"), eq(siteSettings.owner, "custom")),
    ))
    .orderBy(asc(siteSettings.key));

  const committed = new Map(rows
    .filter((row) => keys.includes(row.key) && (row.key === AIR_CODE_JS_KEY || row.owner === "system"))
    .map(({ key, value }) => [key, value]));
  const entries = rows
    .filter(({ valueType, owner }) => valueType === "air-code" && owner === "custom")
    .map((row) => parseAirCode(row.value))
    .flatMap((entry) => entry.ok ? [entry.value] : []);

  const slug = pageSlugOfPathname(pathname);

  /*
    页面作用域要确认页面已发布：一次查出当前路径命中的 slug 里哪些已发布，避免逐条
    查库。未发布页面与不存在的 slug 都不生效。
  */
  const candidateSlugs = slug !== null && entries.some(
    (entry) => entry.scope.kind === "page" && entry.scope.paths.includes(slug),
  ) ? [slug] : [];

  const publishedSlugs = new Set<string>();

  if (candidateSlugs.length > 0) {
    const rows = await db
      .select({ slug: pages.slug })
      .from(pages)
      .where(
        and(
          inArray(pages.slug, candidateSlugs),
          eq(pages.status, "published"),
        ),
      );

    for (const row of rows) publishedSlugs.add(row.slug);
  }

  const jsEnabled = (committed.get(AIR_CODE_JS_KEY) ?? AIR_CODE_JS_DEFAULT) === true;
  const css: string[] = [];
  const js: string[] = [];
  const scopedCSS: string[] = [];
  const scopedJS: string[] = [];

  const customCSS = committed.get(CUSTOM_CSS_KEY);
  if (validCustomSource(customCSS) && !/<\/style/i.test(customCSS)) css.push(customCSS);
  const customJS = committed.get(CUSTOM_JS_KEY);
  if (jsEnabled && validCustomSource(customJS)) js.push(customJS);

  for (const entry of entries) {
    if (!airCodeApplies(entry, pathname)) continue;

    if (
      entry.scope.kind === "page" &&
      (slug === null || !publishedSlugs.has(slug))
    ) {
      continue;
    }

    const scoped = entry.scope.kind === "page";
    if (entry.language === "css") {
      (scoped ? scopedCSS : css).push(entry.code);
      continue;
    }

    if (jsEnabled) (scoped ? scopedJS : js).push(entry.code);
  }

  return { css, js, scopedCSS, scopedJS };
}

function validCustomSource(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= AIR_CODE_MAX_LENGTH;
}

/* 保存时的入口（供动作层调用） */

/**
 * 校验一段待保存的 Air Code 文本。
 *
 * 动作层在 `valueType === "air-code"` 时调用该函数：解析失败返回业务拒绝，成功则把
 * 原始文本存进 `value`（与 `parseValueForType` 对未知类型原样存字符串的行为一致），
 * 动作层不需要理解 Air Code 的形状。
 */
export function validateAirCodeValue(raw: string): ActionResult<string> {
  const parsed = parseAirCode(raw);

  if (!parsed.ok) {
    return {
      ok: false,
      code: "VALIDATION",
      message: parsed.message,
      fieldErrors: { value: [parsed.message] },
    };
  }

  return ok(raw);
}
