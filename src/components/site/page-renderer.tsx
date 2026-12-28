import { Fragment, type ReactNode } from "react";

import { Markdown } from "@/components/markdown";
import { PageToc } from "@/components/site/article-toc";
import { ContentBody } from "@/components/site/content-body";
import { ImmersiveNavController } from "@/components/site/immersive-nav-controller";
import { APP_PAGE_COMPONENTS } from "@/lib/apps/components";
import {
  emptyPageFormValue,
  isEmptyPageFormValue,
  PAGE_FORMS,
  PageFormView,
} from "@/lib/apps/page-forms";
import {
  hasPageHeader,
  appIframeRenderProps,
  iframeRenderProps,
  isPermittedIframeBlock,
  pageContentParts,
  pageHeaderParts,
  shouldRenderBodyBlock,
  shouldRenderPageToc,
  shouldRenderTemplateForm,
  type PageTemplateWidth,
} from "@/lib/apps/page-render-plan";
import {
  resolvePageTemplate,
  type ResolvedPageTemplate,
} from "@/lib/apps/registry";
import type { PageRenderBody } from "@/lib/services/pages";
import { cn } from "@/lib/utils";

/**
 * 页面渲染器。
 *
 * 路由层只负责按地址找到页面记录，正文如何呈现全部在此决定：模板是否可用、站点
 * 页头页脚是否渲染、版心宽度、标题与副标题、正文在内容块之前还是之后、每个组件
 * 块、表单块、iframe 块如何渲染。模板来自受信任的 YAML，运行期只读取注册表中
 * 已登记且 hash 匹配的一份（见 `lib/apps/registry.ts`）。
 *
 * 页面级外壳只有此处一处。组件不渲染 `<main>`、页面级 `<h1>` 与版心宽度，否则
 * 同一页会出现两套；`linker.index` 与 `linker.apply` 两个组件已按此约定改造。
 *
 * 正文四档：HIDE 保留数据但不显示，切回其他模板后恢复；TOP 正文在内容块之前；
 * BOTTOM 正文在内容块之后；CUSTOM 正文在块列表的 `type: body` 处渲染。
 *
 * 正文阅读字号由 Markdown 与 Lexical 两条渲染链路保证（规格要求两条路径同为
 * 16/28），此处只提供 `reading-font` 作用域，不另写一套字号。
 */

/** 渲染一页所需的数据。路由层从已发布页面记录投影出该形状。 */
export type PageRenderData = {
  id: string;
  title: string;
  subtitle: string | null;
  /** 前台是否显示标题；为 false 时标题照旧参与 SEO 与页面标题，只是不渲染。 */
  showTitle: boolean;
  /** 前台是否显示副标题；副标题留空时本项不起作用。 */
  showSubtitle: boolean;
  /** 前台是否显示右侧目录；缺省为 true，向后兼容旧调用方。 */
  showToc?: boolean;
  /** 前台是否启用沉浸式导航栏；缺省为 false。 */
  immersiveNav?: boolean;
  templateId: string;
  body: PageRenderBody;
  formData: Record<string, unknown>;
};

/** 模板类型由注册表返回值携带，渲染器不直接依赖模板定义模块。 */
type PageTemplate = ResolvedPageTemplate["template"];
type TemplateFormDeclaration = PageTemplate["forms"][string];

/* 外壳                                                                      */

/**
 * 版心宽度的类名。三档与 `pageContentWidthRem()` 一一对应：`content` 48rem 用
 * `max-w-3xl`，`article` 60.5rem 与文章页同宽，`wide` 不设上限。
 *
 * Tailwind 只认源码里的完整类名，因此不能按计算出的 rem 拼字符串。
 */
const WIDTH_CLASS: Record<PageTemplateWidth, string> = {
  content: "max-w-3xl",
  article: "max-w-[60.5rem]",
  wide: "max-w-none",
};

/**
 * 页面标题与副标题。
 *
 * 字号按规格：标题 30/38，`sm` 起 36/44；副标题 18/28。
 *
 * 两项各受页面级开关控制（见 `pageHeaderParts()`）。两项都不显示时页头整体不渲染：
 * 留下一个空 `header` 会在正文上方多出一截 `mb-10` 的空白。
 */
function PageHeader({ page }: { page: PageRenderData }) {
  const parts = pageHeaderParts(page);

  if (!hasPageHeader(parts)) return null;

  const subtitle = page.subtitle?.trim() ?? "";

  return (
    <header className="mb-10 sm:mb-14">
      {parts.title ? (
        <h1 className="text-balance font-heading text-[1.875rem] leading-[2.375rem] font-semibold tracking-tight sm:text-4xl sm:leading-[2.75rem]">
          {page.title}
        </h1>
      ) : null}

      {parts.subtitle ? (
        <p
          className={cn(
            "text-pretty text-lg leading-7 text-muted-foreground",
            parts.title && "mt-3",
          )}
        >
          {subtitle}
        </p>
      ) : null}
    </header>
  );
}

/**
 * 模板不可用时的提示页。
 *
 * 页面记录仍在库中，只是引用的模板当前不可用（App 已关闭、模板未登记或 hash
 * 不匹配）。返回 200 与一段说明，保留标题与副标题，让读者知道本页原本是什么；
 * 后台列表另外标注不可用。
 */
function UnavailablePage({ page }: { page: PageRenderData }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
      <PageHeader page={page} />

      <div className="rounded-2xl border border-dashed border-border/60 px-6 py-16 text-center">
        <p className="text-sm font-medium">该功能已关闭</p>
        <p className="mt-2 text-sm text-muted-foreground">
          此页面使用的模板当前不可用。
        </p>
      </div>
    </main>
  );
}

/* 正文与块                                                                  */

function hasBodyContent(body: PageRenderBody): boolean {
  return body.format === "markdown"
    ? body.markdown.trim() !== ""
    : body.lexicalState.trim() !== "";
}

/** 正文。两种格式走各自既有渲染链路，不在此处做第二次解析或转换。 */
function PageBody({ body }: { body: PageRenderBody }) {
  return (
    <div className="reading-font">
      {body.format === "lexical" ? (
        <ContentBody document={body.lexicalState} />
      ) : (
        <Markdown content={body.markdown} />
      )}
    </div>
  );
}

/**
 * 渲染模板声明的一张表单。
 *
 * `formId` 先按模板 `forms` 的键查找，找不到再按注册标识直接取：模板里的块既可
 * 引用本模板的表单键，也可直接写注册标识。`formData` 的键取 `route`，与页面服务
 * 层保存表单数据时使用的键一致。
 */
function renderTemplateForm(
  template: PageTemplate,
  formId: string,
  formData: Record<string, unknown>,
): ReactNode {
  const declaration: TemplateFormDeclaration | undefined =
    template.forms[formId];
  const route = declaration?.route ?? formId;

  if (!(route in PAGE_FORMS)) return null;

  const value = formData[route];

  if (
    !shouldRenderTemplateForm(
      declaration?.empty,
      isEmptyPageFormValue(route, value),
    )
  ) {
    return null;
  }

  return (
    <PageFormView formId={route} value={value ?? emptyPageFormValue(route)} />
  );
}

/** 组件块拿到的 `slots`：键是模板里的槽位名，值是对应表单的渲染节点。 */
function renderBlockSlots(
  template: PageTemplate,
  slots: Record<string, string>,
  formData: Record<string, unknown>,
): Record<string, ReactNode> {
  const rendered: Record<string, ReactNode> = {};

  for (const [slotName, formId] of Object.entries(slots)) {
    rendered[slotName] = renderTemplateForm(template, formId, formData);
  }

  return rendered;
}

/**
 * 渲染一块。
 *
 * 未知组件 id、找不到定义的表单都跳过该块，不抛错：模板校验会在登记时挡下大部分
 * 问题，渲染侧仍需保证公开页面不因一份过期模板返回 500。
 */
function renderBlock(
  template: PageTemplate,
  page: PageRenderData,
  block: PageTemplate["blocks"][number],
  index: number,
  appOrigin?: string,
): ReactNode {
  const key = `${block.type}-${index}`;

  if (block.type === "component") {
    const Component = APP_PAGE_COMPONENTS[block.id];

    if (!Component) return null;

    return (
      <Component
        key={key}
        page={page}
        slots={renderBlockSlots(template, block.slots ?? {}, page.formData)}
      />
    );
  }

  if (block.type === "form") {
    const node = renderTemplateForm(template, block.id, page.formData);

    return node === null ? null : <div key={key}>{node}</div>;
  }

  if (block.type === "app-iframe") {
    if (!appOrigin) return null;
    const props = appIframeRenderProps({
      ...block,
      origin: appOrigin,
    }, false);
    if (!props) return null;
    const { src, sandbox, referrerPolicy, loading, height } = props;
    return <iframe key={key} src={src} sandbox={sandbox} referrerPolicy={referrerPolicy}
      loading={loading} title={template.label} className="w-full rounded-xl border border-border/60" style={{ height }} />;
  }

  if (block.type === "iframe") {
    if (!isPermittedIframeBlock(block)) return null;

    const props = iframeRenderProps(block);

    return (
      <iframe
        key={key}
        src={props.src}
        sandbox={props.sandbox}
        title={props.title}
        referrerPolicy={props.referrerPolicy}
        loading={props.loading}
        className="w-full rounded-xl border border-border/60"
        style={props.height === undefined ? undefined : { height: props.height }}
      />
    );
  }

  /* 余下只有 `body` 块。模板校验保证只出现在 `body: CUSTOM` 的模板里。 */
  if (!shouldRenderBodyBlock(template.body)) return null;

  return (
    <div key={key}>
      <PageBody body={page.body} />
    </div>
  );
}

/* 入口                                                                      */

export async function PageRenderer({
  page,
}: {
  page: PageRenderData;
}): Promise<ReactNode> {
  const resolved = await resolvePageTemplate(page.templateId, { published: true });

  if (!resolved.ok) return <UnavailablePage page={page} />;

  const { template } = resolved.data;
  const chrome = template.chrome;
  const bodyNode = hasBodyContent(page.body) ? (
    <PageBody body={page.body} />
  ) : null;

  /*
    排布由 `pageContentParts()` 给出：TOP、BOTTOM、CUSTOM、HIDE 四档各有一份
    明确顺序，探针直接验证该纯函数。
  */
  const content: ReactNode[] = [];

  for (const part of pageContentParts(template.body)) {
    const key = `${part}-${content.length}`;

    if (part === "body") {
      if (bodyNode !== null) content.push(<div key={key}>{bodyNode}</div>);
      continue;
    }

    content.push(
      <Fragment key={key}>
        {template.blocks.map((block, index) =>
          renderBlock(template, page, block, index, resolved.data.appOrigin),
        )}
      </Fragment>,
    );
  }

  const isBlocksTemplate = template.id === "system.blocks";
  const headerParts = pageHeaderParts(page);
  const showHeader = hasPageHeader(headerParts);

  if (isBlocksTemplate) {
    return (
      <main
        data-page-chrome={chrome.siteChrome ? undefined : "off"}
        className="w-full"
      >
        {page.immersiveNav && chrome.siteChrome ? <ImmersiveNavController /> : null}
        {showHeader ? (
          <div className="mx-auto w-full max-w-[60.5rem] px-4 pt-10 sm:px-6 sm:pt-16">
            <PageHeader page={page} />
          </div>
        ) : null}

        <div data-page-content className="w-full">
          {content}
        </div>

        {shouldRenderPageToc(chrome.width, chrome.toc, page.showToc ?? true) ? (
          <PageToc width={chrome.width === "article" ? "article" : "content"} />
        ) : null}
      </main>
    );
  }

  return (
    <main
      /*
        站点页头页脚由路由组布局渲染，页面无法移除布局节点。blank 一类模板靠该标记
        让样式层隐藏两处，见 `styles/page-templates.css`。
      */
      data-page-chrome={chrome.siteChrome ? undefined : "off"}
      className={cn(
        "mx-auto w-full px-4 py-10 sm:px-6 sm:py-16",
        WIDTH_CLASS[chrome.width],
      )}
    >
      {page.immersiveNav && chrome.siteChrome ? <ImmersiveNavController /> : null}
      <PageHeader page={page} />

      {/*
        data-page-content 是右侧目录的定位标记：目录只收内容容器里的 h2/h3/h4，
        不收页头标题与副标题。正文与块都在该容器内。
      */}
      <div data-page-content className="flex flex-col gap-10">
        {content}
      </div>

      {/*
        `wide` 档没有版心外缘，目录无处贴靠，因此即便模板写了 `toc: true` 也不渲染；
        窄屏由目录自身的断点隐藏。判定在 `shouldRenderPageToc()`。
      */}
      {shouldRenderPageToc(chrome.width, chrome.toc, page.showToc ?? true) ? (
        <PageToc width={chrome.width === "article" ? "article" : "content"} />
      ) : null}
    </main>
  );
}
