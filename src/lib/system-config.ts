import type { ValueTypeId } from "@/lib/settings/content";
import {
  APP_BUILD_ID,
  APP_VERSION,
  BUILD_TIME,
  DEPENDENCIES_YAML,
  DEV_DEPENDENCIES_YAML,
  NEXT_VERSION,
  REACT_VERSION,
} from "@/lib/version";

/**
 * 构建期注入了什么 —— 作为一组只读的配置项呈现。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么把这些值放到「自定义配置项」那一页
 * ══════════════════════════════════════════════════════════════════════════
 * 它们本来就是**站点配置的一部分**：`next.config.ts` 里的 `env` 块、根 `package.json`
 * 里的依赖版本。站主想知道「这个站是拿哪个 Next 版本、哪一套依赖构建出来的」时，答案
 * 在这些文件里，而这一页正是「看配置项的地方」—— 再开一个新页面，等于让同一类信息有
 * 两个住处。
 *
 * ── 只读，而且是真只读 ──────────────────────────────────────────────────
 * 这些值在**构建期**就被内联进了产物，运行时的进程手里只有副本，写回任何地方都不会
 * 影响正在跑的这个站。所以它们在后台不可修改也不可删除 —— 与 `.env` 那一组同一条
 * 理由（见 `lib/env-file.ts`），只是出处换成了构建配置。
 *
 * 这与「系统写入的值」是两回事：那一种在数据库里真有一行，由程序写；这一种连行都没有，
 * 是每次渲染现合成的。所以它们用同一个 `system` 注册域呈现，但**不进数据库** ——
 * 造一行只为了显示一个常量，只会让「库里有什么」这件事变得不诚实。
 *
 * 本模块刻意不 import `server-only`：它不碰文件系统也不碰进程环境之外的东西，读的都是
 * 已经内联好的常量（与 `lib/version.ts` 同理）。界面是服务端组件，值由页面读好递下去。
 */

export type SystemConfigEntry = {
  /** 合成的配置项键名，形如 `system.next.config.nextVersion`。 */
  key: string;
  value: string;
  valueType: ValueTypeId;
  /** 出处。面板据此决定这属于哪一组只读项、以及详情里怎么解释「为什么改不了」。 */
  source: "next-config";
};

/** 注册域与名称前缀。与 `ENV_SETTING_PREFIX` 并列，见 `lib/settings/content.ts`。 */
const PREFIX = "system.next.config.";

/**
 * 清单读不到时的占位值。
 *
 * 写成一行 **YAML 注释**而不是空串，有两个理由：它在语法上是一份合法的 YAML，那个
 * 代码框不会显示成「一片空白」；而注释恰好就是「这里没有内容，原因写在下面」的表达
 * 方式 —— 那个原因是给人看的，它出现在界面上的位置正好。
 *
 * 空串的问题在于它和「依赖清单真的是空的」长得一模一样，而这两件事的处置完全不同。
 */
const MANIFEST_MISSING = "# 构建时未能读到应用清单。";

/**
 * 一组只读项，顺序固定。
 *
 * 顺序是写死的而不是排出来的：这六项里，前四个是版本信息、后两个是清单，而按字母排会
 * 把 `buildTime` 排到 `appVersion` 前面 —— 那个顺序回答不了「先看什么」。
 */
export function readSystemConfigEntries(): SystemConfigEntry[] {
  const yaml = (value: string): string =>
    value === "" ? MANIFEST_MISSING : value;

  // 出处属于**整组**而不是某一项，所以在最后统一补上 —— 逐项写六遍，改起来就是六处。
  return (
    [
      { key: "appVersion", value: APP_VERSION, valueType: "text" },

      /*
        ⚠️ **只有正式构建才列这一项。**

        开发服务器上它是空串 —— 那时**整条不显示**，而不是显示一个空值。
        一个写着「内部版本 ID：（空）」的面板，会让人以为这个站没有构建号；
        而事实是「这一次根本不是一次构建」。两件事，界面上也该是两件事。
      */
      ...(APP_BUILD_ID === ""
        ? []
        : [
            {
              key: "internalBuildId",
              value: APP_BUILD_ID,
              valueType: "text" as const,
            },
          ]),
      { key: "nextVersion", value: NEXT_VERSION, valueType: "text" },
      { key: "reactVersion", value: REACT_VERSION, valueType: "text" },
      { key: "buildTime", value: BUILD_TIME, valueType: "text" },
      {
        key: "dependencies",
        value: yaml(DEPENDENCIES_YAML),
        valueType: "yaml",
      },
      {
        key: "devDependencies",
        value: yaml(DEV_DEPENDENCIES_YAML),
        valueType: "yaml",
      },
    ] as const
  ).map((entry) => ({
    ...entry,
    key: `${PREFIX}${entry.key}`,
    source: "next-config" as const,
  }));
}
