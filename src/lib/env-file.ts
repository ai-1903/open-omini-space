import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "dotenv";

import type { ValueTypeId } from "@/lib/settings/content";

/**
 * 本地 `.env` 文件里的键值，作为只读的配置项呈现。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么读文件而不是读 `process.env`
 * ══════════════════════════════════════════════════════════════════════════
 * `process.env` 里混着两样东西：`.env` 里写的那些，以及运行环境自己带进来的几百个
 *（PATH、HOME、LANG……）。这个页面要展示的是**站主写在文件里的那几项** —— 那才是他
 * 能改、也需要知道的东西。过滤器需要一个「哪些键来自 .env」的名单，而那个名单只能从
 * 文件本身得到。既然文件总得读一次，直接解析它比「读文件拿名单、再回 process.env 取值」
 * 少一次间接。
 *
 * 这些项在数据库里没有对应的行，读的是**进程启动时**的环境快照。改 `.env` 之后要重启
 * 才会反映出来，这也是它们全部只读的原因：在界面上改一个只活在内存里的值，重启就没了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 值**不过服务器边界** —— 这里只报状态
 * ══════════════════════════════════════════════════════════════════════════
 * 这个文件从前把 `.env` 的**值本身**递给页面，于是 `DATABASE_URL`（带口令的连接串）
 * 与 `SYSTEM_KEY`（全站根密钥）会进后台的 HTML —— 因此也进浏览器缓存与历史记录。
 * 它自己的注释当时就写着「真要不落进浏览器，只能改成只显示键名、值一律遮掉 ——
 * 那是另一个产品决定」。站主 2026-09-12 做了那个决定。
 *
 * 所以 `EnvEntry` 现在**没有 `value` 字段**。要点在于是「它根本不在那份数据里」，
 * 而不是「界面不渲染它」：前者由类型系统守着 —— 想在界面上泄漏一个不存在的字段是
 * 做不到的；后者靠每一个渲染点自觉，而渲染点会变多。
 *
 * ── 三态 ────────────────────────────────────────────────────────────────
 *   · `missing`    —— 键在文件里，但值是空的（`SYSTEM_KEY=` 这种半配状态）
 *   · `invalid`    —— 有值，但过不了**这一项自己定的检查**（见 `VALIDATORS`）
 *   · `configured` —— 有值，且没发现问题
 *
 * ⚠️ **`invalid` 只有下面表里那几项判得出来。** 表外的键没有可依据的形状，于是它们
 * 只会在另两态之间。给一个没有判据的键编一条检查，会把「未正确配置」变成噪声 ——
 * 而一个会误报的状态很快就会被学会忽略，那时它连真报的那几次也一起失效了。
 *
 * ⚠️ 另外，**「文件里根本没有这个键」不产生行**：这里遍历的是文件里有的键。一份从来
 * 没写过 `SYSTEM_KEY` 的 `.env`，在这一页上看起来与「有但空着」完全不同 —— 而后者
 * 才是需要注意的那个（`.env.example` 那段专门解释过 `SYSTEM_KEY=` 为什么危险）。
 * 要做「缺了哪些应有的变量」这种检查，得先有一份「应有的清单」，而项目里今天没有。
 */

/** 这一档的三个状态。⚠️ 界面上那个组件**另写一遍**同一组字面量，见那边的说明。 */
export type EnvEntryStatus = "configured" | "invalid" | "missing";

export type EnvEntry = {
  /** 合成的配置项键名，形如 `system.env.DATABASE_URL`。 */
  key: string;
  /** 原始环境变量名。 */
  name: string;
  valueType: ValueTypeId;
  /**
   * 出处。面板据此决定这一项属于哪一组只读项、以及详情里怎么解释「为什么改不了」。
   *
   * 写成一个字面量而不是从别处 import 的联合类型：这个模块顶 `server-only`，而那个
   * 类型住在客户端组件里。类型 import 虽然会被擦掉，但为它牵一条跨边界的引用，换来
   * 的只是「两边对不上时在编译期报错」—— 而这条引用本身正是最该避免的那种。
   * 形状对不上时，`readEnvEntries()` 的返回值在页面那一层赋不过去，照样会报错。
   */
  source: "env";
  /** 只报状态。**值不在这里，也不该在这里** —— 见文件头。 */
  status: EnvEntryStatus;
};

/** `.env` 在项目根下。开发与 standalone 两种跑法的工作目录都是根。 */
const ENV_PATH = join(process.cwd(), ".env");

/**
 * 按内容猜一个值类型。
 *
 * 环境变量**永远是字符串** —— `.env` 里没有类型这个概念，`APP_PORT=5500` 存进去也是
 * 三个数字字符。这里推断的只是「它看起来像什么」，用来决定列表里标注哪一档。
 *
 * ⚠️ 它**只影响显示**，不参与下面那个「配得对不对」的判断 —— 那是另一回事：
 * `APP_PORT=70000` 会被这里认成 `number`，而它并不是一个端口。
 */
function inferType(value: string): ValueTypeId {
  const trimmed = value.trim();
  if (trimmed === "true" || trimmed === "false") return "boolean";
  if (trimmed !== "" && Number.isFinite(Number(trimmed))) return "number";
  return "text";
}

/* -------------------------------------------------------------------------- */
/* 配得对不对                                                                  */
/* -------------------------------------------------------------------------- */

/** 端口：1–65535 的整数。`0` 与 `70000` 都能被 `Number()` 接受，但它们不是端口。 */
function isPort(value: string): boolean {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/** Postgres 连接串：能被 `URL` 解析，且协议属于 postgres 那一族。 */
function isPostgresUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "postgresql:" || url.protocol === "postgres:";
  } catch {
    return false;
  }
}

/**
 * 哪些键判得出来，以及怎么判。
 *
 * ⚠️ **表外的一律不判。** 往里加一条之前先问：这个形状是**项目里已经定义过的**，
 * 还是我此刻想出来的？后者不该进来 —— 一条自创的检查会把一个正常的值报成
 * 「未正确配置」，而那种误报比不报更坏。
 *
 * 今天只放得进两类：端口（范围是协议定死的）与连接串（协议是 Postgres 定死的）。
 * `SYSTEM_KEY` 看着该有一条，其实没有：它自己的解析器（`lib/identity/system-key.ts`
 * 的 `readSystemKey()`）**刻意宽松** —— 那里写着「站长手动填一串随机字符串是合理用法」。
 * 照它的判据，非空即通过，所以那一项的值只会在 `missing` 与 `configured` 之间。
 */
const VALIDATORS: Record<string, (value: string) => boolean> = {
  APP_PORT: isPort,
  PROD_APP_PORT: isPort,
  DB_PORT: isPort,
  PROD_DB_PORT: isPort,
  DATABASE_URL: isPostgresUrl,
};

/**
 * 一个键 + 它的值 → 三态之一。`value` 只在这一层存在，出去的是状态。
 *
 * 导出是为了**能被探针直接测**（`scripts/probe-env-masked.ts`）。它读的是真实的
 * `.env`，而那一份里没有「值为空」与「值不合法」这两种样本 —— 靠改环境去凑出它们
 * 会让探针依赖运行环境。这个函数是纯的，给它两个字符串就能把三态问全。
 *
 * 导出它不会削弱什么：它收一个值、吐一个状态，没有返回值的路径。
 */
export function envEntryStatus(name: string, value: string): EnvEntryStatus {
  const trimmed = value.trim();

  // 空值先判：它是 `SYSTEM_KEY=` 那种「写了键、没写值」的半配状态，
  // 与「配错」是两件事 —— 前者要人去生成一个，后者要人去改一个。
  if (trimmed === "") return "missing";

  const validator = VALIDATORS[name];
  if (validator && !validator(trimmed)) return "invalid";

  return "configured";
}

/**
 * 读出 `.env` 的全部条目。
 *
 * 文件不存在、或读不动时返回空数组而不是抛错：一个没有 `.env` 的部署（值全部来自真实
 * 环境变量）是合法状态，不该让设置页打不开 —— 那时这一组配置项就是空的。
 */
export function readEnvEntries(): EnvEntry[] {
  let raw: string;

  try {
    raw = readFileSync(ENV_PATH, "utf8");
  } catch {
    return [];
  }

  const parsed = parse(raw);

  return Object.entries(parsed)
    .map(([name, value]) => ({
      key: `system.env.${name}`,
      name,
      valueType: inferType(value),
      source: "env" as const,
      status: envEntryStatus(name, value),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
