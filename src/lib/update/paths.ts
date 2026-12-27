/**
 * 版本卷在哪儿。
 *
 * ── 为什么单独一份 ────────────────────────────────────────────────────────
 *
 * `proxy.ts` 要读这个目录里的一个文件（更新期间那个「全站 502」的旗），
 * 而 `release.ts` 也用它。前者不能 import 后者 —— 那个模块顶着 `server-only`，
 * 还连着下载、解包、子进程那一整套，中间件里一个都不需要。
 *
 * 留了环境变量覆盖，是为了让探针能在临时目录上跑一遍 —— 更新这件事**没法在生产上
 * 试错**，它要么装好要么把站点弄停。见 `scripts/probe-release-apply.ts`。
 */
export const RELEASES_DIR = process.env.RELEASES_DIR ?? "/app-releases";
