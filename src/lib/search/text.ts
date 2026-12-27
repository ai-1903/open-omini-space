/**
 * 索引文本处理：压平正文，并为无标题内容生成标题。
 *
 * toBody 供有正文的内容记录，deriveTitle 供瞬息与一言等无标题内容。两处截断
 * 长度各有用途，因此分别保留常量。
 */

/** 一篇内容在索引里最多保留的正文长度。 */
const MAX_BODY_LENGTH = 8000;

/** 无标题内容生成标题时的长度上限。 */
const DERIVED_TITLE_LENGTH = 60;

/**
 * 把正文压成索引用的纯文本。
 *
 * 只做空白压缩与截断，不做标记剥离：分词器本身会排除标点与符号，额外解析一遍
 * Markdown 只会多出一条与渲染器漂移的路径。
 */
export function toBody(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length > MAX_BODY_LENGTH ? flat.slice(0, MAX_BODY_LENGTH) : flat;
}

/**
 * 从正文生成标题：压成一行并截断。
 *
 * 标题生成规则与分享面板的同名逻辑分开：两者长度与取舍不同，合并会让一处调整
 * 意外改变另一处。
 */
export function deriveTitle(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length > DERIVED_TITLE_LENGTH
    ? `${flat.slice(0, DERIVED_TITLE_LENGTH)}…`
    : flat;
}
