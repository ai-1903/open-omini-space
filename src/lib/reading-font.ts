/**
 * 正文与标题的字族档位。
 *
 * 读者在文章页与随笔页的二级导航上选一档，改的只是当次阅读的观感：不落库、不写
 * localStorage，重新进来回到默认档。
 *
 * 档位的 id 与标签写在本模块，字族串写在 CSS 里（见 globals.css 的
 * html[data-reading-font] 一组规则）。分开是因为属性写在 html 上、由 CSS 接住，而
 * 四个档位要渲染成按钮 —— 边界落在「哪一侧更清楚」上，不是落在「离得近不近」上。
 *
 * 编辑器另有一份平行的字族表（editor-toolbar.tsx 的 FONT_FAMILIES），用途不同：
 * 编辑器版本写进行内样式、跟着文档存下去；本模块只作用当下一次会话。两处的字族串
 * 必须一致，改一侧要同时看另一侧。
 */

export const READING_FONTS = [
  { id: "default", label: "默认" },
  { id: "songti", label: "宋体" },
  { id: "kaiti", label: "楷体" },
  { id: "mono", label: "等宽" },
] as const;

export type ReadingFont = (typeof READING_FONTS)[number]["id"];

/**
 * 默认档。
 *
 * 不写属性，让标题与正文回到主题定的字体。用一个具体字族来当默认值，会把主题字体
 * 钉死，换主题时不跟着变。
 */
export const DEFAULT_READING_FONT: ReadingFont = "default";

/** html 上的属性名。CSS 侧按同一个字符串接住，改一处要改两处。 */
export const READING_FONT_ATTRIBUTE = "data-reading-font";
