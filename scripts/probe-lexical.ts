/**
 * Lexical 投影层的探针。
 *
 *   npx tsx scripts/probe-lexical.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是三件「坏了也不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **往返保真。** Markdown -> Lexical -> Markdown 之后，正文不该变形。
 *    投影是**有损**的（Markdown 表达不了 Lexical 的全部节点），但这一圈里
 *    走的都是两边都有的结构，所以它必须是恒等的。有损的地方要能说出来是
 *    哪些，而不是笼统地「差不多」。
 * 2. **坏输入不炸。** 投影的调用方是页面渲染与搜索索引 —— 它抛异常等于整个
 *    路由 500。喂它坏 JSON、喂它半截 JSON、喂它空串，都要得到空串而不是异常。
 * 3. **纯文本真的是纯文本。** 摘要与页面描述从它截断，带出 `##` 或 `**`
 *    就是可见的缺陷，而这在页面上不一定当场看得出来。
 *
 * ⚠️ 本探针**不碰数据库**，是纯函数对拍，所以不需要 `dotenv/config`，
 * 也不受开发库上其他人正在做的事影响。
 */

import { createHeadlessEditor } from "@lexical/headless";
import katex from "katex";
import { $convertFromMarkdownString } from "@lexical/markdown";
import {
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getNodeByKey,
  DecoratorNode,
  $getSelection,
  $isRangeSelection,
  $getRoot,
  $insertNodes,
  $isElementNode,
  $setSelection,
  $getState,
  $parseSerializedNode,
  $setState,
  type LexicalNode,
  type SerializedLexicalNode,
} from "lexical";

import {
  duplicateBlock,
  insertNode,
  insertSpoiler,
  moveBlock,
  removeBlock,
} from "../src/lib/lexical/blocks";
import {
  createHorizontalRuleNode,
  KATEX_INLINE_PATTERN,
} from "../src/lib/lexical/config";
import { sanitizeSerializedJSON } from "@haklex/rich-headless";
import {
  CONTENT_NODES,
  EMPTY_DOCUMENT,
  EXTENDED_NODE_TYPES,
  IMPORT_TRANSFORMERS,
} from "../src/lib/lexical/config";
import {
  findBlockState,
  writeBlockState,
} from "../src/lib/lexical/block-state";
import {
  $createAlertQuoteNode,
  $createBannerNode,
  $createTagNode,
  toneOf,
} from "../src/lib/lexical/nodes/rich-blocks";
import {
  INSERT_CHECK_LIST_COMMAND,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  $isListItemNode,
  $isListNode,
  registerList,
} from "@lexical/list";
import {
  collectPlainText,
  firstBlockText,
} from "../src/lib/lexical/plain-text";
import {
  $buildAiTextContext,
  type AiTextContext,
} from "../src/lib/lexical/ai-context";
import {
  $buildProjection,
  projectionPlainText,
  renderProjectionPlain,
  type LexicalProjection,
} from "../src/lib/lexical/projection";
import {
  aiContextPointAt,
  aiContextRangeAt,
  locateAiContextTarget,
} from "../src/lib/lexical/ai-context-map";
import {
  $isDownloadCardNode,
} from "../src/lib/lexical/nodes/download-card";
import { excerptFrom, truncateText } from "../src/lib/excerpt";
import {
  createAlertQuote,
  createDownloadCard,
  createChat,
  createFile,
  createGallery,
  createKatexBlock,
  createKatexInline,
  createLinkCard,
  createSpoiler,
  createTag,
} from "../src/lib/lexical/create-nodes";
import {
  ALIGN_LAST_VALUE,
  alignLastState,
} from "../src/lib/lexical/align-last";
import { ContentTableNode } from "../src/lib/lexical/nodes/content-table";
import {
  lexicalToMarkdown,
  lexicalToPlainText,
  projectOk,
} from "../src/lib/lexical/project";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}`);
    if (detail) console.log(`      ${detail}`);
  }
}

/**
 * Markdown -> Lexical state JSON。
 *
 * 这是**写入侧**要做的事（粘贴识别、文件导入），这里只是把结果造出来当夹具。
 * 它与 `lib/lexical/project.ts` 里那个反向的投影合起来才是完整的一圈。
 */
function markdownToJson(markdown: string): string {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS);
    },
    { discrete: true },
  );

  return JSON.stringify(editor.getEditorState().toJSON());
}

/**
 * 整棵树里的节点类型，用来确认语法真的落到了节点上而不是变成纯文本。
 *
 * ⚠️ 必须**递归**。只看根级子节点会漏掉全部行内节点 —— 图片、行内公式、
 * 剧透、注音都在段落里面，根级只看得到一个 `paragraph`。那样断言会把
 * 「转换成功了的行内节点」和「压根没识别的纯文本」判成同一个结果。
 */
function nodeTypes(json: string): string[] {
  const parsed = JSON.parse(json) as { root?: { children?: unknown[] } };
  const types: string[] = [];

  function walk(nodes: unknown[]): void {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;

      const record = node as { type?: unknown; children?: unknown };

      if (typeof record.type === "string") types.push(record.type);
      if (Array.isArray(record.children)) walk(record.children);
    }
  }

  walk(parsed.root?.children ?? []);

  return types;
}

/**
 * 第一处 `list` 节点的 `listType`。
 *
 * ⚠️ 为什么要单独一个。`nodeTypes()` 只看 `type`，而**无序、有序、待办三种列表的
 * 节点类型都是 `list`** —— 光看类型分辨不出它们，于是「待办列表没被识别、退化成
 * 普通无序列表」这件事在那一层完全看不出来。判据要落到 `listType` 上。
 *
 * 三种取值：`bullet` · `number` · `check`。
 */
function firstListType(json: string): string | undefined {
  const parsed = JSON.parse(json) as { root?: { children?: unknown[] } };

  let found: string | undefined;

  function walk(nodes: unknown[]): void {
    for (const node of nodes) {
      if (found !== undefined) return;
      if (!node || typeof node !== "object") continue;

      const record = node as { type?: unknown; listType?: unknown; children?: unknown };

      if (record.type === "list") {
        found = typeof record.listType === "string" ? record.listType : "(没有)";
        return;
      }
      if (Array.isArray(record.children)) walk(record.children);
    }
  }

  walk(parsed.root?.children ?? []);
  return found;
}

/**
 * 每种语法应当落到哪个节点类型上。
 *
 * ⚠️ 这张表是**断言**，不是描述。它防的是「语法没被识别、原样变成文本」——
 * 那种情况下往返也是「同形」的，光比较字符串看不出来。
 */
const EXPECTED_NODE_TYPE: Record<string, string> = {
  段落: "paragraph",
  二级标题: "heading",
  粗体: "paragraph",
  斜体: "paragraph",
  删除线: "paragraph",
  行内代码: "paragraph",
  无序列表: "list",
  有序列表: "list",
  引用: "quote",
  代码块: "code",
  链接: "paragraph",
  图片: "image",
  水平线: "horizontalrule",
  "GFM 表格": "table",
  "GFM 任务列表": "list",
};

console.log("Lexical 投影层\n");

/* ---------------------------------------------------------------------- */
/* 1. 往返保真                                                             */
/* ---------------------------------------------------------------------- */

/*
  一节一段，逐段对拍而不是整篇对拍 —— 整篇对不上时，逐段能直接指出是哪一类
  结构出了问题，而不用再去二分。
*/
const ROUND_TRIP_CASES: Array<[string, string]> = [
  ["段落", "一段普通的正文。\n"],
  ["二级标题", "## 小标题\n"],
  ["粗体", "这里有**加粗**的字。\n"],
  ["斜体", "这里有*倾斜*的字。\n"],
  ["删除线", "这里有~~删掉~~的字。\n"],
  ["行内代码", "调用 `hello()` 即可。\n"],
  ["无序列表", "- 甲\n- 乙\n"],
  ["有序列表", "1. 甲\n2. 乙\n"],
  ["引用", "> 引一句。\n"],
  ["代码块", "```ts\nconst a = 1;\n```\n"],
  ["链接", "[示例](https://example.com)\n"],
  ["图片", "![说明](https://example.com/a.png)\n"],
  ["水平线", "---\n"],
  ["GFM 表格", "| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n"],
  ["GFM 任务列表", "- [x] 做完了\n- [ ] 没做\n"],
];

console.log("往返保真（Markdown -> Lexical -> Markdown）");

for (const [label, source] of ROUND_TRIP_CASES) {
  const json = markdownToJson(source);
  const back = lexicalToMarkdown(json);
  const types = nodeTypes(json);

  /*
    「原文原样回来」本身说明不了什么 —— 一个**根本没被识别**的语法也会原样
    回来（它只是变成了一段普通文本）。所以这里连节点类型一起断言：标准语法
    必须落到它该在的节点上。

    这一条是整条链路的地基：如果 `$convertFromMarkdownString` 对这些语法也
    是空操作，那么「粘贴 Markdown」就只是「把字打进去」，而页面上不会有任何
    异常表现。
  */
  const expected = EXPECTED_NODE_TYPE[label];
  const placedRight = expected ? types.includes(expected) : true;

  ok(
    label,
    back.trim() === source.trim() && placedRight,
    !placedRight
      ? `节点类型不对：期望 ${expected}，实得 [${types.join(", ")}]`
      : `期望 ${JSON.stringify(source.trim())}，得到 ${JSON.stringify(back.trim())}`,
  );
}

/* ---------------------------------------------------------------------- */
/* 1.5 扩展语法：能力普查                                                  */
/* ---------------------------------------------------------------------- */

/*
  这一节**不做断言**，只把结果打出来。

  标准 Markdown 之外的语法（剧透、公式、折叠、注音……）是「比 Markdown 扩展
  更丰富的样式」这句话的落点，但它们各自能不能在 Markdown 与 Lexical 之间往返，
  只能实测 —— 有的节点 Markdown 表达不了，投影时必然有损。

  普查的意义是给编辑器划定支持范围：能往返的可以放心让用户用，不能往返的要么
  不暴露入口，要么在导出时明确告知会被改写。
*/
const EXTENDED_SYNTAX: Array<[string, string]> = [
  ["剧透", "这里 ||藏起来|| 一段。\n"],
  ["插入（下划线）", "这里 ++补一段++ 。\n"],
  ["高亮", "这里 ==标黄== 一段。\n"],
  /*
    ⚠️ 行内公式**不在这张表里**，而且是我们主动把它拿出来的。

    它本来在这里，因为上游那些转换器是 export-only ——「Lexical 到 Markdown」那一个
    方向实现了，「Markdown 到 Lexical」全是空操作。

    而我们后来自己加了一条 `$...$` 的导入转换器（见 `config.ts` 里
    KATEX_INLINE_PATTERN 那一段），所以现在贴一段含行内公式的文本会变成真公式。
    那是**有意的**，断言也跟着挪到下面那条正面的。

    块级那个还在表里：它在编辑器里敲得出来，而导入方向那条正则要求 `$$` 与内容
    在同一行，落不到「`$$` 独占两行夹着公式」那种常见写法上。
  */
  ["块级公式", "$$\nE = mc^2\n$$\n"],
  ["GFM 警告框", "> [!NOTE]\n> 这是一条提示。\n"],
  ["表格", "| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n"],
  /*
    ⚠️ 「任务列表」**从这张表里拿出来了**（2026-09-19），理由与行内公式同一条：
    我们给它补上了导入方向。正面判据在下面那一块。

    它此前待在这里是错的 —— 这张表的断言是「没有变成扩展节点」，而普通无序列表
    本来就不是扩展节点，所以那一条恒真，什么都不钉。真正该问的是 `listType`，
    而那一层这张表够不着。
  */
  ["脚注", "正文[^1]\n\n[^1]: 脚注内容\n"],
  ["Mermaid", "```mermaid\ngraph TD;\nA-->B;\n```\n"],
  ["上标", "x^2^ 与 y~3~。\n"],
  ["裸地址", "见 https://example.com 这里。\n"],
];

console.log("\n扩展语法：导入方向不识别（钉住这个已知行为）");

/*
  行内公式是**唯一**被我们从这张表里拿出来的 —— 我们自己给它补了导入方向。

  判据仍然是节点类型，不是文本是否相同：文本相同是最容易骗过人的那种「看起来对」。
*/
{
  const types = nodeTypes(markdownToJson("质能方程 $E=mc^2$ 很简洁。\n"));

  ok(
    "行内公式：导入方向能识别（这一条是我们自己加的）",
    types.includes("katex-inline"),
    types.join(","),
  );
  ok(
    "行内公式：认出来的那条确实带着源码",
    markdownToJson("质能方程 $E=mc^2$ 很简洁。\n").includes("E=mc^2"),
    "正文里没有 E=mc^2",
  );
}

/*
  ── 待办列表：漏的是同一种东西，一条转换器 ────────────────────────────────

  `@lexical/markdown` 导出三条列表转换器（`UNORDERED_LIST` / `ORDERED_LIST` /
  `CHECK_LIST`），而它默认那组 `TRANSFORMERS` 只装了前两条。`IMPORT_TRANSFORMERS`
  照抄那组，于是待办列表从来没能从 Markdown 进来：

    `- [x] 做完了` 落成一个 `listType=bullet` 的普通列表，方括号原样留在文字里。

  ⚠️ **判据必须落到 `listType` 上。** 三种列表的节点类型都是 `list`，所以
  「有没有落成 list」这一层分辨不出待办与普通 —— 这也是它此前一直没被发现的原因：
  它被钉在「导入方向不识别」那张表里，而那张表的断言只看到 `list`，恒真。

  编辑器那侧本来是好的（工具栏有按钮、`registerCheckList` 也装上了），缺的只有
  「从 Markdown 进来」这一半 —— 粘贴进来的、以及种子文章里写的。
*/
{
  const json = markdownToJson("- [x] 做完了\n- [ ] 没做\n");

  ok(
    "待办列表：导入方向落成 listType=check，而不是普通无序列表",
    firstListType(json) === "check",
    `listType=${firstListType(json)}`,
  );
  ok(
    "待办列表：方括号没有被当成正文留下",
    !lexicalToPlainText(json).includes("[x]"),
    JSON.stringify(lexicalToPlainText(json)),
  );

  const back = lexicalToMarkdown(json);

  ok(
    "待办列表：导出时回到 Markdown",
    back.trim() === "- [x] 做完了\n- [ ] 没做",
    JSON.stringify(back),
  );
}

/*
  三种列表的 `listType` 各是什么 —— 钉住取值，免得将来有人把 bullet 当成默认值
  而把另外两种悄悄并过去。
*/
{
  ok("无序列表 listType=bullet", firstListType(markdownToJson("- 甲\n")) === "bullet");
  ok("有序列表 listType=number", firstListType(markdownToJson("1. 甲\n")) === "number");
}

/*
  ── 缩进：`setIndent` 要真的建出嵌套链 ────────────────────────────────────

  `plugins/list-tab.tsx` 拦下 Tab 之后调的是 `ListItemNode.setIndent()`。这里验的是
  **那个调用真的把项嵌进了子列表**，而不只是改了一个数字 —— 两者在编辑器里长得
  完全不同：前者缩进一层，后者纹丝不动。

  为什么值得单独钉：`setIndent` 内部走的是 `$handleIndent` / `$handleOutdent`，
  而**那两个函数没有导出**（`@lexical/list` 的公开面里没有它们）。也就是说这条行为
  只能靠实测确认，上游哪次改了内部实现，类型层面没有任何东西会报警。
*/
{
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-list-indent",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString("- 甲\n- 乙\n- 丙\n", IMPORT_TRANSFORMERS);
    },
    { discrete: true },
  );

  editor.update(
    () => {
      const list = $getRoot().getFirstChild();
      if (!$isListNode(list)) return;

      const second = list.getChildAtIndex(1);
      if ($isListItemNode(second)) second.setIndent(1);
    },
    { discrete: true },
  );

  const shape = editor.getEditorState().read(() => {
    const list = $getRoot().getFirstChild();
    if (!$isListNode(list)) return "(根下不是列表)";

    return list
      .getChildren()
      .map((item) => {
        const nested =
          $isElementNode(item) &&
          item.getChildren().some((child) => $isListNode(child));

        return `${item.getTextContent()}${nested ? "[嵌]" : ""}`;
      })
      .join(" | ");
  });

  ok(
    "缩进一层之后那一项真的嵌进了子列表，而不只是改了个数字",
    shape.includes("乙[嵌]"),
    shape,
  );
}

/*
  ── 嵌套缩进的规格：4 个空格或一个 Tab ──────────────────────────────────

  ⚠️ 这一节钉的是**上游 `@lexical/markdown` 的解析规格**，不是我们的选择。

  实测：2 个空格与 3 个空格的缩进**不产生嵌套**，那一项会与父项平级；4 个空格与
  一个 Tab 才认。而 2 空格是很多人写 Markdown 的习惯 —— 粘进来时层级会静静地丢，
  文字还都在，所以看起来像是「排得不对」而不是「丢了一层」。

  钉住它是为了把这件事说清楚：哪天要支持 2 空格，改的是一条自定义转换器，
  而不是在这里把断言放松。
*/
{
  const nestedWith = (indent: string) =>
    nodeTypes(markdownToJson(`- 甲\n${indent}- 乙\n`)).filter((t) => t === "list")
      .length;

  ok("嵌套：4 个空格缩进认（两个 list 节点）", nestedWith("    ") === 2, String(nestedWith("    ")));
  ok("嵌套：Tab 缩进认（两个 list 节点）", nestedWith("\t") === 2, String(nestedWith("\t")));
  ok(
    "嵌套：2 个空格**不**认（只有一个 list 节点，层级丢了）",
    nestedWith("  ") === 1,
    String(nestedWith("  ")),
  );
}

/*
  ── 块级公式：单行那种写法 ──────────────────────────────────────────────

  ⚠️ 下面那两条钉的是一处**真的丢内容**的缺陷（2026-09-18 修）。

  `$$…$$` 独占一行的写法此前在导入时**整行消失** —— 不是变成普通文字，是没有了。
  原因在 `config.ts` 那条 `KATEX_BLOCK_TRANSFORMER`：它的 `replace` 里写着
  「导入时直接返回，交给 importRegExp」，而**那个 importRegExp 从来没被定义过**。
  于是 Lexical 认为这一块已经被消费掉，什么也没生成，那一行就这么没了。

  它的破坏力在于安静：粘一篇带块级公式的文章，公式不在了，而编辑器、保存、
  渲染三处都不报错。

  同一条 transformer 的 `export` 当时也写着「交给上游」—— 而上游那条是
  `text-match` 型，`$convertToMarkdownString` 只拿它问**文本节点**，
  问不到一个独立的块。所以导出方向那半也是空的。

  两条都属于「两边各自看都对，只有真的走一趟才知道丢了」的那一类。
*/
{
  const json = markdownToJson("$$E = mc^2$$\n");
  const types = nodeTypes(json);

  ok(
    "块级公式（单行写法）：导入时被认出来，而不是把那一行丢掉",
    types.includes("katex-block"),
    types.join(","),
  );
  ok(
    "块级公式：认出来的那条带着源码",
    json.includes("E = mc^2"),
    "正文里没有 E = mc^2",
  );

  const back = lexicalToMarkdown(markdownToJson("$$E = mc^2$$\n"));

  ok(
    "块级公式：导出时回到 Markdown，而不是变成空白",
    back.trim() === "$$E = mc^2$$",
    JSON.stringify(back),
  );
}

/*
  扩展语法（剧透、公式、注音……）**不能从 Markdown 导入**。

  @haklex/rich-headless 的转换器明说了是 export-only —— 它的 `replace` 全是
  空操作，只实现了「Lexical 节点 -> Markdown 文本」那一个方向。所以这些语法
  只能由编辑器插入，粘贴进来的一律当成普通文字。

  这不难理解（它们本来就不是 Markdown 的一部分），但它有个很难看的失败方式：
  **没被识别的语法也会原样回来**，于是整条链路看起来「往返完全正确」。
  所以这里的判据是**节点类型**，不是文本是否相同。

  ⚠️ 上游哪天补上导入实现，这一条会失败 —— 那时要重新评估「粘贴能识别什么」，
  而不是把断言改松。
*/
for (const [label, source] of EXTENDED_SYNTAX) {
  try {
    const types = nodeTypes(markdownToJson(source));
    const leaked = types.filter((type) => EXTENDED_NODE_TYPES.has(type));

    ok(
      `${label}：不产生扩展节点，只作普通文字`,
      leaked.length === 0,
      `产生了 ${JSON.stringify(leaked)}，说明上游开始支持导入了`,
    );
  } catch (error) {
    ok(`${label}：不抛异常`, false, String(error).slice(0, 80));
  }
}

/* ---------------------------------------------------------------------- */
/* 2. 坏输入不炸                                                           */
/* ---------------------------------------------------------------------- */

console.log("\n坏输入");

const BAD_INPUTS: Array<[string, string]> = [
  ["空串", ""],
  ["不是 JSON", "这不是 JSON"],
  ["半截 JSON", '{"root":{"children":[{"type":"paragr'],
  ["JSON 但没有 root", '{"hello":"world"}'],
  ["root.children 不是数组", '{"root":{"children":"nope"}}'],
  ["未知节点类型", JSON.stringify({
    root: {
      children: [
        {
          children: [],
          direction: null,
          format: "",
          indent: 0,
          type: "我们并不存在的节点",
          version: 1,
        },
      ],
      direction: null,
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  })],
];

for (const [label, input] of BAD_INPUTS) {
  let threw: unknown = null;
  let markdown = "";
  let plain = "";

  try {
    markdown = lexicalToMarkdown(input);
    plain = lexicalToPlainText(input);
  } catch (error) {
    threw = error;
  }

  ok(
    `${label}：不抛异常`,
    threw === null,
    threw ? `抛了 ${String(threw)}` : "",
  );
  ok(
    `${label}：投影得到空串`,
    markdown === "" && plain === "",
    `markdown=${JSON.stringify(markdown)} plain=${JSON.stringify(plain)}`,
  );
}

/*
  未知节点单独看一眼 projectOk：上面那条要求「不抛」，这一条要求
  「知道它不完整」。消毒会拆掉不认识的节点，所以它其实是**成功**的 ——
  这正是我们要的行为：少一个块，而不是少一篇文章。
*/
ok(
  "未知节点：消毒后仍算投影成功（少块而非少篇）",
  projectOk(markdownToJson("正文。\n")),
);

ok("坏输入：projectOk 报 false", projectOk("不是 JSON") === false);

/* ---------------------------------------------------------------------- */
/* 3. 纯文本真的是纯文本                                                   */
/* ---------------------------------------------------------------------- */

console.log("\n纯文本投影");

const plainCases: Array<[string, string, string[]]> = [
  ["标题不带井号", "## 小标题\n", ["##"]],
  ["粗体不带星号", "这里有**加粗**的字。\n", ["**"]],
  ["行内代码不带反引号", "调用 `hello()` 即可。\n", ["`"]],
  ["列表不带连字符", "- 甲\n- 乙\n", ["\n-"]],
];

for (const [label, source, forbidden] of plainCases) {
  const plain = lexicalToPlainText(markdownToJson(source));
  const leaked = forbidden.filter((token) => plain.includes(token));

  ok(
    label,
    leaked.length === 0,
    `纯文本里残留了 ${JSON.stringify(leaked)}：${JSON.stringify(plain)}`,
  );
}

const headingsPlain = lexicalToPlainText(markdownToJson("## 小标题\n\n正文。\n"));
ok(
  "纯文本保留了字本身",
  headingsPlain.includes("小标题") && headingsPlain.includes("正文。"),
  JSON.stringify(headingsPlain),
);

/* ---------------------------------------------------------------------- */
/* 4. 空文档                                                               */
/* ---------------------------------------------------------------------- */

console.log("\n空文档（新建文章的初始正文）");

/*
  `EMPTY_DOCUMENT` 必须是**编辑器接受得了**的一份文档。

  它的 `children` 为空时，Lexical 会抛「the editor state is empty. Ensure the
  editor state's root node never becomes empty.」—— 而那发生在**新建文章**上，
  作者看到的是「一点新建就报错」。这条路径平时不会被别的测试走到，所以单独钉住。

  📌 这份判断不是推演出来的：空 `children` 正是踩过的那一版。
*/
const emptyEditor = createHeadlessEditor({
  nodes: CONTENT_NODES,
  onError: (error) => {
    throw error;
  },
});

let emptyAccepted = true;
let emptyMessage = "";

try {
  emptyEditor.setEditorState(emptyEditor.parseEditorState(EMPTY_DOCUMENT));
} catch (error) {
  emptyAccepted = false;
  emptyMessage = String(error).slice(0, 90);
}

ok("EMPTY_DOCUMENT 被编辑器接受", emptyAccepted, emptyMessage);

ok(
  "根节点不是空的（Lexical 不允许）",
  (JSON.parse(EMPTY_DOCUMENT) as { root: { children: unknown[] } }).root
    .children.length > 0,
);

ok(
  "空文档投影出来是空串，而不是报错",
  lexicalToMarkdown(EMPTY_DOCUMENT).trim() === "",
  JSON.stringify(lexicalToMarkdown(EMPTY_DOCUMENT)),
);

/* ══════════════════════════════════════════════════════════════════════════
   块级操作
   ══════════════════════════════════════════════════════════════════════════
   搬移 / 复制 / 删除是**结构性**改动：顺序错了、块丢了、副本与原件共享同一个
   实例 —— 这些在页面上都不会当场报错，要等作者翻回去看才发现。所以这里把每一种
   相对位置都跑一遍，而不是抽查一种。

   这几个函数的实现在 `src/lib/lexical/blocks.ts`，与编辑器里那个拖拽插件共用
   同一份 —— 探针跑的不是「另一份等价的代码」，否则它证明不了任何事。
*/
console.log("\n块级操作");

/** 造一个只含这些块的新编辑器，并交出各块的 key。 */
function editorWith(markdown: string): {
  editor: ReturnType<typeof createHeadlessEditor>;
  keys: string[];
} {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS);
    },
    { discrete: true },
  );

  const keys = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) => node.getKey()),
  );

  return { editor, keys };
}

/** 当前各块的纯文本，按顺序。用它比对顺序最直观。 */
function blockTexts(editor: ReturnType<typeof createHeadlessEditor>): string[] {
  return editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) => node.getTextContent()),
  );
}

/* ── 往下搬：A B C 里把 A 拖到 C 后面，应当是 B C A ──────────────────────── */
{
  const { editor, keys } = editorWith("A\n\nB\n\nC");

  moveBlock(editor, keys[0]!, keys[2]!, false);

  ok(
    "把首块拖到末块之后 -> B C A",
    blockTexts(editor).join(",") === "B,C,A",
    blockTexts(editor).join(","),
  );
}

/* ── 往上搬：A B C 里把 C 拖到 A 前面，应当是 C A B ──────────────────────── */
{
  const { editor, keys } = editorWith("A\n\nB\n\nC");

  moveBlock(editor, keys[2]!, keys[0]!, true);

  ok(
    "把末块拖到首块之前 -> C A B",
    blockTexts(editor).join(",") === "C,A,B",
    blockTexts(editor).join(","),
  );
}

/* ── 插在中段：A B C 里把 C 拖到 B 前面，应当是 A C B ────────────────────── */
{
  const { editor, keys } = editorWith("A\n\nB\n\nC");

  moveBlock(editor, keys[2]!, keys[1]!, true);

  ok(
    "把末块插到中块之前 -> A C B",
    blockTexts(editor).join(",") === "A,C,B",
    blockTexts(editor).join(","),
  );
}

/* ── 相邻两块互换：A B 里把 A 拖到 B 之后，应当是 B A ────────────────────── */
{
  const { editor, keys } = editorWith("A\n\nB");

  moveBlock(editor, keys[0]!, keys[1]!, false);

  ok(
    "相邻两块互换 -> B A",
    blockTexts(editor).join(",") === "B,A",
    blockTexts(editor).join(","),
  );
}

/* ── 拖到自己身上：必须原样不动，且不能抛 ────────────────────────────────── */
{
  const { editor, keys } = editorWith("A\n\nB\n\nC");

  let threw = false;

  try {
    moveBlock(editor, keys[1]!, keys[1]!, true);
  } catch {
    threw = true;
  }

  ok("拖到自己身上不抛异常", !threw);
  ok(
    "拖到自己身上顺序不变",
    blockTexts(editor).join(",") === "A,B,C",
    blockTexts(editor).join(","),
  );
}

/* ── 块数守恒：搬移不该弄丢或多出任何一块 ──────────────────────────────── */
{
  const { editor, keys } = editorWith("A\n\nB\n\nC\n\nD");

  moveBlock(editor, keys[3]!, keys[0]!, true);

  const texts = blockTexts(editor);

  ok("搬移后块数不变", texts.length === 4, String(texts.length));
  ok(
    "搬移后没有重复块",
    new Set(texts).size === 4,
    texts.join(","),
  );
}

/* ── 复制：副本紧跟其后，且是一份独立的实例 ────────────────────────────── */
{
  const { editor, keys } = editorWith("A\n\nB");

  duplicateBlock(editor, keys[0]!);

  const texts = blockTexts(editor);

  ok("复制后块数 +1", texts.length === 3, String(texts.length));
  ok("副本紧跟原件之后 -> A A B", texts.join(",") === "A,A,B", texts.join(","));

  /*
    ⚠️ 单看「块数 +1」是不够的 —— 一个**空**段落同样是「多了一块」，那条断言
    照过。真正要钉的是副本**有没有把内容带过去**：Lexical 0.49 的
    `node.exportJSON()` 返回的 `children` 永远是空数组，照直用就会复制出一个
    空壳，而现象是「复制之后那一块被清空了」，很容易被当成误删。
  */
  ok(
    "副本的内容与原件一致",
    texts[0] === "A" && texts[1] === "A",
    `原件=${JSON.stringify(texts[0])} 副本=${JSON.stringify(texts[1])}`,
  );

  /*
    ⚠️ 这一条才是复制真正会错的地方：副本与原件**不能是同一个实例**。
    共享实例时页面上一切正常，直到编辑其中一个 —— 两个一起变。
  */
  const liveKeys = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) => node.getKey()),
  );

  ok(
    "副本是一个新的节点实例（key 不同）",
    liveKeys[0] !== liveKeys[1],
    `${liveKeys[0]} / ${liveKeys[1]}`,
  );
}

/* ── 复制表格：自定义字段要跟着走 ──────────────────────────────────────── */
{
  const { editor, keys } = editorWith(
    "| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n尾段",
  );

  // 先把那张表改成三线表，再看副本带不带得过去。
  editor.update(() => {
    const table = $getNodeByKey(keys[0]!);

    if (table instanceof ContentTableNode) table.setVariant("academic");
  });

  duplicateBlock(editor, keys[0]!);

  const variants = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) =>
        node instanceof ContentTableNode ? node.getVariant() : null,
      ),
  );

  ok(
    "复制表格时样式变体一起带过去",
    variants[0] === "academic" && variants[1] === "academic",
    JSON.stringify(variants),
  );

  /*
    ⚠️ 变体对了**不代表内容对了**：变体是表节点自己的字段，一个空表格照样带着它。
    所以还要点出行数 —— 复制一张表最容易出的错就是「框还在，格子空了」。
  */
  const rowCounts = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) => (node instanceof ContentTableNode ? node.getChildrenSize() : -1)),
  );

  ok(
    "复制表格时表格内容是完整的（行数一致）",
    rowCounts[0] === 2 && rowCounts[1] === 2,
    JSON.stringify(rowCounts),
  );
}

/* ── 删除：块没了，但 root 不能变空 ────────────────────────────────────── */
{
  const { editor, keys } = editorWith("甲\n\n乙");

  removeBlock(editor, keys[0]!);

  ok("删掉一块之后剩一块", blockTexts(editor).join(",") === "乙", blockTexts(editor).join(","));
}

{
  const { editor, keys } = editorWith("孤零零的一段");

  removeBlock(editor, keys[0]!);

  const texts = blockTexts(editor);

  /*
    ⚠️ 这是 delete 最容易踩的一脚：删掉全文最后一块，root 就空了，而 Lexical
    不允许空的 root —— 下一次 `setEditorState` 直接抛。补一个空段落兜住。
  */
  ok("删掉最后一块后补上了一个空段落", texts.length === 1, String(texts.length));
  ok("补上的那块是空的", texts[0] === "", JSON.stringify(texts[0]));
  ok(
    "补完之后编辑器仍然接受这份状态",
    (() => {
      try {
        const probe = createHeadlessEditor({
          nodes: CONTENT_NODES,
          onError: () => {},
        });

        probe.setEditorState(
          probe.parseEditorState(JSON.stringify(editor.getEditorState().toJSON())),
        );
        return true;
      } catch {
        return false;
      }
    })(),
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   渲染件读的字段，节点上真的有吗
   ══════════════════════════════════════════════════════════════════════════
   这是这批渲染件最可能出的错，而且**它不报任何错**：渲染件从 `exportJSON()`
   里取一个字段，取不到就按「没填」处理，于是那一块在编辑器里是一片空白 ——
   看起来像「这个节点还没写内容」，而实际上是字段名对不上。

   `@haklex/rich-headless` 上游的类型在这里是**丢了的**（它的 `index.d.ts`
   只有 132 行，没有 `SerializedBannerNode` 之类的声明），所以字段名只能是实测
   出来的事实。这份表就是那次实测的固化 —— 上游哪天改了名，这里先红。
*/
console.log("\n渲染件依赖的字段");

/** 每个渲染件从节点上读走的字段。改动渲染件时要同步改这里。 */
const RENDERER_FIELDS: Record<string, readonly string[]> = {
  /*
    ⚠️ 这里**没有**提示区、横幅、标签。

    它们在这个表里待过，那时它们是 `DecoratorNode`，视觉由
    `node-renderers/` 里一个 React 渲染件从节点字段上读值画出来。

    现在它们是 `ElementNode`：正文是子节点、语气是字段，视觉由 `createDOM`
    造出来的元素的属性 + CSS 接住。**没有渲染件读它们的字段了** —— 留在这张
    表里只会让后来的人去找一个不存在的组件。

    它们有自己的断言，见「正文是子节点，语气是字段」那一节。
  */
  file: ["src", "name", "size", "ext", "display"],
  "link-card": ["url", "source", "title", "description", "favicon", "image"],
  gallery: ["images", "layout"],
  chat: ["participants", "messages"],
  "katex-inline": ["equation"],
  "katex-block": ["equation"],
};

for (const [type, fields] of Object.entries(RENDERER_FIELDS)) {
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: () => {},
  });

  let json: Record<string, unknown> = {};

  editor.update(
    () => {
      const node = $parseSerializedNode({
        type,
        version: 1,
      } as Parameters<typeof $parseSerializedNode>[0]);

      json = node.exportJSON() as Record<string, unknown>;
    },
    { discrete: true },
  );

  const missing = fields.filter((field) => !(field in json));

  ok(
    `${type}：渲染件读的 ${fields.length} 个字段都在`,
    missing.length === 0,
    `缺 ${missing.join(", ")}`,
  );
}

/*
  ⚠️ 行内性也要钉住。

  `tag` 是这批里唯一一个 `isInline() === true` 的（实测），所以它的渲染件用的是
  行内排版 —— 没有上下外边距、走 `align-baseline`。上游要是把它改成块级，
  那个渲染件不会报错，只会在每一行里把行距撑开。
*/
{
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: () => {},
  });

  const inline: Record<string, boolean> = {};

  editor.update(
    () => {
      for (const type of Object.keys(RENDERER_FIELDS)) {
        inline[type] = $parseSerializedNode({
          type,
          version: 1,
        } as Parameters<typeof $parseSerializedNode>[0]).isInline();
      }
    },
    { discrete: true },
  );

  /*
    ⚠️ 写成一张**显式的期望表**，而不是「除了行内那几个，其余都是块级」。

    后者看着更省事，但它有一个安静的失效方式：新加一个行内节点时，那条断言会
    把新节点判成「应当块级」而**报一个错的红**，于是下一个人把新节点加进豁免
    名单里就完事了 —— 而真正该问的那句「它到底是行内还是块级」从来没被问过。

    列出每一个，加节点时被迫回答一次。
  */
  /*
    ⚠️ 这张表里**没有**提示区、横幅、标签了。

    它们在这里待过 —— 那时它们是 `DecoratorNode`，`isInline()` 由类的实现决定，
    而没有渲染件就没有人验证它。现在它们是 `ElementNode`，而且**这条断言由
    类型本身保证**：三者的构造函数里写死了 `inline`，见那三个 case 上面的说明。

    留在这里会让这条循环去问一个已经不经过这条路的节点。
  */
  const EXPECTED_INLINE: Record<string, boolean> = {
    file: false,
    "link-card": false,
    gallery: false,
    chat: false,
    // 行内的那个是「句子里的一个词」，块级那个是独立一段 —— 这是它们唯一的差别。
    "katex-inline": true,
    "katex-block": false,
  };

  for (const [type, expected] of Object.entries(EXPECTED_INLINE)) {
    ok(
      `${type} 的行内性与渲染件的排版假设一致（${expected ? "行内" : "块级"}）`,
      inline[type] === expected,
      `实得 ${String(inline[type])}`,
    );
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   ⚠️ 剧透走的是另一条路，这一条断言是它的地基
   ══════════════════════════════════════════════════════════════════════════
   它是这批里**唯一一个 `ElementNode`**，所以它的渲染改的是 `createDOM` 而不是
   `decorate` —— 换错了方法不会报任何错，只是那个渲染**永远不生效**（黑条不出来，
   剧透内容直接暴露在页面上）。

   上游哪天把它改成 DecoratorNode，`createDOM` 那条路会静默失效。这条断言就是
   为了让那次失效当场变红。
*/
console.log("\n剧透的节点类别");

{
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: () => {},
  });

  let isElement = false;
  let inline = false;

  editor.update(
    () => {
      const node = $parseSerializedNode({
        type: "spoiler",
        version: 1,
      } as Parameters<typeof $parseSerializedNode>[0]);

      // 有子节点容器 = ElementNode。装饰节点没有（它的内容是 decorate 画的）。
      isElement = typeof (node as { getChildren?: unknown }).getChildren === "function";
      inline = node.isInline();
    },
    { discrete: true },
  );

  ok("spoiler 是 ElementNode（它的渲染得改 createDOM）", isElement);
  ok("spoiler 是行内节点（它的样式不能带上下外边距）", inline);
}

/* ══════════════════════════════════════════════════════════════════════════
   公式：写错了不能抛
   ══════════════════════════════════════════════════════════════════════════
   这是 KaTeX 那一段唯一的判据，而它**必须是**这一条：公式是边写边算的，作者敲到
   `\frac{` 的一半时那必然不合法。那时抛异常会让整个节点炸成空白 —— 而他只是还
   没写完。

   所以断言的不是「渲染得对不对」，是「**不合法的输入不抛**」。
*/
console.log("\n公式");

{
  const render = (source: string) =>
    katex.renderToString(source, {
      displayMode: true,
      throwOnError: false,
    });

  ok(
    "合法公式渲染出 KaTeX 的标记",
    render("E = mc^2").includes("katex"),
  );

  let threw = false;

  try {
    render("\\frac{");
  } catch {
    threw = true;
  }

  ok("写了一半的公式不抛异常", !threw);

  ok(
    "空公式渲染得出来（不抛）",
    typeof render("") === "string",
  );

  /*
    ⚠️ 转义。KaTeX 的输出去向是 `dangerouslySetInnerHTML` —— 它必须把输入里的
    尖括号变成字面字符。这一条钉的是「我们敢把那串 HTML 直接插进 DOM」这个前提。
  */
  const escaped = render("\\text{<img src=x onerror=alert(1)>}");

  ok(
    "公式里的尖括号被转义成文本",
    !escaped.includes("<img"),
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   造节点
   ══════════════════════════════════════════════════════════════════════════
   工具栏那几个插入按钮全靠 `lib/lexical/create-nodes.ts`。它走的是
   `$parseSerializedNode`（上游没有导出工厂），所以**类型名写错不会报错** ——
   会造出一个别的节点，而画面上看起来只是「插入的块长得不对」。

   这里逐个钉住：造出来的类型对不对、字段带过去没有。
*/
console.log("\n造节点");

{
  const editor = createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: () => {},
  });

  editor.update(
    () => {
      const cases: Array<[string, string, LexicalNode, Record<string, unknown>]> = [
        /*
          ⚠️ 提示区、横幅、标签**不在这张表里**。

          这张表钉的是「造出来的节点的字段原样带过去了」，而它们的正文现在是
          **子节点**、不是字段 —— 老形状（`{content: "…"}`）只是读老文档时的
          兼容入口，不再是它们的对外形状。

          它们有自己的断言，见「正文是子节点，语气是字段」那一节。
        */
        ["行内公式", "katex-inline", createKatexInline("E=mc^2"), { equation: "E=mc^2" }],
        ["居中公式", "katex-block", createKatexBlock("\\int_0^1 x dx"), { equation: "\\int_0^1 x dx" }],
        ["剧透", "spoiler", createSpoiler(), {}],
        ["照片组", "gallery", createGallery([{ url: "/uploads/a.png" }]), { layout: "row" }],
        [
          "附件",
          "file",
          createFile({ src: "/uploads/a.pdf", name: "a.pdf", size: 2048, ext: "pdf" }),
          { name: "a.pdf", ext: "pdf" },
        ],
        [
          "链接卡片",
          "link-card",
          createLinkCard({ url: "https://example.com", title: "示例", source: "article" }),
          { url: "https://example.com", title: "示例" },
        ],
        [
          "对话框",
          "chat",
          createChat([{ id: "u1", name: "甲" }], [{ id: "m1", sender: "u1", content: "在吗" }]),
          { variant: "user-agent" },
        ],
      ];

      for (const [label, expectedType, node, fields] of cases) {
        ok(
          `${label}：造出来的类型是 ${expectedType}`,
          node.getType() === expectedType,
          `实得 ${node.getType()}`,
        );

        const json = node.exportJSON() as Record<string, unknown>;
        const missing = Object.entries(fields).filter(
          ([key, value]) => JSON.stringify(json[key]) !== JSON.stringify(value),
        );

        ok(
          `${label}：字段原样带过去了（三个块不在这张表里，见上面那段）`,
          missing.length === 0,
          missing.map(([key]) => `${key}=${JSON.stringify(json[key])}`).join(", "),
        );
      }
    },
    { discrete: true },
  );
}


/* ══════════════════════════════════════════════════════════════════════════
   两端分散
   ══════════════════════════════════════════════════════════════════════════
   它由两条 CSS 合成：`text-align: justify` 由块的 format 给（Lexical 原生的），
   `text-align-last: justify` 存在块的 __style 上（Lexical 没有这个对齐取值）。

   唯一会静默失效的地方是**后者能不能进文档**：它跟着 `exportJSON` 走，存进库、
   读回来、再渲染，靠的都是这一个字段。丢了的话格式看起来「设置成功」，刷新之后
   就没了 —— 而页面上不会有任何报错。
*/
console.log("\n两端分散");

{
  const editor = createHeadlessEditor({ nodes: CONTENT_NODES, onError: () => {} });

  editor.update(
    () => {
      $convertFromMarkdownString("四个字", IMPORT_TRANSFORMERS);

      const block = $getRoot().getChildren()[0];

      if (block) {
        (block as unknown as { setFormat: (f: string) => void }).setFormat(
          "justify",
        );
        $setState(block, alignLastState, ALIGN_LAST_VALUE);
      }
    },
    { discrete: true },
  );

  const json = editor.getEditorState().toJSON();
  const block = (json.root.children[0] ?? {}) as Record<string, unknown>;

  ok("块的对齐落成了 justify", block.format === "justify", String(block.format));
  ok(
    "分散对齐落在块的 NodeState 上",
    (block.$ as Record<string, unknown> | undefined)?.alignLast === "justify",
    JSON.stringify(block.$),
  );

  /*
    ⚠️ 这一条才是关键：重新解析一遍。它模拟「存库、读回、渲染」那一圈 ——
    `style` 是元素节点上唯一一块自由且会进文档的地方，丢了就前功尽弃。
  */
  const roundTripped = editor.parseEditorState(JSON.stringify(json));

  roundTripped.read(() => {
    const back = $getRoot().getChildren()[0]!;

    ok(
      "重新解析后块对齐还在",
      (back as unknown as { getFormatType: () => string }).getFormatType() ===
        "justify",
    );
    ok(
      "重新解析后分散对齐还在（这是整个功能唯一会静默失效的地方）",
      $getState(back, alignLastState) === ALIGN_LAST_VALUE,
      JSON.stringify($getState(back, alignLastState)),
    );
  });
}

/* ══════════════════════════════════════════════════════════════════════════
   插入：块级节点必须走到根，行内节点必须留在段落里
   ══════════════════════════════════════════════════════════════════════════

   这一节钉的是「编辑器里点了插入没反应」那类缺陷 —— 它一共有四五个不同的
   成因，长得却一模一样（不报错、不提示、界面纹丝不动），所以每一个都要有
   一条独立的反例钉着，否则下次改回去不会有人发现。

   这里管的是其中一条：**块级节点不能用 `$insertNodes`**。
*/

/** 起一份「一段正文」的文档，并把光标放进那一段里。 */
function editorWithCaret() {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-insert",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString("一段正文", IMPORT_TRANSFORMERS);

      const paragraph = $getRoot().getFirstChild();

      if (!$isElementNode(paragraph)) return;

      const target = paragraph.getFirstChild();
      if (target === null) return;

      const selection = $createRangeSelection();
      selection.anchor.set(target.getKey(), 0, "text");
      selection.focus.set(target.getKey(), 0, "text");
      $setSelection(selection);
    },
    { discrete: true },
  );

  return editor;
}

/** 光标所在那一块的直接子节点类型名。 */
function caretBlockTypes(editor: ReturnType<typeof createHeadlessEditor>) {
  return editor.getEditorState().read(() => {
    const first = $getRoot().getFirstChild();

    if (!$isElementNode(first)) return [] as string[];

    return first.getChildren().map((node) => node.getType());
  });
}

/* ── 反面：直接 `$insertNodes` 插块级节点会丢 ─────────────────────────── */
{
  const editor = editorWithCaret();

  editor.update(
    () => {
      $insertNodes([createKatexBlock("E = mc^2")]);
    },
    { discrete: true },
  );

  ok(
    "反面：$insertNodes 插块级节点不会落进段落（它会消失）",
    caretBlockTypes(editor).every((type) => type !== "katex-block"),
    caretBlockTypes(editor).join(","),
  );
}

/* ── 正面：`insertNode` 把它放到根上 ──────────────────────────────────── */
{
  const editor = editorWithCaret();

  insertNode(editor, () => createKatexBlock("E = mc^2"));

  const top = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) => node.getType()),
  );

  ok(
    "insertNode 把块级公式放到根上",
    top.includes("katex-block"),
    top.join(","),
  );
  ok(
    "块级公式没有跑进段落里",
    caretBlockTypes(editor).every((type) => type !== "katex-block"),
    caretBlockTypes(editor).join(","),
  );
}

/* ── 分割线：同一个判据，另一条路径（它先前走的是没人监听的命令） ──────── */
{
  const editor = editorWithCaret();

  insertNode(editor, () => createHorizontalRuleNode());

  const top = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) => node.getType()),
  );

  ok(
    "insertNode 把分割线放到根上",
    top.includes("horizontalrule"),
    top.join(","),
  );
}

/* ── 容器里：回车分段 + 块级节点嵌进去 ────────────────────────────────── */
{
  /*
    这一节钉的是「提示框／横幅不能用」那一组缺陷的**后半截**。

    前半截（容器造出来没有段落子节点，光标进不去）见上面「新提示框自带一个空段落」
    那几条。等光标能进去了，后半截才显出来：里面插块级节点会跑到容器外面，而且
    **把容器从光标处劈成两个**。

    ⚠️ 这里用**真实的 `insertNode`**，不是拿 `$insertNodeToNearestRoot` 重演一遍。
    重演的话测的是 Lexical 而不是我们的代码 —— 而这条缺陷恰恰就在我们那层。
  */
  const withContainer = () => {
    const editor = createHeadlessEditor({
      namespace: "probe-lexical-nesting",
      nodes: CONTENT_NODES,
      onError: (error: Error) => {
        throw error;
      },
    });

    editor.update(
      () => {
        const box = $createAlertQuoteNode("note");
        const paragraph = box.getFirstChild();

        if (paragraph === null || !$isElementNode(paragraph)) {
          throw new Error("容器里没有段落");
        }

        const text = $createTextNode("正文");
        paragraph.append(text);
        $getRoot().append(box);

        const selection = $createRangeSelection();
        selection.anchor.set(text.getKey(), 2, "text");
        selection.focus.set(text.getKey(), 2, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );

    return editor;
  };

  const topTypes = (editor: ReturnType<typeof withContainer>) =>
    editor.getEditorState().read(() =>
      $getRoot()
        .getChildren()
        .map((node) => node.getType()),
    );

  const containerChildren = (editor: ReturnType<typeof withContainer>) =>
    editor.getEditorState().read(() => {
      const box = $getRoot().getFirstChild();

      if (box === null || !$isElementNode(box)) return [];

      return box.getChildren().map((child: LexicalNode) => child.getType());
    });

  /* ① 回车：在容器内的段落末尾分段，新段落留在容器里 */
  {
    const editor = withContainer();

    editor.update(
      () => {
        const selection = $getSelection();

        if (!$isRangeSelection(selection)) throw new Error("选区没了");

        selection.insertParagraph();
      },
      { discrete: true },
    );

    const children = containerChildren(editor);

    ok(
      "容器里的段落按回车，新段落落在**容器内**",
      children.length === 2 && children.every((type) => type === "paragraph"),
      children.join(","),
    );
    ok(
      "回车之后容器没有跑出根之外（根上还是只有它一个）",
      topTypes(editor).length === 1,
      topTypes(editor).join(","),
    );
  }

  /* ② 块级节点：嵌进容器，不甩到外面 */
  {
    const editor = withContainer();

    insertNode(editor, () => createHorizontalRuleNode());

    const children = containerChildren(editor);
    const top = topTypes(editor);

    ok(
      "光标在容器里时，块级节点落进**容器内**",
      children.includes("horizontalrule"),
      children.join(","),
    );
    ok(
      "⚠️ 容器没有被劈成两个（先前那条路径会，作者的提示区会凭空断掉）",
      top.filter((type) => type === "alert-quote").length === 1,
      top.join(","),
    );
    ok(
      "与之配套：块级节点没有出现在根上",
      !top.includes("horizontalrule"),
      top.join(","),
    );
  }

  /* ③ 反面：光标**不在**容器里时，行为与从前一致（块级节点仍在根上） */
  {
    const editor = editorWithCaret();

    insertNode(editor, () => createHorizontalRuleNode());

    ok(
      "光标不在容器里时，块级节点照旧落在根上（没被这一改带偏）",
      topTypes(editor).includes("horizontalrule"),
      topTypes(editor).join(","),
    );
  }
}

/* ── 链接卡片：同上 ───────────────────────────────────────────────────── */
{
  const editor = editorWithCaret();

  insertNode(editor, () =>
    createLinkCard({ url: "https://example.com", title: "示例" }),
  );

  const top = editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((node) => node.getType()),
  );

  ok(
    "insertNode 把链接卡片放到根上",
    top.includes("link-card"),
    top.join(","),
  );
}

/* ── 行内节点仍然留在段落里（改错方向的反例） ─────────────────────────── */
{
  const editor = editorWithCaret();

  insertNode(editor, () => createKatexInline("a^2"));

  ok(
    "insertNode 把行内公式留在段落里",
    caretBlockTypes(editor).includes("katex-inline"),
    caretBlockTypes(editor).join(","),
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   提示区、横幅、标签：正文是子节点，语气是字段
   ══════════════════════════════════════════════════════════════════════════

   这三个类替换掉了上游三个同名的 DecoratorNode。最要紧的两条断言是：

   一、**老文档读得回来**。库里躺着 `{content: "一段文字"}` 那种形状的块，而新类没有
   `content` 字段。`importJSON` 不兼容的话，那些块打开就是空的，且不报错。

   二、**正文是子节点**。这是整个改动的目的 —— 能就地打字、能吃格式、能嵌模块。
*/

/** 起一份只含一个块的文档，并把光标放进它旁边的段落里。 */
function editorWithBlock(create: () => LexicalNode) {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-block-state",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  let key = "";

  editor.update(
    () => {
      $convertFromMarkdownString("旁边的一段", IMPORT_TRANSFORMERS);

      const node = create();

      $getRoot().append(node);
      key = node.getKey();
    },
    { discrete: true },
  );

  return { editor, key };
}

/** 读一份含「老形状」的文档，看读回来后**顶层子节点**是些什么类型。 */
function legacyBlockChildren(
  type: string,
  fields: Record<string, unknown>,
): string[] {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-legacy-children",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  const stored = JSON.stringify({
    root: {
      children: [{ type, version: 1, ...fields }],
      direction: null,
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });

  editor.setEditorState(editor.parseEditorState(stored));

  return editor.getEditorState().read(() => {
    const node = $getRoot().getFirstChild();

    if (node === null || !$isElementNode(node)) return [];

    return node.getChildren().map((child: LexicalNode) => child.getType());
  });
}

/** 拼一份含「老形状」的文档，看读回来还剩什么。 */
function legacyBlockSurvives(type: string, fields: Record<string, unknown>) {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-legacy-block",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  const stored = JSON.stringify({
    root: {
      children: [{ type, version: 1, ...fields }],
      direction: null,
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });

  editor.setEditorState(editor.parseEditorState(stored));

  return editor.getEditorState().read(() => {
    const node = $getRoot().getFirstChild();

    if (node === null) return null;

    return {
      type: node.getType(),
      text: node.getTextContent(),
      tone: toneOf(node),
    };
  });
}

/* ── 老文档兼容：正文要从字段搬成子节点 ───────────────────────────────── */
{
  const callout = legacyBlockSurvives("alert-quote", {
    alertType: "warning",
    content: "这段是老的提示区正文",
  });

  ok(
    "老提示区读回来仍是 alert-quote",
    callout?.type === "alert-quote",
    JSON.stringify(callout),
  );
  ok(
    "老提示区的正文搬成了子节点（不兼容的话这里是空串）",
    callout?.text === "这段是老的提示区正文",
    JSON.stringify(callout),
  );
  ok(
    "老提示区的语气保住了",
    callout?.tone === "warning",
    JSON.stringify(callout),
  );

  const banner = legacyBlockSurvives("banner", {
    bannerType: "success",
    content: "老的横幅",
  });

  ok(
    "老横幅的正文与语气同样保住了",
    banner?.text === "老的横幅" && banner?.tone === "success",
    JSON.stringify(banner),
  );

  const tag = legacyBlockSurvives("tag", { text: "老标签" });

  ok("老标签的文字保住了", tag?.text === "老标签", JSON.stringify(tag));
}

/* ── 正文是**子节点**：这是整个改动要的东西 ────────────────────────────── */
{
  let childTypes: string[] = [];

  const editor = createHeadlessEditor({
    namespace: "probe-lexical-rich-block",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      const node = $createAlertQuoteNode("note");

      // 往里塞真正的子节点：一段文字 + 一个行内公式
      // 往**段落**里塞：段落才是光标能停的那个单位
      const paragraph = node.getFirstChild();

      if (paragraph !== null && $isElementNode(paragraph)) {
        paragraph.append($createTextNode("正文"));
        paragraph.append(createKatexInline("a^2"));
      }

      $getRoot().append(node);

      childTypes = node.getChildren().map((child: LexicalNode) => child.getType());
    },
    { discrete: true },
  );

  ok(
    "提示区装得下段落（DecoratorNode 时代做不到这件事）",
    childTypes.includes("paragraph"),
    childTypes.join(","),
  );
  ok(
    "段落里装得下行内公式 —— 也就是真的能嵌东西",
    editor.getEditorState().read(() => {
      const node = $getRoot().getFirstChild();

      if (node === null || !$isElementNode(node)) return false;

      const paragraph = node.getFirstChild();

      if (paragraph === null || !$isElementNode(paragraph)) return false;

      return paragraph
        .getChildren()
        .some((child: LexicalNode) => child.getType() === "katex-inline");
    }),
  );
  ok(
    "子节点的字进得了纯文本投影",
    plainTextOf(() => {
      const node = $createAlertQuoteNode("note");
      const paragraph = node.getFirstChild();

      if (paragraph !== null && $isElementNode(paragraph)) {
        paragraph.append($createTextNode("能搜到的一段话"));
      }

      return node;
    }).includes("能搜到的一段话"),
  );
}

/* ── ⚠️ 新建的块级容器必须自带段落，否则光标进不去 ────────────────────── */
{
  /*
    这一条是「提示框/Banner 不能打字、不能回车、不能嵌套」的**回归哨兵**。

    病因是容器造出来时一个子节点都没有 —— 空的块级 ElementNode 在 Lexical 里
    光标进不去。⚠️ 而且它有**两条**造节点的路（工具栏的 `$createXxxNode` 与读旧
    文档的 `importJSON`），先前只修了后一条，而**看不出来**：新插入的框照样是死的。

    所以这里两条路各钉一条。
  */
  const created = (() => {
    let alertChildren: string[] = [];
    let bannerChildren: string[] = [];
    let tagChildren: string[] = [];

    const e = createHeadlessEditor({
      namespace: "probe-lexical-block-paragraph",
      nodes: CONTENT_NODES,
      onError: (error: Error) => {
        throw error;
      },
    });

    e.update(
      () => {
        alertChildren = $createAlertQuoteNode("note")
          .getChildren()
          .map((child: LexicalNode) => child.getType());
        bannerChildren = $createBannerNode("note")
          .getChildren()
          .map((child: LexicalNode) => child.getType());
        tagChildren = $createTagNode("note")
          .getChildren()
          .map((child: LexicalNode) => child.getType());
      },
      { discrete: true },
    );

    return { alertChildren, bannerChildren, tagChildren };
  })();

  ok(
    "新提示框自带一个空段落（光标才有地方停）",
    created.alertChildren.length === 1 && created.alertChildren[0] === "paragraph",
    created.alertChildren.join(","),
  );
  ok(
    "新横幅同样自带一个空段落",
    created.bannerChildren.length === 1 && created.bannerChildren[0] === "paragraph",
    created.bannerChildren.join(","),
  );
  ok(
    "⚠️ 标签**不**套段落 —— 它是行内的，套上会把一行字撑开",
    created.tagChildren.length === 0,
    created.tagChildren.join("(空)"),
  );

  /*
    读旧文档那条路（`importJSON`）单独钉一条：它是另一半。

    ⚠️ 这里必须**没有** `children` 字段 —— Lexical 在 `importJSON` 之后会自己把
    `json.children` 追加进来，而对一份有内容的文档，我们再补一个空段落的话，那个
    空段落会留在最前面。所以「有子节点就不补」这个条件是必需的，不是优化。
  */
  const imported = legacyBlockChildren("alert-quote", {
    alertType: "note",
    content: "老的正文",
  });

  ok(
    "读旧文档补出来的是**段落**，不是光秃秃的文本节点",
    imported.length === 1 && imported[0] === "paragraph",
    imported.join(","),
  );

  const importedWithChildren = legacyBlockChildren("alert-quote", {
    tone: "note",
    children: [
      { type: "paragraph", version: 1, children: [{ type: "text", text: "本来就有" }] },
    ],
  });

  ok(
    "⚠️ 文档本来就带子节点时**不补**空段落（否则会凭空多出空的一段）",
    importedWithChildren.length === 1 &&
      importedWithChildren[0] === "paragraph",
    importedWithChildren.join(","),
  );
}

/* ── 语气：读、写、且 nodeKey 不变 ────────────────────────────────────── */
{
  const { editor, key } = editorWithBlock(() => $createBannerNode("note"));

  ok(
    "读出横幅的语气",
    editor.getEditorState().read(
      () => findBlockState((node) => node.getKey() === key)?.tone,
    ) === "note",
  );

  writeBlockState(editor, key, "caution");

  ok(
    "改完读回来是新语气",
    editor.getEditorState().read(
      () => findBlockState((node) => node.getKey() === key)?.tone,
    ) === "caution",
  );
  ok(
    "改语气不换 nodeKey",
    editor.getEditorState().read(() => $getNodeByKey(key) !== null),
  );
  ok(
    "标签也能改语气（三种走的是同一个写入口）",
    (() => {
      let found: string | null = null;

      const e2 = createHeadlessEditor({
        namespace: "probe-lexical-tag-tone",
        nodes: CONTENT_NODES,
        onError: (error: Error) => {
          throw error;
        },
      });

      let k = "";

      e2.update(
        () => {
          const node = $createTagNode("note");

          node.append($createTextNode("标签"));
          $getRoot().append(node);
          k = node.getKey();
        },
        { discrete: true },
      );

      writeBlockState(e2, k, "important");

      found =
        e2.getEditorState().read(
          () => findBlockState((node) => node.getKey() === k)?.tone ?? null,
        ) ?? null;

      return found === "important";
    })(),
  );
}

/*
  ⚠️ 这一条钉的是**语气不进纯文本**。

  `tone: "note"` 里的 `note` 是个英文单词，而站内文章里真的可能写它。进索引的
  后果是「搜 note 能把所有提示区搜出来」，而没人会觉得那是搜索。
*/
{
  const text = plainTextOf(() => $createAlertQuoteNode("caution"));

  ok(
    "语气取值不进纯文本",
    !text.includes("caution"),
    JSON.stringify(text),
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   剧透：两种手势其实是同一件事的两个分支
   ══════════════════════════════════════════════════════════════════════════

   走表单那条路的话会有两条独立的插入路径，而它们必然漂移 —— 例如一条把光标
   留在剧透后面、另一条留在里面，于是「加了之后敲字」在一种情况下打在剧透里、
   另一种打在剧透外。**这个差别当场看不出来**，因为剧透是盖着的。
*/

/** 起一份按 markdown 写的文档，并把选区设成指定的样子。 */
function editorWithSelection(markdown: string, from: [number, number], to: [number, number]) {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-spoiler",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS);

      const nodeAt = (blockIndex: number) => {
        const block = $getRoot().getChildren()[blockIndex];

        return $isElementNode(block) ? block.getFirstChild() : null;
      };

      const anchorNode = nodeAt(from[0]);
      const focusNode = nodeAt(to[0]);

      if (anchorNode === null || focusNode === null) return;

      const selection = $createRangeSelection();

      selection.anchor.set(anchorNode.getKey(), from[1], "text");
      selection.focus.set(focusNode.getKey(), to[1], "text");
      $setSelection(selection);
    },
    { discrete: true },
  );

  return editor;
}

/** 根下第一块的直接子节点类型名。 */
function firstBlockChildren(editor: ReturnType<typeof createHeadlessEditor>) {
  return editor.getEditorState().read(() => {
    const first = $getRoot().getFirstChild();

    if (!$isElementNode(first)) return [] as string[];

    return first.getChildren().map((node) => node.getType());
  });
}

/** 整篇的纯文本，用来断言「一个字都没丢」。 */
function plainText(editor: ReturnType<typeof createHeadlessEditor>) {
  return editor.getEditorState().read(() => $getRoot().getTextContent());
}

/* ── 光标折叠：什么都不做 ── */
{
  const editor = editorWithSelection("一段正文", [0, 0], [0, 0]);
  const before = firstBlockChildren(editor).join(",");

  insertSpoiler(editor);

  /*
    本断言钉的是反面。先前的实做会在折叠选区上放一个空的剧透，而空的行内元素节点
    无位置可落光标：作者看到一条盖着的细边，打不进字，也删不掉。

    站主 2026-09-20 去掉该路径，工具栏按钮在同一条件下置灰。此处断言的是「正文一个
    节点也未多」—— 不如此钉，日后把空的补回来也不会有提示。
  */
  ok(
    "光标折叠时不加剧透（空的剧透打不进字，也删不掉）",
    firstBlockChildren(editor).join(",") === before,
    `${before} -> ${firstBlockChildren(editor).join(",")}`,
  );
}

/* ── 选中一段文字：包进去、不加空节点 ── */
{
  const editor = editorWithSelection("abcdef", [0, 0], [0, 3]);

  insertSpoiler(editor);

  const text = editor.getEditorState().read(() => {
    const first = $getRoot().getFirstChild();

    if (!$isElementNode(first)) return "";

    return first.getChildren().map((node) => `${node.getType()}:${node.getTextContent()}`).join("|");
  });

  ok(
    "选中的文字被包进了剧透",
    text.includes("spoiler:abc"),
    text,
  );
}

/* ── 选区横跨两个段落：拒掉，且一个字都不丢 ── */
{
  const editor = editorWithSelection("第一段\n\n第二段", [0, 0], [1, 1]);
  const textBefore = plainText(editor);
  let threw = false;

  try {
    insertSpoiler(editor);
  } catch {
    threw = true;
  }

  ok(
    "选区横跨两段时不抛异常",
    !threw,
  );

  /*
    比「不抛」更强的一条：正文一个字都不丢。

    先前的实做是 `selection.extract()` 之后再滤掉块级的，而 `extract()` 已把选中的
    内容从文档里摘了下来。滤掉的段落不会回到树上，等于「加了一次剧透，第二段凭空
    消失」。拒掉此次操作才是对的。
  */
  ok(
    "选区横跨两段时不加剧透，正文也一个字不少",
    plainText(editor).replace(/\n/g, "") === textBefore.replace(/\n/g, "") &&
      !firstBlockChildren(editor).includes("spoiler"),
    plainText(editor),
  );
}

/* ── 全空白的选区：不包 ── */
{
  const editor = editorWithSelection("a b", [0, 1], [0, 2]);

  insertSpoiler(editor);

  ok(
    "只选中空白时不加剧透（出来是一个宽度等于空格的色块）",
    !firstBlockChildren(editor).includes("spoiler"),
    firstBlockChildren(editor).join(","),
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   纯文本投影：扩展节点里的字必须进得了搜索
   ══════════════════════════════════════════════════════════════════════════

   这一节的前提是一个**实测事实**：那一批 DecoratorNode 的 `getTextContent()`
   全是空串（下面第一条断言就钉着它）。它们的正文存在节点自己的字段里，不在子
   节点上，而上游没有覆盖那个方法。

   于是最直觉的写法 `$getRoot().getTextContent()` 会得到一篇几乎空的正文 ——
   症状是「文章写得越丰富，能搜到的字越少」，而页面上一切正常。
*/

/** 用一批构造函数拼一份文档，返回它的纯文本投影。 */
function plainTextOf(...create: Array<() => LexicalNode>): string {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-plain-text",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString("第一段正文", IMPORT_TRANSFORMERS);

      for (const make of create) $getRoot().append(make());
    },
    { discrete: true },
  );

  return editor.read(() => collectPlainText());
}

/* ── 前提：那个方法对这些节点确实是空的 ───────────────────────────────── */
{
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-gettext",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  const empties: string[] = [];

  editor.update(
    () => {
      /*
        ⚠️ 提示区、横幅、标签**不在这个列表里**，而且是故意的。

        它们曾经也在 —— 那时它们是 `DecoratorNode`，`getTextContent()` 返回空串，
        所以纯文本投影看不见它们的正文。现在它们是 `ElementNode`，正文是子节点，
        `getTextContent()` 自然就把子节点的字拼出来了。

        换句话说它们从「需要兜底的那一类」变成了「本来就好使的那一类」。
        把它们留在列表里会让这条断言（以及它背后的结论）变成假的。
      */
      const probes: Array<[string, () => LexicalNode]> = [
        ["link-card", () => createLinkCard({ url: "https://a.com", title: "标题" })],
        ["file", () => createFile({ src: "/a.zip", name: "附件.zip" })],
        ["katex-inline", () => createKatexInline("E = mc^2")],
      ];

      for (const [type, make] of probes) {
        if (make().getTextContent() === "") empties.push(type);
      }
    },
    { discrete: true },
  );

  ok(
    "前提：这些装饰节点的 getTextContent() 确实是空的（兜底那一层就为了它们）",
    empties.length === 3,
    `空的：${empties.join(",")}`,
  );
}

/* ── 链接卡片：标题与摘要要能被搜到 ───────────────────────────────────── */
{
  const text = plainTextOf(() =>
    createLinkCard({
      url: "https://example.com/some/post",
      title: "被引用的文章标题",
      description: "一段摘要说明",
    }),
  );

  ok("链接卡片的标题进了纯文本", text.includes("被引用的文章标题"), text);
  ok("链接卡片的摘要进了纯文本", text.includes("一段摘要说明"), text);
  ok(
    "链接卡片的地址**不**进纯文本（否则搜域名能把整站搜出来）",
    !text.includes("example.com"),
    text,
  );
}

/* ── 附件：文件名要能被搜到 ───────────────────────────────────────────── */
{
  const text = plainTextOf(() =>
    createFile({ src: "/files/a.zip", name: "课程设计源码.zip" }),
  );

  ok("附件的文件名进了纯文本", text.includes("课程设计源码.zip"), text);
}

/* ── 照片组：每张的说明文字 ───────────────────────────────────────────── */
{
  const text = plainTextOf(() =>
    createGallery([{ url: "/a.jpg", alt: "海边日落" }], "grid"),
  );

  ok("照片组的说明文字进了纯文本", text.includes("海边日落"), text);
}

/* ── 提示区与公式 ─────────────────────────────────────────────────────── */
{
  const text = plainTextOf(
    () => createAlertQuote("note", "这是一段提示"),
    () => createKatexInline("x^2 + y^2"),
  );

  ok("提示区的正文进了纯文本", text.includes("这是一段提示"), text);
  ok("公式的 LaTeX 源码进了纯文本", text.includes("x^2 + y^2"), text);
}

/* ── 顺序与分块 ───────────────────────────────────────────────────────── */
{
  const text = plainTextOf(() => createAlertQuote("note", "块里的字"));

  ok(
    "正文段落与块之间是分行的（不分行的话按短语搜会跨段命中）",
    text.includes("\n"),
    JSON.stringify(text),
  );
  ok(
    "原来那段正文还在（新实现不能把子节点的字弄丢）",
    text.includes("第一段正文"),
    text,
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   裁切与「第一段」
   ══════════════════════════════════════════════════════════════════════════

   这两样是编辑器那两个「获取」按钮的底座：从正文里取第一段，按调用方给的
   长度裁掉。它们**不绑定编辑器** —— 裁切那部分在 `lib/excerpt.ts` 里，是纯
   函数，以后别的功能要裁别的长度直接调它。
*/

/* ── 裁切：长度是参数，不是写死的 ─────────────────────────────────────── */
{
  const text = "一二三四五六七八九十";

  ok("不超长时原样返回", truncateText(text, 50) === text, truncateText(text, 50));
  ok(
    "超长时保留恰好 maxChars 个中文字，再补省略号",
    truncateText(text, 5) === "一二三四五……",
    truncateText(text, 5),
  );
  ok(
    "省略号**不占**额度（否则会少一个字）",
    Array.from(truncateText(text, 5).replace("……", "")).length === 5,
    truncateText(text, 5),
  );
  ok(
    "长度是调用方给的：同一个串换个数字就换结果",
    truncateText(text, 3) === "一二三……",
    truncateText(text, 3),
  );
  ok("ellipsis 传空串就是纯截断", truncateText(text, 3, "") === "一二三");
}

/* ── 裁切：按码点，不按 UTF-16 码元 ───────────────────────────────────── */
{
  const withEmoji = "👍👍👍👍👍";

  const cut = truncateText(withEmoji, 2, "");

  ok(
    "emoji 被完整保留，不会被劈成半个代理对",
    cut === "👍👍",
    cut,
  );
  ok(
    "切完仍是合法字符串（半个代理对会让这段断言本身就显示成乱码）",
    Array.from(cut).length === 2 && !cut.includes("\uFFFD"),
    cut,
  );
  ok(
    "对照：slice 会把 emoji 劈开（这条钉住「为什么不用 slice」）",
    withEmoji.slice(0, 3).length === 3 && Array.from(withEmoji.slice(0, 3)).length === 2,
    withEmoji.slice(0, 3),
  );
}

/* ── 摘要：压平空白，空内容给 undefined ───────────────────────────────── */
{
  ok(
    "换行与连续空格被压成一个空格",
    excerptFrom("第一行\n\n  第二行", 50) === "第一行 第二行",
    String(excerptFrom("第一行\n\n  第二行", 50)),
  );
  ok(
    "内容为空时给 undefined，不是空串",
    excerptFrom("   \n  ", 50) === undefined,
    String(excerptFrom("   \n  ", 50)),
  );
  ok(
    "默认长度是 120",
    Array.from(excerptFrom("字".repeat(200)) ?? "").length === 122,
    String((excerptFrom("字".repeat(200)) ?? "").length),
  );
}

/* ── 第一段：跳过空块 ─────────────────────────────────────────────────── */
{
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-first-block",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  let text = "";

  editor.update(
    () => {
      $convertFromMarkdownString("第一段正文\n\n第二段正文", IMPORT_TRANSFORMERS);

      /*
        ⚠️ 在**第一个子节点**前面插，不是 `$getRoot().insertBefore(...)` ——
        根节点没有兄弟，对它调 insertBefore 会抛。
      */
      const empty = $createParagraphNode();

      $getRoot().getFirstChild()?.insertBefore(empty);

      text = firstBlockText();
    },
    { discrete: true },
  );

  ok(
    "第一段：跳过空块，取到的是第一个有字的块",
    text === "第一段正文",
    text,
  );
}

/* ── 第一段：扩展节点里的字也算 ───────────────────────────────────────── */
{
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-first-block-2",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  let text = "";

  editor.update(
    () => {
      $getRoot().append(createAlertQuote("note", "开头就是一个提示区"));

      text = firstBlockText();
    },
    { discrete: true },
  );

  ok(
    "第一段：装饰节点自己带字（不能因为它不是文本节点就跳过）",
    text === "开头就是一个提示区",
    text,
  );

  /*
    ⚠️ 这一条是**专门**钉节点类型名的。

    `exportJSON()` 里带着 type 与 version 两个字段，它们是每个节点都有的结构
    字段。收进纯文本的后果不是「多几个字」—— 是给每一篇都加上了 link-card、
    alert-quote 这种词，于是搜这些词能把整站搜出来。

    当初漏掉它们的方式很隐蔽：往排除表里补新键时，锚点取的是 path、type、
    version 三项，替换时把后两项一起顶掉了。
  */
  ok(
    "节点类型名不许漏进正文（type 与 version 是结构字段，不是内容）",
    !text.includes("alert-quote") && !text.includes("version"),
    text,
  );
}

/* ── 整篇：任何节点类型名都不该出现 ─────────────────────────────────── */
{
  const text = plainTextOf(
    () => createLinkCard({ url: "https://a.com", title: "卡片标题" }),
    () => createFile({ src: "/a.zip", name: "附件.zip" }),
    () => createKatexInline("x^2"),
    () => createAlertQuote("note", "提示正文"),
  );

  const leaked = ["link-card", "katex-inline", "alert-quote", "file", "version"].filter(
    (name) => text.includes(name),
  );

  ok(
    "整篇纯文本里不出现任何节点类型名",
    leaked.length === 0,
    `漏出来的：${leaked.join(",")} / 全文：${JSON.stringify(text)}`,
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   下载卡片：本项目唯一一个自己写的扩展节点
   ══════════════════════════════════════════════════════════════════════════

   最要紧的是**往返那两条**。它必须是 `CONTENT_NODES` 里的一员 —— 投影层反序列化
   前会过一遍 `sanitizeSerializedJSON`，不在表里的类型被**就地拆掉**，而这个拆是
   静默的：保存时一切正常，读出来那个块没了。

   也就是说「忘了注册」与「代码写错了」在症状上分不开，而两者都在很远的地方才
   显形（投影层）。所以这里连消毒那道关一起测。
*/

const SAMPLE_CARD = {
  title: "课程设计源码",
  url: "https://pan.example.com/s/abc",
  description: "包含四个内核模块与 Makefile",
  netdisk: "baidu",
  key: "abcd",
  passcode: "1234",
  size: "1.2 GB",
  author: "某同学",
  // 2026-09-16 加的那一项：作者自己挑的图标，留空则按下载地址的扩展名推。
  icon: "https://example.com/icon.png",
};

/* ── 类型名与字段 ─────────────────────────────────────────────────────── */
{
  const { editor } = editorWithBlock(() => createDownloadCard(SAMPLE_CARD));

  const json = editor.getEditorState().read(() => {
    const node = $getRoot().getLastChild();

    return node?.exportJSON();
  });

  ok(
    "下载卡片的类型名是 download-card",
    (json as { type?: string } | undefined)?.type === "download-card",
    JSON.stringify(json).slice(0, 80),
  );
  ok(
    "字段**平铺**导出（包一层 card 的话渲染件会拿到一张空卡片）",
    (json as Record<string, unknown> | undefined)?.title === SAMPLE_CARD.title &&
      (json as Record<string, unknown> | undefined)?.key === SAMPLE_CARD.key,
    JSON.stringify(json).slice(0, 120),
  );

  /*
    ⚠️ 每一项都要钉住，别只挑两个。

    这条断言先前只看了 title 与 key —— 于是「新加一个字段但导出时漏掉它」这种错
    它一点都察觉不到。而漏掉一项的症状是**读回旧文档时那一格是空的**：作者填过、
    保存过，再打开就没了，且没有任何地方报错。

    📌 从节点自己的字段表出发数，而不是手抄一份名单 —— 手抄的那份正是会漏的地方。
  */
  const exported = json as Record<string, unknown>;
  const missing = Object.entries(SAMPLE_CARD)
    .filter(([key, value]) => exported[key] !== value)
    .map(([key]) => key);

  ok(
    "样例卡片上的每一项都原样导出了（漏一项的症状是读回时那一格是空的）",
    missing.length === 0,
    missing.join(","),
  );
  ok(
    "图标那一项也在里面（它是最新加的，最容易漏）",
    exported.icon === SAMPLE_CARD.icon,
    String(exported.icon),
  );
}

/* ── 消毒：它必须活在 CONTENT_NODES 里 ────────────────────────────────── */
{
  const { editor } = editorWithBlock(() => createDownloadCard(SAMPLE_CARD));

  const raw = editor.getEditorState().toJSON();

  const sanitized = sanitizeSerializedJSON(JSON.stringify(raw), {
    nodes: CONTENT_NODES,
  });

  ok(
    "消毒之后卡片还在（不在 CONTENT_NODES 里的话这里会少一块）",
    sanitized.includes("download-card"),
    sanitized.slice(0, 120),
  );
}

/* ── 往返：存库、读回 ─────────────────────────────────────────────────── */
{
  const { editor } = editorWithBlock(() => createDownloadCard(SAMPLE_CARD));

  const stored = JSON.stringify(editor.getEditorState().toJSON());

  const back = editor.parseEditorState(stored);

  const texts = back.read(() =>
    $getRoot()
      .getChildren()
      .map((node) => `${node.getType()}:${(node as { getCard?: () => { title: string } }).getCard?.().title ?? ""}`)
      .join("|"),
  );

  ok(
    "往返之后卡片还在，且资源名没丢",
    texts.includes("download-card:课程设计源码"),
    texts,
  );
}

/* ── 纯文本：标题、说明、来源要能被搜到 ──────────────────────────────── */
{
  const text = plainTextOf(() => createDownloadCard(SAMPLE_CARD));

  ok("下载卡片的资源名进了纯文本", text.includes("课程设计源码"), text);
  ok("下载卡片的说明进了纯文本", text.includes("包含四个内核模块"), text);
  ok("下载卡片的来源进了纯文本", text.includes("某同学"), text);
  ok(
    "提取码**不**进纯文本（它是给人取的，不是内容）",
    !text.includes("abcd"),
    text,
  );
}

/* ── 改内容：nodeKey 不变 ─────────────────────────────────────────────── */
{
  const { editor, key } = editorWithBlock(() => createDownloadCard(SAMPLE_CARD));

  editor.update(
    () => {
      const node = $getNodeByKey(key);

      if ($isDownloadCardNode(node)) {
        node.setCard({ ...SAMPLE_CARD, title: "换过的名字", key: "" });
      }
    },
    { discrete: true },
  );

  const after = editor.getEditorState().read(() => {
    const node = $getNodeByKey(key);

    return $isDownloadCardNode(node) ? node.getCard() : null;
  });

  ok("改内容之后 nodeKey 不变（编辑器靠它认「我在管哪一张」）", after !== null, String(after));
  ok("改过的字段是新的值", after?.title === "换过的名字", after?.title ?? "");
  ok(
    "**清空**过的字段真的空了（整份替换，不是逐字段合并）",
    after?.key === "",
    JSON.stringify(after?.key),
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   $...$ 的判别：该触发的触发，不该触发的一条也别触发
   ══════════════════════════════════════════════════════════════════════════

   `$...$` 是 LaTeX 与各家 Markdown 的通用写法，认得的人最多 —— 所以该收紧的是
   判别条件，不是换一个记号。而判别条件里那几条**例外**（价钱、转义、打了一半）
   光看代码看不出来，得跑。

   ⚠️ 为什么这些用例是「一条文本」而不是「一句话」：那个转换在作者**敲下闭合
   `$` 的那一刻**触发，那时文本恰好以 `$` 结尾。所以这里喂的就是那一刻的快照。
*/

const KATEX_CASES: ReadonlyArray<readonly [string, boolean, string]> = [
  ["$x^2$", true, "正常行内公式"],
  ["这是 $x^2$", true, "敲下闭合美元号那一刻的样子"],
  ["$x^2", false, "打了一半，还没闭合"],
  ["价格是 $5", false, "打了一半的价钱"],
  ["价格 $5 到 $10", false, "两个价钱（结尾那个 $ 前面是空格）"],
  ["价格 $ 100 到 $ 200", false, "带空格的价钱（开头那个 $ 后面是空格）"],
  ["\\$5 到 \\$10", false, "转义掉的美元号"],
  ["$$x^2$$", false, "块级写法不该被行内这条吃掉"],
  ["$ $", false, "空的"],
];

for (const [input, want, label] of KATEX_CASES) {
  ok(
    `$…$ 判别：${label}`,
    KATEX_INLINE_PATTERN.test(input) === want,
    `${JSON.stringify(input)} 期望 ${want} 实得 ${KATEX_INLINE_PATTERN.test(input)}`,
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   命令定义在，不等于有人在听
   ══════════════════════════════════════════════════════════════════════════

   本项目撞过两次同一个形状的缺陷：

     分隔线    命令由 `HorizontalRuleExtension` 注册，而那个扩展从没装上
     待办列表  命令由 `CheckListExtension` 注册，而 `ListPlugin` 只装了另一条

   两次的症状一模一样：按下按钮，`dispatchCommand` 返回 `false`，什么也不发生 ——
   不报错、不提示、界面纹丝不动。而两次的调用点都没有看那个返回值。

   所以这里钉住的不是「待办能用」，而是**为什么需要那一行额外的注册**：只装
   `ListPlugin` 时那条命令没人听，补上 `registerCheckList` 之后才有了。
*/

/*
  ⚠️ 这里只测**反面**，因为正面那半在 headless 里测不了。

  `registerCheckList` 内部要 `registerRootListener`，而 headless 编辑器直接抛
  「registerRootListener is not supported in headless mode」。所以「补上它之后待办
  有人听」那一条没法在这里断言。

  而该被钉住的本来就是反面：**只挂 ListPlugin 时那条命令没人听**。正面那一半是
  「多挂一个插件就好了」，那种事在浏览器里一眼能看出来 —— 按一下按钮。
*/
{
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-list",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  const unregister = registerList(editor);

  const unordered = editor.dispatchCommand(
    INSERT_UNORDERED_LIST_COMMAND,
    undefined,
  );
  const ordered = editor.dispatchCommand(
    INSERT_ORDERED_LIST_COMMAND,
    undefined,
  );
  const check = editor.dispatchCommand(INSERT_CHECK_LIST_COMMAND, undefined);

  unregister();

  ok(
    "只装 ListPlugin 时：无序与有序有人听",
    unordered && ordered,
    `无序=${unordered} 有序=${ordered}`,
  );
  ok(
    "只装 ListPlugin 时：待办**没有人听**（这就是那个按钮无反应的原因）",
    check === false,
    `待办=${check}`,
  );
}


/*
  统一 AI 上下文投影

  本节的判据是投影与定位的同一份口径：行内节点边界不产生字符、块间只放声明过的
  分隔符、真实空白不 trim、代码块内容原样保留、未知与装饰节点不进正文。每条断言都
  配一个正反对照：旧投影 `collectPlainText` 在同样结构上的输出，或一个本该失败的
  片段。插空格、trim 与字段收纳若被加回去，对应的正反对照立即变红。
*/

/** emoji 夹具。源码用转义写法，避免被文案检查当成表情符号。 */
const EMOJI_FACE = "\u{1f600}";

/** 一段 Markdown 造出的统一上下文。 */
function aiContextOfMarkdown(markdown: string): AiTextContext {
  return editorWith(markdown).editor.getEditorState().read(() => $buildAiTextContext());
}

/** 同一份文档的旧投影，用作正反对照。 */
function legacyPlainText(editor: ReturnType<typeof createHeadlessEditor>): string {
  return editor.getEditorState().read(() => collectPlainText());
}

/**
 * 用 spans 与分隔符重建投影。
 *
 * 同一位置上分隔符先于文本节点：分隔符占住边界，后续文本从分隔符之后开始。重建
 * 结果与原正文相同，才谈得上「投影里不存在别处插入的字符」。
 */
function reconstructContext(context: AiTextContext): string {
  const separators = [...context.separators].sort(
    (left, right) => left.index - right.index,
  );
  const spans = [...context.spans].sort((left, right) => left.start - right.start);
  let out = "";
  let separatorIndex = 0;
  let spanIndex = 0;

  while (separatorIndex < separators.length || spanIndex < spans.length) {
    const nextSeparator =
      separatorIndex < separators.length
        ? separators[separatorIndex].index
        : Number.POSITIVE_INFINITY;
    const nextSpan =
      spanIndex < spans.length ? spans[spanIndex].start : Number.POSITIVE_INFINITY;

    if (nextSeparator <= nextSpan) {
      out += separators[separatorIndex].text;
      separatorIndex += 1;
    } else {
      out += spans[spanIndex].text;
      spanIndex += 1;
    }
  }

  return out;
}

/** 投影里的片段。 */
function targetOf(context: AiTextContext, target: string) {
  return locateAiContextTarget(context, target);
}

/* 行内节点边界不产生字符：粗体、链接、行内代码。 */
{
  const boldContext = aiContextOfMarkdown("甲**乙**丙丁\n");

  ok("粗体两侧不插空格", boldContext.text === "甲乙丙丁", boldContext.text);
  ok(
    "粗体一句拆成三个文本节点",
    boldContext.spans.length === 3 &&
      boldContext.spans.map((span) => span.text).join("|") === "甲|乙|丙丁",
    boldContext.spans.map((span) => span.text).join("|"),
  );
  ok(
    "三个文本节点属同一块",
    new Set(boldContext.spans.map((span) => span.blockKey)).size === 1,
  );
  ok(
    "旧投影在同样结构里插空格（正反对照）",
    legacyPlainText(editorWith("甲**乙**丙丁\n").editor) === "甲 乙 丙丁",
    legacyPlainText(editorWith("甲**乙**丙丁\n").editor),
  );

  const boldTarget = targetOf(boldContext, "乙丙");

  ok(
    "跨两个文本节点的片段可定位",
    boldTarget.ok && boldTarget.start === 1 && boldTarget.end === 3,
  );
  ok(
    "片段两端落在不同节点上",
    boldTarget.ok &&
      boldTarget.range.anchor.key !== boldTarget.range.focus.key,
  );
  ok(
    "按旧投影含空格的写法定位失败（正反对照）",
    targetOf(boldContext, "乙 丙").ok === false,
  );

  const linkContext = aiContextOfMarkdown("前[示例](https://example.com)后\n");

  ok("链接两侧不插空格", linkContext.text === "前示例后", linkContext.text);
  ok(
    "旧投影在链接两侧插空格（正反对照）",
    legacyPlainText(editorWith("前[示例](https://example.com)后\n").editor) ===
      "前 示例 后",
  );
  ok("链接文字之后的片段可定位", targetOf(linkContext, "示例后").ok);

  const inlineCodeContext = aiContextOfMarkdown("调用`hello()`即可。\n");

  ok(
    "行内代码两侧不插空格",
    inlineCodeContext.text === "调用hello()即可。",
    inlineCodeContext.text,
  );
  ok(
    "旧投影在行内代码两侧插空格（正反对照）",
    legacyPlainText(editorWith("调用`hello()`即可。\n").editor) ===
      "调用 hello() 即可。",
  );
  ok("行内代码片段可定位", targetOf(inlineCodeContext, "hello()").ok);
}

/* 代码块：缩进与空行属于内容。 */
{
  const codeMarkdown = "```ts\n    indented first line\n\n  second\n```\n";
  const codeEditor = editorWith(codeMarkdown).editor;
  const codeContent = codeEditor.getEditorState().read(() => {
    const block = $getRoot().getFirstChild();

    return block === null ? "" : block.getTextContent();
  });
  const codeContext = codeEditor.getEditorState().read(() => $buildAiTextContext());

  const leadingWhitespace = /^[ \t]+/.exec(codeContext.text)?.[0] ?? "";

  ok("代码块内容原样进入投影", codeContext.text === codeContent, codeContext.text);
  ok(
    "代码块开头的缩进保留",
    leadingWhitespace !== "" && codeContext.text.startsWith(leadingWhitespace),
    JSON.stringify(codeContext.text),
  );
  ok("代码块中间的空行保留", codeContext.text.includes("\n\n"));
  ok(
    "旧投影 trim 掉代码块开头缩进（正反对照）",
    legacyPlainText(codeEditor) === codeContext.text.trim() &&
      codeContext.text !== codeContext.text.trim(),
    legacyPlainText(codeEditor),
  );
  ok(
    "代码块里带缩进的片段可定位",
    leadingWhitespace !== "" &&
      targetOf(codeContext, `${leadingWhitespace}indented first line`).ok,
  );
  ok("代码块内部不出现块间分隔符", codeContext.separators.length === 0);
}

/* 真实空白不 trim：连续空格、节点两端的空格。 */
{
  const spaceContext = aiContextOfMarkdown("甲  乙 丙\n");

  ok("连续空格原样保留", spaceContext.text === "甲  乙 丙", spaceContext.text);
  ok(
    "连续空格的片段可定位",
    (() => {
      const location = targetOf(spaceContext, "甲  乙");

      return location.ok && location.start === 0 && location.end === 4;
    })(),
  );
  ok(
    "把连续空格当成单空格定位失败（正反对照）",
    targetOf(spaceContext, "甲 乙").ok === false,
  );

  const edgeEditor = createHeadlessEditor({
    namespace: "probe-lexical-ai-context-edge",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  edgeEditor.update(
    () => {
      const paragraph = $createParagraphNode();

      paragraph.append($createTextNode("  甲  "));
      $getRoot().append(paragraph);
    },
    { discrete: true },
  );

  const edgeContext = edgeEditor.getEditorState().read(() => $buildAiTextContext());

  ok("节点两端的真实空格不被 trim", edgeContext.text === "  甲  ", edgeContext.text);
  ok(
    "旧投影 trim 掉两端空格（正反对照）",
    legacyPlainText(edgeEditor) === "甲",
    legacyPlainText(edgeEditor),
  );
  ok(
    "带前导空格的片段可定位",
    targetOf(edgeContext, "  甲").ok,
  );
}

/* 块间分隔符清单与跨块拒绝。 */
{
  const paragraphContext = aiContextOfMarkdown("第一段\n\n第二段\n");

  ok(
    "两个段落之间只有一条声明的分隔符",
    paragraphContext.separators.length === 1 &&
      paragraphContext.separators[0].kind === "block" &&
      paragraphContext.separators[0].index === 3 &&
      paragraphContext.separators[0].text === "\n",
    JSON.stringify(paragraphContext.separators),
  );
  ok(
    "块间分隔符之后是下一块的字",
    paragraphContext.text === "第一段\n第二段",
    paragraphContext.text,
  );

  const crossTarget = targetOf(paragraphContext, "段\n第");

  ok(
    "跨块片段被拒绝",
    crossTarget.ok === false && crossTarget.reason === "cross-block",
  );
  ok("同块片段可定位（正反对照）", targetOf(paragraphContext, "第一段").ok);
  ok(
    "块 key 随块变化",
    paragraphContext.spans.length === 2 &&
      paragraphContext.spans[0].blockKey !== paragraphContext.spans[1].blockKey,
  );

  const listContext = aiContextOfMarkdown("- 甲\n- 乙\n");

  ok(
    "列表项之间同样是一条声明的块间分隔符",
    listContext.text === "甲\n乙" &&
      listContext.separators.length === 1 &&
      listContext.separators[0].kind === "block" &&
      listContext.separators[0].index === 1,
    JSON.stringify(listContext.separators),
  );

  const lineBreakContext = aiContextOfMarkdown("甲  \n乙\n");

  ok(
    "行内换行登记为零宽分隔符",
    lineBreakContext.text === "甲乙" &&
      lineBreakContext.separators.length === 1 &&
      lineBreakContext.separators[0].kind === "linebreak" &&
      lineBreakContext.separators[0].text === "",
    JSON.stringify(lineBreakContext.separators),
  );
  ok(
    "行内换行不产生字符，片段仍可跨过",
    lineBreakContext.text === "甲乙" && targetOf(lineBreakContext, "甲乙").ok,
  );
  ok(
    "旧投影把行内换行换成空格（正反对照）",
    legacyPlainText(editorWith("甲  \n乙\n").editor) === "甲 乙",
    legacyPlainText(editorWith("甲  \n乙\n").editor),
  );
}

/* 码位口径：emoji 只算一个字，映射到节点点位时换算成 UTF-16。 */
{
  const emojiContext = aiContextOfMarkdown(`甲${EMOJI_FACE}乙\n`);

  ok(
    "码位长度把 emoji 算作一个字",
    emojiContext.length === 3 && Array.from(emojiContext.text).length === 3,
    `码位=${emojiContext.length}`,
  );
  ok(
    "UTF-16 长度与码位长度不同（正反对照）",
    emojiContext.text.length === 4 && emojiContext.text.length !== emojiContext.length,
    `UTF-16=${emojiContext.text.length}`,
  );

  const emojiTarget = targetOf(emojiContext, `${EMOJI_FACE}乙`);

  ok(
    "emoji 之后的片段按码位定位",
    emojiTarget.ok && emojiTarget.start === 1 && emojiTarget.end === 3,
  );

  const secondPoint = aiContextPointAt(emojiContext, 2);

  ok(
    "码位偏移换算成节点内的 UTF-16 点位",
    secondPoint !== null && secondPoint.offset === 3,
    JSON.stringify(secondPoint),
  );

  const emojiRange = aiContextRangeAt(emojiContext, 1, 3);

  ok(
    "区间两端各自换算",
    emojiRange !== null &&
      emojiRange.anchor.offset === 1 &&
      emojiRange.focus.offset === 4,
    JSON.stringify(emojiRange),
  );

  const emojiEditor = createHeadlessEditor({
    namespace: "probe-lexical-ai-context-selection",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  emojiEditor.update(
    () => {
      const paragraph = $createParagraphNode();
      const text = $createTextNode(`甲${EMOJI_FACE}乙`);

      paragraph.append(text);
      $getRoot().append(paragraph);

      const selection = $createRangeSelection();

      selection.anchor.set(text.getKey(), 1, "text");
      selection.focus.set(text.getKey(), 4, "text");
      $setSelection(selection);
    },
    { discrete: true },
  );

  const selectionContext = emojiEditor
    .getEditorState()
    .read(() => $buildAiTextContext());

  ok(
    "选区锚点同时给出 UTF-16 偏移与码位位置",
    selectionContext.selection !== null &&
      selectionContext.selection.anchor !== null &&
      selectionContext.selection.anchor.offset === 1 &&
      selectionContext.selection.anchor.textIndex === 1 &&
      selectionContext.selection.focus !== null &&
      selectionContext.selection.focus.offset === 4 &&
      selectionContext.selection.focus.textIndex === 3,
    JSON.stringify(selectionContext.selection),
  );
  ok(
    "无选区时不编造锚点",
    aiContextOfMarkdown("甲\n").selection === null,
  );
}

/* 未知节点与装饰节点：进 opaque，不进 text。 */
{
  class ProbeUnknownNode extends DecoratorNode<null> {
    static getType(): string {
      return "probe-unknown";
    }

    static clone(node: ProbeUnknownNode): ProbeUnknownNode {
      return new ProbeUnknownNode(node.__key);
    }

    createDOM(): HTMLElement {
      throw new Error("probe-unknown 只在无头编辑器里使用");
    }

    updateDOM(): false {
      return false;
    }

    decorate(): null {
      return null;
    }

    isInline(): true {
      return true;
    }

    getTextContent(): string {
      return "未知内容";
    }

    exportJSON(): SerializedLexicalNode {
      return { type: "probe-unknown", version: 1 };
    }

    static importJSON(): ProbeUnknownNode {
      return new ProbeUnknownNode();
    }
  }

  const unknownEditor = createHeadlessEditor({
    namespace: "probe-lexical-ai-context-unknown",
    nodes: [...CONTENT_NODES, ProbeUnknownNode],
    onError: (error: Error) => {
      throw error;
    },
  });

  unknownEditor.update(
    () => {
      const paragraph = $createParagraphNode();

      paragraph.append($createTextNode("甲"));
      paragraph.append(new ProbeUnknownNode());
      paragraph.append($createTextNode("乙"));
      $getRoot().append(paragraph);
    },
    { discrete: true },
  );

  const unknownContext = unknownEditor
    .getEditorState()
    .read(() => $buildAiTextContext());

  ok(
    "未知节点不抛异常且进 opaque",
    unknownContext.opaque.length === 1 &&
      unknownContext.opaque[0].type === "probe-unknown" &&
      unknownContext.opaque[0].reason === "unknown",
    JSON.stringify(unknownContext.opaque),
  );
  ok("未知节点的字不进投影", unknownContext.text === "甲乙", unknownContext.text);
  ok(
    "旧投影把未知节点的字收进来（正反对照）",
    legacyPlainText(unknownEditor).includes("未知内容"),
    legacyPlainText(unknownEditor),
  );
  ok(
    "未知节点里的字无法定位",
    targetOf(unknownContext, "未知内容").ok === false,
  );
  ok(
    "跨过未知节点的片段被拒绝",
    (() => {
      const location = targetOf(unknownContext, "甲乙");

      return location.ok === false && location.reason === "opaque";
    })(),
  );
  ok(
    "未知节点一侧的片段可定位（正反对照）",
    targetOf(unknownContext, "乙").ok,
  );

  const imageContext = aiContextOfMarkdown("![说明](https://example.com/a.png)\n");

  ok(
    "装饰节点进 opaque 且原因记为装饰",
    imageContext.opaque.length === 1 &&
      imageContext.opaque[0].type === "image" &&
      imageContext.opaque[0].reason === "decorator",
    JSON.stringify(imageContext.opaque),
  );
  ok("装饰节点的字不进投影", imageContext.text === "", imageContext.text);
}

/* 格式 runs：格式位、行内样式与父节点属性。 */
{
  const formatEditor = createHeadlessEditor({
    namespace: "probe-lexical-ai-context-format",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  formatEditor.update(
    () => {
      $convertFromMarkdownString(
        "甲**乙**丙*丁*戊`己`庚[链接](https://example.com)\n",
        IMPORT_TRANSFORMERS,
      );

      const paragraph = $createParagraphNode();
      const colored = $createTextNode("彩色");
      const highlighted = $createTextNode("高亮");

      colored.setStyle("color: var(--palette-red-500);");
      highlighted.setStyle("background-color: var(--hl-yellow)");
      paragraph.append(colored, highlighted);
      $getRoot().append(paragraph);
    },
    { discrete: true },
  );

  const formatContext = formatEditor.getEditorState().read(() => $buildAiTextContext());

  ok(
    "粗体与斜体各自成一段 run",
    formatContext.runs.some((run) => run.format.bold === true) &&
      formatContext.runs.some((run) => run.format.italic === true),
  );
  ok(
    "行内代码与代码块都标成 code",
    formatContext.runs.some(
      (run) => run.format.code === true && run.format.bold === undefined,
    ),
  );
  ok(
    "链接地址进 run",
    formatContext.runs.some(
      (run) => run.format.link === "https://example.com",
    ),
  );
  ok(
    "文字颜色与荧光底色进 run",
    formatContext.runs.some(
      (run) => run.format.color === "var(--palette-red-500)",
    ) &&
      formatContext.runs.some(
        (run) => run.format.background === "var(--hl-yellow)",
      ),
    JSON.stringify(formatContext.runs.map((run) => run.format)),
  );
}

/* 投影可由 spans 与分隔符重建，长度按码位计。 */
{
  const cases: Array<[string, AiTextContext]> = [
    ["粗体", aiContextOfMarkdown("甲**乙**丙丁\n")],
    ["代码块", aiContextOfMarkdown("```ts\n    a\n\n  b\n```\n")],
    ["两个段落", aiContextOfMarkdown("第一段\n\n第二段\n")],
    ["列表", aiContextOfMarkdown("- 甲\n- 乙\n")],
    ["emoji", aiContextOfMarkdown(`甲${EMOJI_FACE}乙\n`)],
    ["连续空格", aiContextOfMarkdown("甲  乙 丙\n")],
    ["行内换行", aiContextOfMarkdown("甲  \n乙\n")],
  ];

  for (const [label, context] of cases) {
    ok(
      `spans 与分隔符重建出同一份投影（${label}）`,
      reconstructContext(context) === context.text,
      reconstructContext(context),
    );
    ok(
      `长度等于投影的码位长度（${label}）`,
      context.length === Array.from(context.text).length,
    );
  }
}

/*
  plain 渲染器：统一投影的第二个口径

  搜索、导读与 SEO 读的是 plain 口径，审核读的是 AI 口径。两套口径先前各写一份
  遍历，判据因此有两个落点。统一投影之后，两套口径共用同一次遍历，差异只剩两个
  位置：行内段之间的连接符，以及装饰段是否参与。

  本节钉三件事：plain 口径与旧实现逐字相同（期望串由 HEAD 版实现生成）、两个
  渲染器的差异只在上面的两个位置、差异位置可以逐处对照。
*/

/** Markdown 记号用变量拼出，避免源码里的字面量被当成排版。 */
const PROJECTION_BOLD = "*".repeat(2);
const PROJECTION_STRIKE = "~".repeat(2);

/** 用一批节点拼一份文档，取该文档的一对口径。 */
function projectionRendersOf(build: () => void): { text: string; shell: string } {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-projection-renders",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      build();
    },
    { discrete: true },
  );

  return editor.getEditorState().read(() => ({
    text: projectionPlainText(),
    shell: collectPlainText(),
  }));
}

/** 一段 Markdown 造出的整份投影。 */
function projectionOfMarkdown(markdown: string): LexicalProjection {
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-projection-build",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString(markdown, IMPORT_TRANSFORMERS);
    },
    { discrete: true },
  );

  return editor.getEditorState().read(() => $buildProjection());
}

/** plain 投影里插在行内段之间的空格位置（码位下标）。 */
function inlineBoundaryPositions(projection: LexicalProjection): number[] {
  const positions: number[] = [];
  let block = -1;

  for (const segment of projection.plain.segments) {
    if (segment.block !== block) {
      block = segment.block;

      continue;
    }

    positions.push(segment.plainIndex - 1);
  }

  return positions;
}

/* plain 口径与旧实现逐篇等价。期望串由 HEAD 版实现生成，不是照新实现回填的。 */
{
  const inlineMarkdown = [
    "甲",
    PROJECTION_BOLD,
    "粗",
    PROJECTION_BOLD,
    "乙*斜*丙",
    PROJECTION_STRIKE,
    "删",
    PROJECTION_STRIKE,
    "丁`码`戊\n",
  ].join("");

  const cases: Array<[string, () => void, string]> = [
    [
      "行内格式",
      () => {
        $convertFromMarkdownString(inlineMarkdown, IMPORT_TRANSFORMERS);
      },
      "甲 粗 乙 斜 丙 删 丁 码 戊",
    ],
    [
      "链接",
      () => {
        $convertFromMarkdownString("前[示例](https://example.com)后\n", IMPORT_TRANSFORMERS);
      },
      "前 示例 后",
    ],
    [
      "行内公式",
      () => {
        $convertFromMarkdownString("甲$E=mc^2$乙\n", IMPORT_TRANSFORMERS);
      },
      "甲 E=mc^2 乙",
    ],
    [
      "标签",
      () => {
        $convertFromMarkdownString("前后文\n", IMPORT_TRANSFORMERS);

        const first = $getRoot().getFirstChild();

        if (first !== null && $isElementNode(first)) first.append(createTag("标签甲"));
      },
      "前后文 标签甲",
    ],
    [
      "提示区",
      () => {
        $getRoot().append(createAlertQuote("note", "提示区正文"));
      },
      "提示区正文",
    ],
    [
      "链接卡片",
      () => {
        $getRoot().append(
          createLinkCard({
            url: "https://example.com/some/post",
            title: "被引用的标题",
            description: "一段摘要说明",
          }),
        );
      },
      "被引用的标题 一段摘要说明",
    ],
    [
      "图库",
      () => {
        $getRoot().append(createGallery([{ url: "/a.jpg", alt: "海边日落" }], "grid"));
      },
      "海边日落 auto cover",
    ],
    [
      "剧透",
      () => {
        const spoiler = createSpoiler();

        if ($isElementNode(spoiler)) spoiler.append($createTextNode("被盖住的内容"));

        $getRoot().append(spoiler);
      },
      "被盖住的内容",
    ],
    [
      "附件",
      () => {
        $getRoot().append(createFile({ src: "/files/a.zip", name: "课程设计源码.zip" }));
      },
      "课程设计源码.zip",
    ],
    [
      "代码块",
      () => {
        $convertFromMarkdownString(
          "```ts\n    indented first line\n\n  second\n```\n",
          IMPORT_TRANSFORMERS,
        );
      },
      "indented first line\n\n  second",
    ],
    [
      "表格",
      () => {
        $convertFromMarkdownString("| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n", IMPORT_TRANSFORMERS);
      },
      "甲\n乙\n丙\n丁",
    ],
    [
      "列表",
      () => {
        $convertFromMarkdownString("- 甲\n- 乙\n", IMPORT_TRANSFORMERS);
      },
      "甲\n乙",
    ],
    [
      "空文档",
      () => {
        // 根节点保持空。
      },
      "",
    ],
    [
      "边界空白",
      () => {
        const paragraph = $createParagraphNode();

        paragraph.append($createTextNode("  甲  "));
        $getRoot().append(paragraph);
      },
      "甲",
    ],
    [
      "行内边界空白",
      () => {
        const paragraph = $createParagraphNode();

        paragraph.append($createTextNode("甲 ").toggleFormat("bold"));
        paragraph.append($createTextNode(" 乙"));
        $getRoot().append(paragraph);
      },
      "甲 乙",
    ],
    [
      "装饰字段空格",
      () => {
        $getRoot().append(
          createLinkCard({
            url: "https://example.com/some/post",
            title: "  带空格标题  ",
            description: "  一段摘要  ",
          }),
        );
      },
      "带空格标题 一段摘要",
    ],
  ];

  for (const [label, build, expected] of cases) {
    const renders = projectionRendersOf(build);

    ok(
      `plain 口径：${label}`,
      renders.text === expected,
      JSON.stringify(renders.text),
    );
    ok(
      `plain 口径：${label} 与薄壳同一份`,
      renders.shell === expected,
      JSON.stringify(renders.shell),
    );
  }
}

/* 差异只在两个位置：行内边界空格与装饰字。 */
{
  const projection = projectionOfMarkdown(
    `甲${PROJECTION_BOLD}乙${PROJECTION_BOLD}丙\n\n前[示例](https://example.com)后\n`,
  );
  const plain = renderProjectionPlain(projection);
  const withoutInlineBoundary = renderProjectionPlain(projection, {
    includeDecorations: false,
    inlineSeparator: "",
  });
  const positions = inlineBoundaryPositions(projection);
  const points = Array.from(plain);
  const removed = points
    .filter((_, index) => !positions.includes(index))
    .join("");

  ok("行内边界空格的位置可逐处对照", plain === "甲 乙 丙\n前 示例 后", plain);
  ok(
    "AI 口径：行内边界不插字符",
    projection.text === "甲乙丙\n前示例后",
    projection.text,
  );
  ok(
    "差异位置逐个落在空格上",
    positions.length === 4 && positions.every((index) => points[index] === " "),
    JSON.stringify(positions),
  );
  ok("去掉差异位置即得 AI 口径的正文", removed === projection.text, removed);
  ok(
    "两个开关去掉即得 AI 口径的正文",
    withoutInlineBoundary === projection.text,
    withoutInlineBoundary,
  );
}

/* 装饰字：块级装饰单独成行，行内装饰与前后行内段同一行。 */
{
  const editor = createHeadlessEditor({
    namespace: "probe-lexical-projection-decoration",
    nodes: CONTENT_NODES,
    onError: (error: Error) => {
      throw error;
    },
  });

  editor.update(
    () => {
      $convertFromMarkdownString("甲乙\n\n丙丁\n", IMPORT_TRANSFORMERS);
      $getRoot()
        .getFirstChild()
        ?.insertAfter(
          createLinkCard({
            url: "https://example.com/some/post",
            title: "被引用的标题",
            description: "一段摘要说明",
          }),
        );
    },
    { discrete: true },
  );

  const projection = editor.getEditorState().read(() => $buildProjection());
  const plain = renderProjectionPlain(projection);
  const decoration = projection.decorations[0];
  const decorationText = "被引用的标题 一段摘要说明";
  const decorationIndex = 3;

  ok(
    "块级装饰的字进了 plain 口径",
    plain === `甲乙\n${decorationText}\n丙丁`,
    plain,
  );
  ok("块级装饰不进 AI 口径", projection.text === "甲乙\n丙丁", projection.text);
  ok(
    "块级装饰的位置可逐处对照",
    decoration !== undefined &&
      decoration.inline === false &&
      decoration.text === decorationText &&
      decoration.plainIndex === decorationIndex,
    JSON.stringify(decoration),
  );
  ok(
    "装饰位置处确实是该段正文",
    decoration !== undefined &&
      decoration.plainIndex !== null &&
      Array.from(plain)
        .slice(
          decoration.plainIndex,
          decoration.plainIndex + Array.from(decorationText).length,
        )
        .join("") === decorationText,
    plain,
  );
  ok(
    "去掉装饰段即得 AI 口径的正文",
    plain.replace(`${decorationText}\n`, "") === projection.text,
    plain,
  );

  const inlineProjection = projectionOfMarkdown("甲$E=mc^2$乙\n");
  const inlinePlain = renderProjectionPlain(inlineProjection);
  const inlineDecoration = inlineProjection.decorations[0];

  ok("行内装饰的字进了 plain 口径", inlinePlain === "甲 E=mc^2 乙", inlinePlain);
  ok(
    "行内装饰的位置可逐处对照",
    inlineDecoration !== undefined &&
      inlineDecoration.inline === true &&
      inlineDecoration.text === "E=mc^2" &&
      inlineDecoration.plainIndex === 2,
    JSON.stringify(inlineDecoration),
  );
  ok(
    "行内装饰与前后行内段同一行",
    renderProjectionPlain(inlineProjection, {
      includeDecorations: false,
      inlineSeparator: "",
    }) === inlineProjection.text,
    inlineProjection.text,
  );
}


/* ---------------------------------------------------------------------- */

console.log(`\n通过 ${pass}，失败 ${fail}`);

process.exit(fail === 0 ? 0 : 1);
