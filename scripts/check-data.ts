/**
 * 数据契约的守卫。
 *
 *   pnpm check:data
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它强制的那句话
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 站主要的「**数据结构的变更不能过度影响外部接口的改动**」在这里变成可执行的：
 *
 *   1. 每一个登记了契约的集合，**必须**有取数实现（两处不许只改一处）；
 *   2. `fields` 与 `internal` 不许有交集（一个字段不能既对外又内部）；
 *   3. **契约文件必须零依赖** —— 不许 import `server-only` / drizzle / zod / react。
 *      ⚠️ 这条不是洁癖：契约要能被插件 SDK、纯 Node 的脚本加载，一旦它拖进
 *      `@/lib/db`，在没有 `DATABASE_URL` 的机器上直接抛；
 *   4. **每一张表都要有交代** —— 要么被某个取数实现认领，要么在下面那张
 *      「明确不打算接入」的表里写明理由。没有第三种状态。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它带自检
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 抄 `check-identity-boundary.ts` 那条规矩：
 *
 *   > 一个写坏的正则会让脚本**永远通过**，而「永远通过」与「真的没问题」在输出上
 *   > 一模一样 —— 一条在最需要它的那天不出声的检查，比没有检查更坏。
 *
 * 所以下面 `SELF_TESTS` 里每一条判定都要先跑一组**已知答案**的用例。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCHEMA_PATH = join(ROOT, "src/lib/db/schema.ts");
const DATA_DIR = join(ROOT, "src/lib/data");

/* -------------------------------------------------------------------------- */
/* 判定（纯函数，好自检）                                                       */
/* -------------------------------------------------------------------------- */

export type ContractLike = {
  id: string;
  fields: Record<string, unknown>;
  internal: readonly string[];
};

/** 一个契约自己跟自己矛盾吗。返回问题清单，空数组 = 没问题。 */
export function contractProblems(contract: ContractLike, hasAdapter: boolean): string[] {
  const problems: string[] = [];

  if (!hasAdapter) {
    problems.push(
      `「${contract.id}」在 collections.ts 里登记了契约，但 adapters.ts 里没有取数实现 —— 两处必须同时加。`,
    );
  }

  const fieldNames = Object.keys(contract.fields);
  const overlap = fieldNames.filter((name) => contract.internal.includes(name));

  if (overlap.length > 0) {
    problems.push(
      `「${contract.id}」的字段 ${overlap.join("、")} 同时出现在 fields 与 internal 里 —— ` +
        "一个字段要么对外、要么内部，不能两样都是。",
    );
  }

  if (fieldNames.length === 0) {
    problems.push(`「${contract.id}」的 fields 是空的 —— 一个什么都不给的契约没有意义。`);
  }

  return problems;
}

/*
  ⚠️ **两种 import 都要认。**

  只有 `from "x"` 那种是不够的 —— `import "server-only";` 是**副作用导入**，
  它没有 `from`。而它恰恰是契约最不该引的那一个（它会拖进 RSC 运行时）。

  📌 这个漏洞是**自检当场抓出来的**：写第一版时只写了 `from`，自检里那条
  「能抽出 import 的模块名」立刻红了。没有那组用例，这条守卫会安静地放行
  `import "server-only"` —— 一个「永远通过」的检查比没有检查更坏。
*/
const IMPORT_PATTERN = /(?:\bfrom\s+|^\s*import\s+)["']([^"']+)["']/gm;

/** 从这个文件的源码里抽出它 import 了哪些模块。 */
export function importedModules(source: string): string[] {
  const found: string[] = [];
  const withoutComments = stripComments(source);

  for (const match of withoutComments.matchAll(IMPORT_PATTERN)) {
    found.push(match[1]);
  }

  return found;
}

/** 契约不许依赖的东西。 */
const FORBIDDEN_IN_CONTRACT = [
  "server-only",
  "drizzle-orm",
  "zod",
  "react",
  "@/lib/db",
  "@/lib/keyring",
];

/** 它是契约文件吗（`contract.ts` 与 `collections.ts`）。 */
export function isContractFile(name: string): boolean {
  return name === "contract.ts" || name === "collections.ts" || name === "project.ts";
}

/** 剥掉块注释与行注释。⚠️ 刻意不管字符串里的 `//`，见下面自检那条用例。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/* -------------------------------------------------------------------------- */
/* 自检                                                                        */
/* -------------------------------------------------------------------------- */

type SelfTest = { name: string; run: () => boolean; why: string };

const SELF_TESTS: SelfTest[] = [
  {
    name: "契约自己跟自己不矛盾时，报 0 个问题",
    run: () =>
      contractProblems(
        { id: "ok", fields: { a: {}, b: {} }, internal: ["c"] },
        true,
      ).length === 0,
    why: "判定要是恒报错，整个脚本就没人看了",
  },
  {
    name: "缺取数实现 → 报出来",
    run: () =>
      contractProblems({ id: "x", fields: { a: {} }, internal: [] }, false).length === 1,
    why: "「两处必须同时加」是这条守卫存在的首要理由",
  },
  {
    name: "fields 与 internal 有交集 → 报出来",
    run: () => {
      const problems = contractProblems(
        { id: "x", fields: { a: {}, b: {} }, internal: ["b"] },
        true,
      );
      return problems.length === 1 && problems[0].includes("b");
    },
    why: "一个字段既对外又内部，说明有人没想清楚它到底该不该出去",
  },
  {
    name: "fields 为空 → 报出来",
    run: () =>
      contractProblems({ id: "x", fields: {}, internal: [] }, true).length === 1,
    why: "空契约是「先登记上、回头再填」的典型产物，要拦住",
  },
  {
    name: "能抽出 import 的模块名",
    run: () => {
      const found = importedModules('import { db } from "@/lib/db";\nimport "server-only";');
      return found.includes("@/lib/db") && found.includes("server-only");
    },
    why: "契约零依赖这条靠它查",
  },
  {
    name: "对外形状的摘要：只含 fields，不含 internal",
    run: () => {
      const shape = externalShapeOf({
        id: "x",
        version: 1,
        fields: { a: { kind: "string" }, b: { kind: "number" } },
        internal: ["c"],
      });
      return (
        !("internal" in shape) &&
        shape.fields.length === 2 &&
        shape.fields[0].name === "a" &&
        shape.version === 1
      );
    },
    why: "internal 增减不算对外形状变化，混进去会让每次加内部字段都要 bump version",
  },
  {
    name: "★ 形状变了、版本号没动 → forgot-bump",
    run: () =>
      shapeVerdict({ version: 1, fields: [1] }, { version: 1, fields: [2] }) ===
      "forgot-bump",
    why: "这是整条守卫存在的理由：改了对外承诺必须显式记账",
  },
  {
    name: "★ 形状变了、版本号也动了 → bumped（正确的那条路）",
    run: () =>
      shapeVerdict({ version: 1, fields: [1] }, { version: 2, fields: [2] }) ===
      "bumped",
    why: "拦得太宽会把正确的操作也拦下，那同样是坏的",
  },
  {
    name: "都没变 → same；只动版本号 → idle-bump（不算错）",
    run: () =>
      shapeVerdict({ version: 1, fields: [1] }, { version: 1, fields: [1] }) ===
        "same" &&
      shapeVerdict({ version: 1, fields: [1] }, { version: 3, fields: [1] }) ===
        "idle-bump",
    why: "版本号是给接入方的信号，虚报只是提示、不该拦",
  },
  {
    name: "注释里提到 drizzle 不算 —— 而真 import 要算",
    run: () =>
      importedModules('// 这里不许 import drizzle-orm\nimport type { X } from "./contract";')
        .length === 1,
    why: "误报与漏报一样要修：一个开始被怀疑的守卫，迟早会被绕过去",
  },
];

/* -------------------------------------------------------------------------- */
/* 对外形状的快照                                                               */
/* -------------------------------------------------------------------------- */

/**
 * 一个集合的**对外形状**。**刻意不含 `internal`。**
 *
 * ⚠️ 理由是那条规则本身：`internal` 的增减外面看不见，不该逼着人 bump version。
 * 把它混进来，结果是「加一个内部字段也要改版本号」—— 而一条总要被绕过的规则
 * 等于没有规则。
 *
 * 字段顺序按声明顺序（`Object.entries` 保序），**所以输出可以直接 diff**。
 */
export function externalShapeOf(contract: {
  id: string;
  version: number;
  fields: Record<string, Record<string, unknown>>;
  internal?: readonly string[];
}) {
  return {
    id: contract.id,
    version: contract.version,
    fields: Object.entries(contract.fields).map(([name, spec]) => ({
      name,
      ...spec,
    })),
  };
}

/** 快照目录。⚠️ 它在 `src/` 下，因为它是**契约的一部分**，不是构建产物。 */
const SNAPSHOT_DIR = join(DATA_DIR, "__snapshots__");

function snapshotPath(id: string): string {
  return join(SNAPSHOT_DIR, `${id}.json`);
}

/**
 * 比对（或写入）一个集合的形状快照。返回问题清单。
 *
 * ⚠️ **`--update` 不是「让 CI 变绿」的开关，是一次显式的破坏性动作。**
 * 改了对外形状就必须 bump `version` —— 这一条**由这个函数强制**：
 * 形状变了而 version 没变，即使带 `--update` 也照样报错。
 */
/**
 * 判定「这次的形状与上一次比，该怎么办」。**纯函数，好自检。**
 *
 * 三种结果，每一种对应一件不同的事：
 *
 *   `"same"`          没变 —— 正常
 *   `"bumped"`        形状变了、版本号也跟着变了 —— 正确的那条路
 *   `"forgot-bump"`   ⚠️ **形状变了、版本号没动** —— 这条是守卫存在的理由
 *   `"idle-bump"`     版本号变了、形状没变 —— 不算错，但值得说一声
 */
export function shapeVerdict(
  previous: { version: number; fields: unknown },
  next: { version: number; fields: unknown },
): "same" | "bumped" | "forgot-bump" | "idle-bump" {
  const fieldsChanged =
    JSON.stringify(previous.fields) !== JSON.stringify(next.fields);

  if (fieldsChanged) {
    return previous.version === next.version ? "forgot-bump" : "bumped";
  }

  return previous.version === next.version ? "same" : "idle-bump";
}

function checkShape(contract: { id: string; version: number; fields: Record<string, Record<string, unknown>> }, update: boolean): string[] {
  const shape = externalShapeOf(contract);
  const rendered = `${JSON.stringify(shape, null, 2)}\n`;

  if (!existsSync(snapshotPath(contract.id))) {
    if (update) {
      mkdirSync(SNAPSHOT_DIR, { recursive: true });
      writeFileSync(snapshotPath(contract.id), rendered, "utf8");
      return [];
    }

    return [
      `「${contract.id}」还没有形状快照 —— 跑 \`pnpm check:data --update\` 生成一份。` +
        "（快照是「对外形状变了必须有人明确决定」这条规矩的落点，所以它是**提交进仓库**的。）",
    ];
  }

  const previous = JSON.parse(readFileSync(snapshotPath(contract.id), "utf8")) as {
    version: number;
    fields: unknown;
  };

  const verdict = shapeVerdict(previous, shape);

  if (verdict === "forgot-bump") {
    /*
      ⚠️ 这一条就是「接口体系稳定下来」的可执行形式。

      形状改了而版本号没动 —— **即使带 `--update` 也拦**。
      否则 `--update` 会变成一个「手滑一下就过去了」的开关，
      而这条守卫存在的全部意义就是不让人手滑。
    */
    return [
      `⚠️ 「${contract.id}」的**对外形状变了，但 version 还是 ${contract.version}** —— ` +
        "改了对外承诺就必须 bump 版本号（`collections.ts` 里那条记录的 `version`）。",
    ];
  }

  if (verdict === "idle-bump") {
    // 反方向：没改形状却 bump 了。不算错，但值得说一声 ——
    // 版本号是给接入方看的，虚报一次会让它们白紧张。
    return [
      `ℹ️ 「${contract.id}」的 version 从 ${previous.version} 变成了 ${contract.version}，` +
        "但对外的字段一个都没变。版本号是给接入方的信号，虚报会让它们白白紧张一次。",
    ];
  }

  if (verdict === "bumped" && update) {
    mkdirSync(SNAPSHOT_DIR, { recursive: true });
    writeFileSync(snapshotPath(contract.id), rendered, "utf8");
    return [];
  }

  if (verdict === "bumped") {
    return [
      `「${contract.id}」的对外形状与快照对不上。确认这是有意的，跑 \`pnpm check:data --update\`。`,
    ];
  }

  return [];
}

/* -------------------------------------------------------------------------- */
/* 表                                                                          */
/* -------------------------------------------------------------------------- */

/** schema.ts 里定义的全部表名。 */
function allTableNames(): string[] {
  const source = readFileSync(SCHEMA_PATH, "utf8");
  const names: string[] = [];

  for (const match of source.matchAll(/pgTable\(\s*"([^"]+)"/g)) {
    names.push(match[1]);
  }

  return names.sort();
}

/**
 * ⚠️ **明确不打算接进 Data 层的表。**
 *
 * 与「还没接」分开：这一份是**决定不做**，不是欠账。
 * 每一条都要写理由 —— 照 `check-identity-boundary.ts` 的 `LEGACY_EXEMPTIONS`
 * 那条规矩：一份看不见的清单，与「这里没问题」在输出上一模一样。
 */
const NOT_PLANNED: Record<string, string> = {
  article_access_policies: "由文章阅读服务使用的访问规则",
  membership_tiers: "由交易服务提供显式投影，由身份中心按 scope 读取可披露规格",
  reading_products: "由交易服务按公开销售规则查询",
  reading_grants: "账号阅读权益用于授权判断",
  reading_orders: "由订单服务按账号读取",
  commerce_audit_logs: "后台订阅与订单管理审计记录，仅管理员可见",
  reading_pricing: "会员支付比例由交易服务读取",
  book_series: "系列元数据使用书籍领域专用公开投影",
  books: "书籍元数据使用书籍领域专用公开投影",
  book_acts: "阅读目录按宿主状态与章节权限读取",
  book_chapters: "正文与试读由书籍服务按当前权益分别读取",
  book_editor_drafts: "书籍管理工作副本仅供授权编辑读取",
  book_categories: "书籍领域关联分类",
  book_tags: "书籍领域关联标签",
  book_review_meta: "书评提供评分聚合与本人投影",
  reading_shelves: "启用的书架通过书籍领域接口读取",
  reading_shelf_items: "手选书架与书籍的关联",
  book_reading_progress: "续读位置仅供本人访问",
  book_chapter_progress: "逐章进度仅供本人访问",
  book_follows: "追更记录仅供本人访问",
  book_highlights: "划线和富文本笔记仅供本人访问",
  book_highlight_segments: "划线分段随本人记录访问",
  article_columns: "由专栏服务统一投影，详情读取与文章关系排序使用领域接口",
  app_meta: "版本号与安装标记，只有启动时读一次，没有对外读者",
  /*
    ⚠️ Linker 的域名规则**没有对外读者**。

    读它的只有两处，都不是「外部读者」：申请/新建时的那个校验闸，以及后台自己的
    「自定义设置」页。它不派生出任何对外概念 —— 外面看到的只有「这个域名收不收」
    这一个结论，而结论是**拒绝时的一句话**，不是一条数据。

    把它开成集合等于给「读出站主配了哪些屏蔽规则」造一条通用路径，
    而那正是 `keyring_entries` 那条判断的同一种情形（见 `co-libraries` 那一段）。
  */
  linker_domain_rules: "Linker 的域名规则，只有校验闸与后台设置页读，没有对外列表读者",
  dev_snapshot: "开发模式的整表快照，纯内部机制",
  security_events: "行为日志，只有后台审计页读，形状由那条查询定",
  security_subjects: "风险评分的主体表，纯内部管道",
  /*
    ⚠️ 点赞**没有对外列表读者**。

    它只有两种读法，都不是「列出全部点赞」：某篇内容有多少个赞（读的是内容表上的
    计数列，不是这张行表），以及「这个人赞过这一条没有」（一个布尔）。

    把它开成集合等于给「谁赞过什么」造一条通用的枚举路径，而那是一份能拼出
    「某个人喜欢过哪些东西」的数据。与 `keyring_entries` 那条判断是同一种情形。
  */
  likes: "点赞行，只有计数与「赞过没有」两个读法，没有对外列表读者",
  app_manager_links: "App 管理器配对状态和凭据，控制面内部数据",
  installed_apps: "App 注册和授权状态，控制面内部数据",
  app_page_templates: "App 模板源与同步状态，由页面模板注册表验证",
  app_rate_limits: "App 请求限流和防重放状态，控制面内部数据",
  identity_rate_limits: "限流计数，纯内部管道",
  identity_webauthn_challenges: "WebAuthn 挑战，短命且只在握手期间存在",
  identity_authorization_codes: "授权码，OAuth 流程内部状态",
  identity_tokens: "令牌，同上",
  /*
    ⚠️ 下面四张身份表**有读者，但没有「集合」这种读者。**

    它们只在某个人的第二因素 / 绑定流程里**按 user_id 单独读**（`getMfaStatus` /
    `listPasskeys` / `binding.ts` / `jit.ts`），或者只在一次校验里**被消费一次**
    （恢复码），从来不存在「列出全部」这个读法。把它们开成集合等于凭空造出一个
    「遍历所有人的凭据元数据」的入口 —— 那不是现在需要的对外形状。
  */
  identity_links: "本地用户 ↔ 远端身份映射，按 user_id 单独读，没有对外列表读者",
  identity_totp_credentials: "TOTP 凭据，只在某个人的第二因素流程里按 user_id 读",
  identity_recovery_codes: "恢复码，只在一次校验里被消费一次，从不列出",
  identity_webauthn_credentials: "通行密钥，按 user_id 列表（MFA 流程内部），不对外成集",
  keyring_entries: "⚠️ **刻意不接**：把它开成集合等于给「读出钥匙材料」造了一条通用路径",
  /*
    ⚠️ **`site_settings` 是「想清楚了、决定不接」，不是「还没来得及」。**

    完整理由写在 `docs/data-contract.md` §10，一句话版本：它是**键值表**
    （`key → jsonb value`），不是行集合。要做成集合，契约的 `fields` 必须从
    `lib/settings/registry.ts` 的 `SETTINGS` + `SECRET_CONTROLS` 派生 ——
    而契约文件必须能被纯 Node 脚本加载，**不许拖进设置域的实现**（上面那条
    「契约文件零依赖」正是在守这一条）。两者直接冲突。

    即便绕开这一条，键值表也不适合 `CollectionDescriptor`：每一项设置的值是
    **各自不同形状的 JSON**，而 `fields` 是 `键 → FieldSpec` 的静态映射。
    硬套的结果会是第二个「哪条设置是密钥、哪条能公开」的真相来源 ——
    而 `registry.ts` 当初就是为了消灭这件事才存在的。

    📌 真要给设置一个对外界面，正确的做法是**在设置域里**（`lib/settings/`）
    做一个从 `SETTINGS` 派生的读接口，而不是在 data 层重写一份。
  */
  site_settings: "键值表，不是行集合 —— 见 docs/data-contract.md §10（刻意不接）",
};

/** 连接表 —— 它们没有独立的对外身份，跟着两侧的集合走。 */
const JOIN_TABLES = new Set([
  "article_column_entries",
  "article_categories",
  "article_tags",
  "article_related",
  "comment_media",
  "moment_media",
]);

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main() {
  let failed = 0;

  /* ---- 自检 ------------------------------------------------------------ */

  console.log("自检（判定逻辑先跑一组已知答案的用例）");

  for (const test of SELF_TESTS) {
    let ok = false;

    try {
      ok = test.run();
    } catch {
      ok = false;
    }

    console.log(`  ${ok ? "✓" : "✗"} ${test.name}`);

    if (!ok) {
      console.log(`      它防的是：${test.why}`);
      failed += 1;
    }
  }

  if (failed > 0) {
    console.error(
      "\n✗ 自检没过 —— 判定逻辑本身坏了，下面的结果不可信。先修它。",
    );
    process.exit(1);
  }

  /* ---- 契约与取数对不对得上 -------------------------------------------- */

  const { COLLECTIONS } = await import("@/lib/data/collections");
  const { ADAPTERS, claimedTableNames } = await import("@/lib/data/adapters");

  console.log("\n契约 ↔ 取数");

  const problems: string[] = [];

  for (const contract of COLLECTIONS) {
    const hasAdapter = contract.id in ADAPTERS;

    for (const problem of contractProblems(
      contract as unknown as ContractLike,
      hasAdapter,
    )) {
      problems.push(problem);
    }
  }

  // 反方向：有取数实现却没有契约 —— 「偷偷接了一个集合」
  for (const id of Object.keys(ADAPTERS)) {
    if (!COLLECTIONS.some((entry) => entry.id === id)) {
      problems.push(
        `adapters.ts 里有「${id}」，但 collections.ts 里没有它的契约 —— ` +
          "没有契约的集合等于没有对外形状，那条路是绕过投影的。",
      );
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.log(`  ✗ ${problem}`);
    failed += problems.length;
  } else {
    console.log(`  ✓ ${COLLECTIONS.length} 个集合，契约与取数一一对应`);
  }

  /* ---- 对外形状快照 ---------------------------------------------------- */

  const update = process.argv.includes("--update");

  console.log(`\n对外形状快照${update ? "（--update：会写入变更）" : ""}`);

  for (const contract of COLLECTIONS) {
    const shapeProblems = checkShape(
      contract as unknown as {
        id: string;
        version: number;
        fields: Record<string, Record<string, unknown>>;
      },
      update,
    );

    if (shapeProblems.length > 0) {
      for (const problem of shapeProblems) console.log(`  ${problem}`);
      // ⚠️ 带 ℹ️ 的那条只是提示（没改形状却 bump 了版本号），不算失败 ——
      // 「误报会让人开始不信这个脚本，而一个不被信的守卫等于没有」。
      failed += shapeProblems.filter((problem) => !problem.startsWith("ℹ️")).length;
    } else {
      console.log(`  ✓ ${contract.id}（v${contract.version}）`);
    }
  }

  /* ---- 契约文件零依赖 -------------------------------------------------- */

  console.log("\n契约文件零依赖");

  for (const name of readdirSync(DATA_DIR)) {
    if (!name.endsWith(".ts") || !isContractFile(name)) continue;

    const imports = importedModules(readFileSync(join(DATA_DIR, name), "utf8"));
    const bad = imports.filter((module) =>
      FORBIDDEN_IN_CONTRACT.some((forbidden) => module.startsWith(forbidden)),
    );

    if (bad.length > 0) {
      console.log(`  ✗ ${name} 依赖了 ${bad.join("、")}`);
      failed += 1;
    } else {
      console.log(`  ✓ ${name}`);
    }
  }

  /* ---- 每一张表都要有交代 ---------------------------------------------- */

  const claimed = new Set(claimedTableNames());
  const tables = allTableNames();

  const pending = tables.filter(
    (name) => !claimed.has(name) && !(name in NOT_PLANNED) && !JOIN_TABLES.has(name),
  );

  console.log(`\n表的交代（schema 里 ${tables.length} 张）`);
  console.log(`  ✓ 已被取数层认领：${tables.filter((t) => claimed.has(t)).length} 张`);

  if (pending.length > 0) {
    console.log(
      `  ⚠️ 还没接、也还没决定：${pending.length} 张 —— **这是一份欠账，不是允许**`,
    );

    for (const name of pending) {
      console.log(`      · ${name}`);
    }
  } else {
    console.log("  ✓ 没有悬着的表");
  }

  console.log(
    `  ℹ️ 明确不打算接：${Object.keys(NOT_PLANNED).length} 张 · 连接表：${JOIN_TABLES.size} 张`,
  );

  /* ---------------------------------------------------------------------- */

  if (failed > 0) {
    console.error(`\n✗ 有 ${failed} 处问题。`);
    process.exit(1);
  }

  console.log("\n✓ 数据契约干净。");
}

main().catch((error) => {
  console.error("✗ 出错了：", error);
  process.exit(1);
});
