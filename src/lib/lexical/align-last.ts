import { createState } from "lexical";

/**
 * 「两端分散」在块上的状态。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要一个 NodeState
 * ══════════════════════════════════════════════════════════════════════════
 * 就像 Word 的「分散对齐」：一行四五个字时，那四五个字均匀铺满一整行，
 * 第一个贴左边、最后一个贴右边。它由两条 CSS 合成：
 *
 *   · `text-align: justify`      —— 除最后一行外的行两端对齐
 *   · `text-align-last: justify` —— **最后一行**也两端对齐
 *
 * 前者有对应的 Lexical 对齐取值，后者**没有**（`ElementFormatType` 只有
 * left / start / center / right / end / justify 六个）。所以「最后一行也要拉开」
 * 这条信息必须单独存在某个地方 —— 而这个「某个地方」比看上去难找：
 *
 *   ✗ `ElementNode.setStyle()` 的 `__style` —— **不会进序列化**。它对元素节点
 *     来说只是 Lexical 内部给子树文本样式用的兜底值，DOM 上的对齐是靠
 *     `setElementFormat()` 按 format 位写的。存进去刷新就没了。
 *
 *   ✗ `setTextStyle()` 的 `textStyle` —— 只在**该块没有文本子节点**时才会被
 *     写进 JSON（见 `LexicalElementNode.exportJSON` 里那个条件，上游 issue #7968）。
 *     而正常段落必然有文本子节点，所以它同样存不住。
 *
 *   ✗ 挪用一个没人用的 format 取值（比如 `end`）—— 能存住，但存进库的文档里
 *     会写着 `"format": "end"`，而它其实是分散对齐。后来的人读那份 JSON 会被骗。
 *
 *   ✗ 继承一个 `ContentParagraphNode` 加字段 —— 官方节点里，**段落是唯一不能
 *     这么干的**。`$createParagraphNode()` 在 Lexical 内部被到处调用（回车换行、
 *     Markdown 导入、列表处理），每造一个都会因为「类对不上注册表」而抛错。
 *     表格能这么做，只是因为它的创建入口只有我们自己那一个。
 *
 * ✅ `createState()` —— Lexical 0.49 的节点状态机制。它是给**任意**节点附加
 *    自定义字段用的官方途径，会随着 `exportJSON` 一起出去（序列化成一个 `$` 键），
 *    读回来也在。
 *
 * 实测确认过：段落被序列化成
 * `{…,"type":"paragraph","$":{"alignLast":"justify"}}`，重新解析后读得回来。
 */

/** 状态的键名。它会出现在序列化结果的 `$` 对象里。 */
export const ALIGN_LAST_KEY = "alignLast";

/** 标记用的取值与 DOM 属性名。CSS 里按属性接住。 */
export const ALIGN_LAST_VALUE = "justify";
export const ALIGN_LAST_ATTR = "data-align-last";

/**
 * 节点状态：这个块的「最后一行」要不要也拉开。
 *
 * ⚠️ 空串表示「不要」—— 与「这个节点上没设过」是同一件事，所以不必再区分
 * `undefined`。这样读的时候不用判空。
 */
export const alignLastState = createState(ALIGN_LAST_KEY, {
  parse: (value: unknown) => (typeof value === "string" ? value : ""),
});
