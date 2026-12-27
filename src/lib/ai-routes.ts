/**
 * `ai-routes.ts` 的桩，供不携带 AI 模块的构建使用。
 *
 * 两条登记都为空。别名把 `ai-routes.ts` 的 import 指到本文件，因此路由表、`sitemap`
 * 与 `proxy` 都不含 AI 地址，产物里也无对应字符串。
 *
 * 类型与原名文件不同（空对象对应四条登记）。有意如此：桩只服务于已关闭产物，而
 * TypeScript 解析 import 时始终看到 `ai-routes.ts`，编译期判据不受影响。
 */

export const AI_ROUTE_ENTRIES = {};

export const AI_API_ROUTE_PATHS: readonly string[] = [];
