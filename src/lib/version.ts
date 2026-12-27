/**
 * 版本与构建信息。
 *
 * 这些值由 `next.config.ts` 的 `env` 在**构建期**注入并内联成字面量，所以这里的
 * `process.env.X` 读到的是一个常量，不是运行时查询。这不是习惯问题：生产镜像是
 * `output: "standalone"` 的产物，里面只有一个被裁剪过的 `node_modules`，运行时进程
 * 未必还能读到 `next/package.json` / `react/package.json`。
 *
 * `?? "unknown"` 那层兜底是给不走 Next 构建的场合准备的 —— 比如一个直接 `tsx` 跑的
 * 脚本 import 了这个模块，那时 `env` 注入根本没发生过。显示「未知」好过显示
 * `undefined`。
 *
 * 本模块刻意不 import `server-only`：两个只读面板是服务端组件，但把这些常量当普通
 * 字符串用在客户端也完全安全 —— 它们本来就是公开的构建元数据。
 */

export const APP_VERSION = process.env.APP_VERSION ?? "unknown";

/**
 * **内部版本 ID** —— 站主说了算，只在正式构建时更新，从 10 起。
 *
 * ⚠️ 它与 `APP_VERSION` 是**两件事**：
 *
 *   `APP_VERSION`   产品版本号（`0.10.1`），给人看的、按功能走的。
 *   内部版本 ID      运维编号（`10`、`11`…），**只增不减**、只认「第几次正式构建」。
 *
 * 于是「站点跑的是哪一次构建」永远回答得出来 —— 而产品版本号做不到这件事：
 * 同一个 `0.10.1` 可能被重新构建过好几次（改了配置、换了依赖、重跑了一次 CI）。
 *
 * ⚠️ **开发服务器是空串**（`next.config.ts` 里按 `NODE_ENV` 判的）。
 * 调用方据此决定显不显示这一项 —— 不要给它一个默认值，那会让「没有构建号」
 * 看起来像「构建号是某个数」。
 */
export const APP_BUILD_ID = process.env.APP_BUILD_ID ?? "";
export const NEXT_VERSION = process.env.NEXT_VERSION ?? "unknown";
export const REACT_VERSION = process.env.REACT_VERSION ?? "unknown";

/** ISO 8601 字符串；读不到时是空串，由调用方决定怎么显示。 */
export const BUILD_TIME = process.env.BUILD_TIME ?? "";

/**
 * 依赖清单，已经是 YAML 文本。
 *
 * 序列化发生在 `next.config.ts` 里 —— 那里本来就要读根 `package.json`，而生产镜像是
 * 被裁剪过的产物，运行时的进程未必还能读到那份清单。空串表示构建期没能读到它。
 */
export const DEPENDENCIES_YAML = process.env.DEPENDENCIES_YAML ?? "";
export const DEV_DEPENDENCIES_YAML = process.env.DEV_DEPENDENCIES_YAML ?? "";

/**
 * 把构建时间读成一个 Date。
 *
 * 返回 `null` 而不是 `Invalid Date`：后者是一个「看起来像日期、一旦格式化就抛错或
 * 打印 NaT」的值，传进界面只会把麻烦推给每个调用方。
 */
export function buildDate(): Date | null {
  if (BUILD_TIME === "") return null;
  const parsed = new Date(BUILD_TIME);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
