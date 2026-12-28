import { entryPathSchema } from "./runtime-contract";

/**
 * 页面渲染的纯决策。
 *
 * 零 React、零数据库：渲染器与探针加载同一份判断。顺序、正文四档的取舍、
 * 空表单是否隐藏、iframe 能否渲染，均从模板数据推出，因此探针不必真的渲染
 * 一页即可逐条验证。
 */

/** 正文档位。与模板 YAML 的 `body` 同值。 */
export type PageTemplateBody = "HIDE" | "TOP" | "BOTTOM" | "CUSTOM";

/**
 * 页面内容的排布单位。
 *
 * `body` 是正文，`blocks` 是模板的内容块。`CUSTOM` 的正文由块列表里的
 * `type: body` 块渲染，因此排布中无单独的 `body`。
 */
export type PageContentPart = "body" | "blocks";

/**
 * 正文四档决定的排布顺序。
 *
 * TOP 正文在前、内容块在后；BOTTOM 内容块在前、正文在后；CUSTOM 只有内容块，
 * 正文在 `type: body` 块出现时渲染；HIDE 只排内容块，正文数据保留但不渲染。
 */
export function pageContentParts(body: PageTemplateBody): PageContentPart[] {
  switch (body) {
    case "TOP":
      return ["body", "blocks"];
    case "BOTTOM":
      return ["blocks", "body"];
    case "CUSTOM":
      return ["blocks"];
    case "HIDE":
      return ["blocks"];
  }
}

/** `type: body` 块只在 CUSTOM 模板里有效。其余档位的正文由排布顺序负责。 */
export function shouldRenderBodyBlock(body: PageTemplateBody): boolean {
  return body === "CUSTOM";
}

/** 模板表单声明的空值策略。 */
export type TemplateFormEmpty = "hidden" | "shown";

/**
 * 一张表单此刻要不要渲染。
 *
 * `empty: hidden` 且值为空时隐藏该节；`shown` 与未声明时照常渲染，空状态由表单
 * 处理。
 */
export function shouldRenderTemplateForm(
  empty: TemplateFormEmpty | undefined,
  isEmpty: boolean,
): boolean {
  return !(empty === "hidden" && isEmpty);
}

/** iframe 块里渲染器用得到的字段。 */
export type IframeBlock = {
  src: string;
  sandbox: string;
  height?: number;
};

/**
 * iframe 块的渲染边界。
 *
 * 模板校验已经限制过 `src` 与 `sandbox`，渲染侧再判一次：公开页面用的模板来自
 * 运行时注册表，任何一份过期或被替换的模板都不该让页面渲染出无沙箱的 iframe。
 * 不满足时跳过该块，其余内容继续渲染。
 */
export function isPermittedIframeBlock(block: {
  src: string;
  sandbox: string;
}): boolean {
  return block.src.startsWith("https://") && block.sandbox.trim() !== "";
}

/**
 * iframe 的安全属性。
 *
 * `referrerPolicy: "no-referrer"` 与 `loading: "lazy"` 为固定项：嵌入内容
 * 不应取得本站地址作为来源，也不应在页面加载时请求。
 */
export function iframeRenderProps(block: IframeBlock) {
  return {
    src: block.src,
    sandbox: block.sandbox,
    title: "嵌入内容",
    referrerPolicy: "no-referrer" as const,
    loading: "lazy" as const,
    height: block.height,
  };
}

/* 版心宽度与目录                                                            */

/**
 * 页面版心宽度档位。与模板 YAML 的 `chrome.width` 同值。
 *
 * 三档各有明确用途：`content` 是常规阅读宽度（48rem），`article` 与文章页一致
 * （60.5rem，正文可见宽度 920px），`wide` 不设上限，交给块自身排布。
 */
export const PAGE_TEMPLATE_WIDTHS = ["content", "article", "wide"] as const;

export type PageTemplateWidth = (typeof PAGE_TEMPLATE_WIDTHS)[number];

/**
 * 版心的上限宽度（rem）。
 *
 * `wide` 不设上限，返回 `null` —— 调用方据此选 `max-w-none`，而不是用一个
 * 够大的假数字。探针直接断言三个值，改档位时不会只有样式表知道。
 */
export function pageContentWidthRem(width: PageTemplateWidth): number | null {
  switch (width) {
    case "content":
      return 48;
    case "article":
      return 60.5;
    case "wide":
      return null;
  }
}

/**
 * 目录是否渲染。
 *
 * 两道条件分开：模板的 `toc` 是站主要不要目录，`wide` 是物理上放不下 ——
 * `wide` 无版心边界，「正文右缘」无从贴靠，目录只能压住内容，因此 `wide` 一律不显示。
 */
export function shouldRenderPageToc(
  width: PageTemplateWidth,
  toc: boolean,
  showToc = true,
): boolean {
  return showToc && toc && width !== "wide";
}

/** 页头两项的显示决定。 */
export type PageHeaderParts = {
  title: boolean;
  subtitle: boolean;
};

/**
 * 页头渲染哪些项。
 *
 * 标题只看开关；副标题还要有文字 —— 副标题留空时页头不应留下一个空行。
 * 两项都不显示时页头整体不渲染，标题与内容之间的间距才不会凭空多一截。
 */
export function pageHeaderParts(page: {
  showTitle: boolean;
  showSubtitle: boolean;
  subtitle: string | null | undefined;
}): PageHeaderParts {
  const subtitle = page.subtitle?.trim() ?? "";

  return {
    title: page.showTitle,
    subtitle: page.showSubtitle && subtitle !== "",
  };
}

/** 页头是否整体渲染。 */
export function hasPageHeader(parts: PageHeaderParts): boolean {
  return parts.title || parts.subtitle;
}

export function appIframeRenderProps(input: {
  origin: string;
  entryPath: string;
  height?: number;
  autoResize?: boolean;
}, bridge: boolean) {
  if (!entryPathSchema.safeParse(input.entryPath).success || !URL.canParse(input.origin)) return null;
  const origin = new URL(input.origin);
  if (origin.protocol !== "https:" || origin.origin !== input.origin) return null;
  return {
    src: new URL(input.entryPath, origin).href,
    sandbox: bridge ? "allow-scripts allow-forms allow-popups allow-same-origin" : "allow-scripts allow-forms allow-popups",
    referrerPolicy: "no-referrer" as const,
    loading: "lazy" as const,
    height: input.height ?? 640,
    autoResize: input.autoResize ?? false,
  };
}
