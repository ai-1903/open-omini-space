import {
  $createParagraphNode,
  $createTextNode,
  ElementNode,
  type LexicalNode,
} from "lexical";

import {
  createAlertQuote,
  createBanner,
  createChat,
  createDownloadCard,
  createLinkCard,
  createSpoiler,
  createTag,
} from "../lexical/create-nodes";
import { markdownToLexicalState } from "../lexical/from-markdown";
import { PROJECT_NAME } from "../brand";

/**
 * 全新安装时那一篇示例文章。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么一半是 Markdown、一半是节点
 * ══════════════════════════════════════════════════════════════════════════
 * 这一篇要演示的是**编辑器能排出什么**，而编辑器能排的东西比 Markdown 多。
 * 所以分成两段：
 *
 *   正文（`PROSE`）—— 写成 Markdown。标题、列表、代码、表格、公式这些它都表达得了，
 *   而 Markdown 的源码比一份手写的节点 JSON 好读太多，将来改文案的人不用先学会
 *   Lexical 的序列化形状。
 *
 *   最后的块（`extras()`）—— 按节点造。提示区、横幅、标签、剧透、下载卡片、
 *   链接卡片、对话这七种**没有 Markdown 语法**，只能走 `lib/lexical/create-nodes.ts`
 *   那几个工厂。而这几种恰恰是这一篇最该露出来的东西：它们就是「富文本编辑器」
 *   与「一个 Markdown 渲染器」之间的差额。
 *
 * ⚠️ 两条硬约束，都不是风格问题：
 *
 *   一、**正文里不写 H1**。文章详情页自己渲染 `article.title`，正文再来一个同名标题，
 *   页面上就是同一句话连着出现两次。章节从 `##` 起。
 *
 *   二、`extras()` 跑在 `editor.update()` 里（见 `from-markdown.ts` 的 `extend`），
 *   所以它只能用 `$` 开头的那些工厂，不能 `new`。行内节点（标签）必须自己收进段落，
 *   顶层只接受块级节点。
 *
 * ── 它演示什么 ──────────────────────────────────────────────────────────
 * 粗体 · 斜体 · 删除线 · 行内代码 · 链接 · 引用 · 有序与无序列表（含缩进） ·
 * 代码块 · 表格 · 分隔线 · 行内公式与独立公式 · 提示区 · 横幅 · 标签 · 剧透 ·
 * 下载卡片 · 链接卡片 · 对话。
 *
 * 📌 **不演示相册与图片**：那两个要真的有一张上传过的图。全新安装的站点上有种子
 * 相册，但把它挂进这一篇会让「文章」与「相册」两个种子互相依赖 —— 删掉相册里的
 * 照片，这一篇就带着一块坏图。要看得见它们，从插入菜单里自己加一张。
 *
 * ── ⚠️ 实测过的边界（2026-09-19，`scripts/probe-sample-markdown.ts`）────────
 * Markdown 那一半**认**：粗体、斜体、删除线、行内代码、列表、引用、代码块、表格、
 * 分隔线、链接、图片、行内公式 `$…$`、独立公式 `$$…$$`（**前后要有空行，且写在一行里**）。
 *
 * Markdown 那一半**不认**，所以这一篇里没有它们：
 *
 *   任务清单 `- [x]`   会变成一个普通列表项，方括号原样留在文字里
 *   `<details>` 折叠    整段 HTML 会变成一行字面文字（折叠要用编辑器里的「剧透」）
 *   `<br>`              同上
 *
 * 这三条是**这一层**的边界，不是编辑器的 —— 编辑器里都有对应的块或手势。
 */

export const SAMPLE_ARTICLE_TITLE = `你好，${PROJECT_NAME}`;
// slug 是已写入数据的地址标识，不随产品改名迁移 —— 与 `LOCK_NAME` 的规矩一致。
export const SAMPLE_ARTICLE_SLUG = "hello-icerya-space";
export const SAMPLE_ARTICLE_EXCERPT =
  "写给站主的第一封信，同时演示编辑器能排出哪些块。";

const PROSE = `欢迎使用 ${PROJECT_NAME}。

## 一、基础文本样式

你可以让文字变得**加粗**，或者使用*斜体*来增加一点点文艺范儿。当然，如果你想表达
「这行字我后悔了」，直接用~~删除线~~划掉就好。

> **小贴士**：适当的留白和引用可以让你的文档看起来更有质感，而不是像一堆乱码。

## 二、逻辑组织（列表）

* **水果类**
    1. 苹果（一天一个，医生远离我）
    2. 芒果（小心过敏哦）
* **技能类**
    * Python 编程
    * ~~魔法少女变身~~（划掉）

## 三、代码与表格

\`\`\`python
def hello_world():
    message = "Hello, Markdown!"
    print(message)
    return True
\`\`\`

| 属性 | 描述 | 状态 |
| :--- | :--- | :---: |
| 易读性 | 极高 | ✅ |
| 复杂度 | 低 | 🌟 |
| 幽默感 | 适量 | \`这是一个实例.php\` |

## 四、数学公式

行内公式写成 $E = mc^2$ 这样，它跟着这一行走。

独立成行的公式自己占一段：

$$a^2 + b^2 = c^2$$

想了解更多？欢迎访问 [Google 搜索](https://www.google.com)。

---

## 五、编辑器独有的块
`;

/* -------------------------------------------------------------------------- */
/* 造节点的几个小助手                                                          */
/* -------------------------------------------------------------------------- */

function para(...children: LexicalNode[]): LexicalNode {
  const paragraph = $createParagraphNode();
  paragraph.append(...children);
  return paragraph;
}

/* -------------------------------------------------------------------------- */

/**
 * Markdown 表达不了的那几块。
 *
 * ⚠️ **一块一行说明都不配。** 原来每一块前面有一句「**横幅**：比提示区更重、更通栏」
 * 之类的注脚，那是写给读代码的人看的 —— 而这一篇的读者是刚装完站的站主，他要的是
 * 一封能读下去的信，不是一份功能清单。块自己在页面上长得就是它的样子，看得出来。
 */
function extras(): LexicalNode[] {
  return [
    createAlertQuote(
      "note",
      "这是一条提示。语气可以在块上的省略号里换，一共六档。",
    ),

    createBanner(
      "important",
      "这是一条横幅。它与提示区是两种块，长得不一样，别混着用。",
    ),

    para(
      $createTextNode("比如这里有一枚"),
      createTag("示例标签"),
      $createTextNode("，它就夹在句子中间。"),
    ),

    spoiler("这一段是剧透里的内容。里面可以放正常的段落，也可以继续嵌别的块。"),

    createDownloadCard({
      title: "示例资源包",
      url: "https://example.com/sample.zip",
      description: "卡片正面那个标题是唯一必填的一项。",
      netdisk: "示例网盘",
      key: "abcd",
      passcode: "icer ya",
      size: "1.2 GB",
      author: "站主",
      count: "128",
    }),

    createLinkCard({
      url: "https://example.com/",
      source: "external",
      title: "示例链接卡片",
      description: "标题与摘要在插入的那一刻填好，读的时候不会再发一次请求。",
    }),

    createChat(
      [
        { id: "me", name: "你" },
        { id: "bot", name: "助手" },
      ],
      [
        { id: "m1", sender: "me", content: "这一段是怎么排出来的？" },
        {
          id: "m2",
          sender: "bot",
          content: "工具栏的「插入」里有「对话」这一项，填两句话就有。",
        },
      ],
    ),
  ];
}

/**
 * 一个剧透块，里面放一段正文。
 *
 * ⚠️ 剧透是这批节点里**唯一一个容器** —— 它的内容在子节点上，而不是在字段里
 * （见 `create-nodes.ts` 里 `createSpoiler` 那段）。所以这里要自己往里放段落；
 * 不放的话它渲染出来是个空的盖板，点了也没有东西。
 */
function spoiler(value: string): LexicalNode {
  const node = createSpoiler();

  if (!(node instanceof ElementNode)) return node;

  node.append(para($createTextNode(value)));
  return node;
}

/** 入库存的那一份。见 `seed.ts` 的用法。 */
export const SAMPLE_ARTICLE_CONTENT = markdownToLexicalState(PROSE, extras);
