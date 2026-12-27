/**
 * 校验「用户数据只能经统一出口访问」这条边界。
 *
 *   pnpm check:identity
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这条边界是站主明确定下的
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 原话：「全部的用户数据应当通过用户中心自己的对外 API 模块访问，**禁止任何外部
 * 模块直接访问用户中心**。」
 *
 * 落到代码上是两条：
 *
 *   1. `users` 表的直接查询，只允许出现在**用户中心自己的代码**里 ——
 *      `lib/services/users.ts`（数据服务）与 `lib/auth/`（认证与会话）。
 *   2. `identity_*` 表的直接查询，只允许出现在 `lib/identity/` 下。
 *
 * ⚠️ **注意第 1 条把身份中心也管住了。** 这不是笔误：本站用户中心与统一身份中心
 * 是两个主体，两者之间也走 API。它确实拦下过真代码 —— `lib/identity/jit.ts`
 * 的第一版直接 `insert` 了那张表，而这个脚本当场报了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么有一段自检（开头的 SELF_TESTS）
 * ══════════════════════════════════════════════════════════════════════════
 * 一个写坏的正则会让脚本**永远通过**，而「永远通过」与「真的没问题」在输出上
 * 一模一样 —— 一条在最需要它的那天不出声的检查，比没有检查更坏。
 *
 * 自检在这里已经抓到过两次自己的缺陷（都是漏报），后来又抓到一次**误报**：
 * 一段块注释的续行（不以 `*` 开头）里提到了表名，被当成了代码。
 * **误报和漏报都要修** —— 误报会让人开始不信这个脚本，而一个不被信的守卫
 * 等于没有。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个脚本不做的事
 * ══════════════════════════════════════════════════════════════════════════
 * 它只看**表级**的直接访问。管不了「用原生 SQL 拼一个查询」—— 那种写法在 grep
 * 眼里与普通字符串没有区别。这层边界终究靠人守，脚本只是让**最常见的那种走捷径**
 * 在 CI 里当场报错。
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, sep } from "node:path";

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

/* -------------------------------------------------------------------------- */
/* 规则                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 表级访问的形状。
 *
 * ⚠️ **这条正则在同一次里被自检修过两遍，两次都是漏报：**
 *
 *  1. 第一版只列了 `from/insert/update/delete`，于是 `getCurrentUser` 里的
 *     `.innerJoin(users, …)` 被整个漏掉 —— 那次扫描只报出 1 处越界，实际有 2 处。
 *  2. 第二版补上了 join 系列，但结尾仍写死 `\)`，于是
 *     `innerJoin(users, eq(…))` 这种**表名后面跟逗号**的写法还是匹配不到。
 *
 * 所以结尾是 `[,)]` 而不是 `\)`：`from(users)` 与 `innerJoin(users, …)` 都要认。
 * （`from(usersTable)` 不会误判 —— 表名后面是字母，不是逗号也不是右括号。）
 *
 * `identity[A-Z]…` 是**通配**的，不列具体表名 —— 将来加一张 `identity_foo`
 * 不需要回来改这个脚本。而「加表时忘了改脚本」的代价恰恰是「新表不受管辖」。
 */
const ACCESS_PATTERN =
  /\b(?:from|insert|update|delete|innerJoin|leftJoin|rightJoin|fullJoin)\s*\(\s*(users|identity[A-Z][A-Za-z]*|keyring[A-Z][A-Za-z]*)\s*[,)]/g;

/**
 * 「用户中心」自己的代码 —— **只有这些地方可以碰 `users` 表**。
 *
 * ── 为什么 `lib/auth/` 也算「用户中心」────────────────────────────────────
 * 因为会话本来就是用户中心的一部分：`sessions` 与 `users` 同属一个域，而
 * `getCurrentUser` 要靠 `.innerJoin(users, …)` 一次取回「这个令牌对应谁」。
 *
 * 那一处**挪不走** —— 拆成「先查 session、再查 user」会让每次请求多一次库查询，
 * 而那个函数是无缓存、每请求必跑的。**一个把人逼到损害核心路径的边界，是边界
 * 划错了，该改的是边界。**
 *
 * 所以真正的分界不是「哪个文件」，而是**哪个域**：认证与会话属于用户中心；
 * 稿件、评论、瞬息、统一身份中心，都是它的外部。
 */
const USERS_TABLE_OWNER = "lib/services/users.ts";
const AUTH_DIR_PREFIX = "lib/auth/";

/** 只有这个目录下的文件可以碰 `identity_*` 表。 */
const IDENTITY_DIR_PREFIX = "lib/identity/";

/**
 * 只有这个目录下的文件可以碰 `keyring_*` 表。
 *
 * ⚠️ 这张表里放的是**真正的钥匙材料**（包过的），它比 `users` 与 `identity_*`
 * 还要靠下 —— 那两者都是被它保护的。所以它**从第一天起就要有边界**，
 * 而不是等出了事再补：一份散落在各处的「谁都能读钥匙」的代码，事后收口要难得多。
 *
 * ⚠️ 它的规则写在这里，而不是新开一个 `check:keyring` 脚本：这个脚本的名字
 * 虽然叫「身份边界」，但它的判据早就是「**哪张敏感表归哪个域**」——
 * 见 `USERS_TABLE_OWNER` 上面那段（「真正的分界不是哪个文件，而是哪个域」）。
 * 再开一个脚本只会让「敏感表的名单」有两个住处，而漏改一处不会有任何报错。
 */
const KEYRING_DIR_PREFIX = "lib/keyring/";

/**
 * 存量豁免 —— **这不是「允许」，是「还没还的账」。**
 *
 * 每一条都要写清为什么现在不还、还的时候要做什么。守卫每次运行都会把它们
 * **打印出来**（不静默）：一份看不见的豁免清单，与「边界是干净的」在输出上
 * 长得一模一样 —— 那恰恰是这个脚本要防的事。
 *
 * 收窄方式：精确到「文件 + 那一行的片段」，不是整个文件。豁免整个文件的话，
 * 同一个文件里将来新增的越界会一起被放过。
 *
 * 📌 想加一条豁免就得改这个脚本、并写下理由 —— 那点摩擦是刻意的。
 */
const LEGACY_EXEMPTIONS: ReadonlyArray<{
  file: string;
  snippet: string;
  reason: string;
}> = [
  {
    file: "lib/services/comments.ts",
    snippet: ".leftJoin(users, AVATAR_ON)",
    reason:
      "评论列表要显示作者头像，现在直接 join users（4 处同一形状）。收口需要一个「按一组 id 批量取头像」的服务函数 —— 那会动到评论的读路径，单独排一轮，不在 P0 里顺手做。",
  },
];

/* -------------------------------------------------------------------------- */
/* 剥注释                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 把源码逐行处理，返回**只剩代码**的那些行。
 *
 * ── 为什么要跟踪块注释状态（而不是逐行判行首）─────────────────────────────
 * 第一版只看行首是不是 `//` / `*` / `/*`。那漏掉了**不以 `*` 开头的块注释续行** ——
 * 而中文注释经常那样写（`* 连行都带星号` 只是习惯，不是语法要求）。
 *
 * 于是 `jit.ts` 里一句解释「第一版直接 insert 了那张表」的注释被当成了真代码，
 * 报出一处不存在的越界。**误报与漏报一样要修**：一个开始被怀疑的守卫，
 * 迟早会被绕过去。
 *
 * ⚠️ **刻意不剥行内注释。** 因为 `//` 出现在字符串里是常事（URL 就是），
 * 而把 `https://…` 之后的内容当成注释切掉，会漏掉同一行后面的真实访问。
 * 宁可留着「行尾注释里的表名被误报」这点小噪音 —— 误报会有人来吵，
 * 而漏报没人看得见。
 */
function codeLines(source: string): string[] {
  const result: string[] = [];
  let inBlockComment = false;

  for (const rawLine of source.split("\n")) {
    const trimmed = rawLine.trimStart();

    if (inBlockComment) {
      // 这一行还在块注释里。找结束标记；找不到就整行丢弃。
      if (trimmed.includes("*/")) {
        inBlockComment = false;
        // `*/` 之后可能还有代码，但那种写法极少 —— 保守起见整行丢弃，
        // 代价是「注释结束后同一行的访问」会被漏掉。见下面 SELF_TESTS 里的说明。
      }
      result.push("");
      continue;
    }

    if (trimmed.startsWith("//") || trimmed.startsWith("*")) {
      result.push("");
      continue;
    }

    if (trimmed.startsWith("/*")) {
      // 块注释开始。同一行里 `*/` 就闭合的情况（单行块注释）直接丢弃这一行。
      if (!trimmed.includes("*/")) inBlockComment = true;
      result.push("");
      continue;
    }

    result.push(rawLine);
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* 判断逻辑 —— 自检与扫描**共用这一份**                                          */
/* -------------------------------------------------------------------------- */

/** 这一行（**已经剥过注释**）、在这个文件里，算不算越界。返回越界的表名。 */
function breachesIn(relPath: string, codeLine: string): string[] {
  if (codeLine.trim().length === 0) return [];
  if (isLegacyExempt(relPath, codeLine)) return [];

  const breached: string[] = [];
  ACCESS_PATTERN.lastIndex = 0;

  let matched: RegExpExecArray | null;
  while ((matched = ACCESS_PATTERN.exec(codeLine)) !== null) {
    const table = matched[1];

    let allowed: boolean;

    if (table === "users") {
      allowed = relPath === USERS_TABLE_OWNER || relPath.startsWith(AUTH_DIR_PREFIX);
    } else if (table.startsWith("keyring")) {
      allowed = relPath.startsWith(KEYRING_DIR_PREFIX);
    } else {
      allowed = relPath.startsWith(IDENTITY_DIR_PREFIX);
    }

    if (!allowed) breached.push(table);
  }

  return breached;
}

/** 这一行是不是登记过的存量豁免（文件 + 片段都要对上）。 */
function isLegacyExempt(relPath: string, line: string): boolean {
  return LEGACY_EXEMPTIONS.some(
    (entry) => entry.file === relPath && line.trim().includes(entry.snippet),
  );
}

/** 把一段源码按上面的规则走一遍，返回越界的表名（自检与扫描都走这里）。 */
function breachesInSource(relPath: string, source: string): string[] {
  return codeLines(source).flatMap((line) => breachesIn(relPath, line));
}

/* -------------------------------------------------------------------------- */
/* 自检                                                                        */
/* -------------------------------------------------------------------------- */

const SELF_TESTS: ReadonlyArray<{
  source: string;
  file: string;
  shouldFlag: boolean;
  why: string;
}> = [
  {
    source: "const rows = await db.select().from(users).where(ok);",
    file: "lib/services/posts.ts",
    shouldFlag: true,
    why: "业务服务层直接查 users",
  },
  {
    source: "const rows = await db.select().from(users).where(ok);",
    file: "lib/services/users.ts",
    shouldFlag: false,
    why: "users 表的主人可以查",
  },

  /*
    ⚠️ 密钥环这两条是**从第一天就写下的**。

    身份中心那两条规则是「先有了散落的直接查询、后来才补的守卫」，代价是得一串
    存量豁免。钥匙材料那张表没这个必要 —— 在它还没有任何调用方的时候把边界钉死，
    比事后收口便宜得多。
  */
  {
    source: "const rows = await db.select().from(keyringEntries).where(ok);",
    file: "lib/services/settings.ts",
    shouldFlag: true,
    why: "设置服务也不该直接读钥匙材料",
  },
  {
    source: "await db.update(keyringEntries).set({ status: 'retired' });",
    file: "lib/keyring/store.ts",
    shouldFlag: false,
    why: "密钥环自己的模块可以碰自己的表",
  },
  {
    source: "await db.insert(identityClients).values({});",
    file: "lib/services/users.ts",
    shouldFlag: true,
    why: "用户中心也不该碰身份中心的表",
  },
  {
    source: "await db.update(identityTokens).set({ revokedAt: new Date() });",
    file: "lib/identity/tokens.ts",
    shouldFlag: false,
    why: "身份中心自己的服务层可以碰自己的表",
  },
  {
    source: "await db.delete(users).where(eq(users.id, id));",
    file: "lib/identity/directory.ts",
    shouldFlag: true,
    why: "身份中心读用户也要经 services/users.ts",
  },
  {
    source: "  // 这里不该直接 from(users)",
    file: "lib/services/posts.ts",
    shouldFlag: false,
    why: "整行注释不算违规",
  },
  {
    source: "  * 历史上这里写过 from(users)，后来收口了",
    file: "lib/services/posts.ts",
    shouldFlag: false,
    why: "带星号的块注释续行「不算」（靠行首判断就够了）",
  },
  {
    // ★ 这一条是这次修的：**不以 `*` 开头**的块注释续行。
    source: [
      "/*",
      "  说明一下：这个文件的第一版直接 insert(users)，守卫当场报了。",
      "*/",
      "const ok = 1;",
    ].join("\n"),
    file: "lib/identity/jit.ts",
    shouldFlag: false,
    why: "块注释的续行不以 * 开头时，也不该被当成代码（这条曾经误报过）",
  },
  {
    // 反方向：块注释**结束之后**的代码仍然要查 —— 否则上面那条可以靠
    // 「一旦进过块注释就永远闭嘴」来作弊。
    source: [
      "/*",
      "  一段说明",
      "*/",
      "await db.delete(users).where(eq(users.id, id));",
    ].join("\n"),
    file: "lib/services/posts.ts",
    shouldFlag: true,
    why: "块注释之后的代码照样要查",
  },
  {
    source: ".innerJoin(users, eq(sessions.userId, users.id))",
    file: "lib/auth/session.ts",
    shouldFlag: false,
    why: "会话层属于用户中心，join users 是它的分内事",
  },
  {
    source: ".innerJoin(users, eq(articles.authorId, users.id))",
    file: "lib/services/articles.ts",
    shouldFlag: true,
    why: "业务层 join users 仍然越界",
  },
  {
    source: "const list = await listUsers();",
    file: "lib/services/posts.ts",
    shouldFlag: false,
    why: "普通的函数名不该被误判",
  },
  {
    source: "import { users } from '@/lib/db/schema';",
    file: "lib/services/posts.ts",
    shouldFlag: false,
    why: "只 import 表引用、没有查询，不算越界（真正的查询会在别处现形）",
  },
];

for (const test of SELF_TESTS) {
  const flagged = breachesInSource(test.file, test.source).length > 0;
  if (flagged !== test.shouldFlag) {
    console.error("✗ 守卫自检失败 —— 它现在会给出错误的判定：");
    console.error(`    用例：${test.source.replace(/\n/g, " ⏎ ")}`);
    console.error(`    文件：${test.file}`);
    console.error(`    期望：${test.shouldFlag ? "报违规" : "放行"}（${test.why}）`);
    console.error(`    实际：${flagged ? "报违规" : "放行"}`);
    console.error("  修好判定逻辑再跑 —— 这个脚本现在不可信。\n");
    process.exit(1);
  }
}

/* -------------------------------------------------------------------------- */
/* 扫描                                                                        */
/* -------------------------------------------------------------------------- */

function walk(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      found.push(full);
    }
  }
  return found;
}

type Violation = {
  file: string;
  line: number;
  text: string;
  table: string;
};

const violations: Violation[] = [];
let scanned = 0;

for (const file of walk(SRC_DIR)) {
  // 相对 `src/` 的 posix 风格路径，用来跟白名单比。
  const rel = relative(SRC_DIR, file).split(sep).join("/");
  const source = readFileSync(file, "utf8");
  scanned += 1;

  const lines = codeLines(source);

  lines.forEach((codeLine, index) => {
    for (const table of breachesIn(rel, codeLine)) {
      violations.push({
        file: rel,
        line: index + 1,
        text: source.split("\n")[index]?.trim() ?? "",
        table,
      });
    }
  });
}

/* -------------------------------------------------------------------------- */
/* 结果                                                                        */
/* -------------------------------------------------------------------------- */

if (violations.length === 0) {
  console.log(
    `✓ 身份边界干净（扫了 ${scanned} 个文件，自检 ${SELF_TESTS.length} 条通过）`,
  );

  // 豁免清单每次都打 —— 见 LEGACY_EXEMPTIONS 上的说明。
  if (LEGACY_EXEMPTIONS.length > 0) {
    console.log(
      `\n  ⚠️ 其中 ${LEGACY_EXEMPTIONS.length} 条是**存量豁免**，它们并不干净：`,
    );
    for (const entry of LEGACY_EXEMPTIONS) {
      console.log(`     ${entry.file} —— ${entry.snippet}`);
      console.log(`       ${entry.reason}`);
    }
    console.log("");
  }

  process.exit(0);
}

console.error(`\n✗ 发现 ${violations.length} 处越界访问：\n`);
for (const v of violations) {
  console.error(`  ${v.file}:${v.line}`);
  console.error(`    ${v.text}`);
  console.error(
    `    → 直接访问了 ${v.table}，` +
      (v.table === "users"
        ? `用户数据要经 ${USERS_TABLE_OWNER} 或 lib/auth/ 下的服务层`
        : "身份数据要经 lib/identity/ 下的服务层"),
  );
  console.error("");
}
console.error(
  "站主的规矩：用户数据只能经用户中心自己的对外 API 模块访问，任何外部模块都不许直接碰。",
);
console.error("若这处访问是合理的，请把它挪进对应的服务层，而不是放宽这个脚本。\n");

process.exit(1);
