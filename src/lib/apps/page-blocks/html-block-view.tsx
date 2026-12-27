"use client";

import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { Button } from "@/components/ui/button";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { PageHtmlBlock } from "@/lib/apps/page-blocks/contract";

import { bindJsVariables, findHtmlVariables, readHtmlVariable, renderHtmlVariables } from "./html-variables";

/**
 * HTML 块的呈现与后台编辑。
 *
 * 隔离边界：
 * - 块内容只写入 sandbox 属性为 allow-scripts 的 iframe，不授予 allow-same-origin。
 *   块内脚本运行在不透明源里，读不到父页面 DOM、Cookie 与本地存储，也无法改写页面
 *   其他区域。
 * - 父页面不使用 dangerouslySetInnerHTML 承载块内容；自定义字符串只作为 iframe 文档
 *   的数据，不进入父文档。
 *
 * 样式与脚本顺序：
 * - 自定义 CSS 文件按数组顺序加载，随后是内联 CSS；
 * - 自定义 JS 文件按数组顺序以 defer 加载，正文解析完成后按顺序执行；
 * - 内联 JS 在 DOMContentLoaded 阶段执行，此时文件脚本已全部执行完毕；
 * - 站内主样式从父文档按原有先后复制进 iframe，位于自定义样式之后，可覆盖同优先级
 *   规则。
 *
 * CSP 依赖：
 * - 站点未设页面级 CSP（next.config.ts 只为 /uploads 与 /ice-img 下发 CSP），iframe
 *   文档继承空策略，内联 style 与 script 因此可以执行。
 * - 若以后给页面加 CSP，srcdoc 会继承该策略，内联脚本将被拦截；届时需要改为文件资源
 *   或 nonce。该依赖属于已确认的现状，本模块不以无沙箱或同源属性绕过。
 */

/** iframe 沙箱令牌。只允许执行脚本，不授予同源，块内脚本因此无法触达父页面。 */
const SANDBOX_TOKENS = "allow-scripts";

/** 固定高度的上下限，自适应高度同样落在此区间。 */
export const HTML_BLOCK_MIN_HEIGHT = 80;
export const HTML_BLOCK_MAX_HEIGHT = 2400;

/** 自适应高度的初始值；块内脚本量出真实高度后替换。 */
const AUTO_INITIAL_HEIGHT = 160;

/** 高度回报消息的类型。父页面只接受本块 iframe 发出的同类型消息。 */
const HEIGHT_MESSAGE_TYPE = "icerya:html-block-height";

/** 一段站内样式的来源：外链或内联，按父文档中的先后顺序排列。 */
export type SiteStyleSource =
  | { kind: "link"; href: string }
  | { kind: "style"; text: string };

/** 根元素属性的键值对，复制给 iframe 文档的 html 元素。 */
export type RootAttribute = readonly [name: string, value: string];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 文件地址的形状判据：站内绝对路径或 https 地址。
 *
 * 返回可写入 iframe 的地址，不合格返回 null。站内路径只接受单斜杠开头：双斜杠是协议
 * 相对地址，实际指向外部站点，不能按站内地址处理。反斜杠在部分浏览器里等价于斜杠，
 * 一并拒绝，避免形如 /\example.com 的地址被解析成协议相对地址。
 */
export function normaliseFileUrl(value: string): string | null {
  const raw = typeof value === "string" ? value.trim() : "";

  if (raw === "") return null;

  if (raw.startsWith("/")) {
    if (raw.startsWith("//") || raw.includes("\\")) return null;
    if (/\s|\u0000-\u001f/.test(raw)) return null;
    return raw;
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 按上下限收拢高度。非有限值按下限处理，渲染与消息处理共用同一判据。 */
function clampHeight(value: number): number {
  if (!Number.isFinite(value)) return HTML_BLOCK_MIN_HEIGHT;
  return Math.min(HTML_BLOCK_MAX_HEIGHT, Math.max(HTML_BLOCK_MIN_HEIGHT, Math.round(value)));
}

/** 块配置的固定高度；未配置或取值非法时返回 null，表示按内容自适应。 */
function configuredHeight(block: PageHtmlBlock): number | null {
  return typeof block.height === "number" && Number.isFinite(block.height)
    ? clampHeight(block.height)
    : null;
}

/** 块内容是否全部为空。空白块不渲染 iframe，避免空占位。 */
function isBlockEmpty(block: PageHtmlBlock): boolean {
  if (block.html.trim() !== "" || block.css.trim() !== "" || block.js.trim() !== "") {
    return false;
  }

  const hasFile = (entries: readonly string[]): boolean =>
    entries.some((entry) => normaliseFileUrl(entry) !== null);

  return !hasFile(block.cssFiles) && !hasFile(block.jsFiles);
}

/**
 * 收集父文档里的站内样式来源，保持 link 与 style 在文档中的先后顺序。
 *
 * 不读取 styleSheets 里的规则：跨域样式表读不到规则，而 link 地址可以原样复用。
 * style 节点按正文复制，开发服务器下内联注入的样式同样被覆盖。
 */
function collectSiteStyles(): SiteStyleSource[] {
  const sources: SiteStyleSource[] = [];
  const nodes = document.querySelectorAll<HTMLElement>('link[rel~="stylesheet"][href], style');

  for (const node of nodes) {
    if (node instanceof HTMLLinkElement) {
      try {
        const url = new URL(node.href, document.baseURI);
        if (url.protocol === "http:" || url.protocol === "https:") {
          sources.push({ kind: "link", href: url.toString() });
        }
      } catch {
        // 无法解析的地址跳过，不影响其余样式来源。
      }
      continue;
    }

    if (node instanceof HTMLStyleElement) {
      const text = node.textContent ?? "";
      if (text.trim() !== "") sources.push({ kind: "style", text });
    }
  }

  return sources;
}

/**
 * 复制父文档根元素的属性。
 *
 * 主题变量写在 html 的 class 与 style 上，站点样式还依赖 data-* 开关（例如关闭模糊），
 * 一并复制后 iframe 内的主样式与页面外观一致。
 */
function collectRootAttributes(): RootAttribute[] {
  const root = document.documentElement;
  return Array.from(root.attributes, (attribute) => [attribute.name, attribute.value] as const);
}

/** 转义 HTML 属性值。 */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 转义内联样式的正文，避免字符串里的结束标签提前关闭 style 元素。 */
function escapeStyleText(value: string): string {
  return value.replace(/<\/(style)/gi, "<\\/$1");
}

/** 转义脚本正文，避免字符串里的结束标签提前关闭 script 元素。 */
function escapeScriptText(value: string): string {
  return value.replace(/<\/(script)/gi, "<\\/$1");
}

/**
 * 内联脚本在 DOMContentLoaded 阶段执行。
 *
 * 自定义脚本要操作块内 DOM，正文解析完成前执行会找不到元素；文件脚本用 defer 保持同一
 * 阶段并按顺序先执行。内联脚本因此不需要再自行监听 DOMContentLoaded。
 */
function inlineScript(js: string, variables: PageHtmlBlock["variables"]): string {
  const bound = bindJsVariables(js, variables);
  const source = escapeScriptText(bound.source).trim();
  if (source === "") return "";

  return [
    "<script>",
    ...(bound.declaration ? ["{", bound.declaration] : []),
    'document.addEventListener("DOMContentLoaded", function () {',
    source,
    "});",
    ...(bound.declaration ? ["}"] : []),
    "</script>",
  ].join("\n");
}

/**
 * 高度回报脚本。
 *
 * 高度用正文自身的排版高度测量，不取 html 元素的 scrollHeight：后者至少等于 iframe
 * 当前高度，父页面按回报值设高后只会把块越撑越大。回报值由父页面按上下限收拢。
 */
function heightReporterScript(token: string): string {
  return [
    "<script>",
    "(function () {",
    `  var token = ${JSON.stringify(token)};`,
    "  var lastHeight = -1;",
    "  var scheduled = false;",
    "  function report() {",
    "    var body = document.body;",
    "    if (!body) return;",
    "    var height = Math.ceil(Math.max(body.scrollHeight, body.getBoundingClientRect().height));",
    "    if (!isFinite(height) || height === lastHeight) return;",
    "    lastHeight = height;",
    `    parent.postMessage({ type: "${HEIGHT_MESSAGE_TYPE}", token: token, height: height }, "*");`,
    "  }",
    "  function schedule() {",
    "    if (scheduled) return;",
    "    scheduled = true;",
    "    setTimeout(function () { scheduled = false; report(); }, 0);",
    "  }",
    "  if (typeof ResizeObserver === \"function\" && document.body) {",
    "    new ResizeObserver(schedule).observe(document.body);",
    "  }",
    '  window.addEventListener("load", schedule);',
    '  window.addEventListener("resize", schedule);',
    '  document.addEventListener("DOMContentLoaded", schedule);',
    "  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);",
    "  report();",
    "  schedule();",
    "})();",
    "</script>",
  ].join("\n");
}

export type HtmlBlockDocumentOptions = {
  block: Pick<PageHtmlBlock, "html" | "css" | "js" | "cssFiles" | "jsFiles" | "variables">;
  siteStyles: readonly SiteStyleSource[];
  rootAttributes: readonly RootAttribute[];
  /** 非空时注入高度回报脚本；固定高度的块传 null。 */
  heightReporterToken: string | null;
};

/**
 * 拼出 iframe 的完整文档。
 *
 * 顺序是契约的一部分：自定义样式在前，站内主样式在后；自定义脚本在两者之间，文件在
 * 内联源码之前。纯字符串拼接，不执行任何自定义内容。
 */
export function buildHtmlBlockDocument(options: HtmlBlockDocumentOptions): string {
  const { block } = options;

  const customStyles = [
    ...block.cssFiles
      .map((entry) => normaliseFileUrl(entry))
      .filter((entry): entry is string => entry !== null)
      .map((href) => `<link rel="stylesheet" href="${escapeAttribute(href)}">`),
    block.css.trim() === "" ? "" : `<style>${escapeStyleText(block.css)}</style>`,
  ]
    .filter((entry) => entry !== "")
    .join("\n");

  const customScripts = [
    ...block.jsFiles
      .map((entry) => normaliseFileUrl(entry))
      .filter((entry): entry is string => entry !== null)
      .map((href) => `<script defer src="${escapeAttribute(href)}"></script>`),
    inlineScript(block.js, block.variables),
  ]
    .filter((entry) => entry !== "")
    .join("\n");

  const mainStyles = options.siteStyles
    .map((source) =>
      source.kind === "link"
        ? `<link rel="stylesheet" href="${escapeAttribute(source.href)}">`
        : `<style>${escapeStyleText(source.text)}</style>`,
    )
    .join("\n");

  const rootAttributes = options.rootAttributes
    .map(([name, value]) => ` ${escapeAttribute(name)}="${escapeAttribute(value)}"`)
    .join("");

  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    customStyles,
    customScripts,
    mainStyles,
  ]
    .filter((entry) => entry !== "")
    .join("\n");

  const reporter =
    options.heightReporterToken === null ? "" : heightReporterScript(options.heightReporterToken);

  return [
    "<!doctype html>",
    `<html${rootAttributes}>`,
    "<head>",
    head,
    "</head>",
    "<body>",
    renderHtmlVariables(block.html, block.variables),
    reporter,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** 前台呈现：每块一个独立沙箱 iframe，高度固定或随内容自适应。 */
export function HtmlBlockView({
  block,
  loading = "lazy",
}: {
  block: PageHtmlBlock;
  loading?: "lazy" | "eager";
}) {
  const token = React.useId();
  const frameRef = React.useRef<HTMLIFrameElement | null>(null);
  const fixedHeight = configuredHeight(block);
  const empty = isBlockEmpty(block);
  const [autoHeight, setAutoHeight] = React.useState(AUTO_INITIAL_HEIGHT);

  React.useEffect(() => {
    if (empty) return;

    /*
      文档直接写进 iframe 的 srcdoc，不放进 React 状态：内容由父文档样式与块配置算出，
      属于外部 DOM，setState 会多一轮渲染并触发 set-state-in-effect 告警。
    */
    function build(): void {
      const frame = frameRef.current;
      if (!frame) return;

      frame.srcdoc = buildHtmlBlockDocument({
        block,
        siteStyles: collectSiteStyles(),
        rootAttributes: collectRootAttributes(),
        heightReporterToken: fixedHeight === null ? token : null,
      });
    }

    build();

    // 主题切换会改根元素的 class 与 style，块内主样式依赖两处取值，变化时重建文档。
    const observer = new MutationObserver(build);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    return () => observer.disconnect();
  }, [block, empty, fixedHeight, token]);

  React.useEffect(() => {
    if (fixedHeight !== null) return;

    function handleMessage(event: MessageEvent): void {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data: unknown = event.data;
      if (!isRecord(data)) return;
      if (data.type !== HEIGHT_MESSAGE_TYPE || data.token !== token) return;
      if (typeof data.height !== "number" || !Number.isFinite(data.height)) return;

      const next = clampHeight(data.height);
      setAutoHeight((previous) => (previous === next ? previous : next));
    }

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [fixedHeight, token]);

  if (empty) return null;

  return (
    <div className="min-w-0 w-full" data-page-block="html">
      <iframe
        ref={frameRef}
        title="自定义 HTML 内容"
        sandbox={SANDBOX_TOKENS}
        referrerPolicy="no-referrer"
        loading={loading}
        className="block w-full border-0"
        style={{ height: fixedHeight ?? autoHeight }}
      />
    </div>
  );
}

/** 文件地址列表：可增删与调序，逐条做形状校验并就地提示。 */
function FileAddressList({
  label,
  addLabel,
  emptyLabel,
  hint,
  items,
  onChange,
  fieldPrefix,
}: {
  label: string;
  addLabel: string;
  emptyLabel: string;
  hint: string;
  items: readonly string[];
  onChange: (next: string[]) => void;
  fieldPrefix: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <RepeatableList
        items={items}
        onChange={onChange}
        createItem={() => ""}
        addLabel={addLabel}
        emptyLabel={emptyLabel}
        labelOf={(item, index) => (item.trim() === "" ? `第 ${index + 1} 个地址` : item)}
        renderItem={(item, index) => {
          const invalid = item.trim() !== "" && normaliseFileUrl(item) === null;
          const inputId = `${fieldPrefix}-${index}`;
          const errorId = `${fieldPrefix}-${index}-error`;

          return (
            <div className="space-y-1">
              <Label htmlFor={inputId} className="text-xs text-muted-foreground">
                第 {index + 1} 个地址
              </Label>
              <Input
                id={inputId}
                value={item}
                spellCheck={false}
                className="font-mono text-xs"
                placeholder="/assets/block.css"
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? errorId : undefined}
                onChange={(event) => {
                  const next = [...items];
                  next[index] = event.target.value;
                  onChange(next);
                }}
              />
              {invalid ? (
                <p id={errorId} className="text-xs text-destructive">
                  请填写以单斜杠开头的站内地址或 https 地址。
                </p>
              ) : null}
            </div>
          );
        }}
      />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

const subscribeToBrowser = () => () => {};
const browserSnapshot = () => true;
const serverSnapshot = () => false;

/**
 * 后台编辑：三个文本域、两组文件地址列表与高度。
 *
 * 取值全部受控于 block，草稿不另存副本。文件地址只做形状校验，保存时由表单统一校验
 * 长度；地址内容不做任何二次拼接。
 */
export function HtmlBlockEditor({
  block,
  onChange,
}: {
  block: PageHtmlBlock;
  onChange: (next: PageHtmlBlock) => void;
}) {
  const fieldId = React.useId();
  const [variablesOpen, setVariablesOpen] = React.useState(false);
  const browser = React.useSyncExternalStore(subscribeToBrowser, browserSnapshot, serverSnapshot);
  const { html, js } = block;
  const variableNames = React.useMemo(() => browser ? findHtmlVariables({ html, js }) : [], [browser, html, js]);

  function update(patch: Partial<PageHtmlBlock>): void {
    onChange({ ...block, ...patch });
  }

  return (
    <div className="space-y-4">
      {variableNames.length > 0 && (
        <>
          <Button type="button" variant="outline" onClick={() => setVariablesOpen(true)}>
            自定义变量
          </Button>
          <SideDrawer open={variablesOpen} onOpenChange={setVariablesOpen} title="自定义变量">
            <div className="space-y-4">
              {variableNames.map((name, index) => (
                <details key={name} className="rounded-md border px-3 py-2">
                  <summary className="cursor-pointer break-all text-sm font-medium">{name}</summary>
                  <Label className="sr-only" htmlFor={`${fieldId}-variable-${index}`}>{name}</Label>
                  <Textarea
                    id={`${fieldId}-variable-${index}`}
                    className="mt-2"
                    rows={2}
                    value={readHtmlVariable(block.variables, name)}
                    onChange={(event) => update({
                      variables: { ...block.variables, [name]: event.target.value },
                    })}
                  />
                </details>
              ))}
              {variablesOpen && (
                <section aria-label="实时预览" className="space-y-2">
                  <h3 className="text-sm font-medium">实时预览</h3>
                  <HtmlBlockView block={block} loading="eager" />
                </section>
              )}
            </div>
          </SideDrawer>
        </>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`${fieldId}-html`}>HTML</Label>
        <Textarea
          id={`${fieldId}-html`}
          rows={8}
          value={block.html}
          spellCheck={false}
          className="font-mono text-[13px] leading-6"
          placeholder="<div>...</div>"
          onChange={(event) => update({ html: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          在独立沙箱 iframe 内渲染。块内脚本无法访问页面 DOM、Cookie 与其他区域。
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${fieldId}-css`}>CSS</Label>
        <Textarea
          id={`${fieldId}-css`}
          rows={5}
          value={block.css}
          spellCheck={false}
          className="font-mono text-[13px] leading-6"
          placeholder=".block { color: inherit; }"
          onChange={(event) => update({ css: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          自定义样式先加载，站内主样式随后加载，同优先级规则以主样式为准。
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${fieldId}-js`}>JS</Label>
        <Textarea
          id={`${fieldId}-js`}
          rows={5}
          value={block.js}
          spellCheck={false}
          className="font-mono text-[13px] leading-6"
          placeholder={'document.querySelector(".block")?.classList.add("ready");'}
          onChange={(event) => update({ js: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          变量可用作字符串值，例如 <code>{"const name = {{name}};"}</code>。在正文解析完成后执行。文件地址先于内联源码执行，脚本内无需再监听 DOMContentLoaded。
        </p>
      </div>

      <FileAddressList
        label="CSS 文件地址"
        addLabel="添加 CSS 文件"
        emptyLabel="尚未添加 CSS 文件。"
        hint="按列表顺序加载，先于内联 CSS；地址留空的行不加载。"
        items={block.cssFiles}
        onChange={(next) => update({ cssFiles: next })}
        fieldPrefix={`${fieldId}-css-file`}
      />

      <FileAddressList
        label="JS 文件地址"
        addLabel="添加 JS 文件"
        emptyLabel="尚未添加 JS 文件。"
        hint="按列表顺序加载，先于内联 JS；地址留空的行不加载。"
        items={block.jsFiles}
        onChange={(next) => update({ jsFiles: next })}
        fieldPrefix={`${fieldId}-js-file`}
      />

      <div className="max-w-48 space-y-1.5">
        <Label htmlFor={`${fieldId}-height`}>高度</Label>
        <Input
          id={`${fieldId}-height`}
          type="number"
          min={HTML_BLOCK_MIN_HEIGHT}
          max={HTML_BLOCK_MAX_HEIGHT}
          value={block.height ?? ""}
          placeholder="自适应"
          onChange={(event) => {
            const raw = event.target.value;
            update({ height: raw.trim() === "" ? undefined : Number(raw) });
          }}
        />
        <p className="text-xs text-muted-foreground">
          留空按内容自适应；填写时取 {HTML_BLOCK_MIN_HEIGHT} 至 {HTML_BLOCK_MAX_HEIGHT} 像素，超出范围按边界处理。
        </p>
      </div>
    </div>
  );
}
