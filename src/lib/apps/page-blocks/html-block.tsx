import { newBlockId, type PageHtmlBlock } from "./contract";
import { parseHtmlVariables } from "./html-variables";

/**
 * HTML 块的数据部分。
 *
 * 渲染与编辑在 html-block-view.tsx（客户端组件）：块内容写进不带 allow-same-origin 的
 * 沙箱 iframe，自定义 CSS 与 JS 在站内主样式之前加载。隔离方案、CSP 依赖与加载顺序
 * 的说明见该文件文件头。
 *
 * 本文件不加 "use client"：块列表的值校验、探针与服务端模块只需要形状判断，不应因此
 * 牵入浏览器组件。呈现与编辑以转导出方式对齐契约约定的导出名。
 */

export const TYPE = "html" as const;

/** 块字段的长度上限由块列表校验负责；此处只给新增块的初始值。 */
export function emptyBlock(): PageHtmlBlock {
  return {
    id: newBlockId(),
    type: TYPE,
    html: "",
    css: "",
    js: "",
    cssFiles: [],
    jsFiles: [],
  };
}

/** 缺失的文本字段按空串处理，便于读取旧数据与手写值；类型不符则判为形状错误。 */
function readText(value: unknown): string | null {
  if (value === undefined) return "";
  return typeof value === "string" ? value : null;
}

/** 文件地址列表：要求字符串数组，去掉空白项；状态字段缺失时按空列表处理。 */
function readFileList(value: unknown): string[] | null {
  if (value === undefined) return [];

  if (!Array.isArray(value)) return null;

  const entries: string[] = [];

  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const trimmed = entry.trim();
    if (trimmed !== "") entries.push(trimmed);
  }

  return entries;
}

/**
 * 只判形状：标识、类型与各字段类型。高度取正有限数并四舍五入，其余取值按未配置处理，
 * 渲染侧再按上下限收拢。
 */
export function parseBlock(value: unknown): PageHtmlBlock | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;

  const record = value as Record<string, unknown>;

  if (record.type !== TYPE) return null;
  if (typeof record.id !== "string" || record.id.trim() === "") return null;

  const variables = parseHtmlVariables(record.variables);
  if (variables === null) return null;

  const html = readText(record.html);
  const css = readText(record.css);
  const js = readText(record.js);
  const cssFiles = readFileList(record.cssFiles);
  const jsFiles = readFileList(record.jsFiles);

  if (html === null || css === null || js === null) return null;
  if (cssFiles === null || jsFiles === null) return null;

  const block: PageHtmlBlock = {
    id: record.id.trim(),
    type: TYPE,
    html,
    css,
    js,
    ...(variables === undefined ? {} : { variables }),
    cssFiles,
    jsFiles,
  };

  if (typeof record.height === "number" && Number.isFinite(record.height) && record.height > 0) {
    block.height = Math.round(record.height);
  }

  return block;
}

export { HtmlBlockEditor, HtmlBlockView } from "./html-block-view";
