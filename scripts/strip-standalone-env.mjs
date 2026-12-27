#!/usr/bin/env node
/**
 * ---------------------------------------------------------------------------
 * 把 Next 拷进 standalone 产物的 `.env` 文件删掉。
 * ---------------------------------------------------------------------------
 *
 * 为什么需要这一步
 * ----------------
 *
 * `next build`（`output: "standalone"`）会把**项目根那些 `.env` 文件**复制一份到
 * `.next/standalone/` 里，与 `server.js` 并排。实测：`.env` 与 `.env.production`
 * 会被拷，`.env.local` 与 `.env.example*` 不会 —— 也就是「生产模式下会加载的那几个」。
 *
 * 这是 Next 有意做的（让产物自带一份配置），但它与这个项目的部署方式冲突：
 *
 *   · 容器里配置是**环境变量**给的（见 `docker-compose*.yml` 的 `environment:`），
 *     不是 `.env` 文件；
 *   · 于是那份 `.env` 从来不会被读 —— 它只是**躺在产物里**。
 *
 * 而它躺的地方正是**发布包的根目录**。那意味着包一发出去，`.env` 里的
 * `POSTGRES_PASSWORD` 与 `SYSTEM_KEY`（全站主密钥）就跟着到了每一台装了更新的
 * 机器上。主密钥泄漏没法收回，只能轮换。
 *
 * ⚠️ 2026-09-17 由打包脚本的自检抓出来（`scripts/build-release.mjs` 会拒收带
 * `.env` 的包）。在那之前没人发现，因为 Docker 那条路上有 `.dockerignore` 挡着 ——
 * **只有本机构建会中招，而本机构建正是打发布包时走的那条路。**
 *
 * 为什么不写在 `outputFileTracingExcludes` 里
 * -------------------------------------------
 *
 * 试过了，没用：这几份文件**不是被「追踪」进去的**，是 Next 自己拷的，所以那个
 * 排除项管不到它们。（同一个配置项对 `storage/` 是有效的 —— 那一份确实是被追踪
 * 进去的。两件事长得像，成因不同。）
 *
 * 所以这一步只能事后删。挂在 `postbuild` 上，`pnpm build` 之后自动跑。
 */

import { readdir, rm } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const STANDALONE = path.join(ROOT, ".next", "standalone");

/**
 * 删这些：根目录下任何 `.env` 开头的东西，**但留着 `.env.example`**。
 *
 * 模板进版本控制、也进产物无所谓（它本来就给人看）；真配置不行。
 */
function isSecret(name) {
  return name.startsWith(".env") && name !== ".env.example";
}

let removed = [];

try {
  for (const entry of await readdir(STANDALONE, { withFileTypes: true })) {
    if (entry.isFile() && isSecret(entry.name)) {
      await rm(path.join(STANDALONE, entry.name));
      removed.push(entry.name);
    }
  }
} catch (error) {
  /*
    产物不在（还没构建过）就什么都不做，**不要报错** ——

    这一步是打扫，不是构建的一部分。它报错会让 `pnpm build` 在一个与它无关的
    情况下失败，而那种失败最难查：构建明明成功了，退出码却是 1。
  */
  if (error?.code !== "ENOENT") throw error;
}

if (removed.length > 0) {
  console.log(`  standalone 里的配置文件已清掉：${removed.join(", ")}`);
}
