/**
 * `site_settings.value` 的类型稳定性探针。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它盯的是什么
 * ══════════════════════════════════════════════════════════════════════════
 * **存进去是字符串，读回来还得是字符串。** 这听起来像一句废话，但它曾经不成立：
 *
 *   postgres.js 读到 jsonb，已经把它解析成了 JS 值（`parse: x => JSON.parse(x)`）
 *   → drizzle 的 jsonb 列映射看到 `typeof === "string"`，**又** `JSON.parse` 一次
 *
 * 于是「内容恰好是合法 JSON」的字符串会被改类型：`"123123123"` → 数字 `123123123`、
 * `"true"` → 布尔、`"null"` → `null`、`"[1,2]"` → 数组。
 *
 * 那句 `catch { return value }` 决定了它的影响面 —— 内容**不是**合法 JSON 的字符串
 * （`My Site`、`0x4AAAA…`、`2026-09-11`）原样返回。所以它平时完全看不出来，直到有人
 * 填了一个「长得像 JSON 的字符串」，而且**没有任何报错**：
 *
 * - `services/settings.ts` 的 `resolveValue` 写的是 `typeof value === typeof fallback
 *   ? value : fallback` —— 兜底是字符串而值回来是个数字，于是**静默返回默认值**。
 * - `site-settings.ts` / `appearance.ts` 里那几处 `typeof value === "string"` 同理。
 *
 * 所以这个探针有两半：**存进去什么类型、读出来还是什么类型**（第 1、2 节），以及
 * **对象型的 jsonb 列没有被这次改动弄坏**（第 3 节 —— 那些列本来就依赖「postgres.js
 * 解析过一次」，改动映射时它们才是真正会受伤的地方）。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-settings-value-types.ts
 *
 * ── 为什么要 `--conditions=react-server` ─────────────────────────────────
 * 与其它服务层探针同一条理由：它 import 服务层，而服务层 import `@/lib/db` 这个
 * 桶文件，桶文件在 `server-only` 后面。`server-only` 的两个入口是
 * `react-server → 空模块` 与 `default → 抛错`，所以这个条件让同一次导入在脚本里也
 * 成立，而不是去改服务的导入方式。
 *
 * ── 它写库，跑完自清 ────────────────────────────────────────────────────
 * 第 1、2 节要真的写几行进 `site_settings`（键名带 `probe.ding.<随机串>` 前缀），
 * 结束时按登记的键精确删除 —— **不是** `DELETE FROM site_settings`，站主的真实配置
 * 不该被一次探针带走。
 *
 * 第 3 节里那些「当前库里没有数据」的列（`dev_snapshot.rows`、
 * `articles.custom_banner`）走**回滚事务**：写完读、读完抛错回滚，一个字节都不落库。
 * 这比「写完再删」更干净 —— 中间没有那个「快照存在 = 开发模式开着」的窗口。
 *
 * 因为会写库，它没有被挂进 `pnpm check:*`（那三个脚本是只读的）。
 */
import "dotenv/config";

import { eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { forgetSettings } from "./lib-probe-settings-cache";
import { articles, devSnapshot, siteSettings } from "@/lib/db/schema";
import {
  getSetting,
  getSettingValue,
  listSettings,
  upsertSetting,
} from "@/lib/services/settings";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/**
 * 稳定序列化：按键排序，便于比较两个 JSON 值是否**结构相等**。
 *
 * 不用 `JSON.stringify` 直接比 —— 对象键序在往返里虽然通常保住，但那是实现细节，
 * 拿它当断言会让「换一个库版本就红」这种事发生。
 */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

/* -------------------------------------------------------------------------- */
/* 装置                                                                        */
/* -------------------------------------------------------------------------- */

/** 探针专用后缀。用随机串而不是固定值，避免两次运行之间互相撞唯一索引。 */
const RUN = Math.random().toString(36).slice(2, 10);

/** 探针键的前缀。清理按前缀删，不碰站主的任何一行。 */
const KEY_PREFIX = `probe.ding.${RUN}`;

const probeKeys = new Set<string>();

/** 回滚用的哨兵：事务里抛它表示「这次是故意的」。 */
class Rollback extends Error {}

function probeKey(name: string): string {
  const key = `${KEY_PREFIX}.${name}`;
  probeKeys.add(key);
  return key;
}

/**
 * 把 `value` 当成一个设置项写进去，再把**原始**值读回来。
 *
 * 走真正的写入路径（`upsertSetting` → drizzle 的 jsonb 列 → postgres.js → PG），
 * 而不是直接拼 INSERT —— 要验的就是这条路径上的类型，绕过一半就没意义了。
 * 返回值是分类到调用方做断言的原始值。
 */
async function writeAndRead(key: string, value: unknown): Promise<unknown> {
  const written = await upsertSetting({
    key,
    value,
    category: "探针",
    description: "probe-settings-value-types",
    exposure: "private",
  });

  if (!written.ok) {
    // 把字段级错误一起带出来 —— 只说「请修正高亮的字段」会让人盯着值本身找毛病，
    // 而这一轮真踩过的是**键名**（`SETTING_KEY_PATTERN` 不允许连字符）。
    throw new Error(
      `写入 ${key} 失败：${written.message} ${JSON.stringify(written.fieldErrors ?? {})}`,
    );
  }

  const row = await getSetting(key);
  return row?.value;
}

/* -------------------------------------------------------------------------- */
/* 第 1 节：字符串形状的往返（这一节就是回归断言本身）                            */
/* -------------------------------------------------------------------------- */

/**
 * 每一对都是「写进去的字符串 → 它**应该**原样读回来」。
 *
 * 右边的这些字符串全都**恰好是合法 JSON**，所以它们正是会被多解析那一层改类型的
 * 那一类。最后一个 `0x4AAAA…` 是**对照组**：它不是合法 JSON，多解析那层会被
 * `catch` 兜住，所以它以前就是对的 —— 留着它是为了说明这个 bug 的形状
 * （「只有像 JSON 的会坏」），而不是因为它在修法前后有变化。
 */
const STRING_SHAPES: ReadonlyArray<readonly [string, string]> = [
  ["numeric", "123123123"],
  ["booleanTrue", "true"],
  ["booleanFalse", "false"],
  ["null", "null"],
  ["array", "[1,2]"],
  ["object", '{"a":1}'],
  ["emptyArray", "[]"],
  ["quoted", '"nested"'],
  ["turnstileLike", "0x4AAAAAAABkMYinukE8nzY"],
  ["dateLike", "2026-09-11"],
  ["plainText", "My Site"],
];

async function assertStringShapes() {
  section("1. 字符串设置：写进去什么类型，读出来还是什么类型");

  for (const [name, text] of STRING_SHAPES) {
    const key = probeKey(`str${name}`);
    const readBack = await writeAndRead(key, text);

    check(
      `字符串 "${text}" 读回来仍是字符串`,
      typeof readBack === "string",
      `实际 ${typeof readBack}：${stableJson(readBack)}`,
    );
    check(
      `字符串 "${text}" 的内容一字不差`,
      readBack === text,
      `实际 ${stableJson(readBack)}`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* 第 2 节：`resolveValue` 的回退不再被误触发                                    */
/* -------------------------------------------------------------------------- */

/**
 * `resolveValue` 的判据是**兜底值的类型**。一个字符串设置填成 `2026`，值回来变成了
 * 数字，`typeof` 就对不上 —— 于是每一次读取都返回兜底值，而且**不报错**。
 * 症状是「后台保存成功了，前台却没变」，而保存那半边完全正常。
 */
async function assertResolveValueFallback() {
  section("2. 像数字的字符串设置：不再静默回退到默认值");

  const FALLBACK = "（默认标题）";

  for (const text of ["2026", "123123123"]) {
    const key = probeKey(`fallback${text}`);
    await writeAndRead(key, text);

    const value = await getSettingValue(key, FALLBACK);
    check(
      `getSettingValue("${text}") 返回 "${text}" 而不是默认值`,
      value === text,
      `实际 ${stableJson(value)}`,
    );
  }

  // 对照组：键不存在时兜底**必须**照常生效 —— 修法不该把回退整个关掉。
  const missing = await getSettingValue(`${KEY_PREFIX}.不存在`, FALLBACK);
  check(
    "对照组：键不存在时仍然返回默认值",
    missing === FALLBACK,
    `实际 ${stableJson(missing)}`,
  );
}

/* -------------------------------------------------------------------------- */
/* 第 3 节：对象型的 jsonb 列没有被弄坏                                          */
/* -------------------------------------------------------------------------- */

/**
 * 这一节才是真正的风险所在。
 *
 * 出问题的那条路径是「postgres.js 解析过一次」。而**对象/数组**列恰恰是依赖那一次
 * 解析的：drizzle 的 `mapFromDriverValue` 看到非字符串就直接返回，所以今天它们能对，
 * 是因为 postgres.js 已经把文本变成了对象。改动映射时如果把这一步也去掉，它们会
 * 安静地变成一个**字符串**——`article.customBanner.type` 会变成 `undefined`，
 * 而页面只是少渲染一块横幅。
 */
async function assertObjectColumnsSurvive() {
  section("3. 对象 / 数组型的 jsonb 列：没有回归");

  /* ---------------------------- 3a. 写+读往返 ---------------------------- */

  const banner = {
    type: "info",
    content: "探针横幅",
    nested: { list: [1, 2, { deep: true }] },
  };
  const bannerKey = probeKey("objBanner");
  const bannerBack = await writeAndRead(bannerKey, banner);
  check(
    "嵌套对象读回来仍是对象（不是字符串）",
    typeof bannerBack === "object" && bannerBack !== null,
    `实际 ${typeof bannerBack}`,
  );
  check(
    "嵌套对象结构完全一致",
    stableJson(bannerBack) === stableJson(banner),
    `实际 ${stableJson(bannerBack)}`,
  );

  const array = [{ id: 1, tags: ["a", "b"] }, { id: 2, tags: [] }];
  const arrayKey = probeKey("objArray");
  const arrayBack = await writeAndRead(arrayKey, array);
  check("数组读回来仍是数组", Array.isArray(arrayBack), `实际 ${typeof arrayBack}`);
  check(
    "数组结构完全一致",
    stableJson(arrayBack) === stableJson(array),
    `实际 ${stableJson(arrayBack)}`,
  );

  /* -------------------- 3b. 真实数据（只读，不写不删） -------------------- */

  const all = await listSettings();
  const byKey = new Map(all.map((row) => [row.key, row.value]));

  // `appearance.nav` / `appearance.hero` 是对象，`appearance.social` 是数组 ——
  // 都是站主真实在用的配置，拿它们当夹具比造数据更有说服力。
  const nav = byKey.get("appearance.nav");
  check(
    "真实设置 appearance.nav 仍是对象",
    typeof nav === "object" && nav !== null && !Array.isArray(nav),
    `实际 ${typeof nav}`,
  );

  const social = byKey.get("appearance.social");
  check("真实设置 appearance.social 仍是数组", Array.isArray(social), `实际 ${typeof social}`);

  const hero = byKey.get("appearance.hero");
  check(
    "真实设置 appearance.hero 仍是对象",
    typeof hero === "object" && hero !== null && !Array.isArray(hero),
    `实际 ${typeof hero}`,
  );

  const profile = byKey.get("appearance.profile");
  check(
    "真实设置 appearance.profile 仍是对象",
    typeof profile === "object" && profile !== null && !Array.isArray(profile),
    `实际 ${typeof profile}`,
  );

  // 一个**真的**文本设置：它的值不是合法 JSON，所以以前也没坏过 —— 但它必须仍然
  // 是个字符串，否则第 1 节之外的范围也塌了。
  const title = byKey.get("site.title");
  check(
    "真实文本设置 site.title 仍是字符串",
    typeof title === "string",
    `实际 ${typeof title}`,
  );

  /* ------------- 3c. 空列：回滚事务，一个字节都不落库 ------------- */

  /*
    `dev_snapshot.rows` 是甲点名要当心的那一条：它把一整块 `SiteSetting[]` 存进去、
    再整体读回来。它和别的 jsonb 列有个**性质上的不同** —— 它的「行」里嵌套着每一条
    设置的 `value`，所以映射一旦被弄坏，表现是「打开开发模式后设置全乱了」。

    库里现在 0 行，所以没有真实夹具可用。走回滚事务写完读、读完抛错，不留痕 ——
    也避免出现「快照存在 = 开发模式开着」那个会改变站点行为的窗口。
  */
  const snapshotRows = [
    { key: "probe.ding.snapshot.a", value: "123123123", valueType: "string" },
    { key: "probe.ding.snapshot.b", value: { nested: true }, valueType: "object" },
  ];

  await db.transaction(async (tx) => {
    await tx.insert(devSnapshot).values({ rows: snapshotRows, createdBy: "probe" });
    // 按 `createdBy` 过滤，而不是 `.limit(1)` —— 事务里看得见别的已提交行，
    // 万一有人正好拍了一张快照，`.limit(1)` 取到的就不是刚插的这条。
    const [row] = await tx
      .select()
      .from(devSnapshot)
      .where(eq(devSnapshot.createdBy, "probe"))
      .limit(1);

    check(
      "dev_snapshot.rows 读回来仍是数组（不是字符串）",
      Array.isArray(row?.rows),
      `实际 ${typeof row?.rows}`,
    );
    check(
      "dev_snapshot.rows 的结构完全一致",
      stableJson(row?.rows) === stableJson(snapshotRows),
      `实际 ${stableJson(row?.rows).slice(0, 120)}`,
    );
    // 嵌套在行里的那个字符串值 —— 也就是这一轮修的同一个问题，在快照里也得成立。
    check(
      "快照里嵌套的字符串值没有被改类型",
      (row?.rows as Array<{ value: unknown }> | undefined)?.[0]?.value === "123123123",
      `实际 ${stableJson((row?.rows as Array<{ value: unknown }> | undefined)?.[0]?.value)}`,
    );

    throw new Rollback();
  }).catch((error: unknown) => {
    if (!(error instanceof Rollback)) throw error;
  });

  /*
    `articles.custom_banner` 同样是空列。文章只要求 title / slug / content，
    其余各有默认值或可为空，所以在回滚事务里插一条探针文章是廉价的。

    ── 为什么 `articles.metadata` 也在这里 ──────────────────────────────────
    这一节原先断的是 `moments.link_card`（`2026-09-11 深夜由甲改掉`）。

    **先说清那一列现在什么状态，免得后人对着一句「正在被删」猜**：它**留在库里、也留在
    schema 里**，站主的意思是不折腾它（见 `schema.ts` 里那一列的注释）。真正变的是
    **代码里已经没有任何地方读写它了** —— 链接卡片改成由正文里单独成行的地址推导。

    所以换掉这个夹具的理由，按重要性排：

    1. **一个没人再写的数据列，不适合当「有数据就断言、没有就跳过」的夹具。** 原来那段
       是 `.limit(1)` 捞一条真实瞬息来断。**代码停写之后，现有那几行就是它唯一的指望** ——
       哪天有人清掉它们（或者正式建表时不带这一列），这条断言就**永远静默跳过**。而它所在
       的这一节，全部职责就是「对象型 jsonb 列不能回归」；一条在最需要它的那天不出声的
       断言，比没有断言更坏，因为它会被当成绿色。
    2. **它还是唯一一处会让所有人为它停下的一条线**：`tsconfig.json` 覆盖 `scripts/**`，
       所以那一列**万一**被清掉，`moments.linkCard` 这一行就挂掉**全仓的 typecheck** ——
       红在别人清理列的那一刻，看起来像是我这份探针写错了。

    换成 `articles.metadata`：也是对象型 jsonb，而且由探针自己造、跑完回滚。
    **夹具自己造，断言才不会看别人的数据脸色。**

    **代价要说清楚**：真实数据的非设置类夹具因此没有了（下面那几列都是回滚事务写出来的，
    只剩 `site_settings` 那几个真实配置是只读的）。等 `articles.metadata` 在库里有了真实
    内容，可以把对应断言从回滚事务里挪出来换成只读的。
  */
  // `as const`：`type` 在 schema 里是个字面量联合，不加它会被推成 `string` 而通不过。
  const customBanner = { type: "warning", content: "探针横幅" } as const;
  const articleMetadata = { source: "probe", tags: ["a", "b"], nested: { deep: true } };

  await db.transaction(async (tx) => {
    await tx.insert(articles).values({
      title: `probe-ding-${RUN}`,
      slug: `probe-ding-${RUN}`,
      content: "probe",
      customBanner,
      metadata: articleMetadata,
    });
    const [row] = await tx
      .select({
        customBanner: articles.customBanner,
        metadata: articles.metadata,
      })
      .from(articles)
      .where(eq(articles.slug, `probe-ding-${RUN}`))
      .limit(1);

    check(
      "articles.custom_banner 读回来仍是对象",
      typeof row?.customBanner === "object" && row?.customBanner !== null,
      `实际 ${typeof row?.customBanner}`,
    );
    check(
      "articles.custom_banner 结构完全一致",
      stableJson(row?.customBanner) === stableJson(customBanner),
      `实际 ${stableJson(row?.customBanner)}`,
    );

    check(
      "articles.metadata 读回来仍是对象（不是被拍平成字符串）",
      typeof row?.metadata === "object" &&
        row?.metadata !== null &&
        !Array.isArray(row?.metadata),
      `实际 ${typeof row?.metadata}`,
    );
    check(
      "articles.metadata 的内层字段还读得到",
      (row?.metadata as { nested?: { deep?: unknown } } | null)?.nested?.deep === true,
      `实际 ${stableJson(row?.metadata).slice(0, 80)}`,
    );

    throw new Rollback();
  }).catch((error: unknown) => {
    if (!(error instanceof Rollback)) throw error;
  });
}

/* -------------------------------------------------------------------------- */
/* 第 4 节：库那一侧没被冤枉                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 把「PG 里存的到底是不是字符串」单独断言一次。
 *
 * 这一条是对**上一轮排查结论**的固化：当时的困惑正是「库这边明明是对的，应用读出来
 * 却变成了数字」。如果哪天这一条红了，说明问题不在映射层，而在写入层 —— 那时第 1 节
 * 的失败原因就完全不同，不该照着映射去查。
 */
async function assertStoredAsString() {
  section("4. 对照：PG 里存的确实是一个 jsonb 字符串");

  const key = probeKey("storedType");
  await writeAndRead(key, "123123123");

  // 只读、只查探针自己那一行。走 drizzle 的 `sql` 模板而不是拼字符串。
  const rows = await db.execute<{ typeof: string }>(
    sql`SELECT jsonb_typeof(value) AS "typeof" FROM site_settings WHERE key = ${key}`,
  );

  const typeofStored = rows[0]?.typeof;
  check(
    "库里那一行是 jsonb 字符串（不是数字）",
    typeofStored === "string",
    `实际 ${typeofStored}`,
  );
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main() {
  try {
    await assertStringShapes();
    await assertResolveValueFallback();
    await assertObjectColumnsSurvive();
    await assertStoredAsString();
  } finally {
    /* ------------------------------- 清场 ------------------------------- */
    //
    // 按登记的键精确删除。用 `inArray` 而不是 LIKE：`_` 在 LIKE 里是通配符，
    // 而 `probe.ding.abc123.turnstile-like` 这样的键名里恰好有连字符与点。
    if (probeKeys.size > 0) {
      await db.delete(siteSettings).where(inArray(siteSettings.key, [...probeKeys]));
      forgetSettings();
    }
  }

  console.log(
    `\n=== site_settings 值类型探针：${passed} 条通过，${failures.length} 条失败 ===`,
  );
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  ✗ ${failure}`);
    process.exitCode = 1;
  }
}

/*
  守卫：一个「等一个永远不 settle 的 promise」的用例会让 Node 在它之前就退出 ——
  退出码 0、摘要不打印、后面一条断言都没跑，**而看起来是通过**。

  这个探针目前没有那种用例，但收尾打印是「跑完了」的唯一凭据，值得守着：将来有人加了
  一条异步用例、又恰好忘了 await，这个守卫会把它变成一次响亮的失败。
*/
let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

main()
  .then(() => {
    reported = true;
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
