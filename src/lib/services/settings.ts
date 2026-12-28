import "server-only";

import { and, asc, eq, inArray, like, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { siteSettings, type SiteSetting } from "@/lib/db/schema";
import {
  canReadByExposure,
  type RegisteredDomain,
} from "@/lib/settings/domains";
import {
  fail,
  ok,
  isPgError,
  violatedConstraint,
  type ActionResult,
} from "@/lib/errors";
import {
  SECRET_CONTROLS,
  getDescriptor,
  type Json,
  type SettingDescriptor,
} from "@/lib/settings/registry";
import { openValue as openSealed, sealValue } from "@/lib/keyring";
import { looksLegacySealed, looksSealedData, readKeyId } from "@/lib/keyring/seal";
import {
  settingInputSchema,
  type SettingInput,
} from "@/lib/validation/settings";
import { getCommittedSettings } from "@/lib/services/dev-mode";
import { valueSchemaFor } from "@/lib/settings/schema";
import { getOrSet, invalidateTag } from "@/lib/cache/store";
import { SETTINGS_TAG } from "@/lib/cache/tags";

/**
 * Data access for site settings.
 *
 * All SQL lives here — components and actions call these functions rather than
 * touching the database directly, so the public/private boundary is enforced in
 * exactly one place.
 */

/**
 * Strips a row down to what is safe to hand to the client.
 *
 * Applied to everything that leaves an untrusted boundary, so non-`public` rows
 * cannot leak through a page's server→client serialisation even if a caller
 * forgets to filter.
 *
 * `exposure` is deliberately absent from the type: every row returned here has
 * already been filtered to `public`, so carrying the field would only invite a
 * caller to re-check it and get the logic subtly wrong.
 */
export type PublicSetting = Pick<
  SiteSetting,
  "key" | "value" | "category" | "description"
>;

function toPublic(row: SiteSetting): PublicSetting {
  return {
    key: row.key,
    value: row.value,
    category: row.category,
    description: row.description,
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Every setting, including private ones. Dashboard use only.
 *
 * ── 这一条读的永远是**工作副本** ────────────────────────────────────────
 * 开发模式期间后台该看到自己刚改的东西，所以这里**不**接快照。前台那条路径才接
 * （见 `listPublicSettings` 与 `getSettingValue`）。两边合起来正是开发模式的定义：
 * 管理员看工作副本，其余人看已发布的版本。
 */
export async function listSettings(): Promise<SiteSetting[]> {
  return getOrSet(
    "settings:list",
    { ttlSeconds: SETTINGS_TTL_SECONDS, tags: [SETTINGS_TAG] },
    () =>
      db
        .select()
        .from(siteSettings)
        .orderBy(asc(siteSettings.category), asc(siteSettings.key)),
  );
}

/**
 * 读取全部以 `prefix` 开头的设置行，按键名排序。
 *
 * 用途：有些内部数据是「一批同前缀的键」而不是一条设置，例如 App 注册表
 * `system.appRegistry.<appId>`。此类数据不是一个注册表描述项，读取时要一次拿全，
 * 否则每个 App 一次查询，而调用方还不知道一共有哪些 App。
 *
 * 前缀必须在入口校验：该值直接拼进 `LIKE`。出现 `%`、`_` 或反斜杠时，查询会匹配到
 * 意图之外的键，而结果看起来只是「多读了几行」。此处要求前缀只含键名字符并以点
 * 结尾，不合法当场抛编程错误 —— 前缀不是用户输入，不应降级成一次空结果。
 *
 * 缓存与 `listSettings` 同一档：写路径失效 `SETTINGS_TAG` 时一起失效。
 */
export async function getSettingsByPrefix(prefix: string): Promise<SiteSetting[]> {
  if (!/^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)*\.$/.test(prefix)) {
    throw new Error(`设置键前缀不合法：${prefix}`);
  }

  return getOrSet(
    `settings:prefix:${prefix}`,
    { ttlSeconds: SETTINGS_TTL_SECONDS, tags: [SETTINGS_TAG] },
    () =>
      db
        .select()
        .from(siteSettings)
        .where(like(siteSettings.key, `${prefix}%`))
        .orderBy(asc(siteSettings.key)),
  );
}

/**
 * 已发布版本的快照；不在开发模式时是 `null`。
 *
 * 包一层而不是让每个读函数直接 import 那个服务模块：下面这几个读取函数**全都**要用
 * 它，而「什么算已发布」这个问题只该有一个答案。`null` 表示「没有快照，照常读库」——
 * 而不是「空」，所以调用方必须显式处理它，不能糊里糊涂地把空数组当成结果。
 */
async function committedSnapshot(): Promise<SiteSetting[] | null> {
  return getCommittedSettings();
}

/**
 * Public settings only, grouped by category.
 *
 * The `exposure` filter is applied in SQL rather than in JavaScript, so
 * non-public rows are never even read into the server process for a public
 * page.
 *
 * 开发模式期间读**快照** —— 这条路径是前台的入口，而开发模式的定义就是「前台看不到
 * 未应用的改动」。见 `dev-mode.ts`。
 */
export async function listPublicSettings(): Promise<PublicSetting[]> {
  const snapshot = await committedSnapshot();

  if (snapshot) {
    return snapshot
      .filter((row) => row.exposure === "public")
      .sort((a, b) =>
        a.category === b.category
          ? a.key.localeCompare(b.key)
          : a.category.localeCompare(b.category),
      )
      .map(toPublic);
  }

  const rows = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.exposure, "public"))
    .orderBy(asc(siteSettings.category), asc(siteSettings.key));

  return rows.map(toPublic);
}

/**
 * Reads many public settings as a key → value map, for use on public pages.
 *
 *   const settings = await getPublicSettings(["site.title", "posts.perPage"]);
 *   settings["site.title"]; // unknown
 */
export async function getPublicSettings(
  keys: readonly string[],
): Promise<Record<string, unknown>> {
  if (keys.length === 0) return {};

  const snapshot = await committedSnapshot();

  if (snapshot) {
    const wanted = new Set(keys);

    // 快照这条路也要过一遍 `exposure` 检查。快照里存着**全部**设置，包括非公开的
    // —— 少了这一句，开发模式一开，前台就能读到私有项了。
    return Object.fromEntries(
      snapshot
        .filter((row) => wanted.has(row.key) && row.exposure === "public")
        .map((row) => [row.key, row.value]),
    );
  }

  const rows = await db
    .select({
      key: siteSettings.key,
      value: siteSettings.value,
    })
    .from(siteSettings)
    // Both conditions in one `and` — a second `.where()` would *replace* the
    // first rather than add to it, which would silently drop the key filter.
    .where(
      and(
        inArray(siteSettings.key, [...keys]),
        // Belt and braces: even if a caller passes a non-public key by
        // mistake, it will not come back.
        eq(siteSettings.exposure, "public"),
      ),
    );

  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

/*
  配置读取的 TTL。

  刻意取小：一致性靠写路径的失效，TTL 只是漏网时的兜底。取大值会把「某条失效路径
  漏了」放大成几十分钟的前后台不一致，而此类症状看起来像缓存损坏，排查方向会被带偏。
*/
const SETTINGS_TTL_SECONDS = 30;

type SettingsTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A single setting by key, private or public. Dashboard use only. */
export async function getSetting(key: string, tx?: SettingsTransaction): Promise<SiteSetting | null> {
  if (tx) {
    const [row] = await tx.select().from(siteSettings).where(eq(siteSettings.key, key)).limit(1);
    return row ?? null;
  }
  return getOrSet(
    `setting:${key}`,
    { ttlSeconds: SETTINGS_TTL_SECONDS, tags: [SETTINGS_TAG] },
    async () => {
      const [row] = await db
        .select()
        .from(siteSettings)
        .where(eq(siteSettings.key, key))
        .limit(1);

      return row ?? null;
    },
  );
}

/**
 * Typed read of a single setting with a fallback.
 *
 * Settings are stored as JSONB, so the cast is unavoidable — but `fallback`
 * keeps callers honest: if the key is missing or the shape is wrong, the
 * caller's default wins rather than `undefined` propagating into the UI.
 */
export async function getSettingValue<T>(
  key: string,
  fallback: T,
  parse?: (value: unknown) => T | undefined,
  tx?: SettingsTransaction,
): Promise<T> {
  const locked = lockedDescriptor(key);
  if (locked) return locked.default as T;

  const row = await getSetting(key, tx);
  if (!row) return fallback;

  return resolveValue(await openValue(row.value), fallback, parse, getDescriptor(key));
}

/**
 * 与 `getSettingValue` 同一件事，但读的是**已发布版本**：开发模式开着时读快照，
 * 否则与前者完全等价。
 *
 * ── 为什么要有两个名字 ──────────────────────────────────────────────────
 * 这个区别不能靠一个默认参数藏起来。开发模式开着的时候，同一条设置有两个正确的答案
 * ——「管理员现在看到的」和「访客现在看到的」—— 而选错哪一个都不会报错，只会让某一边
 * 看到不该看到的东西。所以调用方必须写出自己问的是哪一个；两个函数名就是这个声明。
 *
 * 用法上有一条简单的分界：**前台与对外的判定**用这个，**后台与写入路径**用
 * `getSettingValue`。后者读工作副本，因为「保存前先把旧值读出来」这类操作要的正是
 * 站主此刻看到的那一份。
 */
export async function getCommittedSettingValue<T>(
  key: string,
  fallback: T,
  parse?: (value: unknown) => T | undefined,
  tx?: SettingsTransaction,
): Promise<T> {
  const locked = lockedDescriptor(key);
  if (locked) return locked.default as T;

  const snapshot = await getCommittedSettings(tx);

  if (!snapshot) return getSettingValue(key, fallback, parse, tx);

  const row = snapshot.find((candidate) => candidate.key === key);
  if (!row) return fallback;

  return resolveValue(await openValue(row.value), fallback, parse, getDescriptor(key));
}

/**
 * 按**注册域**读一条设置：请求方必须与该设置的暴露域相符，否则拿到兜底值。
 *
 * ── 它和 `getSettingValue` 的区别，以及为什么需要第二个名字 ────────────────
 * `getSettingValue(key, fallback)` 对任何键都一视同仁 —— 谁调都读得到。
 * 这一条多了 `requester` 这个参数，值只在暴露域允许时才会被返回。
 * 需要第二个名字的理由与 `getCommittedSettingValue` 那份注释逐字相同：
 * 「读得到」与「读不到、拿默认」是两种不同的结果，**选错哪一个都不会报错**，
 * 所以调用方必须写出自己问的是哪一种。
 *
 * ── 读**已发布版本**（与 `getCommittedSettingValue` 同一条口径）─────────────
 * 这个函数服务的是**运行时判定**（谁能登录、要不要锁账号），不是后台预览。
 * 开发模式开着时，同一个键有两个正确答案 ——「管理员此刻看到的」和「访客此刻
 * 生效的」—— 而运行时必须用后者，否则一次还没「应用」的改动会立刻影响线上的人。
 * 后台要看自己刚填的那份，直接用 `getSetting`。
 *
 * ── ⚠️ 不被允许时**返回兜底值，不抛错** ────────────────────────────────────
 * 这是个刻意的选择，代价和收益都写在这里：
 *
 *   • 抛错的话，一个**配错了的暴露域**会让依赖它的整条路径挂掉。就本函数现在
 *     的用途而言，那意味着「站长把那个自定义项的暴露域填错了 → 全站登录报错」。
 *     一个配置问题不该有这种后果。
 *   • 返回兜底值的代价是**不报错**：值读不到，运行时安静地用了默认。
 *
 * 取兜底那一侧，还有两个理由：站主对这一幕的要求本来就是「配置合法就按它来」
 * ——「不合法就用默认」是同一句话的另一半；而且**写入侧**已经会拦（见
 * `lib/settings/custom-keys.ts`，已知的自定义键在保存时就校验注册域、暴露域
 * 与取值范围），所以走到这里的「不合法」基本只剩历史数据与手工改库。
 *
 * ⚠️ 正因如此，**新增用法时要想清楚**：如果哪个值「读不到」比「用默认」危险得多
 * （比如一个安全开关），别用这个函数 —— 那条路径需要的是抛错，而不是安静地降级。
 */
export async function getDomainSettingValue<T>(
  requester: RegisteredDomain,
  key: string,
  fallback: T,
  parse?: (value: unknown) => T | undefined,
): Promise<T> {
  const locked = lockedDescriptor(key);
  if (locked) return locked.default as T;

  const snapshot = await committedSnapshot();

  const row = snapshot
    ? snapshot.find((candidate) => candidate.key === key)
    : await getSetting(key);

  if (!row) return fallback;

  if (!canReadByExposure(row.exposure, row.domain, requester)) {
    return fallback;
  }

  return resolveValue(await openValue(row.value), fallback, parse, getDescriptor(key));
}

/*
  ⚠️ 这里原来有一个 `readSettingText()`，已删除（2026-09-11）。

  它是给一个**读路径的类型不稳**打的补丁：字符串类型的设置读回来可能不是字符串
  （`123123123` → 数字、`true` → 布尔），于是每一处「按字符串读一个设置」都得先过
  一道转换，否则 `resolveValue` 那句「值的类型 === 兜底值的类型」会静默回退到默认值。

  真正的修法已经落地 —— 见 `lib/db/client.ts` 里那条把 jsonb 的 parser 换成恒等的
  规则：让驱动层别解析，drizzle 那次成为唯一的一次。于是这里不再需要任何特殊处理，
  `typeof value === "string"` 是一个**诚实的类型判断**，而不是一个会被绕过的陷阱。

  所以它**不该留下**：留着它就等于在说「读设置要小心，这里曾经坏过」，而那句话
  现在不成立了。回归断言在 `scripts/probe-settings-value-types.ts`（42 条）。
*/

/**
 * 一批键的**原始**值，一次读完。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它，而不是循环调用上面那个
 * ══════════════════════════════════════════════════════════════════════════
 * `getCommittedSettingValue` 每次都会重新取一遍快照（`getCommittedSettings` 没有
 * 缓存），所以读 14 个键就是 14 次查询。而这个函数的第一个使用者是**安全策略**，
 * 它在每一次受保护的提交上都要把那一组键读一遍。一条 `IN (...)` 把它压成一次。
 *
 * ── 为什么返回原始值，而不是解析之后的值 ────────────────────────────────────
 * 每个键该怎么收敛是**各自的领域知识**：一个开关要判 `=== true`，一份提供方清单要
 * 在目录里查得到，一个阈值要夹进范围。那些判断属于调用方的模块 —— 服务层不知道
 * 「什么算一个合法的提供方队列」。
 *
 * 但**「读到的是哪一份」这件事只在上面那两行里有一个答案**，这才是要点。让各调用点
 * 自己写「开发模式时读快照」的话，迟早有一处会漏，而症状是「后台改了设置，前台没变」
 * —— 它看起来像缓存问题，排查方向会被带偏。
 *
 * 键不存在时**不在 map 里**（而不是映射成 `undefined`），调用方用 `?? 默认值` 兜底。
 */
export async function getCommittedSettingValues(
  keys: readonly string[],
): Promise<Map<string, unknown>> {
  const result = new Map<string, unknown>();
  if (keys.length === 0) return result;

  const wanted = new Set(keys);
  const snapshot = await committedSnapshot();

  const rows = snapshot
    ? snapshot.filter((row) => wanted.has(row.key))
    : await db
        .select()
        .from(siteSettings)
        .where(inArray(siteSettings.key, [...keys]));

  for (const row of rows) {
    result.set(row.key, row.value);
  }

  return result;
}

/**
 * 某个键是不是被代码钉死了；是就返回描述项，不是返回 null。
 *
 * 三个读取函数各自在开头问一次，不能只钉在 `resolveValue` 里：都有「库里没有该行就
 * 返回调用方给的兜底值」的早返回，而兜底值是调用方写的、多半与注册表里的 default
 * 不同。钉在深处的话，一条尚未落过库的设置会绕过钉死，而全新安装正是此番样子。
 *
 * 读者因此不必知道有「钉死」一回事：读到的永远是生效值。
 *
 * 理由与「受保护的正文不进检索字段」同一条：在源头挡住，而不是在每个出口逐处记得。
 */
function lockedDescriptor(key: string): SettingDescriptor | null {
  const descriptor = getDescriptor(key);

  return descriptor?.locked ? descriptor : null;
}

/**
 * 值的类型与结构是否与兜底值一致。
 *
 * 只比较 `typeof` 不够：数组与普通对象都是 object。兜底值是对象时还要区分数组与
 * 普通对象，兜底值是 null 时只有 null 才算同形。
 */
function sameShape(value: unknown, fallback: unknown): boolean {
  if (typeof value !== typeof fallback) return false;
  if (fallback === null) return false;
  if (typeof fallback === "object") return Array.isArray(value) === Array.isArray(fallback);

  return true;
}

/**
 * 把存储值转成调用方要的类型。
 *
 * 注册表中有该项时先按其值 schema 校验：JSONB 里可能存着形状不对的对象，而
 * 只比较 `typeof` 会把一个普通对象当成数组、把越界数字当成合法值交给调用方。
 * 校验只用于判断，不采用 schema 的清洗结果 —— 读取路径不改变存储值的形态。
 *
 * 判据集中在两处：注册表 schema（该值本身是否合法）与兜底值形状（调用方能不能用）。
 * 两者任一不满足都返回兜底值，与原先的类型回退语义一致。
 */
export function resolveValue<T>(
  value: unknown,
  fallback: T,
  parse?: (value: unknown) => T | undefined,
  descriptor?: SettingDescriptor | null,
): T {
  if (value === null || value === undefined) return fallback;

  if (parse) return parse(value) ?? fallback;

  if (descriptor && !valueSchemaFor(descriptor).safeParse(value).success) {
    return fallback;
  }

  return sameShape(value, fallback) ? (value as T) : fallback;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Creates a setting, or updates it if the key already exists.
 *
 * Upsert rather than insert-or-fail: "set this configuration value" is the
 * intent at every call site, and the unique index on `key` makes the conflict
 * target unambiguous.
 */
/* -------------------------------------------------------------------------- */
/* 蝴蝶锁（加密数据）                                                          */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **加密层只挂在这个文件里，别处一概不碰。**

  `services/settings.ts` 是**全项目唯一直接读写 `site_settings` 表的地方**（文件头
  那句「All SQL lives here… 边界只在唯一一处强制」）。把加解密挂在这一收口上，
  就等于覆盖了全部读写路径 —— 而散在别处挂，迟早会漏一处，表现是「某个密钥以明文
  躺在库里」，且没有任何报错。

  两层：
    写 —— 值落库**之前**封装（只对 `secret` 控件、只对非空字符串）
    读 —— 值交给调用方**之前**解开（判据是前缀，不看开关）
*/

/**
 * 落库之前：该封装的就封装。返回**将要写进库**的值。
 *
 * ⚠️ **没有开关。** 这一层从前要看一个 `enabled` 设置项决定加不加密，那个开关
 * 连同它的两个设置项一起删掉了（见 `services/settings-encryption.ts` 的文件头）：
 * 数据**永远加密**，蝴蝶锁的开关切的是**钥匙由谁保管**，不是「加不加」。
 *
 * ⚠️ **空字符串一律原样返回，绝不封装。**
 *
 * `secret` 控件有一条「**空串 = 不修改**」的语义，它在 action 层实现（提交空串时
 * 跳过这个键）。这一层要是把空串加密成一串非空的密文，那条语义**当场失效** ——
 * 表现是「只想改别的字段，一保存密钥被覆盖成了一个空值」。那是个数据丢失，
 * 而且不会报错。
 *
 * 其它情况原样返回：不是一个字符串（布尔、数组那些）、或者这一项根本不是
 * `secret` 控件。
 */
async function sealForWrite(key: string, value: Json): Promise<Json> {
  if (typeof value !== "string" || value === "") return value;

  const descriptor = getDescriptor(key);

  /*
    判据是**控件类型**，不是「键名里有没有 secret」这类猜测。

    ⚠️ 没有描述符的键（站主自建的自定义配置项）**一概不加密**。那是刻意的：
    自定义项的值会被后台那一页原样显示出来，把其中一个悄悄加密，站长看到的就是
    一串 base64，而他没有任何办法知道那是加密的、更没法让它变回去。
    「哪些值该加密」必须由代码声明，不能由用户手建的行决定。
  */
  if (!descriptor || !SECRET_CONTROLS.has(descriptor.control)) return value;

  /*
    ⚠️ 密钥环是**懒建**的：这一行可能顺手建出 `data:1`。那不是副作用泄漏，
    而是「第一代在第一次真正要用的时候建出来」本身（见 `lib/keyring` 的文件头）。
  */
  return sealValue("data", value);
}

/**
 * 交给调用方之前：该解开的就解开。返回**调用方看到的**值。
 *
 * ⚠️ 判据是**前缀**，不是描述符。理由与从前那版相同：一个值的控件类型可能在加密
 * 之后被改过，而库里那一行仍然是密文 —— 按前缀判断才认得出来。
 * 反过来，明文值不带前缀，直接放行。
 */
async function openValue(value: unknown): Promise<unknown> {
  if (typeof value !== "string") return value;

  /*
    ⚠️ 本版本之前的密文（`enc:v1:`）**明确拒绝**，不是安静地放行。

    放行会让一串密文被当成普通字符串用出去（显示成 base64、或者当成密钥去调接口），
    而且**不报错**；而安静地返回 null 会让它看起来像「没配」。两种都比报错难查。

    站主 2026-09-12：「数据不用保留，没有真正的 release」—— 所以这里不做兼容读取，
    理由与 `lib/keyring/seal.ts` 的 `readKeyId` 上那段是同一个。
  */
  if (looksLegacySealed(value)) {
    throw new Error(
      `设置项「${"<未知>"}」是本版本之前的密文格式（enc:v1:），当前版本不保留那批数据。` +
        "重新保存一次这一项即可。",
    );
  }

  if (!looksSealedData(value)) return value;

  // 密钥环自己从密文里读 `keyId` —— 调用方不需要知道它是哪一代的。
  return openSealed(value);
}

export async function upsertSetting(
  input: unknown,
): Promise<ActionResult<SiteSetting>> {
  const parsed = settingInputSchema.safeParse(input);

  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return fail(
      "VALIDATION",
      "Please fix the highlighted fields.",
      fieldErrors as Record<string, string[]>,
    );
  }

  const data: SettingInput = parsed.data;

  // 要看库里的那一行长什么样，用 `storedValue` 而不是 `data.value`。
  const storedValue = await sealForWrite(data.key, data.value);

  try {
    const [row] = await db
      .insert(siteSettings)
      .values({
        key: data.key,
        domain: data.domain,
        value: storedValue,
        category: data.category,
        valueType: data.valueType,
        owner: data.owner,
        description: data.description,
        exposure: data.exposure,
      })
      .onConflictDoUpdate({
        target: siteSettings.key,
        set: {
          domain: data.domain,
          value: storedValue,
          category: data.category,
          valueType: data.valueType,
          owner: data.owner,
          description: data.description ?? null,
          exposure: data.exposure,
          updatedAt: new Date(),
        },
      })
      .returning();

    invalidateTag(SETTINGS_TAG);
    return ok(row);
  } catch (error) {
    // The unique index on `key` is the backstop; reaching here means something
    // other than the expected upsert path failed.
    if (isPgError(error)) {
      const constraint = violatedConstraint(error);
      if (constraint === "site_settings_key_unique") {
        return fail("DUPLICATE_KEY", `Setting "${data.key}" already exists.`);
      }
    }
    throw error;
  }
}

export function invalidateSettings(): void {
  invalidateTag(SETTINGS_TAG);
}

/** 同批设置在一条 SQL 中生效。例如脚本与开关必须作为同一版本保存。 */
export async function upsertSettingsAtomically(inputs: readonly unknown[], tx?: SettingsTransaction): Promise<ActionResult<SiteSetting[]>> {
  const parsed = z.array(settingInputSchema).safeParse(inputs);
  if (!parsed.success) return fail("VALIDATION", "配置项格式无效。");
  if (parsed.data.length === 0) return ok([]);

  const rows = await Promise.all(parsed.data.map(async (data) => ({
    ...data,
    value: await sealForWrite(data.key, data.value),
  })));

  const saved = await (tx ?? db).insert(siteSettings).values(rows)
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: {
        domain: sql`excluded.domain`,
        value: sql`excluded.value`,
        category: sql`excluded.category`,
        valueType: sql`excluded.value_type`,
        owner: sql`excluded.owner`,
        description: sql`excluded.description`,
        exposure: sql`excluded.exposure`,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!tx) invalidateTag(SETTINGS_TAG);
  return ok(saved);
}

/**
 * 就地修改一个已存在的配置项，键名也可以一起改。
 *
 * ── 为什么不能拿 `upsertSetting` 当「改」用 ──────────────────────────────
 * 那个函数的语义是「把**这个键**设成这个值」—— 键是目标。而改一项的语义是「把**这一行**
 * 改成这样」—— 键是被改的内容之一。用 upsert 改名的结果不是「改名」，而是「新键被创建、
 * 旧键留在原处」：一次改名凭空多出一行，而调用方以为旧的已经没了。
 *
 * ── `description` 为什么显式写 `?? null` ────────────────────────────────
 * 在 `set` 里，`undefined` 的含义是「这一列别动」。清空说明时表单交上来的是 `undefined`
 * （空串在 schema 里已经转成 `undefined`），于是旧说明会被原样留下 —— 明明改空了却还在。
 * 这是 `set` 与 `values` 语义不同的地方：`values` 里 `undefined` 是「用列默认值」。
 */
export async function updateSetting(
  originalKey: string,
  input: unknown,
): Promise<ActionResult<SiteSetting>> {
  const parsed = settingInputSchema.safeParse(input);

  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return fail(
      "VALIDATION",
      "请检查标红的字段。",
      fieldErrors as Record<string, string[]>,
    );
  }

  const data: SettingInput = parsed.data;

  try {
    const [row] = await db
      .update(siteSettings)
      .set({
        key: data.key,
        domain: data.domain,
        value: data.value,
        category: data.category,
        valueType: data.valueType,
        owner: data.owner,
        description: data.description ?? null,
        exposure: data.exposure,
        updatedAt: new Date(),
      })
      .where(eq(siteSettings.key, originalKey))
      .returning();

    if (!row) {
      return fail("NOT_FOUND", `没有名为「${originalKey}」的配置项。`);
    }

    invalidateTag(SETTINGS_TAG);
    return ok(row);
  } catch (error) {
    if (isPgError(error) && violatedConstraint(error) === "site_settings_key_unique") {
      return fail("DUPLICATE_KEY", `「${data.key}」已经存在。`);
    }
    throw error;
  }
}

/** Deletes a setting. Returns NOT_FOUND if the key was already absent. */
export async function deleteSetting(
  key: string,
): Promise<ActionResult<{ key: string }>> {
  const deleted = await db
    .delete(siteSettings)
    .where(eq(siteSettings.key, key))
    .returning({ key: siteSettings.key });

  if (deleted.length === 0) {
    return fail("NOT_FOUND", `No setting named "${key}".`);
  }

  invalidateTag(SETTINGS_TAG);
  return ok({ key });
}

/* -------------------------------------------------------------------------- */
/* 轮换：这一域还有多少值挂在旧钥匙上                                             */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
   ⚠️ 这一段是「设置」这一个域的答案，不是全部答案
  ══════════════════════════════════════════════════════════════════════════

  受蝴蝶锁保护的值散在**两张表**里，由**两个域**各自管着：

    · `site_settings.value`                  —— 这里（设置域）
    · `identity_interkeys.secret_encrypted`  —— `lib/identity/`
    · `identity_totp_credentials.secret_encrypted` —— 同上

  ⚠️ **不能在一个地方扫全库。** `identity_*` 的表名只许出现在 `lib/identity/`
  下，那一条由 `pnpm check:identity` 强制（见 `check-identity-boundary.ts` 里
  `IDENTITY_DIR_PREFIX` 那段）。所以轮换的「清点」是**每个域各自回答、
  再由上面汇总**，而不是一个大查询。

  📌 汇总在 `lib/services/key-rotation.ts`。这一节只回答「设置这一域」。
*/

/**
 * 这一域里，每个 `keyId` 各还有几个值在用它。
 *
 * 判据是**密文里那一段 `keyId`**，不是「这一代的行在不在库里」——
 * 那两者在轮换之后恰好相反：旧那一代的行还在（`status = retired`），
 * 而用它加密的值也还在，直到被逐个重写。
 *
 * ⚠️ 只数**密文**。明文值（自定义配置项、非 `secret` 控件）不带 `keyId`，
 * 它们既不属于任何一代钥匙，也不需要重写。
 */
export async function countSealedByKeyId(
  rows?: readonly { value: unknown }[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  for (const row of rows ?? (await listSettings())) {
    if (typeof row.value !== "string" || !looksSealedData(row.value)) continue;

    const keyId = readKeyId(row.value);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }

  return counts;
}

/**
 * 把这一域里**不是用当前那一代钥匙加密的**值，逐个改写成当前那一代。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 逐条、幂等、可重跑 —— 三条都是刻意的
 * ══════════════════════════════════════════════════════════════════════════
 *
 * · **逐条**：中途失败时，已经改好的那些**不需要重做**（重做也不会错，只是白干）。
 *   所以这个函数可以放心地被一个「失败就再点一次」的按钮调用。
 * · **幂等**：判据是「这个值的 `keyId` 是不是当前那一代」，而不是「我处理过没有」。
 *   没有那一代的 `keyId` 就跳过，于是重跑一次的结果是「全部跳过」。
 * · **可重跑**：不依赖任何内存状态。崩了、重启了、换个进程，重跑接着来。
 *
 * ⚠️ **它不改任何别的列。** 只写 `value`（以及 `updated_at`，那是 `$onUpdate`
 * 自动的）。分类、曝光、描述、owner 一律不碰 —— 那些是站主的配置，
 * 而轮换只该动「这一串字节用哪把钥匙锁着」。
 *
 * @param currentKeyId 当前那一代（如 `data:3`）。用它的值会被跳过。
 */
export async function reencryptSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  for (const row of await listSettings()) {
    if (typeof row.value !== "string" || !looksSealedData(row.value)) continue;

    if (readKeyId(row.value) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    /*
      ⚠️ 顺序是「先读出来、再重新封装」，两步都成功才写回。

      中间任何一步抛（解不开、或者密钥环取不到钥匙），这一行**保持原样** ——
      于是它仍然由旧那一代锁着，而旧那一代的行还在。**这是安全的失败方向。**
      反过来（先写个空值再补）会把一个读得出来的值变成读不出来的。
    */
    const plaintext = await openValue(row.value);

    /*
      ══════════════════════════════════════════════════════════════════════
        ⚠️ 这里**必须**直接 `sealValue`，**不能**走上面那个 `sealForWrite`
      ══════════════════════════════════════════════════════════════════════

      `sealForWrite` 的判据是**描述符**：「这一项的控件类型是不是 `secret`」。
      那对「用户在表单上保存一个值」是对的，对这里**是错的**，而且错得很安静：

        某個 `secret` 控件的描述符从注册表里被删掉之后（`security.encryption.*`
        那三条 2026-09-12 就是这样没的），库里那一行可能还是一个密文。
        走 `sealForWrite` 时它**找不到描述符** → 按那段注释里写的「没有描述符的键
        一概不加密」→ **原样返回** → 我们把刚解出来的**明文写回了库里**。

      症状：轮换跑完，那个值看起来「正常」（界面读得出、也能用），
      而它已经躺在库里是明文了 —— 正是蝴蝶锁要防的那件事，而且**不报错**。

      判据在这里本来就该反过来：**走到这一行的时候，「这是个密文」已经确定了**
      （上面 `looksSealedData` 判过）。一个已经是密文的值，重写之后必须还是密文 ——
      这不需要再问一遍描述符。
    */
    const resealed = await sealValue("data", plaintext as string);

    await db
      .update(siteSettings)
      .set({ value: resealed })
      .where(eq(siteSettings.key, row.key));

    rewritten += 1;
  }

  /*
    钥匙轮换之后必须清一遍：缓存里留着的是旧钥匙的密文，继续读会解不开，
    而症状是「设置读回来是空的」——离真正的原因很远。
  */
  invalidateTag(SETTINGS_TAG);

  return { rewritten, alreadyCurrent };
}
