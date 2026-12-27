/**
 * 首页的一言：轮转同源，以及新建默认发布与状态中文映射。
 *
 * 起因：用户报「首页站长名片下方的展示区不自动轮转，请参照全屏海报上的胶囊补上」。
 * 实核的结果是代码里已经有一套轮转，而且两种摆法共用同一份（同一个组件、同一个
 * 定时器）。所以本探针守的不是「是否轮转」，而是「两种摆法永远同源」：谁给其中
 * 一种单独开分支、单独停用，谁就让断言红，而不是再留下一句「看起来不轮转」的口头
 * 报告。
 *
 * 另外两件是用户明说的：新建一言默认发布、发布状态下拉收起时显示中文。
 *
 * 判据（只读源码文本，不改行为、不连库，任何环境都能执行）
 *   一、轮转同源
 *     1. 组件里只有一个定时器，间隔取自 `ROTATE_MS`
 *     2. 轮转的守卫里不出现 `variant` / `capsule`（不按摆法分叉）
 *     3. 守卫里有暂停的三条来源：reduced-motion、少于两条、悬停或焦点或切后台
 *     4. 首页把同一份 items 交给两种摆法（工厂函数只收 variant 一个参数）
 *     5. 横幅只在非全屏海报时渲染（一句话只摆一处，两处会各自轮转）
 *   二、默认发布
 *     6. 编辑器空草稿默认 published、服务端 zod 默认 published、数据库列默认仍是
 *        draft（三处口径不同是有意的，理由写在两处注释里）
 *   三、状态中文映射
 *     7. 状态下拉传了 `items`，且选项从 `LIVE_TEXT_STATUS_LABELS` 现取
 *   四、三个图片字段
 *     8. 作者头像、默认头像、尾部图片三格都走共享的 `ImagePickerField`，不再各自
 *        套一个文本框；选择器不传 label，标签与错误文案仍由外层 `Field` 渲染
 *   五、运行期标记
 *     9. 摆法容器上带 `data-live-text-index` 与 `data-live-text-total`，取值取自组件
 *        里的 index 与 items（与轮转同源），两种摆法各有一个能选的类名锚点
 *
 * 判红方式（照做一次即可）
 *   给轮转守卫加 `|| variant === "banner"`，2 必须红；
 *   把空草稿的 status 改回 `"draft"`，6 必须红；
 *   去掉状态下拉的 `items={STATUS_OPTIONS}`，7 必须红；
 *   把三格中的任意一格换回 `Input`，8 必须红；
 *   删掉 `data-live-text-index={index}`，9 必须红。
 */
import { readFileSync } from "node:fs";

import { LIVE_TEXT_STATUS_LABELS } from "@/lib/live-text/model";

const WIDGET_FILE = "src/components/site/live-text-widget.tsx";
const EDITOR_FILE = "src/components/dashboard/live-text-editor.tsx";
const SERVICE_FILE = "src/lib/live-text/service.ts";
const SCHEMA_FILE = "src/lib/db/schema.ts";
const HOME_FILE = "src/app/(site)/page.tsx";

let total = 0;
let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  total += 1;
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

/** 读一份源码。读不到是前置条件不满足，不是断言失败。 */
function source(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    console.error(`[前置条件不满足] 读不到 ${file}：${(error as Error).message}`);
    console.error("退出码 2（未执行）。");
    process.exit(2);
  }
}

const widget = source(WIDGET_FILE);
const editor = source(EDITOR_FILE);

/* 一、轮转同源 */

console.log("一、轮转同源");

/*
  认 `window.setInterval` 而不是 `setInterval`：文件头的说明里写着参考实现连
  setInterval 都未使用，按裸词找会命中注释。
*/
const timers = [...widget.matchAll(/window\.setInterval\(/g)];

check(`组件里只有一个定时器（${timers.length} 个）`, timers.length === 1);

/** 轮转的一段 effect：从定时器往前找最近的 `useEffect`，往后取一段。 */
const rotationEffect = (() => {
  const at = widget.indexOf("window.setInterval");
  if (at < 0) return "";

  const start = widget.lastIndexOf("React.useEffect", at);
  return widget.slice(start < 0 ? 0 : start, at + 400);
})();

check(
  "定时器间隔取自 ROTATE_MS",
  widget.includes("const ROTATE_MS =") && /window\.setInterval\([\s\S]*?,\s*ROTATE_MS\)/.test(rotationEffect),
  rotationEffect.replace(/\s+/g, " ").slice(-120),
);

check(
  "轮转不按摆法分叉",
  rotationEffect !== "" && !/variant|capsule/.test(rotationEffect),
  rotationEffect.replace(/\s+/g, " ").slice(0, 140),
);

check(
  "轮转守卫含 reduced-motion",
  rotationEffect.includes("reduceMotion"),
);
check(
  "轮转守卫含「少于两条不轮转」",
  /items\.length\s*<\s*2/.test(rotationEffect),
);
check(
  "轮转守卫含暂停来源（悬停 / 焦点 / 切后台）",
  rotationEffect.includes("paused"),
);

const home = source(HOME_FILE);

check(
  "首页把同一份 items 交给两种摆法",
  /\(variant: "capsule" \| "banner"\) =>/.test(home) &&
    home.split("items={liveTexts.items}").length - 1 === 1,
);

check(
  "横幅只在非全屏海报时渲染",
  home.includes('hero.form !== "fullscreen"'),
);

/* 二、新建默认发布 */

console.log("\n二、新建默认发布");

/*
  三处口径，各管一段：
    编辑器空草稿    新建表单一开始显示什么
    服务端 zod 默认 调用方没传 status 时按什么处理
    数据库列默认    绕过服务层直接插行时落到什么
  用户要的是「新建时默认发布」，前两处跟着改；数据库一处不动，因为改列默认要迁移。
*/
const draftStatus = /export const EMPTY_DRAFT[\s\S]{0,400}?status:\s*"(\w+)"/.exec(editor);
const serviceDefault = /status:\s*z\s*[\s\S]{0,200}?\.default\("(\w+)"\)/.exec(source(SERVICE_FILE));
const columnDefault = /status:\s*liveTextStatusEnum\("status"\)\.notNull\(\)\.default\("(\w+)"\)/.exec(source(SCHEMA_FILE));

check(`空草稿默认 published（实际 ${draftStatus?.[1] ?? "读不到"}）`, draftStatus?.[1] === "published");
check(`服务端默认 published（实际 ${serviceDefault?.[1] ?? "读不到"}）`, serviceDefault?.[1] === "published");
check(`数据库列默认仍是 draft（实际 ${columnDefault?.[1] ?? "读不到"}）`, columnDefault?.[1] === "draft");

/* 三、状态中文映射 */

console.log("\n三、状态中文映射");

check("状态下拉传了 items", /items=\{STATUS_OPTIONS\}/.test(editor));
check(
  "选项标签取自 LIVE_TEXT_STATUS_LABELS",
  /const STATUS_OPTIONS[\s\S]{0,300}?LIVE_TEXT_STATUS_LABELS\[status\]/.test(editor),
);
check(
  "中文映射表两种状态齐全",
  LIVE_TEXT_STATUS_LABELS.draft !== "" && LIVE_TEXT_STATUS_LABELS.published !== "",
);

/* 四、三个图片字段 */

console.log("\n四、三个图片字段");

/*
  按整块比而不是按「往后若干字符里出现某个键」比：后者会在上一格的选择器离得够近时
  假绿 —— 判红实测抓到过一次（尾部一格换回文本框，而断言仍 ✓）。
*/
const pickerBlocks = [...editor.matchAll(/<ImagePickerField[\s\S]*?\/>/g)].map((match) => match[0]);

check(`三个图片字段都用共享选择器（${pickerBlocks.length} 处）`, pickerBlocks.length === 3);

for (const [label, key, id] of [
  ["作者头像", "authorAvatarUrl", "live-text-author-avatar"],
  ["默认头像", "defaultAvatarUrl", "live-text-default-avatar"],
  ["尾部图片", "tailImageUrl", "live-text-tail-image"],
] as const) {
  check(
    `${label}一格的控件是 ImagePickerField`,
    pickerBlocks.some(
      (block) => block.includes(`id="${id}"`) && block.includes(`value={draft.${key}}`),
    ),
  );
  check(
    `${label}一格不再由文本框承载`,
    !new RegExp(`<Input[\\s\\S]{0,220}?value=\\{draft\\.${key}\\}`).test(editor),
  );
}

check(
  "选择器不传 label（标签只由外层 Field 渲染一次）",
  pickerBlocks.length > 0 && pickerBlocks.every((block) => !block.includes("label=")),
);

/* 五、运行期标记 */

console.log("\n五、运行期标记");

/*
  标记的用处：部署之后不用浏览器就能核「挂件是否渲染、拿到几条数据」。首帧由服务端
  给出，所以 curl 首页只看到首帧的 index；要看到 index 随轮转变化仍然需要浏览器。

  判据只认「属性与摆法类名同在一个容器上」：放在别处时 curl 依然能取到数，但两个数
  与画面上的一格未必是同一个东西。
*/
const variantBlock = /className=\{cn\([\s\S]*?live-text-capsule[\s\S]*?\n\s*\}\)/.exec(widget)?.[0] ?? "";

check("找得到摆法容器的 className 块", variantBlock !== "");
check("标记带 index", widget.includes("data-live-text-index={index}"));
check("标记带数据条数", widget.includes("data-live-text-total={items.length}"));
const indexAt = widget.indexOf("data-live-text-index={index}");
const totalAt = widget.indexOf("data-live-text-total={items.length}");
const tagStart = indexAt < 0 ? -1 : widget.lastIndexOf("<motion.div", indexAt);
const tagHead = tagStart < 0 ? "" : widget.slice(tagStart, indexAt);

check(
  "两个标记与摆法类名同在一层",
  tagStart >= 0 &&
    totalAt > indexAt &&
    tagHead.includes("live-text-capsule") &&
    tagHead.includes("live-text-banner"),
  tagHead.replace(/\s+/g, " ").slice(-70),
);
check("横幅一支有 live-text-banner 类名", widget.includes("live-text-banner"));
check(
  "标记不另立计数（取值就是 index 与 items.length）",
  (widget.match(/data-live-text-index=\{index\}/g) ?? []).length === 1 &&
    (widget.match(/data-live-text-total=\{items\.length\}/g) ?? []).length === 1,
);

console.log(`\n共 ${total} 项断言，${bad} 项不过。\n`);

if (bad > 0) process.exitCode = 1;
