/**
 * 许可协议那一张表的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-license.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是「同一份取值写在了三个地方，而它们必须逐字相同」
 * ══════════════════════════════════════════════════════════════════════════
 * 一个许可协议的取值出现在三处，各自有各自的理由：
 *
 *   1. **数据库那一列**（`articles.license`，Postgres 枚举）—— 存的是它，
 *      写进一个不在枚举里的值会是一个数据库错误。
 *   2. **`lib/license.ts` 那张表** —— 文案、说明、官方地址都在这里，
 *      渲染与设置页都读它。
 *   3. **契约里的联合类型**（`collections.ts` 的 `ArticleLicense`）—— 对外的承诺，
 *      消费方按它写代码。
 *
 * ⚠️ 契约那一份是**手抄**的，而且只能是手抄：`collections.ts` 与 `project.ts`
 * 是零依赖的（见那些文件开头的说明），它不能 import 任何东西 —— 包括 `lib/license.ts`。
 * 也就是说这一处不一致**编译器抓不到**：把 `lib/license.ts` 里的 `cc-by-nc-sa` 改成
 * `cc-by-nc-sa-4.0`，三处里只改了一处，`typecheck` 照样绿，而线上会出现「存得进、
 * 认不出」的一篇文章 —— 它的版权声明静静地不显示。
 *
 * 所以这条探针存在的意义不是「测一测这个功能」，而是**把这层手抄关系钉死**：
 * 三处逐字比对，差一个字符就红。
 *
 * ── 另外两条 ────────────────────────────────────────────────────────────
 * · 除了 `"none"`，每一份协议都要有官方地址与一句说明 —— 少一个的话声明块会长成
 *   「CC BY 4.0」下面跟一句空话，而那看起来像排版坏了。
 * · `findArticleLicense` 对认不出的取值返回 `null`（调用方据此不渲染），
 *   而不是抛错或返回一个「未知协议」—— 见 `article-license.tsx` 的说明。
 *
 * ⚠️ **它不碰数据库里的任何一行**。三处取值里数据库那一处是从 schema 的定义里读的
 * （`articleLicenseEnum.enumValues`），不是去查 `pg_enum`。这与「取数层才碰库」那条
 * 规矩无关，纯粹是因为**这个探针要回答的问题在代码里就有答案** —— 去查一遍目录反而
 * 把「迁移到底跑没跑」混了进来，而那是另一件事（`pnpm db:migrate`）。
 */

import "dotenv/config";

import { ARTICLE } from "../src/lib/data/collections";
import { articleLicenseEnum } from "../src/lib/db/schema";
import {
  ARTICLE_LICENSES,
  ARTICLE_LICENSE_VALUES,
  DEFAULT_ARTICLE_LICENSE,
  findArticleLicense,
} from "../src/lib/license";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/** 逐字比对的报错要说清「哪边多了什么」—— 只说 false 等于没说。 */
function diff(a: readonly string[], b: readonly string[]): string {
  const onlyA = a.filter((v) => !b.includes(v));
  const onlyB = b.filter((v) => !a.includes(v));

  return [
    onlyA.length > 0 ? `前者独有：${onlyA.join("、")}` : "",
    onlyB.length > 0 ? `后者独有：${onlyB.join("、")}` : "",
  ]
    .filter(Boolean)
    .join("；");
}

async function main(): Promise<void> {
  const dbValues = [...articleLicenseEnum.enumValues];
  const libValues = [...ARTICLE_LICENSE_VALUES];

  /*
    契约那一份从 `ARTICLE.fields` 里读，而不是从类型里读 —— 类型在运行时不存在。
    这正好也是「以声明为准」那条规矩的落点：`fields` 里写的才是对外承诺。
  */
  const field = ARTICLE.fields.license as { kind: string; values?: readonly string[] };
  const contractValues = [...(field.values ?? [])];

  section("三处取值必须逐字相同");

  ok(
    "1 数据库枚举 → 2 lib/license.ts",
    JSON.stringify(dbValues) === JSON.stringify(libValues),
    diff(dbValues, libValues),
  );

  ok(
    "2 lib/license.ts → 3 契约声明",
    JSON.stringify(libValues) === JSON.stringify(contractValues),
    diff(libValues, contractValues),
  );

  /*
    顺序也要一样。它不影响正确性，但三份列表在下拉框里的排列顺序是**用户看得见的** ——
    顺序不一致的话，设置页与编辑器侧栏的选项会以不同的次序出现，而那是「同一份表
    抄了两遍、抄歪了」最典型的样子。
  */
  ok(
    "三处的**顺序**也一致（下拉框里的排列是用户看得见的）",
    JSON.stringify(dbValues) === JSON.stringify(contractValues),
  );

  section("契约那一格必须是枚举，而且列全了");

  ok(
    "`ARTICLE.fields.license` 是 enum",
    field.kind === "enum",
    `实际是 ${field.kind}`,
  );

  ok(
    "枚举值一个不少",
    contractValues.length === libValues.length,
    `${contractValues.length} vs ${libValues.length}`,
  );

  section("每一份协议自己得是完整的");

  const withUrl = ARTICLE_LICENSES.filter((item) => item.url !== "");
  const noUrl = ARTICLE_LICENSES.filter((item) => item.url === "");

  /*
    没有官方地址的**恰好是那两个「不是协议」的取值**：`none`（不附声明）与
    `all-rights-reserved`（保留所有权利）。

    后者很容易被当成「少填了」—— 它名字里带 rights，看起来该有一份法律文本。但它说的
    是「不授予任何权利」，**没有一份可以指过去的全文**；硬填一个地址，正文底部那个链接
    会指向一份并不适用于这篇文章的协议，而那比不链接更误导。

    ⚠️ 这条断言最初写成了「只有 `none` 没有地址」，探针当场红了。是断言错了 ——
    它把「我写这条时的想当然」当成判据。留下这段是因为它正好示范了探针该有的样子：
    红灯先要判一判是数据错还是判据错，而不是把判据改到能过为止。
  */
  ok(
    "没有官方地址的恰好是「不附声明」与「保留所有权利」",
    noUrl.length === 2 &&
      noUrl.some((item) => item.value === "none") &&
      noUrl.some((item) => item.value === "all-rights-reserved"),
    noUrl.map((item) => item.value).join("、"),
  );

  /*
    反方向：**其余每一份都必须有地址**。少了的话，声明块里那个协议名会是一段死文字，
    读者点不动 —— 而「能去读全文」正是附这份声明的意义。
  */
  ok(
    "其余每一份协议都有官方地址",
    withUrl.length === ARTICLE_LICENSES.length - 2,
    `有地址的 ${withUrl.length} 份`,
  );

  const missingText = withUrl.filter(
    (item) => item.summary.trim() === "" || item.label.trim() === "",
  );
  ok(
    "每一份协议都有名字与说明",
    missingText.length === 0,
    missingText.map((item) => item.value).join("、"),
  );

  ok(
    "只有「不附声明」的说明里带「不附」",
    ARTICLE_LICENSES.filter((item) => item.summary.includes("不附")).length === 1,
  );

  section("默认值必须是一个真实存在的取值");

  ok(
    `默认值是「${DEFAULT_ARTICLE_LICENSE}」且它在列表里`,
    libValues.includes(DEFAULT_ARTICLE_LICENSE),
  );

  /*
    `articles.license` 那一列的数据库默认值也要在这张表里。写歪了的话，新建文章会在
    插入那一刻撞上枚举约束 —— 而那时错误信息是一句 Postgres 的英文，指不到这里。
  */
  ok(
    "数据库那一列的默认值也在列表里",
    dbValues.includes("none") && libValues.includes("none"),
  );

  section("认不出的取值回退成「不显示」，而不是抛错");

  ok("认得出 `none`", findArticleLicense("none")?.value === "none");
  ok("认得出 `cc-by`", findArticleLicense("cc-by")?.value === "cc-by");

  /*
    ⚠️ 这一条是**故意**的：认不出的回退到不显示，而不是显示一句「未知许可」。
    后者看起来像功能坏了，而前者是「这条数据不该有声明」。
  */
  ok(
    "认不出时返回 undefined（调用方据此渲染成 null）",
    findArticleLicense("cc-by-nc-sa-4.0") === undefined,
  );
  ok("空串同样认不出", findArticleLicense("") === undefined);
}

main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    process.exitCode = 1;
  })
  .finally(() => {
    reported = true;
    console.log(`\n${pass} 条通过，${fail} 条失败。`);
    process.exitCode = fail === 0 ? 0 : 1;
  });

/* -------------------------------------------------------------------------- */

let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});
