/**
 * Air Code 的站点级开关与取值上限（纯数据）。
 *
 * 与 `settings/content.ts` 的 `air-code` 值类型配套：值类型本身只说明「如何解析」，
 * 而「JavaScript 要不要执行」是一个站点级决定，默认关闭。单独一个模块是为了让三处
 * 共用同一份键名与上限：设置注册表、领域服务、以及将来可能在后台出现的说明文案。
 *
 * 该模块零依赖，可以被注册表（会被种子脚本加载）与纯 Node 脚本引用。
 */

/**
 * 站点级开关：允许 Air Code 中的 JavaScript 在前台执行。
 *
 * 默认关闭。CSS 随时生效；JavaScript 会以站主身份修改前台页面，所以默认不执行。
 */
export const AIR_CODE_JS_KEY = "appearance.airCodeScript";

/** 开关默认值。 */
export const AIR_CODE_JS_DEFAULT = false;

/** 单条代码的长度上限（字符）。 */
export const AIR_CODE_MAX_LENGTH = 100_000;

/** 一条 Air Code 最多可以列出的页面 slug 数量。 */
export const AIR_CODE_MAX_PAGES = 20;

/** 一个页面 slug 的形态。与页面服务生成的 slug 一致。 */
export const AIR_CODE_PAGE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,119}$/;

/** 有哪些页面可以投递 Air Code（其余路径一律不投递）。 */
export const AIR_CODE_FORBIDDEN_PREFIXES = [
  "/dashboard",
  "/api",
  "/_next",
  "/oobe",
  "/setup",
  "/account",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
] as const;

export const CUSTOM_CSS_KEY = "appearance.customCSS";
export const CUSTOM_JS_KEY = "appearance.customJS";

export function isCustomCodeSetting(key: string): boolean {
  return key === CUSTOM_CSS_KEY || key === CUSTOM_JS_KEY || key === AIR_CODE_JS_KEY;
}

export function isAirCodeSurface(pathname: string): boolean {
  return pathname.startsWith("/") && !AIR_CODE_FORBIDDEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function escapeAirCodeStyle(code: string): string {
  return code.replace(/<\/style/gi, "<\\/style");
}
