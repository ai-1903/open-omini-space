import { $createTextNode, type LexicalNode } from "lexical";
import {
  CHECK_LIST,
  TRANSFORMERS,
  isTableRowDivider,
  type TextMatchTransformer,
  type Transformer,
} from "@lexical/markdown";
import { $createTableCellNode, $createTableRowNode } from "@lexical/table";
import {
  allHeadlessNodes,
  allHeadlessTransformers,
  customHeadlessNodes,
} from "@haklex/rich-headless";
import { SPOILER_TRANSFORMER } from "@haklex/rich-headless/transformers";

import { ContentTableNode } from "./nodes/content-table";
import { AutoLinkCardNode } from "./nodes/auto-link-card";
import { DownloadCardNode } from "./nodes/download-card";
import {
  AlertQuoteNode,
  BannerNode,
  TagNode,
} from "./nodes/rich-blocks";

/**
 * 编辑器与服务端投影共用的节点、转换器配置。
 *
 * ── 为什么两个方向要分开列 ──────────────────────────────────────────────
 * 「Markdown 与 Lexical 之间来回」不是一组转换器，而是两组，方向互不相通：
 *
 *   · **导入**（Markdown -> Lexical）由 `@lexical/markdown` 的官方转换器承担，
 *     但官方**故意不含**图片、水平线、表格 —— 官方文档把这几个留给使用方自己
 *     决定怎么表示。
 *   · **导出**（Lexical -> Markdown）由 `@haklex/rich-headless` 提供，它覆盖了
 *     我们全部的扩展节点（剧透、公式、注音、Mermaid……），但**明说了是
 *     export-only**：它的 `replace` 全是空操作，拿来导入只会把语法原样当文本。
 *
 * 一开始把两者当成同一套用过，结果是「往返看起来完全正确」—— 因为没被识别的
 * 语法也会原样回来。那是个假象，节点类型一查就露馅。
 */

/**
 * 全部可用的节点类，服务端与客户端必须是同一份。
 *
 * 两边不一致的失败方式是安静而难查的：客户端编辑器里造出来的节点，服务端
 * 投影时不认识，会被消毒层当未知节点拆掉 —— 表现为「保存时好好的，前台少一段」。
 */
export const CONTENT_NODES = [
  /*
    ⚠️ 把官方的表格节点换掉。

    同名的**后注册者胜**，这是 Lexical 支持的用法。代价是所有创建表格的地方
    都不能再走 `$createTableNode()` —— 那个工厂里硬编码了官方的类，拿到的节点
    与注册表里的对不上，Lexical 会直接抛错。插入表格用自己的构造函数（见
    `editor-toolbar.tsx`）。
  */
  /*
    ⚠️ 三个块要用**我们自己的**类，所以从这里把上游同名的三个滤掉。

    注册表里「同名的后注册者胜」是 Lexical 支持的用法（表格那条同源）。沿用同名
    还有一层好处：库里那些老文档不用改就能读出来 —— 老形状的转换在各自的
    `importJSON` 里做，见 `nodes/rich-blocks.ts`。

    为什么非换不可：上游那三个是 `DecoratorNode`，正文存在节点字段上，**光标进不去**，
    所以不能就地打字、不能嵌套任何东西。而这三个块本来就该是容器。
  */
  ...allHeadlessNodes.filter(
    (node) =>
      node.getType() !== "table" &&
      node.getType() !== "alert-quote" &&
      node.getType() !== "banner" &&
      node.getType() !== "tag",
  ),
  ContentTableNode,
  AlertQuoteNode,
  BannerNode,
  TagNode,
  /*
    ⚠️ 下载卡片是**本项目自己写的**节点（上游那四十个里没有它）。

    它必须在这张表里 —— 投影层反序列化前会过一遍
    `sanitizeSerializedJSON(json, { nodes })`，**不在表里的类型会被就地拆掉**。
    漏掉这一处的症状是「保存时好好的，读出来那个块没了」，而它发生在投影层，
    与「忘了注册」这个动作看起来毫无关系。

    见 `nodes/download-card.ts`。
  */
  DownloadCardNode,
  /*
    ⚠️ 它必须在这里，尽管它从不进数据库。

    `sanitizeSerializedJSON(json, { nodes: CONTENT_NODES })` 会把**不在表里**的
    节点类型就地拆掉。这一个由前台的一个变换在载入时造出来 —— 造出来之后它就在
    编辑器状态里了，而投影层再反序列化一次时那张表就是这一张。少了它，卡片会在
    消毒那一步被吃掉。

    📌 它落在最后：`link-card` 在上游那批里，而「同名的后注册者胜」这条规则意味着
    位置会决定谁赢。两者类型名不同，所以这里不冲突 —— 摆在后面只是省得将来有人
    看见两个卡片名字挨着，以为其中一个覆盖了另一个。
  */
  AutoLinkCardNode,
];

/**
 * 官方 Lexical 之外的扩展节点类型 —— 剧透、公式、注音、图库那一批。
 *
 * 用来回答一个具体问题：**这个节点能不能从 Markdown 里来？** 不能的那些
 * （也就是这一批）只能由编辑器插入，因为 Markdown 里没有它们的语法。
 */
export const EXTENDED_NODE_TYPES: ReadonlySet<string> = new Set(
  customHeadlessNodes.map((node) => node.getType()),
);

/**
 * 按类型名从注册表里取节点类。
 *
 * 取的是**已经注册进去的同一个类**，而不是从别处再 import 一个同名的 ——
 * 同名不同源的两个类在 `parseEditorState` 时会被判成「不认识这个节点」，
 * 而那正是最难查的一类问题：两边看起来都对，只是不是同一个。
 */
function nodeClassOf(type: string) {
  const found = CONTENT_NODES.find((node) => node.getType() === type);

  if (!found) {
    throw new Error(`Lexical 节点集里没有 ${type} 这个类型`);
  }

  return found;
}

/**
 * 导入方向缺的转换器：图片。
 *
 * 官方 `TRANSFORMERS` 里没有图片，而粘贴进来的 Markdown 里图片很常见。
 * 认不出来时它会退化成一段字面文本 `![说明](地址)`，在编辑器里看得见、
 * 在前台也照样显示成这串字符 —— 不像报错，更像没做完。
 */
const IMAGE_TYPE = "image";
const imageClass = nodeClassOf(IMAGE_TYPE);

/**
 * 造一个图片节点。⚠️ 只能在 `editor.update()` / `editor.read()` 里调用。
 *
 * 走 `importJSON` 是因为这些节点类由 `@haklex/rich-headless` 提供，它没有导出
 * `$createImageNode` 那样的工厂，类型信息在上游也丢了 —— JSON 形状是从
 * `exportJSON()` 实测出来的，不是猜的。
 */
export function createImageNode(src: string, altText: string): LexicalNode {
  return (
    imageClass as unknown as {
      importJSON: (json: unknown) => LexicalNode;
    }
  ).importJSON({ type: IMAGE_TYPE, version: 1, src, altText });
}

const IMAGE_TRANSFORMER: Transformer = {
  type: "element",
  dependencies: [imageClass],
  // 导出由 @haklex/rich-headless 负责，这里给出双向签名里的另一半。
  export: () => null,
  // ⚠️ `$` 是有意的：只认**独占一行**的图片。
  regExp: /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/,
  replace: (parentNode, _children, match, isImport) => {
    if (!isImport) return;

    const [, altText, src] = match;

    const image = createImageNode(src, altText);

    /*
      ⚠️ **块级，不是行内** —— 这一条是实测出来的，不是风格选择。

      投影器只认 root 下的图片：把同一个 image 节点放进段落里，导出结果是
      **空串**（整个图片凭空消失）。而「存得进去、导不出来」是最糟的一种状态：
      编辑器里看得见，导出的 Markdown 里没有，用户只有在别处打开那份文件时
      才会发现。

      代价是段落中间夹着的图片不会被识别成图片节点，只当普通文字。这个取舍
      与参考实现的判断一致 —— 图片不是行内元素。
    */
    parentNode.replace(image);
  },
};

/**
 * 导入方向缺的转换器：水平线。
 *
 * Lexical 的核心导入器**故意不含**主题分隔线（thematic break），所以 `---`
 * 会变成一段内容为 `---` 的普通段落。这与它在 Markdown 里的含义相去甚远，
 * 而在页面上只是一个短横线，不容易被当成缺陷。
 */
const HORIZONTAL_RULE_TYPE = "horizontalrule";
const horizontalRuleClass = nodeClassOf(HORIZONTAL_RULE_TYPE);

const HORIZONTAL_RULE_TRANSFORMER: Transformer = {
  type: "element",
  dependencies: [horizontalRuleClass],
  export: () => null,
  regExp: /^(?:---|\*\*\*|___)\s*$/,
  replace: (parentNode, _children, _match, isImport) => {
    // 只在导入时替换；用户敲出的 `---` 由 markdown 快捷键那条路管。
    if (!isImport) return;

    /*
      ⚠️ 节点只能在 `editor.update()` 里创建，而转换器的 `replace` 正好在
      那个上下文里 —— 所以这里能直接造，不需要绕道先拼一份 JSON 再解析。
    */
    const rule = (
      horizontalRuleClass as unknown as {
        importJSON: (json: unknown) => LexicalNode;
      }
    ).importJSON({ type: HORIZONTAL_RULE_TYPE, version: 1 });

    parentNode.replace(rule);
  },
};

/**
 * 造一条分割线。⚠️ 只能在 `editor.update()` / `editor.read()` 里调用。
 *
 * ── 为什么要有这个函数，而不是 `editor.dispatchCommand(INSERT_HORIZONTAL_RULE_COMMAND)`
 * `INSERT_HORIZONTAL_RULE_COMMAND` **只有人发、没有人听**。
 *
 * 它由 `@lexical/extension` 的 `HorizontalRuleExtension` 注册，而那个扩展在本仓
 * 从来没有被装上 —— 于是 `dispatchCommand` 返回 `false`，什么也不发生。没有报错、
 * 没有 toast、编辑器纹丝不动，症状就是「点了没反应」。
 *
 * 节点本身一直是注册着的（`horizontalrule` 来自 `allHeadlessNodes`），导入 `---`
 * 那条路也一直能用 —— 坏的只有「按按钮插一条」这一条路，所以缺陷看起来像按钮
 * 的问题，其实不是。
 *
 * 绕开命令、直接造节点，顺带把它并进与其它插入物**同一条**路径（`insertNode`），
 * 于是它也就自动拿到了那条路径上的块级修正。
 */
export function createHorizontalRuleNode(): LexicalNode {
  return (
    horizontalRuleClass as unknown as {
      importJSON: (json: unknown) => LexicalNode;
    }
  ).importJSON({ type: HORIZONTAL_RULE_TYPE, version: 1 });
}

/*
  表格单元格的表头标记。`@lexical/table` 没有把这个枚举导出成常量，
  值取自它的实现（ROW = 1，BODY = 0）。写成具名常量而不是裸数字，是因为
  读到这里的人需要一眼看出它是个协议值，而不是随手写的开关。
*/
const TABLE_CELL_HEADER = 1;
const TABLE_CELL_BODY = 0;

const tableClass = nodeClassOf("table");
const tableRowClass = nodeClassOf("tablerow");
const tableCellClass = nodeClassOf("tablecell");

/**
 * 导入方向缺的转换器：GFM 表格。
 *
 * 表格是**跨行**结构，所以用多行转换器，并且自己扫行 —— 官方那个
 * 「匹配到结束标记为止」的默认行为在这里不好用：表格没有结束标记，
 * 它只是「连续几行都以竖线开头」。
 *
 * ⚠️ 竖线开头**不等于**表格。普通段落也能以 `|` 开头，而 GFM 的判据是
 * **第二行必须是分隔行**（`| --- | --- |`）。不满足时返回 `null`，
 * 把这个位置交还给别的转换器 —— 否则会把一段普通文字吃掉。
 */
const TABLE_TRANSFORMER: Transformer = {
  type: "multiline-element",
  dependencies: [tableClass, tableRowClass, tableCellClass],
  export: () => null,
  regExpStart: /^\s*\|.*\|\s*$/,
  replace: () => {
    // 真正的实现在 handleImportAfterStartMatch，这个入口不会走到。
  },
  handleImportAfterStartMatch: ({ lines, rootNode, startLineIndex }) => {
    const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
    const splitRow = (line: string) =>
      line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim());

    let end = startLineIndex;
    while (end < lines.length && isRow(lines[end])) end += 1;

    const rows = lines.slice(startLineIndex, end);

    // 第二行是分隔行才算表格，否则交还。
    if (rows.length < 2 || !isTableRowDivider(rows[1])) {
      return null;
    }

    /*
      ⚠️ `new ContentTableNode()`，不是 `$createTableNode()` —— 那个工厂内部
      硬编码了官方的类，而注册表里是我们这个子类。用错了会在「导入一份带表格
      的 Markdown」时抛「type 与注册的节点不匹配」，而那时作者看到的只是
      「粘贴没反应」。
    */
    const table = new ContentTableNode();
    const headerRow = $createTableRowNode();

    for (const text of splitRow(rows[0])) {
      const cell = $createTableCellNode(TABLE_CELL_HEADER);
      cell.append($createTextNode(text));
      headerRow.append(cell);
    }

    table.append(headerRow);

    for (const row of rows.slice(2)) {
      const bodyRow = $createTableRowNode();

      for (const text of splitRow(row)) {
        const cell = $createTableCellNode(TABLE_CELL_BODY);
        cell.append($createTextNode(text));
        bodyRow.append(cell);
      }

      table.append(bodyRow);
    }

    rootNode.append(table);

    // 第二个元素是「处理到的最后一行」，跳过那几行表格源码。
    return [true, end - 1];
  },
};

/**
 * 一份空文档。
 *
 * 新建文章 / 随笔时用它当正文的初始值，清空编辑器时也用它。
 *
 * ⚠️ 它必须是**合法**的 Lexical state，不能是空串之外的任何东西 —— 新建时
 * 如果随手塞一句 Markdown（比如 `# 未命名文章`），编辑器会拿它去 `JSON.parse`，
 * 结果是新建流程直接抛 `Unexpected token '#'`。而标题本来就有自己的字段，
 * 正文里再写一遍是多余的。
 */
export const EMPTY_DOCUMENT = JSON.stringify({
  root: {
    /*
      ⚠️ **必须有一个空段落，`children: []` 不行。**

      Lexical 的根节点不允许为空，喂给它一份没有子节点的文档会抛
      「setEditorState: the editor state is empty. Ensure the editor state's
      root node never becomes empty.」—— 而新建文章走的正是这条路。

      空段落是编辑器里「什么都不写」的那个状态，也是光标能停下来的地方。
      一个没有段落的文档在界面上没有落脚点，那不是「空文档」而是「坏文档」。
    */
    children: [
      {
        children: [],
        direction: null,
        format: "",
        indent: 0,
        textFormat: 0,
        textStyle: "",
        type: "paragraph",
        version: 1,
      },
    ],
    direction: null,
    format: "",
    indent: 0,
    type: "root",
    version: 1,
  },
});

/** Markdown -> Lexical。 */
/*
  ── 公式：敲 `$...$` 与 `$$...$$`

  ⚠️ 这两条是**作者打出记号就地转换**，不是插入时才算数。

  作者写行内公式时的动作是「把 `x^2` 用美元号夹起来」—— 那是 Markdown 里本来就有的
  写法，也是他自己认得的写法。要求他先点工具栏、再弹个框、再填一遍，等于让同一份
  信息输入两遍，而中间那一次还会打断思路。

  📌 与工具栏那两个公式入口的分工：

    这里     作者**打出**记号，就地变成公式。这是常态。
    工具栏   他要在一个空处插一条公式，手上还没有那段 LaTeX。

  后者是前者的补充，不是替代。
*/
const KATEX_INLINE_TYPE = "katex-inline";
const KATEX_BLOCK_TYPE = "katex-block";
const katexInlineClass = nodeClassOf(KATEX_INLINE_TYPE);
const katexBlockClass = nodeClassOf(KATEX_BLOCK_TYPE);

/** 按类型名造一个公式节点。与图片那条同一套：走 `importJSON`，因为上游没给工厂。 */
function makeKatex(type: string, equation: string) {
  return (
    nodeClassOf(type) as unknown as {
      importJSON: (json: unknown) => LexicalNode;
    }
  ).importJSON({ type, version: 1, equation });
}

/**
 * `$...$` 的判别式。
 *
 * ⚠️ 它**导出**出去是为了让探针能直接钉它。
 *
 * 这一条的全部难点在于判别，而不在于转换 —— 转换就是造个节点。所以真正该被钉住的
 * 是「哪些写法**不**该被当成公式」，而那几条例外光看代码看不出来，得跑。
 */
export const KATEX_INLINE_PATTERN = /(?<!\\)\$(?!\s)([^$\n]*[^\s$])\$$/;

/** 导入方向那一份。与上面只差结尾没有 `$` 锚（导入时公式后面还有别的字）。 */
export const KATEX_INLINE_IMPORT_PATTERN = /(?<!\\)\$(?!\s)([^$\n]*[^\s$])\$/;

const KATEX_INLINE_TRANSFORMER: TextMatchTransformer = {
  // ⚠️ `type: "text-match"` 是这个形状的判别式，不是可选的标注。
  type: "text-match",
  dependencies: [katexInlineClass],
  export: () => null,
  /*
    ══════════════════════════════════════════════════════════════════════
    ⚠️ 这条正则收得很紧，因为它面对的是**作者正在打字的中途状态**
    ══════════════════════════════════════════════════════════════════════
    `$...$` 是 LaTeX 与各家 Markdown 的通用写法，认得的人最多 —— 所以该收紧的是
    判别条件，不是换一个记号（换掉反而没人认得）。

    四条约束，每一条都对应一种真实的误伤：

      ① **必须有闭合的 `$`，且不能跨行**
         `(?<!\)\$ ... \$`
         少了它，作者打出第一个 `$` 之后**这一行后面所有内容**都会被吞进公式 ——
         而那正是他还没写完的时候。跨行同理：一段没闭合的公式会把下一段也吃掉。

      ② **开头的 `$` 后面不能是空白**
         `(?!\s)`
         挡的是「价格 $ 100 到 $ 200」这种写法：「$ 」后面是空格，不算公式开始。

      ③ **结尾的 `$` 前面不能是空白**
         `[^\s$]` 作为正文的最后一个字符
         挡的是「价格 $5 到 $10」：「到 $」前面是空格，不算公式结束。
         ②③ 合起来正是 Pandoc 那套判据，也是各家实现里最常见的一组。

      ④ **`\$` 是转义的美元号，不触发**
         `(?<!\)`
         作者要写一个真的美元号（价格、Shell 变量）时，前面加反斜杠就躲开了。

    ⚠️ 反斜杠那条用**后行断言**（lookbehind）。它在新版浏览器里是支持的，而这个
    文件只在编辑器里跑 —— 服务端投影走的是另一条路。
  */
  regExp: KATEX_INLINE_PATTERN,
  importRegExp: KATEX_INLINE_IMPORT_PATTERN,
  replace: (textNode, match) => {
    const equation = match[1];

    if (equation === undefined || equation.trim() === "") return;

    textNode.replace(makeKatex(KATEX_INLINE_TYPE, equation));
  },
  trigger: "$",
};

const KATEX_BLOCK_TRANSFORMER: Transformer = {
  type: "element",
  dependencies: [katexBlockClass],
  /*
    ⚠️ 独占一行才算。块级公式是**独立的一段**，而句子中间夹一个 `$$` 不是它的用法 ——
    行内那个由上面那条接。
  */
  regExp: /^\$\$([\s\S]+?)\$\$$/,
  /*
    ⚠️ **`export` 不能返回 `null`。**

    上游那条 `KATEX_BLOCK_TRANSFORMER` 自己也带一个 export（`$$…$$`），所以这里
    一度写着「交给上游」。但那个**够不着**：它是 `text-match` 型的，而
    `$convertToMarkdownString` 只在**文本节点**上问 text-match 型的 export ——
    `katex-block` 是一个独立的块，走的是元素那条路。结果是整条公式在导出时
    悄无声息地消失（不是变成 `$$$$`，是**什么都没有**）。

    行内那个不受影响：`katex-inline` 是文本节点级的，上游那条够得着。两者看起来
    是同一族节点，在导出这条路上却不是 —— 所以这一条得自己说。

    📌 字段名 `__equation` 见 `katex-node.ts` 文件头：它是实测出来的，不是推的。
  */
  export: (node) =>
    node.getType() === KATEX_BLOCK_TYPE
      ? `$$${(node as unknown as { __equation?: string }).__equation ?? ""}$$`
      : null,
  replace: (parentNode, _children, match) => {
    const equation = match[1];

    if (equation === undefined || equation.trim() === "") return;

    parentNode.replace(makeKatex(KATEX_BLOCK_TYPE, equation));
  },
};

export const IMPORT_TRANSFORMERS: Transformer[] = [
  IMAGE_TRANSFORMER,
  HORIZONTAL_RULE_TRANSFORMER,
  TABLE_TRANSFORMER,
  KATEX_INLINE_TRANSFORMER,
  KATEX_BLOCK_TRANSFORMER,
  /*
    ⚠️ **待办列表要自己加，`TRANSFORMERS` 里没有它。**

    `@lexical/markdown` 导出了三条列表转换器 —— `UNORDERED_LIST`、`ORDERED_LIST`、
    `CHECK_LIST` —— 而它默认那组 `TRANSFORMERS` 只装了前两条。少的那一条的后果是：

      `- [x] 做完了` 落成一个普通无序列表，方括号**原样留在文字里**。

    不报错，也没有任何地方提示。这与 `plugins/check-list.tsx` 记的那条是同一个形状的
    另一个面 —— 那一次是「命令没人听」，这一次是「语法没人认」，两次都是**静默**的。

    ⚠️ **导出侧不需要补。** `EXPORT_TRANSFORMERS` 走的 `allHeadlessTransformers`
    里三条都在（实测），所以编辑器里勾出来的待办列表本来就能正确写成 `- [x]`。
    缺的只有「从 Markdown 进来」这一半 —— 粘贴进来的、以及种子文章里写的。
  */
  CHECK_LIST,
  ...TRANSFORMERS,
];

/**
 * Lexical -> Markdown。
 *
 * ⚠️ **块级公式那一条必须排在最前。**

  它不是上游 `allHeadlessTransformers` 里那条的替代 —— 那一条够不着（见
  `KATEX_BLOCK_TRANSFORMER` 的 `export` 那段）。两条并存不冲突：上游那条是
  `text-match` 型，只在文本节点上被问到；我们这条是元素型，只在元素上被问到，
  而 `katex-block` 是元素。
 */
export const EXPORT_TRANSFORMERS: Transformer[] = [
  KATEX_BLOCK_TRANSFORMER,
  /*
    剧透须有独立一条，导出才写得出 `||...||`。

    只加在导出侧，不要加到 `IMPORT_TRANSFORMERS`。haklex 的
    `SPOILER_TRANSFORMER` 之 `replace` 为 `NOOP` —— 导入型转换器靠 `replace` 造
    节点，空函数等于未做任何事。加过去只会让人以为 `||文字||` 可以敲出来，实测不能。

    剧透进正文的路径只有一条：工具栏的按钮（见 `lib/lexical/blocks.ts` 的
    `insertSpoiler`）。
  */
  SPOILER_TRANSFORMER,
  ...allHeadlessTransformers,
];
