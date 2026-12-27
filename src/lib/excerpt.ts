/**
 * 把一段文字裁到指定长度。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它在这里，而不是留在某个页面文件里
 * ══════════════════════════════════════════════════════════════════════════
 * 它原先叫 `excerptFrom`，写在随笔详情页那个文件里，长度写死 120。
 *
 * 那个位置的问题是**用不到别处**：文章页要一句摘要，得再抄一份；编辑器的
 * 「获取」按钮要一份 50 字的，得抄第三份。而三份必然会漂移 —— 漂移的表现是
 * 「同一篇文章，列表页摘要和 SEO 描述不一样长」，看起来像数据没同步，其实是
 * 三处各有一份自己的那个数字。
 *
 * 所以它搬出来，并且**长度变成调用方传进来的**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 按**码点**切，不是按 `slice`
 * ══════════════════════════════════════════════════════════════════════════
 * `"…".slice(0, 1)` 看着没事，是因为那些字符恰好落在一个 UTF-16 码元里。
 * 而 `"👍".slice(0, 1)` 得到的是**半个代理对** —— 屏幕上显示成一个乱码方块，
 * 而且在字符串里它永远无法再拼回去。
 *
 * 中文写作里 emoji 出现在标题、标签、摘要里都很常见，所以这一条不是理论问题。
 * `Array.from` 按码点拆，切完拼回去仍是合法的字符串。
 *
 * 📌 它**不是**按「肉眼看到的一个字」切。组合字符（例如 `é` 写成 `e` + 声调符）
 * 是多个码点、一个字形，仍会被切开。要处理那一层得用 `Intl.Segmenter` ——
 * 而在这个站的文案里那是过度设计。真遇到时，把这里换成 `Intl.Segmenter` 即可。
 */

/** 摘要默认裁到多少字。列表页与 SEO 描述都用它。 */
export const DEFAULT_EXCERPT_LENGTH = 120;

/** 截断处的省略号。中文语境用全角的那一对。 */
export const EXCERPT_ELLIPSIS = "……";

/**
 * 裁到 `maxChars` 个字符，超长就在末尾补省略号。
 *
 * @param maxChars 保留多少个**码点**。传 50 就是「50 个中文字」那个 50。
 * @param ellipsis 截断处的记号。传空串就是纯粹截断，不加任何东西。
 *
 * ⚠️ 长度**算的是被保留的部分**，省略号不占额度。所以裁出来可能比 `maxChars`
 * 长两三个字符 —— 这是有意的：那三个点不是内容，不该挤掉一个中文字。
 */
export function truncateText(
  text: string,
  maxChars: number,
  ellipsis: string = EXCERPT_ELLIPSIS,
): string {
  if (maxChars <= 0) return "";

  const points = Array.from(text);

  if (points.length <= maxChars) return text;

  return points.slice(0, maxChars).join("") + ellipsis;
}

/**
 * 从一段正文里取摘要。
 *
 * 先压平空白：正文里的换行、缩进、连续空格在摘要里都是噪音 —— 摘要是**一行**
 * 文字，它出现在列表项、页面描述、分享卡片这些地方，那些地方不保留排版。
 *
 * ⚠️ 喂进来的必须是**纯文本**那一份（契约的 `plainText`），不是 Markdown，
 * 也不是 Lexical。压平与截断之外的事这里一概不做 —— 判据是「拿一份本来就是
 * 文字的东西」，而不是「猜哪些字符是标记」。那件事的正确位置是投影层
 * （`lib/lexical/project.ts` 与 `lib/lexical/plain-text.ts`）。
 *
 * @returns 内容为空时返回 `undefined`，而不是空串。
 *          「没有摘要」与「摘要是个空串」在调用方那里通常要分开处理
 *          （前者省略这个字段，后者会渲染出一个空的描述标签）。
 */
export function excerptFrom(
  text: string,
  maxChars: number = DEFAULT_EXCERPT_LENGTH,
): string | undefined {
  const flat = text.replace(/\s+/g, " ").trim();

  if (flat === "") return undefined;

  return truncateText(flat, maxChars);
}
