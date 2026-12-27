/**
 * 前台正文里，孤行链接能否变成链接卡片，以及普通链接是否交给外链一支。
 *
 * 为什么本条链路要单独守。
 *
 * 「孤行地址变卡片」在本项目里失败过三次，症状一致：卡片不出现，控制台干净，其余功能正常。
 *
 * 前两次出在编辑器一侧（扫 DOM 追加、用 portal 插进 Lexical 管的子树，均被清掉），由
 * probe-auto-link-card.ts 守着。第三次出在前台：
 *
 *   旧版前台用的是编辑器的插件，段落里的地址在渲染时被换成卡片节点。改成自行遍历之后
 *   插件不再参与，遍历器补了一条判据，而该判据只看段落的 text 子节点。
 *
 * 作者粘贴一行地址时 Lexical 先将其认成链接节点，于是该行的孩子是 link 而非 text；拼出来
 * 是空串，判据认不出地址，卡片不再出现。库中文章正是该形状：正文里查得到 "type":"link"，
 * 而 auto-link-card 一个也无。
 *
 * 判据此后（站主 2026-11 定）以链接节点为准：段落里只有一条链接、且该链接的卡片开关未关闭
 * 时渲染成卡片。开关落在节点的 NodeState 上（序列化成 `$` 中的 `card`），缺该字段按开启
 * 处理 —— 旧文档里链接均无该键，而旧版本就把孤行地址渲染成卡片。无链接节点的段落（裸文本
 * 地址、Markdown 导入的正文）仍按「整段文字只有一个地址」判，属兼容分支而非主判据。
 *
 * 因此下列形状都要过：地址包在 link 里、地址是裸 text、句中有链接、地址混了别的字，以及开关
 * 的三个取值（缺省 / true / false）。反例在末尾：反例红了才说明前面几条不是恒真的。
 */
import { sanitizeSerializedJSON } from "@haklex/rich-headless";
import * as React from "react";

import { RichContentCore, type Node, type Views } from "@/components/rich-content/core";
import { CONTENT_NODES } from "@/lib/lexical/config";
import { linkCardEnabledOf } from "@/lib/lexical/node-shapes";

import { elementToHtml } from "./element-html";

let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

const TEXT = (text: string) => ({
  detail: 0,
  format: 0,
  mode: "normal",
  style: "",
  text,
  type: "text",
  version: 1,
});

/**
 * 一个链接节点。
 *
 * `card` 的三种取值对应库中的三种文档：
 *
 *   缺省        本轮之前存下的文档
 *   true        本轮之后编辑器写下的（默认开着）
 *   false       作者明确关闭了卡片的一条
 */
const LINK = (url: string, card?: boolean) => ({
  ...(card === undefined ? {} : { $: { card } }),
  children: [TEXT(url)],
  direction: null,
  format: "",
  indent: 0,
  type: "link",
  url,
  version: 1,
});

const PARAGRAPH = (children: unknown[]) => ({
  children,
  direction: null,
  format: "",
  indent: 0,
  textFormat: 0,
  textStyle: "",
  type: "paragraph",
  version: 1,
});

const URL_A = "https://example.com/a";
const URL_B = "https://example.com/b";
const URL_C = "https://example.com/c";
const URL_D = "https://example.com/d";
const URL_E = "https://example.com/e";
const URL_F = "https://example.com/f";
const URL_G = "https://example.com/g";

/*
  七种形状各占一段，下标即 data-node-index：
  零、地址包在 link 节点里，库中文章的真实形状。
  一、地址是裸文本，Markdown 导入或编辑器未认出的形状（兼容分支）。
  二、句中夹一条链接。
  三、地址后面隔了空格还有别的字。
  四、地址紧贴中文，中间无空格。
  五、孤行链接，作者关闭了卡片。
  六、孤行链接，开关显式开着（编辑器写下的新文档即该形状）。
*/
const state = {
  children: [
    PARAGRAPH([LINK(URL_A)]),
    PARAGRAPH([TEXT(URL_B)]),
    PARAGRAPH([TEXT("见 "), LINK(URL_C), TEXT(" 如下。")]),
    PARAGRAPH([LINK(URL_D), TEXT(" 以及别的说明")]),
    PARAGRAPH([LINK(URL_E), TEXT("以及别的说明")]),
    PARAGRAPH([LINK(URL_F, false)]),
    PARAGRAPH([LINK(URL_G, true)]),
  ],
  direction: null,
  format: "",
  indent: 0,
  type: "root",
  version: 1,
} as unknown as Node;

const views: Views = {
  "auto-link-card": (node) =>
    React.createElement("span", { "data-card": String(node.url) }),
};

const anchor = ({ href, children }: { href: string; children: React.ReactNode }) =>
  React.createElement("span", { "data-anchor": href }, children);

const html = elementToHtml(RichContentCore({ state, views, anchor }));

console.log(html.slice(0, 400));
console.log();

check("包在 link 里的孤行地址出卡片", html.includes(`data-card="${URL_A}"`));
check("裸文本的孤行地址出卡片", html.includes(`data-card="${URL_B}"`));
check("句中的链接走 anchor，不出卡片", html.includes(`data-anchor="${URL_C}"`));
check(
  "地址与后文之间有空格的，不成卡片",
  !html.includes(`data-card="${URL_D}`) && html.includes(`data-anchor="${URL_D}"`),
);
check("换成卡片的段落不再留空段落壳", !html.includes('<p data-node-index="1"></p>'));

/*
  地址紧贴中文时（中间无空格），旧判据（整段文字就是一个地址）的 BARE_URL 会把中文一并
  吞进去，于是判成孤行地址，卡片指向一个 404 地址。

  现在判据看链接节点：该段除唯一链接之外还有别的字，属行内链接，不成卡片。本条断言原先钉的是
  「已知的松」，站主 2026-11 定下「行内链接永不渲染卡片」之后改为钉紧的一侧 —— 判据再松
  回去，此处会红。
*/
check(
  "地址紧贴中文时按行内链接处理，不成卡片",
  !html.includes(`data-card="${URL_E}`) && html.includes(`data-anchor="${URL_E}"`),
);

check(
  "开关为 false 的孤行链接不成卡片",
  !html.includes(`data-card="${URL_F}"`) && html.includes(`data-anchor="${URL_F}"`),
);
check("开关显式为 true 的孤行链接出卡片", html.includes(`data-card="${URL_G}"`));

/*
  反证：去掉 anchor 之后链接仍要渲染（走 PLAIN_ANCHOR）。否则「走 anchor」一条可能因为
  链接未渲染而假绿，后者属另一种失败。
*/
const bare = elementToHtml(RichContentCore({ state, views }));
check("未注入 anchor 时链接仍在", bare.includes('href="https://example.com/c"'));

/*
  开关的形状与消毒。

  字段落在节点的 NodeState 上（序列化成 `$` 中的 `card`）。三件事要钉：

  一、缺字段读成开启 —— 旧文档一张卡片都不能少。
  二、`false` 读成关闭。
  三、消毒层不丢弃该字段 —— 正文进渲染之前要过 `sanitizeSerializedJSON`（节点白名单），
     该函数只拆不认识的类型，不应改动字段。少了该项，症状是「存的时候是关闭的，前台却是
     开启的」，且无任何报错。
*/
{
  check("缺字段读成开启", linkCardEnabledOf({}) === true);
  check("显式 true 读成开启", linkCardEnabledOf({ $: { card: true } }) === true);
  check("显式 false 读成关闭", linkCardEnabledOf({ $: { card: false } }) === false);
  check(
    "`$` 不是对象时按开启处理（坏数据不改变渲染）",
    linkCardEnabledOf({ $: "nope" }) === true && linkCardEnabledOf({ $: null }) === true,
  );

  const document = JSON.stringify({ root: { children: [PARAGRAPH([LINK(URL_F, false)])] } });
  const sanitized = sanitizeSerializedJSON(document, { nodes: CONTENT_NODES });
  const link = JSON.parse(sanitized).root.children[0].children[0];

  check("消毒之后开关还在", linkCardEnabledOf(link) === false, JSON.stringify(link));
}

console.log(`\n${bad === 0 ? "全绿" : `${bad} 项不过`}\n`);

if (bad > 0) process.exitCode = 1;
