/**
 * 页面模板管线探针。
 *
 *   npx tsx scripts/probe-app-templates.ts
 *
 * 环境与副作用：
 *   - 纯函数：不连数据库、不联网、不写任何文件（只读 `src/app-templates` 与生成产物）
 *   - 无夹具，无清理
 *   - 成功条件：全部断言通过，退出码 0
 *
 * 探针覆盖的两件事：
 *
 * 1. 产物与 YAML 一致：现场重新生成一遍，与已提交的 `PAGE_TEMPLATE_BUNDLE` 逐字段
 *    比较；每个内嵌 hash 与原文重算的 SHA-256 摘要一致。
 * 2. 校验真的能判红：未知键、非法 body、未登记的表单 route、http iframe、超限文件、
 *    重复键、自定义标签等逐条构造，必须被拒绝；合法样例必须被放行。
 *
 * 模板管线的失败大多不报错：一条 YAML 写坏只在页面上表现为「该功能已关闭」，而
 * 产物与 YAML 不同步则要等到注册表 hash 判据拒绝才发现。第 2 组尤其重要，只有正向
 * 样例的校验器无法区分「校验通过」与「校验什么都没做」。
 */

import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  computeAppManifestHash,
  hashTemplateText,
  HASH_PATTERN,
  parseTemplateYaml,
  TEMPLATE_MAX_FILE_BYTES,
  templateOwnershipError,
  type PageTemplate,
} from "../src/lib/apps/template-schema";
import {
  PAGE_TEMPLATE_BUNDLE,
  TEMPLATE_BUNDLE_APP_VERSION,
  TEMPLATE_BUNDLE_GENERATED_AT,
} from "../src/lib/apps/templates.generated";
import { buildTemplateBundle, listTemplateFiles } from "./gen-app-templates";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE_ROOTS = ["app-templates", "site-plugins"].map((name) => join(ROOT, "src", name));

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

function rejected(label: string, text: string, fragment?: string): void {
  const result = parseTemplateYaml(text);
  const message = result.ok ? "被放行了" : result.message;
  ok(
    label,
    !result.ok && (fragment === undefined || message.includes(fragment)),
    result.ok ? "被放行了" : `实际报错：${message}`,
  );
}

function accepted(label: string, text: string, kind: "page-template" | "rosetta"): void {
  const result = parseTemplateYaml(text);
  ok(
    label,
    result.ok && result.kind === kind,
    result.ok ? `kind = ${result.kind}` : `被拒绝了：${result.message}`,
  );
}

// 样例

const BASE_TEMPLATE = `schema: icerya.page-template/v1
id: demo.one
label: 演示
owner: demo
version: 1
body: TOP
chrome:
  siteChrome: true
  width: content
blocks: []
`;

function replaceOnce(text: string, from: string, to: string): string {
  return text.includes(from) ? text.replace(from, to) : text;
}

/** article 档 + 目录。两个字段都是本轮新增，各有一条独立判据。 */
const ARTICLE_TEMPLATE = replaceOnce(
  BASE_TEMPLATE,
  "width: content",
  "width: article\n  toc: true",
);

const CUSTOM_TEMPLATE = `schema: icerya.page-template/v1
id: demo.custom
label: 自定义正文
owner: demo
version: 1
body: CUSTOM
chrome:
  siteChrome: false
  width: wide
blocks:
  - type: body
    id: body
`;

const FORMS_TEMPLATE = `schema: icerya.page-template/v1
id: demo.forms
label: 表单模板
owner: demo
version: 2
description: 带组件、表单与 iframe 的样例。
body: HIDE
chrome:
  siteChrome: true
  width: content
blocks:
  - type: component
    id: linker.apply
    slots:
      rules: rules
  - type: form
    id: rules
  - type: iframe
    src: https://example.com/embed
    sandbox: allow-scripts
    height: 480
forms:
  rules:
    route: linker.form.rules
    label: 友链申请规范
    display: list
    empty: hidden
`;

const ROSETTA_DOCUMENT = `schema: icerya.rosetta/v1
id: linker.pages-v1
owner: linker
version: 1
steps:
  - action: create-page-from-setting
    setting: linker.path.index
    defaultPath: /links
    template: linker.index
    title: 友情链接
    subtitleSetting: linker.self.description
    status: published
  - action: delete-settings
    settings: [linker.path.index, linker.path.apply]
`;

// 1. 产物与 YAML 一致

function checkBundle(): void {
  section("生成产物与 YAML 一致");

  const fresh = buildTemplateBundle(ROOT);

  ok(
    "全部 YAML 通过生成脚本的校验",
    fresh.problems.length === 0,
    fresh.problems.join("\n          "),
  );

  ok(
    "现场生成结果与已提交产物逐字段一致",
    JSON.stringify(fresh.bundle) === JSON.stringify(PAGE_TEMPLATE_BUNDLE),
    "产物过期：执行 pnpm gen:templates 后提交",
  );

  ok(
    "生成时版本号与 package.json 一致",
    fresh.appVersion === TEMPLATE_BUNDLE_APP_VERSION,
    `${fresh.appVersion} ≠ ${TEMPLATE_BUNDLE_APP_VERSION}`,
  );

  ok(
    "生成时间可解析为 ISO 时间",
    !Number.isNaN(Date.parse(TEMPLATE_BUNDLE_GENERATED_AT)) &&
      TEMPLATE_BUNDLE_GENERATED_AT.includes("T"),
    TEMPLATE_BUNDLE_GENERATED_AT,
  );

  const files = TEMPLATE_ROOTS.flatMap((root) => listTemplateFiles(root).map((absolute) => ({ root, absolute })));
  ok(
    "扫描到的 YAML 数量与生成结果一致",
    files.length === fresh.fileCount,
    `${files.length} ≠ ${fresh.fileCount}`,
  );

  /*
    逐文件核对：每一份 YAML 都要在产物里找到同 id 的条目，且 hash 由该份原文算出。
    断言覆盖「生成之后有人手改了产物」与「生成之后有人手改了 YAML」两个方向。
  */
  const byTemplateId = new Map(
    PAGE_TEMPLATE_BUNDLE.flatMap((app) => app.templates.map((entry) => [entry.id, entry] as const)),
  );
  const byRosettaId = new Map(
    PAGE_TEMPLATE_BUNDLE.flatMap((app) => app.rosetta.map((entry) => [entry.id, entry] as const)),
  );

  let checkedFiles = 0;
  let fileProblems = 0;

  for (const { root, absolute } of files) {
    const relativePath = relative(root, absolute).split(sep).join("/");
    const text = readFileSync(absolute, "utf8");
    const parsed = parseTemplateYaml(text);

    if (!parsed.ok) {
      fileProblems += 1;
      console.log(`  ✗ ${relativePath} 解析失败：${parsed.message}`);
      continue;
    }

    checkedFiles += 1;
    const hash = hashTemplateText(text);
    const generated =
      parsed.kind === "page-template" ? byTemplateId.get(parsed.data.id) : byRosettaId.get(parsed.data.id);

    if (!generated || generated.hash !== hash) {
      fileProblems += 1;
      console.log(`  ✗ ${relativePath}：产物里找不到同 id 同 hash 的条目`);
      continue;
    }

    const appId = relativePath.split("/")[0];
    const ownershipProblem = templateOwnershipError(parsed.data.id, parsed.data.owner, appId);
    if (ownershipProblem !== null) {
      fileProblems += 1;
      console.log(`  ✗ ${relativePath}：${ownershipProblem}`);
    }
  }

  ok(
    `${checkedFiles} 份 YAML 都能在产物里找到同 hash 的条目`,
    fileProblems === 0,
    `${fileProblems} 份有问题`,
  );

  /*
    反方向：产物里的每一条都必须来自一份真实文件，且原文逐字节一致。缺少该断言时，
    一个删掉了文件却留在产物里的条目永远不会被发现。
  */
  let staleEntries = 0;
  for (const app of PAGE_TEMPLATE_BUNDLE) {
    for (const entry of app.templates) {
      const source = files
        .map(({ absolute }) => readFileSync(absolute, "utf8"))
        .find((text) => hashTemplateText(text) === entry.hash);
      if (source !== entry.yaml) staleEntries += 1;
    }
    for (const entry of app.rosetta) {
      const source = files
        .map(({ absolute }) => readFileSync(absolute, "utf8"))
        .find((text) => hashTemplateText(text) === entry.hash);
      if (source !== entry.yaml) staleEntries += 1;
    }
  }
  ok("产物里的原文都能在文件系统里找到（无残留条目）", staleEntries === 0, `${staleEntries} 条`);

  ok(
    "每条 hash 的形状是 sha256 加 64 位小写十六进制",
    PAGE_TEMPLATE_BUNDLE.every((app) =>
      [...app.templates, ...app.rosetta].every((entry) => HASH_PATTERN.test(entry.hash)),
    ),
  );

  const twice = buildTemplateBundle(ROOT);
  ok(
    "连续两次生成结果相同（顺序稳定）",
    JSON.stringify(twice.bundle) === JSON.stringify(fresh.bundle),
  );

  ok(
    "产物清单 hash 可复算",
    PAGE_TEMPLATE_BUNDLE.every((app) => {
      const manifest = computeAppManifestHash({
        appVersion: app.appVersion,
        templates: app.templates.map((entry) => ({ id: entry.id, hash: entry.hash })),
        rosetta: app.rosetta.map((entry) => ({ id: entry.id, hash: entry.hash })),
      });
      return HASH_PATTERN.test(manifest) && manifest !== app.appVersion;
    }),
  );
}

// 2. 系统内建模板

function checkSystemTemplates(): void {
  section("系统内建模板");

  const app = PAGE_TEMPLATE_BUNDLE.find((candidate) => candidate.appId === "system");
  ok("产物里有 system App", app !== undefined);

  if (!app) return;

  const ids = app.templates.map((entry) => entry.id).sort();
  ok(
    "内建模板 id 齐全",
    JSON.stringify(ids) ===
      JSON.stringify([
        "system.blank",
        "system.blocks",
        "system.default",
        "system.full-width",
      ]),
    JSON.stringify(ids),
  );

  const expectedChrome: Record<
    string,
    {
      siteChrome: boolean;
      width: "content" | "article" | "wide";
      toc: boolean;
      body: string;
    }
  > = {
    "system.default": {
      siteChrome: true,
      width: "content",
      toc: false,
      body: "TOP",
    },
    "system.full-width": {
      siteChrome: true,
      width: "wide",
      toc: false,
      body: "TOP",
    },
    "system.blank": {
      siteChrome: false,
      width: "content",
      toc: false,
      body: "TOP",
    },
    "system.blocks": {
      siteChrome: true,
      width: "article",
      toc: true,
      body: "HIDE",
    },
  };

  for (const entry of app.templates) {
    const parsed = parseTemplateYaml(entry.yaml);
    const expected = expectedChrome[entry.id];

    if (!parsed.ok || parsed.kind !== "page-template" || !expected) {
      ok(`${entry.id}：可解析`, false, parsed.ok ? "kind 不是页面模板" : parsed.message);
      continue;
    }

    ok(
      `${entry.id}：chrome 与 body 符合内建定义`,
      parsed.data.chrome.siteChrome === expected.siteChrome &&
        parsed.data.chrome.width === expected.width &&
        parsed.data.chrome.toc === expected.toc &&
        parsed.data.body === expected.body,
      JSON.stringify({
        chrome: parsed.data.chrome,
        body: parsed.data.body,
      }),
    );
  }

  /*
    三条独立的判据，不依赖上面的表格：表格抄错时仍会被抓到。
    块页面必须是 article 档且带目录，其余模板不带目录。
  */
  const parsedById = new Map<string, PageTemplate>();

  for (const entry of app.templates) {
    const parsed = parseTemplateYaml(entry.yaml);

    if (parsed.ok && parsed.kind === "page-template") {
      parsedById.set(entry.id, parsed.data);
    }
  }

  const blocksTemplate = parsedById.get("system.blocks");
  ok(
    "system.blocks 用 article 档版心",
    blocksTemplate?.chrome.width === "article",
    JSON.stringify(blocksTemplate?.chrome),
  );
  ok(
    "system.blocks 开启目录",
    blocksTemplate?.chrome.toc === true,
    JSON.stringify(blocksTemplate?.chrome),
  );
  ok(
    "其余内建模板保持关闭目录",
    ["system.default", "system.full-width", "system.blank"].every(
      (id) => parsedById.get(id)?.chrome.toc === false,
    ),
  );

  const blocks = app.templates.find((entry) => entry.id === "system.blocks");

  if (blocks) {
    const parsed = parseTemplateYaml(blocks.yaml);
    const forms =
      parsed.ok && parsed.kind === "page-template" ? parsed.data.forms : {};

    ok(
      "system.blocks 声明的表单指向块列表 route",
      forms.blocks?.route === "system.blocks",
      JSON.stringify(Object.keys(forms)),
    );
  }

  ok(
    "system 的清单版本与产物版本一致",
    app.appVersion === TEMPLATE_BUNDLE_APP_VERSION,
    `${app.appVersion} ≠ ${TEMPLATE_BUNDLE_APP_VERSION}`,
  );
}

// 3. 合法样例放行

function checkAccepted(): void {
  section("合法样例放行");

  accepted("最小模板", BASE_TEMPLATE, "page-template");
  accepted("body: CUSTOM 带一个 body 块", CUSTOM_TEMPLATE, "page-template");
  accepted("组件 / 表单 / iframe / slots 组合", FORMS_TEMPLATE, "page-template");
  accepted("规格里的 Rosetta 迁移样例", ROSETTA_DOCUMENT, "rosetta");
  accepted("article 档版心", ARTICLE_TEMPLATE, "page-template");

  const parsed = parseTemplateYaml(FORMS_TEMPLATE);
  const shapeDetail =
    parsed.ok && parsed.kind === "page-template"
      ? JSON.stringify({ blocks: parsed.data.blocks.length, forms: Object.keys(parsed.data.forms) })
      : parsed.ok
        ? `kind = ${parsed.kind}`
        : parsed.message;

  ok(
    "缺省字段落成显式形状",
    parsed.ok &&
      parsed.kind === "page-template" &&
      parsed.data.blocks.length === 3 &&
      Object.keys(parsed.data.forms).length === 1 &&
      parsed.data.description === "带组件、表单与 iframe 的样例。",
    shapeDetail,
  );

  const article = parseTemplateYaml(ARTICLE_TEMPLATE);
  ok(
    "article 档与 toc 落成显式值",
    article.ok &&
      article.kind === "page-template" &&
      article.data.chrome.width === "article" &&
      article.data.chrome.toc === true,
    article.ok && article.kind === "page-template"
      ? JSON.stringify(article.data.chrome)
      : article.ok
        ? article.kind
        : article.message,
  );

  const minimal = parseTemplateYaml(BASE_TEMPLATE);
  ok(
    "缺省 toc 落成 false",
    minimal.ok && minimal.kind === "page-template" && minimal.data.chrome.toc === false,
    minimal.ok && minimal.kind === "page-template"
      ? JSON.stringify(minimal.data.chrome)
      : minimal.ok
        ? minimal.kind
        : minimal.message,
  );
}

// 4. 非法样例判红

function checkRejected(): void {
  section("非法样例判红");

  rejected("未知顶层键被拒绝", `${BASE_TEMPLATE}extra: 1\n`, "extra");

  rejected(
    "未知 chrome 键被拒绝",
    replaceOnce(BASE_TEMPLATE, "width: content", "width: content\n  colour: red"),
    "colour",
  );

  rejected("body 取值非法被拒绝", replaceOnce(BASE_TEMPLATE, "body: TOP", "body: MIDDLE"), "body");

  rejected(
    "chrome.width 未知档位被拒绝",
    replaceOnce(BASE_TEMPLATE, "width: content", "width: middle"),
    "width",
  );

  rejected(
    "chrome.toc 非布尔被拒绝",
    replaceOnce(BASE_TEMPLATE, "width: content", "width: content\n  toc: yes"),
    "toc",
  );

  rejected("version 非正整数被拒绝", replaceOnce(BASE_TEMPLATE, "version: 1", "version: 0"), "version");

  rejected(
    "id 单段被拒绝",
    replaceOnce(BASE_TEMPLATE, "id: demo.one", "id: demo"),
    "id",
  );

  rejected(
    "未知 schema 标识被拒绝",
    replaceOnce(BASE_TEMPLATE, "icerya.page-template/v1", "icerya.page-template/v2"),
    "未知的 schema",
  );

  rejected(
    "body: CUSTOM 缺 body 块被拒绝",
    CUSTOM_TEMPLATE.replace("blocks:\n  - type: body\n    id: body\n", "blocks: []\n"),
    "仅包含一个 body 块",
  );

  rejected(
    "body: CUSTOM 两个 body 块被拒绝",
    `${CUSTOM_TEMPLATE}  - type: body\n    id: body\n`,
    "仅包含一个 body 块",
  );

  rejected(
    "body 非 CUSTOM 却带 body 块被拒绝",
    replaceOnce(BASE_TEMPLATE, "blocks: []", "blocks:\n  - type: body\n    id: body"),
    "只有 body: CUSTOM",
  );

  rejected(
    "form 块引用未声明的表单被拒绝",
    `${replaceOnce(BASE_TEMPLATE, "blocks: []", "blocks:")}\n  - type: form\n    id: missing\n`,
    "未在 forms 里声明",
  );

  rejected(
    "component slots 引用未声明的表单被拒绝",
    `${replaceOnce(BASE_TEMPLATE, "blocks: []", "blocks:")}\n  - type: component\n    id: linker.apply\n    slots:\n      rules: missing\n`,
    "未在 forms 里声明",
  );

  rejected(
    "forms.route 不在表单注册表中被拒绝",
    FORMS_TEMPLATE.replace("route: linker.form.rules", "route: demo.form.rules"),
    "route 不在表单注册表",
  );

  rejected(
    "iframe 使用 http 被拒绝",
    FORMS_TEMPLATE.replace("https://example.com/embed", "http://example.com/embed"),
    "https",
  );

  rejected(
    "iframe sandbox 为空被拒绝",
    FORMS_TEMPLATE.replace("sandbox: allow-scripts", 'sandbox: ""'),
    "sandbox",
  );

  rejected(
    "iframe height 越界被拒绝",
    FORMS_TEMPLATE.replace("height: 480", "height: 9000"),
    "height",
  );

  rejected(
    "超过 32KB 的文件在解析前被拒绝",
    `${BASE_TEMPLATE}# ${"x".repeat(TEMPLATE_MAX_FILE_BYTES)}\n`,
    "超过上限",
  );

  rejected(
    "重复的映射键被拒绝",
    replaceOnce(BASE_TEMPLATE, "label: 演示", "label: 演示\nlabel: 重复"),
    "YAML",
  );

  rejected("自定义标签被拒绝", `${BASE_TEMPLATE}tagged: !Foo bar\n`, "YAML");

  rejected("空文档被拒绝", "", "根节点");

  rejected(
    "Rosetta 同时写 subtitle 与 subtitleSetting 被拒绝",
    ROSETTA_DOCUMENT.replace(
      "    subtitleSetting: linker.self.description",
      "    subtitleSetting: linker.self.description\n    subtitle: 副标题",
    ),
    "只能写一个",
  );

  rejected(
    "Rosetta steps 为空被拒绝",
    ROSETTA_DOCUMENT.replace(/steps:[\s\S]*$/, "steps: []\n"),
    "steps",
  );
}

// 5. 归属校验

function checkOwnership(): void {
  section("归属校验");

  ok("owner 与目录一致时通过", templateOwnershipError("system.default", "system", "system") === null);
  ok("id 前缀与目录不一致时判红", templateOwnershipError("linker.index", "system", "system") !== null);
  ok("owner 与目录不一致时判红", templateOwnershipError("linker.index", "music", "linker") !== null);
  ok(
    "id 以目录名开头时通过（首段才是归属）",
    templateOwnershipError("linker.index", "linker", "linker") === null,
  );
}

checkBundle();
checkSystemTemplates();
checkAccepted();
checkRejected();
checkOwnership();

console.log(`\n结果：${pass} 通过，${fail} 失败`);

if (fail > 0) {
  process.exit(1);
}
