import { sanitizeSerializedJSON } from "@haklex/rich-headless";
import { createHeadlessEditor } from "@lexical/headless";
import { $convertToMarkdownString } from "@lexical/markdown";

import { CONTENT_NODES, EXPORT_TRANSFORMERS } from "./config";
import { collectPlainText } from "./plain-text";

/**
 * 把存下来的 Lexical state 投影回 Markdown 与纯文本。
 *
 * ── 为什么要有这一层 ────────────────────────────────────────────────────
 * 正文的本体换成 Lexical 之后，站内仍有一批消费方只知道「文本」是什么：
 * 搜索索引、页面描述、列表摘要、link-card 的地址识别。它们不是渲染器，
 * 不该各自去理解一棵 Lexical 树 —— 那会是同一个问题的第 N 份实现，而
 * 其中任何一份忘了改，症状都藏在搜索结果或 SEO 里，不在页面上。
 *
 * 所以投影只在这里做一次，其余各处调这个模块。
 *
 * ── 为什么是 Markdown 而不是 HTML ──────────────────────────────────────
 * 投影出的 Markdown 会交给 `components/markdown.tsx` 那一条既有管线，
 * 由它做白名单与消毒。这样「前台仍然只有一条渲染路径」这件事在换本体
 * 之后依然成立，安全模型一个字都不用改。
 *
 * ⚠️ 反向不成立：Markdown 表达不了 Lexical 的全部节点。投影是有损的，
 * 因此它**只能用于输出**（渲染、摘要、导出），不能拿来存回数据库。
 */

/**
 * 建一个 headless editor。
 *
 * `onError` 直接抛，而不是记日志后继续 —— 拿不到完整结果时，宁可让调用方
 * 看到异常，也不要返回一份「少了几段」的 Markdown。少掉的那几段在页面上
 * 看不出来，在下游却会被当成真的。
 */
function createProjector() {
  return createHeadlessEditor({
    nodes: CONTENT_NODES,
    onError: (error) => {
      throw error;
    },
  });
}

/**
 * 反序列化前先过一遍消毒：不认识的节点类型会被就地拆掉。
 *
 * 这是「内容里可能有我们不认识的节点」的兜底 —— 比如将来某个版本写进去的
 * 自定义块、或者被人手工改过的 JSON。不认识的节点若原样交给
 * `parseEditorState`，Lexical 的行为是抛错，整篇正文就没了；拆掉它是
 * 「少一个块」而不是「少一篇文章」。
 */
function parseSafely(json: string) {
  const sanitized = sanitizeSerializedJSON(json, { nodes: CONTENT_NODES });
  const editor = createProjector();

  editor.setEditorState(editor.parseEditorState(sanitized));

  return editor;
}

/**
 * Lexical state → Markdown。
 *
 * 解析失败或 JSON 本身坏了时返回空串，而不是抛出去穿透到页面 —— 投影坏掉
 * 应当表现为「这一段没渲染出来」，而不是整个路由 500。调用方若需要区分，
 * 用 `projectOk`。
 */
export function lexicalToMarkdown(json: string): string {
  try {
    const editor = parseSafely(json);

    return editor.read(() => $convertToMarkdownString(EXPORT_TRANSFORMERS));
  } catch {
    return "";
  }
}

/**
 * 按存储格式把正文投影成 Markdown。
 *
 * 库里存的是什么（Markdown 还是 Lexical state）是**存储的细节**；对外一律
 * 是 Markdown。所有出口都用这一个函数决定该怎么办，免得每个消费方各写一遍
 * `format === "lexical" ? ... : ...` —— 那种重复里只要有一处写反，症状是
 * 「某个页面显示成一段 JSON」，而它看起来像数据坏了。
 */
export function bodyToMarkdown(content: string, format: string): string {
  return format === "lexical" ? lexicalToMarkdown(content) : content;
}

/**
 * `bodyToMarkdown` 的可空版 —— 专题的 `introduce` 可以为空，
 * 而「没有内容」与「内容为空串」不是一回事。
 */
export function bodyToMarkdownOrNull(
  content: string | null,
  format: string,
): string | null {
  return content === null ? null : bodyToMarkdown(content, format);
}

/**
 * Lexical state → 纯文本。
 *
 * 给搜索、摘要、页面描述这类**只关心字**的地方用。与 Markdown 的区别是
 * 它不带任何标记符号 —— 拿它去截断不会得到「## 标题」这种前缀。
 */
export function lexicalToPlainText(json: string): string {
  try {
    const editor = parseSafely(json);

    /*
      ⚠️ 走 `collectPlainText`，不是 `$getRoot().getTextContent()`。

      后者对这一批扩展节点几乎全是空串 —— 十一种 DecoratorNode 的内容存在节点
      自己的字段里，不在子节点上，而它们都没有覆盖 `getTextContent()`。于是
      「文章写得越丰富，能搜到的字越少」，而页面上一切正常。

      完整理由与那条排除表在 `plain-text.ts` 的文件头。
    */
    return editor.read(() => collectPlainText());
  } catch {
    return "";
  }
}

/**
 * 声明的格式与内容**符不符**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它挡的是一类「两头都没错」的静默故障
 * ══════════════════════════════════════════════════════════════════════════
 * 写入方把一段 Markdown 标成了 `lexical` 存进去，取数方见 `lexical` 就去做投影，
 * 而那段文字不是合法 JSON —— `lexicalToMarkdown` 的 catch 返回空串。
 *
 * 于是**正文静默变成空串**：写得进去、读得出来、不报任何错。两端各自按自己收到的
 * 格式办事，谁都没做错，错的是「格式」这个声明本身没人核对过。
 *
 * 所以校验放在**写入之前**：声明 `lexical` 就先确认它真的解析得出文档。
 * 不符就当场失败 —— 把一次静默的数据损坏换成一次可见的拒绝。
 *
 * ⚠️ Markdown 那一支**没有可校验的形状** —— 任何字符串都是合法的 Markdown。
 * 这不是「放它过」，而是「这一支本来就无从判断」，所以它不该假装能判断。
 */
export function contentMatchesFormat(content: string, format: string): boolean {
  if (format !== "lexical") return true;

  /*
    ⚠️ 空串算通过。

    一言的 `chat` 段就是空串，而「没有内容」与「内容格式不对」是两件事 ——
    把空的判成失败会让那些本来就该空的段写不进去。
  */
  if (content === "") return true;

  return projectOk(content);
}

/**
 * 按存储格式把正文投影成**纯文本**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `bodyToMarkdown` 是两件不同的事，不能互相替代
 * ══════════════════════════════════════════════════════════════════════════
 * Markdown 是**给渲染的**：它带着标记，那些标记有结构含义（`##` 是标题、
 * `**` 是加粗）。
 *
 * 纯文本是**给读字的地方**：搜索索引、页面描述、分享标题。那些地方要的是
 * 那几个字本身，标记在那里不是结构而是噪音 ——
 *
 *   · 进搜索索引 → 搜「##」会命中一堆文章，而那不是一个查询；
 *   · 进页面描述 → 搜索结果里显示「## 标题 正文…」；
 *   · 进分享标题 → 一条推文里带着星号。
 *
 * 先前那几处各自用正则粗裁（`replace(/[#*`>_[\]()!]/g, " ")`），能应付
 * Markdown。但那是一份**基于字符的猜测**：它分不清「正文里的一个井号」与
 * 「一个标题记号」，而 Lexical 里的字号、提示区、剧透那些根本没有对应的字符，
 * 粗裁对它们只能是什么都不做。
 *
 * 这里走的是结构：把文档解析出来、取它的 `getTextContent()`。所以它对任何节点
 * 都成立，不需要认识它们。
 */
export function bodyToPlainText(content: string, format: string): string {
  return format === "lexical" ? lexicalToPlainText(content) : content;
}

/**
 * 投影是否成功。
 *
 * 给「必须知道成没成」的调用方用（迁移脚本、探针）。页面上不需要它 ——
 * 那里空串就是正确的降级。
 */
export function projectOk(json: string): boolean {
  try {
    parseSafely(json);

    return true;
  } catch {
    return false;
  }
}
