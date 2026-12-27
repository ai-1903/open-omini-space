import { extensionOf } from "@/lib/media-extensions";

/**
 * 一个非媒体文件在界面上长什么样：什么颜色、什么图标。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要有这么一份表
 * ══════════════════════════════════════════════════════════════════════════
 * 一张 `.zip` 没有可以铺上去的画面。媒体库里那一格要么给它一块**看得出来是什么**
 * 的色板，要么就是一个破损的方块 —— 那是先前 `media-library.tsx` 的情形：它只分
 * `video/` 与「其余都当图片」，于是每一个附件都被渲染成一个加载失败的 `<img>`。
 *
 * 📌 所以这份表是「没有缩略图的那一类」的呈现规则。有缩略图的（图片、视频）不
 * 走这里 —— 它们有更好的东西可显示。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  颜色只给**名字**，不给值
 * ══════════════════════════════════════════════════════════════════════════
 * 这里返回的是调色板的**档位名**（`"red"`、`"blue"`…），不是色值，也不是类名。
 *
 * 那两个选择都会把这条分界线弄坏：写色值等于在源码里硬编码颜色（本仓有
 * `check:colors` 盯着这件事），写类名则让这个纯数据模块知道 Tailwind 的存在。
 * 返回档位名之后，由组件那一侧决定怎么把它变成一个类 —— 深浅色两套值是
 * `globals.css` 里那两个 `--palette-*` 块的事，这里不必知道。
 *
 * ⚠️ 档位名必须与 `globals.css` 里那 12 个 token 对得上。加一档之前先去那边加值。
 */

/** 调色板的档位名。与 `globals.css` 的 `--palette-*` 一一对应。 */
export type FileColor =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "mint"
  | "teal"
  | "cyan"
  | "blue"
  | "indigo"
  | "purple"
  | "pink"
  | "brown";

/**
 * 图标的**类别**，不是某一个图标。
 *
 * 同样是一条分界：这里说「这是一个压缩包」，由组件决定压缩包用哪个图标。
 * 图标库换了、或者同一个类别想换个画法，不必回到这个文件。
 */
export type FileGlyph =
  | "archive"
  | "document"
  | "sheet"
  | "slides"
  | "pdf"
  | "image"
  | "audio"
  | "video"
  | "code"
  | "design"
  | "package"
  | "font"
  | "generic";

type Appearance = { color: FileColor; glyph: FileGlyph };

/**
 * 按扩展名查。
 *
 * ⚠️ 顺序有意义 —— 它是 `find` 的第一命中。
 * 不做成一个 `Record`：同一个 `Appearance` 挂在好几个扩展名下，写成对象要把每一项
 * 重复一遍，而重复的那些迟早会有一处被改漏。
 */
const TABLE: readonly (readonly [readonly string[], Appearance])[] = [
  [["zip", "rar", "7z", "tar", "tgz", "gz", "bz2", "xz", "zst"], { color: "brown", glyph: "archive" }],
  [["pdf"], { color: "red", glyph: "pdf" }],
  [["doc", "docx", "odt", "rtf", "pages"], { color: "blue", glyph: "document" }],
  [["xls", "xlsx", "ods", "csv", "numbers"], { color: "green", glyph: "sheet" }],
  [["ppt", "pptx", "odp", "key", "keynote"], { color: "orange", glyph: "slides" }],
  [["txt", "md", "markdown"], { color: "teal", glyph: "document" }],
  [["mp3", "wav", "flac", "aac", "ogg", "m4a", "opus"], { color: "pink", glyph: "audio" }],
  [["mp4", "webm", "mov", "mkv", "avi"], { color: "purple", glyph: "video" }],
  [["png", "jpg", "jpeg", "webp", "gif", "avif", "heic", "svg"], { color: "mint", glyph: "image" }],
  [["psd", "ai", "sketch", "fig", "xd", "afdesign", "afphoto"], { color: "indigo", glyph: "design" }],
  [["ipa", "apk", "dmg", "iso", "pkg", "deb", "rpm", "msi", "exe"], { color: "cyan", glyph: "package" }],
  [["json", "xml", "yaml", "yml", "toml", "ini", "sh", "js", "ts", "css", "html"], { color: "yellow", glyph: "code" }],
  [["ttf", "otf", "woff", "woff2"], { color: "purple", glyph: "font" }],
];

/**
 * 认不出的扩展名给一个中性的样子。
 *
 * ⚠️ 用 `mint` 而不是灰：灰色在深浅两套主题下都接近背景，一格灰图标读起来像
 * 「这里什么都没有」。给一个确定的档位，至少它是一块看得见的色板。
 */
const FALLBACK: Appearance = { color: "teal", glyph: "generic" };

/**
 * 一个文件名对应的呈现。
 *
 * 传入的可以是文件名，也可以已经是扩展名 —— 两者都认（先取一次扩展名，
 * 对已经是扩展名的输入它返回自己）。这样调用方不必记住该传哪一种。
 */
export function fileAppearance(filenameOrExtension: string): Appearance {
  const extension = extensionOf(filenameOrExtension) || filenameOrExtension.toLowerCase();

  for (const [extensions, appearance] of TABLE) {
    if (extensions.includes(extension)) return appearance;
  }

  return FALLBACK;
}

/** 显示在色板上的那行字：大写、最多四个字符。 */
export function fileBadgeText(filenameOrExtension: string): string {
  const extension = extensionOf(filenameOrExtension) || filenameOrExtension;

  return extension.slice(0, 4).toUpperCase();
}

/**
 * 档位名 → Tailwind 的类。
 *
 * ⚠️ 写成一张显式的表而不是拼字符串（`\`text-palette-${color}\``）。
 *
 * 拼出来的类名 Tailwind 扫不到 —— 它的静态分析只认源码里出现过的完整字面量，
 * 于是那些类不会进产物，而症状是**图标没有颜色**（不是报错）。
 * 这种错法很难查，因为它只在生产构建里出现。
 */
const COLOR_CLASS: Record<FileColor, string> = {
  red: "text-palette-red",
  orange: "text-palette-orange",
  yellow: "text-palette-yellow",
  green: "text-palette-green",
  mint: "text-palette-mint",
  teal: "text-palette-teal",
  cyan: "text-palette-cyan",
  blue: "text-palette-blue",
  indigo: "text-palette-indigo",
  purple: "text-palette-purple",
  pink: "text-palette-pink",
  brown: "text-palette-brown",
};

export function fileColorClass(color: FileColor): string {
  return COLOR_CLASS[color];
}
