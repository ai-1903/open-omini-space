import "server-only";

import inventory from "@/lib/legal/oss-inventory.json";

/**
 * 开放源代码许可清单。
 *
 * 数据由 `scripts/gen-licenses.mjs` 在构建期从 node_modules 生成，随产物一起走：
 * 构建时装了哪些包，页面上就是哪些包。
 *
 * 与另外两份文稿不同，本清单不经激活服务器下发。判据是清单必须与本站当前版本的
 * 依赖严格一致 —— 远端下发做不到，新的依赖进了产物而清单停在旧版就是漏署名。
 * 清单因此本地生成、本地渲染，不随更新之外的东西变。
 *
 * 生成的文件不要手改，下一次构建会覆盖。要改清单就去改生成脚本。
 */

/** 清单里的一条。 */
export type OssEntry = {
  name: string;
  version: string;
  /** 一句话介绍。部分包没有写，此时是空串。 */
  description: string;
  /** 协议名。生成器拿不到时是 `null`，页面按「未标注」显示。 */
  license: string | null;
  /** 项目地址。生成器已经从 repository 或 homepage 还原成可直接打开的地址。 */
  homepage: string;
  /** 协议原文。包里没有该文件时是空串。 */
  text: string;
};

export const OSS_PACKAGES: readonly OssEntry[] = inventory.packages;

/**
 * 公开协议的官方站点。
 *
 * 表里的协议条款公开且稳定，网上有权威的一处可读，按钮直接跳过去 —— 本站再存一份
 * 只是多一份会过期的副本，而读的人要的正是协议原文。
 *
 * 本表是白名单而不是黑名单：没列进来的一律按需要看原文处理，在本地弹窗里给全文。
 * 反过来写的话，某一天依赖里出现一种谁都没见过的协议，该条会安安静静地只显示一个
 * 名字，而没有人会注意到该读的原文没读到。多弹一次窗的代价远小于漏读一份协议。
 *
 * 改本表时核一遍地址还通不通 —— 都是外站，本站测不到失效。
 */
const LICENSE_URLS: Record<string, string> = {
  MIT: "https://opensource.org/license/mit",
  "MIT-0": "https://opensource.org/license/mit-0",
  ISC: "https://opensource.org/license/isc",
  "Apache-2.0": "https://www.apache.org/licenses/LICENSE-2.0",
  "BSD-2-Clause": "https://opensource.org/license/bsd-2-clause",
  "BSD-3-Clause": "https://opensource.org/license/bsd-3-clause",
  "0BSD": "https://opensource.org/license/0bsd",
  Unlicense: "https://unlicense.org/",
  "CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
  "BlueOak-1.0.0": "https://blueoakcouncil.org/license/1.0.0",
};

/** 协议对应的官方站点。没有就是「不在公开协议表里」。 */
export function ossLicenseUrl(license: string | null): string | null {
  if (license === null) return null;

  return LICENSE_URLS[license] ?? null;
}

/**
 * 按协议名归类，给页面顶部一行概览用。
 *
 * 排序按条目数从多到少 —— 读的人多半想知道「大头是什么协议」，而不是按字母表从
 * Apache 开始念一遍。
 */
export function ossLicenseSummary(): Array<{ license: string; count: number }> {
  const counts = new Map<string, number>();

  for (const item of OSS_PACKAGES) {
    const key = item.license ?? "";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.entries()]
    .map(([license, count]) => ({ license, count }))
    .sort((a, b) => b.count - a.count || a.license.localeCompare(b.license));
}

/** 没有协议名的条目。页面要单独提出来提醒一次。 */
export function ossUnlicensed(): readonly OssEntry[] {
  return OSS_PACKAGES.filter((item) => item.license === null);
}
