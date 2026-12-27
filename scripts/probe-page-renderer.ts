/**
 * 页面渲染器的纯函数探针。
 *
 *   npx tsx scripts/probe-page-renderer.ts
 *
 * 验证渲染器里容易写错、又难以从页面上看出的五组判断：
 *
 *   1. 正文四档的排布：HIDE 不排正文、TOP 与 BOTTOM 的前后、CUSTOM 不自动排，
 *      且 `type: body` 只在 CUSTOM 下有效。
 *   2. 表单空值隐藏：`empty: hidden` 且值为空时整块隐藏，`shown` 照常渲染。
 *   3. 规范列表的前台顺序：检查 `renderView()` 产出的 React 元素树，不渲染 DOM。
 *   4. iframe 的安全边界：非 https 或空 sandbox 不渲染；渲染时固定带
 *      `referrer-policy: no-referrer` 与 `loading: lazy`。
 *   5. 版心宽度与页面目录、标题与副标题开关：三档宽度、目录的渲染条件、页头两项的
 *      显示决定。
 *
 * 另外读取 `src/app-templates/linker/*.yml` 与 `system/blocks.yml`，核对模板声明
 * （只读仓库文件）。
 *
 * 本探针不联网、不读数据库、不写任何文件。模板是否合法（schema、owner、hash）
 * 由模板管线校验，此处只覆盖渲染侧。
 *
 * 表单侧只加载 `page-form-values` 与 `forms/linker-rules`：页面表单注册表会牵入
 * 块编辑器的浏览器依赖，本探针不经过该注册表。
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import * as React from "react";
import { parse as parseYaml } from "yaml";

import { LINKER_RULES_FORM } from "../src/lib/apps/forms/linker-rules";
import {
  emptyPageFormValue,
  isEmptyPageFormValue,
  LINKER_RULES_FORM_ROUTE,
  MAX_PAGE_RULE_ITEMS,
  MAX_PAGE_RULE_MARKDOWN,
  validatePageFormValue,
} from "../src/lib/apps/page-form-values";
import {
  hasPageHeader,
  iframeRenderProps,
  isPermittedIframeBlock,
  PAGE_TEMPLATE_WIDTHS,
  pageContentParts,
  pageContentWidthRem,
  pageHeaderParts,
  shouldRenderBodyBlock,
  shouldRenderPageToc,
  shouldRenderTemplateForm,
} from "../src/lib/apps/page-render-plan";
import {
  isPageFormRoute,
  PAGE_FORM_ROUTE_IDS,
} from "../src/lib/apps/page-form-routes";

/* 断言                                                                      */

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
  console.log(`\n${name}`);
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/* React 元素树（不渲染 DOM）                                                */

/** 从元素树按顺序收集 `content` 为字符串的组件（即 Markdown 的入参）。 */
function markdownContentsOf(node: React.ReactNode): string[] {
  const found: string[] = [];

  React.Children.forEach(node, (child) => {
    if (!React.isValidElement(child)) return;

    const props = child.props as Record<string, unknown>;

    if (typeof props.content === "string") {
      found.push(props.content);
      return;
    }

    found.push(...markdownContentsOf(props.children as React.ReactNode));
  });

  return found;
}

/* 正文四档                                                                  */

function checkBodyPlacement(): void {
  section("正文四档的排布");

  ok(
    "HIDE 只排内容块，不排正文",
    sameJson(pageContentParts("HIDE"), ["blocks"]),
    JSON.stringify(pageContentParts("HIDE")),
  );

  ok(
    "TOP 正文在内容块之前",
    sameJson(pageContentParts("TOP"), ["body", "blocks"]),
    JSON.stringify(pageContentParts("TOP")),
  );

  ok(
    "BOTTOM 正文在内容块之后",
    sameJson(pageContentParts("BOTTOM"), ["blocks", "body"]),
    JSON.stringify(pageContentParts("BOTTOM")),
  );

  ok(
    "CUSTOM 不自动排正文",
    sameJson(pageContentParts("CUSTOM"), ["blocks"]),
    JSON.stringify(pageContentParts("CUSTOM")),
  );

  ok("只有 CUSTOM 允许 body 块", shouldRenderBodyBlock("CUSTOM"));

  ok(
    "其余三档不允许 body 块",
    !shouldRenderBodyBlock("HIDE") &&
      !shouldRenderBodyBlock("TOP") &&
      !shouldRenderBodyBlock("BOTTOM"),
  );
}

/* 版心宽度与目录                                                            */

function checkWidthsAndToc(): void {
  section("版心宽度与目录");

  ok("content 档 48rem", pageContentWidthRem("content") === 48);
  ok("article 档 60.5rem", pageContentWidthRem("article") === 60.5);
  ok("wide 档不限宽度", pageContentWidthRem("wide") === null);
  ok(
    "三档取值齐全",
    sameJson([...PAGE_TEMPLATE_WIDTHS], ["content", "article", "wide"]),
    JSON.stringify(PAGE_TEMPLATE_WIDTHS),
  );

  ok("content + toc 渲染目录", shouldRenderPageToc("content", true));
  ok("article + toc 渲染目录", shouldRenderPageToc("article", true));
  ok("wide 即便开启 toc 也不渲染目录", !shouldRenderPageToc("wide", true));
  ok(
    "toc 关闭时不渲染目录",
    !shouldRenderPageToc("content", false) &&
      !shouldRenderPageToc("article", false),
  );
}

/* 页头开关                                                                  */

function checkHeaderSwitches(): void {
  section("标题与副标题开关");

  const both = pageHeaderParts({
    showTitle: true,
    showSubtitle: true,
    subtitle: "副标题",
  });
  ok(
    "两个开关都开且副标题非空：两项都渲染",
    both.title && both.subtitle && hasPageHeader(both),
  );

  const noTitle = pageHeaderParts({
    showTitle: false,
    showSubtitle: true,
    subtitle: "副标题",
  });
  ok(
    "关闭标题：只渲染副标题",
    !noTitle.title && noTitle.subtitle && hasPageHeader(noTitle),
  );

  const noSubtitle = pageHeaderParts({
    showTitle: true,
    showSubtitle: false,
    subtitle: "副标题",
  });
  ok("关闭副标题：只渲染标题", noSubtitle.title && !noSubtitle.subtitle);

  const blankSubtitle = (subtitle: string | null) =>
    pageHeaderParts({ showTitle: true, showSubtitle: true, subtitle }).subtitle;

  ok("副标题为空串：不渲染副标题", !blankSubtitle(""));
  ok("副标题只含空白：不渲染副标题", !blankSubtitle("   "));
  ok("副标题为 null：不渲染副标题", !blankSubtitle(null));

  const none = pageHeaderParts({
    showTitle: false,
    showSubtitle: false,
    subtitle: "副标题",
  });
  ok("两个开关都关：页头整体不渲染", !hasPageHeader(none));

  const emptyOnlySubtitle = pageHeaderParts({
    showTitle: false,
    showSubtitle: true,
    subtitle: "  ",
  });
  ok("只开副标题但留空：页头整体不渲染", !hasPageHeader(emptyOnlySubtitle));
}

/* 表单空值                                                                  */

function checkEmptyFormRule(): void {
  section("表单空值：hidden 与 shown");

  ok("空值 + hidden 不渲染", !shouldRenderTemplateForm("hidden", true));
  ok("空值 + shown 照常渲染", shouldRenderTemplateForm("shown", true));
  ok("有值 + hidden 照常渲染", shouldRenderTemplateForm("hidden", false));
  ok("未声明按 shown 处理", shouldRenderTemplateForm(undefined, true));
}

/* linker.form.rules                                                         */

function checkRulesForm(): void {
  section("linker.form.rules 的数据形状");

  const route = LINKER_RULES_FORM_ROUTE;

  ok("route 在模板可用的清单里", PAGE_FORM_ROUTE_IDS.includes(route), route);
  ok("isPageFormRoute 返回真", isPageFormRoute(route));
  ok("表单定义已接上该 route", LINKER_RULES_FORM.route === route);
  ok("表单定义的 route 已登记", isPageFormRoute(LINKER_RULES_FORM.route));

  const empty = emptyPageFormValue(route);
  ok("空值是 items 空数组", sameJson(empty, { items: [] }), JSON.stringify(empty));
  ok("空值判为空", isEmptyPageFormValue(route, empty));
  ok(
    "两次取到的空值不是同一对象",
    emptyPageFormValue(route) !== emptyPageFormValue(route),
  );

  const valid = validatePageFormValue(route, {
    items: [
      { id: "a", markdown: "第一条" },
      { id: "b", markdown: "第二条" },
    ],
  });

  ok("一组合法条目通过校验", valid.ok);

  if (valid.ok) {
    const items = (valid.value as { items: { id: string; markdown: string }[] })
      .items;
    ok(
      "校验保留条目的顺序",
      items.map((item) => item.markdown).join(",") === "第一条,第二条",
      items.map((item) => item.markdown).join(","),
    );
  }

  ok("items 不是数组时拒绝", !validatePageFormValue(route, { items: "x" }).ok);
  ok("缺 id 时拒绝", !validatePageFormValue(route, { items: [{ markdown: "x" }] }).ok);
  ok(
    "条目过多时拒绝",
    !validatePageFormValue(route, {
      items: Array.from({ length: MAX_PAGE_RULE_ITEMS + 1 }, (_, index) => ({
        id: `id-${index}`,
        markdown: "x",
      })),
    }).ok,
  );
  ok(
    "单条过长时拒绝",
    !validatePageFormValue(route, {
      items: [{ id: "a", markdown: "x".repeat(MAX_PAGE_RULE_MARKDOWN + 1) }],
    }).ok,
  );

  ok(
    "只有空行时判为空（前台隐藏该节）",
    isEmptyPageFormValue(route, { items: [{ id: "a", markdown: "   " }] }),
  );
  ok(
    "有文字的条目不算空",
    !isEmptyPageFormValue(route, { items: [{ id: "a", markdown: "x" }] }),
  );
}

/* 前台列表顺序                                                              */

function checkRulesView(): void {
  section("规范列表的前台呈现");

  const definition = LINKER_RULES_FORM;

  if (!definition) {
    ok("注册表含 linker.form.rules", false);
    return;
  }

  const view = definition.renderView({
    items: [
      { id: "a", markdown: "第一条" },
      { id: "b", markdown: "第二条" },
    ],
  });

  ok("有内容时渲染出一节", React.isValidElement(view));

  if (!React.isValidElement(view)) return;

  const children = React.Children.toArray(
    (view.props as { children: React.ReactNode }).children,
  );
  const list = children.find(
    (child) => React.isValidElement(child) && child.type === "ol",
  );

  ok("列表用有序列表承载", list !== undefined);

  if (!React.isValidElement(list)) return;

  const order = markdownContentsOf(
    (list.props as { children: React.ReactNode }).children,
  );

  ok(
    "列表按数据顺序渲染",
    sameJson(order, ["第一条", "第二条"]),
    JSON.stringify(order),
  );

  ok(
    "空值不渲染内容",
    definition.renderView(emptyPageFormValue(LINKER_RULES_FORM_ROUTE)) === null,
  );
  ok(
    "只有空行时不渲染该节",
    definition.renderView({ items: [{ id: "a", markdown: "   " }] }) === null,
  );
}

/* iframe 的安全属性                                                         */

function checkIframe(): void {
  section("iframe 的安全边界");

  ok(
    "https 且 sandbox 非空时允许",
    isPermittedIframeBlock({
      src: "https://example.com/embed",
      sandbox: "allow-scripts",
    }),
  );
  ok(
    "http 地址被拒",
    !isPermittedIframeBlock({
      src: "http://example.com/embed",
      sandbox: "allow-scripts",
    }),
  );
  ok(
    "空 sandbox 被拒",
    !isPermittedIframeBlock({
      src: "https://example.com/embed",
      sandbox: "   ",
    }),
  );

  const props = iframeRenderProps({
    src: "https://example.com/embed",
    sandbox: "allow-scripts allow-same-origin",
    height: 320,
  });

  ok("referrerPolicy 固定为 no-referrer", props.referrerPolicy === "no-referrer");
  ok("loading 固定为 lazy", props.loading === "lazy");
  ok("sandbox 原样传递", props.sandbox === "allow-scripts allow-same-origin");
  ok("height 透传", props.height === 320);
  ok(
    "未给 height 时保持 undefined",
    iframeRenderProps({
      src: "https://example.com/embed",
      sandbox: "allow-scripts",
    }).height === undefined,
  );
}

/* 模板 YAML（只读仓库文件）                                                 */

function readTemplate(
  app: "linker" | "system",
  name: string,
): Record<string, unknown> | null {
  const path = fileURLToPath(
    new URL(`../src/app-templates/${app}/${name}`, import.meta.url),
  );

  const parsed = parseYaml(readFileSync(path, "utf8")) as unknown;

  return isRecord(parsed) ? parsed : null;
}

function checkTemplateYaml(): void {
  section("Linker 模板 YAML");

  const index = readTemplate("linker", "index.yml");
  const apply = readTemplate("linker", "apply.yml");

  ok("index.yml 可解析", index !== null);
  ok("apply.yml 可解析", apply !== null);

  if (index === null || apply === null) return;

  ok(
    "index 的标识与归属",
    index.id === "linker.index" && index.owner === "linker",
  );
  ok(
    "apply 的标识与归属",
    apply.id === "linker.apply" && apply.owner === "linker",
  );
  ok(
    "两个模板的正文都是 HIDE",
    index.body === "HIDE" && apply.body === "HIDE",
  );

  for (const [name, template] of [
    ["index", index],
    ["apply", apply],
  ] as const) {
    const chrome = template.chrome;

    ok(
      `${name} 保留站点页头页脚且用常规版心`,
      isRecord(chrome) &&
        chrome.siteChrome === true &&
        chrome.width === "content",
    );
    ok(
      `${name} 关闭目录`,
      isRecord(chrome) && chrome.toc === false,
      JSON.stringify(chrome),
    );

    const blocks = template.blocks;

    ok(`${name} 声明了内容块`, Array.isArray(blocks) && blocks.length > 0);

    if (!Array.isArray(blocks)) continue;

    /*
      body 为 HIDE 时模板里不应出现 `type: body` 块（模板管线会判非法）。
      此处独立再核一遍，避免模板文件改动而校验侧未跟上。
    */
    ok(
      `${name} 不含 body 块`,
      !blocks.some((block) => isRecord(block) && block.type === "body"),
    );
    ok(
      `${name} 不含 iframe 块（首版不需要）`,
      !blocks.some((block) => isRecord(block) && block.type === "iframe"),
    );
  }

  ok(
    "index 的组件 id",
    Array.isArray(index.blocks) &&
      index.blocks.some(
        (block) => isRecord(block) && block.id === "linker.index",
      ),
  );

  const applyBlocks = Array.isArray(apply.blocks) ? apply.blocks : [];
  const applyComponent = applyBlocks.find(
    (block) => isRecord(block) && block.type === "component",
  );

  ok(
    "apply 的组件 id",
    isRecord(applyComponent) && applyComponent.id === "linker.apply",
  );

  ok(
    "apply 的组件把 rules 槽指向 rules 表单",
    isRecord(applyComponent) &&
      isRecord(applyComponent.slots) &&
      applyComponent.slots.rules === "rules",
  );

  const forms = apply.forms;

  ok("apply 声明了 forms.rules", isRecord(forms) && isRecord(forms.rules));

  if (isRecord(forms) && isRecord(forms.rules)) {
    ok(
      "forms.rules 的 route 指向注册表",
      typeof forms.rules.route === "string" &&
        forms.rules.route === LINKER_RULES_FORM_ROUTE &&
        isPageFormRoute(forms.rules.route),
      String(forms.rules.route),
    );
    ok(
      "forms.rules 为空时隐藏",
      forms.rules.empty === "hidden" &&
        !shouldRenderTemplateForm("hidden", true),
    );
  }
}

/* 块页面模板（只读仓库文件）                                                */

function checkBlocksTemplate(): void {
  section("块页面模板的版心与目录");

  const blocks = readTemplate("system", "blocks.yml");

  ok("blocks.yml 可解析", blocks !== null);

  if (blocks === null) return;

  const chrome = blocks.chrome;

  ok(
    "块页面使用 article 档版心",
    isRecord(chrome) && chrome.width === "article",
    JSON.stringify(chrome),
  );
  ok(
    "块页面开启目录",
    isRecord(chrome) && chrome.toc === true,
    JSON.stringify(chrome),
  );
}

/* 入口                                                                      */

checkBodyPlacement();
checkWidthsAndToc();
checkHeaderSwitches();
checkBlocksTemplate();
checkEmptyFormRule();
checkRulesForm();
checkRulesView();
checkIframe();
checkTemplateYaml();

console.log(`\n共 ${pass} 项通过，${fail} 项失败。`);

if (fail > 0) process.exitCode = 1;
