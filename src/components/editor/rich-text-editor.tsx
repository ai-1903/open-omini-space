"use client";

import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { TablePlugin } from "@lexical/react/LexicalTablePlugin";
import { $createLinkNode } from "@lexical/link";
import { $generateNodesFromMarkdownString } from "@lexical/markdown";
import {
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_NORMAL,
  PASTE_COMMAND,
  type EditorState,
  type LexicalEditor,
} from "lexical";
import * as React from "react";

import { EditorContextMenuPlugin } from "./context-menu/plugin";
import { ArticlePaywallContextMenuPlugin } from "./context-menu/paywall-action";
import { EditorContextMenuProvider } from "./context-menu/provider";

import { AiRewriteLayer } from "@/components/editor/ai/entry";
import { EditorHeightFrame } from "@/components/editor/editor-height";
import { CONTENT_EDITOR_THEME } from "@/components/editor/editor-theme";
import { NodeToolbar } from "@/components/editor/node-toolbar";
import {
  EditorToolbarDock,
  type RibbonToolCategory,
} from "@/components/editor/toolbar-dock";
import { ensureNodeRenderers } from "@/components/editor/node-renderers";
/*
  块把手（左侧的 + 与拖拽把手）用的是上游那个 MIT 包，不是自己写的。

  先前自己实现的那版在吸顶、拖拽启动、落点判定上反复出问题，
  根因是这些细节比看上去多得多。

  ⚠️ 样式要一起引进来。它自带一份原子化的 CSS（类名是哈希的，完全限域），
  用的是 `--rc-*` 那套自己的 token，不碰我们的 `--*`。
*/
import { BlockHandlePlugin } from "@haklex/rich-plugin-block-handle";
/*
  ⚠️ 导出名是 `./style.css`，不是 dist 下的真实路径 —— 那两个包只在 exports
  里公布了这一个别名，写深路径构建会报「模块找不到」。
*/
import "@haklex/rich-plugin-block-handle/style.css";
import "@haklex/rich-editor-ui/style.css";
import { AlignLastPlugin } from "@/components/editor/plugins/align-last";
import { AutoLinkPlugin } from "@/components/editor/plugins/auto-link";
import { BlockStateToolbar } from "@/components/editor/block-state-toolbar";
import { ChatFormProvider } from "@/components/editor/chat-form";
import { BlockHighlightPlugin } from "@/components/editor/plugins/block-highlight";
import { DecoratorSelectionGuardPlugin } from "@/components/editor/plugins/decorator-selection-guard";
import { CheckListPlugin } from "@/components/editor/plugins/check-list";
import { ListTabPlugin } from "@/components/editor/plugins/list-tab";
import { CodeHighlightPlugin } from "@/components/editor/plugins/code-highlight";
import { TableBackspacePlugin } from "@/components/editor/plugins/table-backspace";
import {
  CONTENT_NODES,
  EMPTY_DOCUMENT,
  IMPORT_TRANSFORMERS,
} from "@/lib/lexical/config";
import { cn } from "@/lib/utils";

/**
 * 富文本正文编辑器。
 *
 * ── 契约与它替换掉的那个编辑器完全一致 ──────────────────────────────────
 * `value` 进、`onChange` 出，都是字符串。差别只在字符串里面装的是什么：
 * 以前是 Markdown 源码，现在是序列化后的 Lexical state。调用方（文章编辑器、
 * 随笔编辑器）因此一行都不用改 —— 它们本来就不关心正文长什么样。
 *
 * ── Lexical 是非受控的，这件事必须处理干净 ──────────────────────────────
 * 编辑器自己持有一份状态，外面的 `value` 只在**首次挂载**、以及**有人塞进来
 * 一份不同的文档**（导入 Markdown 文件就是这种）时才该被读进去。
 *
 * 每次 `value` 一变就无条件灌回编辑器是不行的：作者每敲一个字都会触发
 * onChange，外层 setState 再传回来，光标就被重置 —— 表现为「打字时字序全乱」，
 * 而根因在两层之外，很难往这里想。
 *
 * 所以比对的依据是「这份值是不是我们自己刚发出去的」：是，就什么都不做。
 */

/**
 * 把 `value` 变成一份编辑器接受得了的 editor state。
 *
 * ⚠️ 它存在的理由是**降级而不是抛错**。
 *
 * 库里如果存着一份 Markdown（格式标记写错了、迁移漏了一行、或者有人手工改过
 * 数据库），原样交给 `parseEditorState` 会让整个编辑器抛错 —— 作者看到的是
 * 一片空白加一个 SyntaxError，而他刚打开的那篇文章看起来像是丢了。
 *
 * 装成一段纯文本至少内容还在，作者能自己把它改回来。这比「正确地报错」有用：
 * 这个位置的读者是想写东西的人，不是想看堆栈的人。
 */
function normaliseDocument(value: string): string | undefined {
  if (value === "") return undefined;

  try {
    const parsed: unknown = JSON.parse(value);
    const root = (parsed as { root?: { children?: unknown } } | null)?.root;

    if (root && Array.isArray(root.children)) return value;
  } catch {
    // 不是 JSON —— 落到下面按纯文本处理。
  }

  return JSON.stringify({
    root: {
      children: [
        {
          children: [
            {
              detail: 0,
              format: 0,
              mode: "normal",
              style: "",
              text: value,
              type: "text",
              version: 1,
            },
          ],
          direction: null,
          format: "",
          indent: 0,
          textFormat: 0,
          textStyle: "",
          type: "paragraph",
          version: 1,
        },
      ],
      direction: null,
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  });
}

/*
  ⚠️ 在模块加载时装上节点渲染，而不是在 effect 里。

  `decorate()` 在节点**第一次渲染时**就被读走了；放进 effect 会晚一步，那些块
  第一次显示仍是空白，要等一次重渲染才出来。模块加载早于任何一次渲染，这是少数
  几个真正需要模块级副作用的地方之一。
*/
ensureNodeRenderers();

export type RichTextEditorProps = {
  /** 序列化后的 Lexical state；空串表示一份空文档。 */
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  /**
   * 拿到 editor 实例。
   *
   * ⚠️ 存在的理由是**编辑器外面也要能操作正文** —— 导入导出的按钮在标题行
   * 上方那一栏，而那个位置不在 `LexicalComposer` 里，拿不到 context。
   */
  onEditorReady?: (editor: LexicalEditor) => void;
  ariaLabel?: string;
  /** 正文编辑区的额外宽度类名（例如限制为文章版心宽度，让顶部 Ribbon 保持全宽通栏）。 */
  bodyClassName?: string;
  /** 位于顶部通栏 Ribbon 下方、正文上方的标题/Slug 等插槽（与正文共享居中版心）。 */
  headerSlot?: React.ReactNode;
  /** 包裹 headerSlot 与正文区的外层容器类名（例如右侧工具抽屉展开时的平滑留白）。 */
  contentWrapperClassName?: string;
  /** Ribbon「工具」标签下的分类抽屉项：点击某类仅展开该类抽屉，不再堆叠侧边栏。 */
  toolCategories?: readonly RibbonToolCategory[];
  /** Ribbon 顶行右侧的主操作区（如「发布 / 更新」按钮）。 */
  primaryAction?: React.ReactNode;
  heightClassName?: string;
  /**
   * 是否给正文高度做收缩补间。
   *
   * 文章与随笔编辑器开启。页面编辑器沿用默认高度，块编辑器自带高度，
   * 两者不接入补间。
   */
  collapseAnimation?: boolean;
  /**
   * 写作+ 与文笔提升的上下文标题。
   *
   * 只进请求上下文，帮助结果贴合全文，不参与提示词模板。文章、随笔与页面传各自的
   * 标题；块页面的正文块无独立标题，缺省即不传。
   */
  aiTitle?: string | null;
  /** 仅文章编辑器传入：在右键上下文菜单注册「从此段开始收费」。 */
  onStartPayAtBlock?: (blockIndex: number) => void;
};

/**
 * 把外部的 `value` 同步进编辑器。
 *
 * 只在「外部真的换了一份文档」时动手 —— 判据是它既不等于编辑器现在的样子，
 * 也不等于我们上一次发出去的那个。
 */
function ExternalValueSync({
  value,
  lastEmitted,
}: {
  value: string;
  lastEmitted: React.RefObject<string | null>;
}) {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => {
    const current = JSON.stringify(editor.getEditorState().toJSON());

    // 编辑器现在就是这个样子 —— 说明外面只是把我们发出去的值又传了回来。
    if (value === current || value === lastEmitted.current) return;

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      editor.setEditorState(
        editor.parseEditorState(normaliseDocument(value) ?? EMPTY_DOCUMENT),
      );
    });

    return () => {
      cancelled = true;
    };
  }, [editor, value, lastEmitted]);

  return null;
}

/**
 * 把 editor 实例交给调用方。
 *
 * 单独做成一个组件是因为 `useLexicalComposerContext` 只能在自己处于 composer
 * 内部时调用 —— 在 `RichTextEditor` 的函数体里拿不到它，那里还在 composer 外面。
 */
function EditorBridge({
  onReady,
}: {
  onReady: (editor: LexicalEditor) => void;
}) {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => onReady(editor), [editor, onReady]);

  return null;
}

/**
 * 粘贴进来的纯文本按 Markdown 解析。
 *
 * ── 为什么剪贴板带 HTML 时**不**接管 ────────────────────────────────────
 * 从网页上复制一段带格式的内容时，剪贴板里同时有 `text/html` 与 `text/plain`。
 * 那份 HTML 携带的信息比 Markdown 多（表格、嵌套结构、链接标题），Lexical
 * 自己的 HTML 导入比「把纯文本当 Markdown 再解析一遍」保真得多。
 *
 * 只有剪贴板里**没有** HTML 时（从代码编辑器复制 Markdown 源码、从 .md 文件
 * 里复制）才轮到我们 —— 那正是这个功能要服务的那件事。
 */
function MarkdownPastePlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(
    () =>
      editor.registerCommand(
        PASTE_COMMAND,
        // 参数类型交给 `PASTE_COMMAND` 推断 —— 它是剪贴板、输入、键盘三种
        // 事件的联合，手写其中一个会被判成不匹配。
        (event) => {
          /*
            ⚠️ 只有剪贴板事件带 `clipboardData`。直接读会拿到 undefined，
            再炸在 `getData` 上。
          */
          if (!("clipboardData" in event) || !event.clipboardData) return false;

          const clipboard = event.clipboardData;
          if (clipboard.getData("text/html")) return false;

          const text = clipboard.getData("text/plain");
          if (text.trim() === "") return false;

          /*
            ⚠️ 整段就是一个地址时，直接粘贴成**链接**。

            AutoLinkPlugin 管的是「敲出来的地址」，而粘贴是另一条路：文本是一次性
            落进来的，而那个插件认出来之前作者已经看到一段光秃秃的地址，再看着它
            跳成链接 —— 那一跳像是卡了一下。

            在这里直接造链接还有一层好处：地址来自剪贴板，**不必再修一次**
            （粘贴常常带着两边的空白与换行）。

            📌 判据是「整个剪贴板内容就是一个地址」，不是「含有一个地址」。
            含地址的那句话（「见 https://example.com 那里」）该原样粘成文字 ——
            把那句话拆开等于擅自改了作者粘进来的东西。
          */
          const trimmed = text.trim();
          const lone = trimmed.match(/^https?:\/\/[^\s]+$/);

          if (lone !== null) {
            editor.update(
              () => {
                const selection = $getSelection();

                if (!$isRangeSelection(selection)) return;

                const node = $createLinkNode(lone[0]);

                node.append($createTextNode(lone[0]));
                selection.insertNodes([node]);
              },
              { discrete: true },
            );

            return true;
          }

          /*
            ⚠️ 这里用 `$generateNodesFromMarkdownString` 而不是
            `$convertFromMarkdownString`。后者会**清空整篇**再填入 ——
            那对「打开一份文档」是对的，用在粘贴上就是把作者已有的正文
            整个删掉。生成节点再插入，才是「在光标处插入」。
          */
          editor.update(
            () => {
              const selection = $getSelection();
              if (!$isRangeSelection(selection)) return;

              selection.insertNodes(
                $generateNodesFromMarkdownString(text, IMPORT_TRANSFORMERS),
              );
            },
            // 立刻提交，让「粘贴完了没有」在同一个 tick 里就是确定的。
            { discrete: true },
          );

          return true;
        },
        COMMAND_PRIORITY_NORMAL,
      ),
    [editor],
  );

  return null;
}

/**
 * 区块把手，服务端不渲染。
 *
 * 上游 `@haklex/rich-plugin-block-handle@0.41.0` 的 `BlockHandlePlugin` 是一句无条件的
 * `createPortal(<BlockHandleInner />, document.body)`。`createPortal` 的第二个参数在
 * 渲染期求值，服务端不存在 `document`，编辑器页面因而直接 500，报的是
 * `document is not defined`，堆栈首帧落在上游包内（2026-09-19 实测）。
 *
 * 把手属于纯客户端：指针悬停时在块的左侧浮出来，在服务端不产出任何东西。于是在
 * 调用处挡一层，浏览器接手之后才渲染。
 */
function BlockHandle() {
  if (typeof document === "undefined") return null;

  return <BlockHandlePlugin />;
}

export function RichTextEditor({
  value,
  onChange,
  onBlur,
  /*
    ⚠️ 占位文案**不再提 Markdown**。

    它此前是「以 Markdown 开始写作，或直接粘贴一份 Markdown……」—— 那是这个
    编辑器还是 Markdown 源码框时留下的。正文早就换成了 Lexical（见文件头那段），
    作者看到的是一个富文本面板：空行写下去就是段落，工具栏能加标题与列表。
    在那样的界面上告诉他「以 Markdown 开始写作」，说的是一件**可以**做、
    却不是这里的做法的事 —— 一件占位文案只该说「这一格填什么」。

    📌 而 Markdown 输入**并没有被删掉**：`MarkdownShortcutPlugin` 仍会在作者敲
    `## ` 这类记号时就地转换，`MarkdownPastePlugin` 仍会在剪贴板里没有 HTML 时
    把纯文本按 Markdown 解析。它们是两条**便利**，不是这个编辑器的说明书 ——
    便利不需要写在占位上。真正需要知道它们的是读代码的人，所以理由留在那两处。

    ⚠️ 两个调用方（文章编辑器、随笔编辑器）都用这个默认值，没有各传各的 ——
    所以改这一处就够了，而它们也不该各有一份措辞。
  */
  placeholder = "在此撰写正文",
  onEditorReady,
  ariaLabel = "正文",
  bodyClassName,
  headerSlot,
  contentWrapperClassName,
  toolCategories,
  primaryAction,
  heightClassName = "min-h-40",
  collapseAnimation = false,
  aiTitle = null,
  onStartPayAtBlock,
}: RichTextEditorProps) {
  /** 我们上一次报给调用方的值，用来认出「传回来的其实是自己」。 */
  const lastEmitted = React.useRef<string | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

  const handleChange = React.useCallback(
    (state: EditorState) => {
      const next = JSON.stringify(state.toJSON());

      lastEmitted.current = next;
      onChange(next);
    },
    [onChange],
  );

  /*
    ⚠️ 只在首次渲染时算一次。

    `LexicalComposer` 只读第一次拿到的那份配置。后面每次渲染都换一个新对象
    不会「更新」编辑器，只会让人误以为改了某个设置而实际没生效。
  */
  const initialConfig = React.useMemo(
    () => ({
      namespace: "icerya-content",
      nodes: CONTENT_NODES,
      theme: CONTENT_EDITOR_THEME,
      editorState: normaliseDocument(value),
      // 交给错误边界显示，而不是静默吞掉 —— 编辑器坏掉时作者需要知道。
      onError: (error: Error) => {
        throw error;
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 配置只取首次
    [],
  );

  const editable = (
    <ContentEditable
      ref={contentRef}
      aria-label={ariaLabel}
      onBlur={onBlur}
      /*
        不要为块把手留横向边距。

        早先手写把手时，把手浮在文字左边界之外约 50px，正文因此留了 64px
        供把手使用。换成上游包里的把手之后，该段留白反而成了问题：把手贴的是
        编辑器容器的左边缘，而正文被推到 64px 开外，两者隔着一大段空白，窄窗口
        里把手还会被顶出编辑器。

        上游的把手会自行定位，正文无需让位。
      */
      className={cn(
        // 此处不要加横向内边距，理由见上文。
        "w-full overflow-y-auto py-4 text-base leading-7 outline-none",
        heightClassName,
      )}
    />
  );

  const contentEditable = collapseAnimation ? (
    <EditorHeightFrame contentRef={contentRef}>{editable}</EditorHeightFrame>
  ) : (
    editable
  );

  return (
    <LexicalComposer initialConfig={initialConfig}>
      {/*
        ── 对话块那个编辑表单的挂载点 ──────────────────────────────────────

        它是 Provider + 一个 promise 的形状（见 `chat-form.tsx` 的文件头）：
        渲染件与工具栏都在等一个结果，而自己渲染一个弹窗的话，两处都要管
        「开着没有、结果怎么回来」。

        挂在这一层是因为它必须裹住**两个消费者** —— 工具栏（插入一条新的）与
        节点渲染件（改一条已有的），而它们都在 `LexicalComposer` 里。
      */}
      <EditorContextMenuProvider>
      <ChatFormProvider>
      {/*
        ⚠️ 这一层**没有边框、没有底色**。

        正文是一篇要写的东西，不是一个待填的表单控件。给它套一个框，等于在说
        「这是一格输入框」—— 而作者在写的是文章。框去掉之后，页面本身就是那张纸，
        工具栏吸附在顶部，正文直接铺在背景上。

        （区块级的视觉边界仍然存在，但那是**内容**的边界：表格、代码块、提示区各自
        有框，因为它们确实是「一块东西」。正文不该有。）
      */}
      {/*
        ⚠️ `data-content-editor` 是**我们自己**的标记，不是 Lexical 那个
        `data-lexical-editor`。

        两者的区别是判据不同：Lexical 那个说的是「这是一块 Lexical 内容」—— 前台
        渲染 Lexical 之后，它同样成立；而我们需要的是「这是**编辑器**」。用错那个
        的后果见 `styles/content.css` 里「编辑器里的表格」那一段：前台会跟着吃到
        一批只该在编辑器里生效的规则。
      */}
      <div data-content-editor="">
        {/*
          工具栏的停靠、吸附与形变全在 `EditorToolbarDock` 里 —— 它要处理后台顶栏
          的高度、哨兵与 IntersectionObserver，放在这里会让正文组件多出一堆与「写
          作」无关的东西。

          文件操作与保存状态**不在这里**：它们在标题行上方那一栏，与正文框分开
          （见 `article-editor.tsx` 顶部）。
        */}
        <EditorToolbarDock
          toolCategories={toolCategories}
          primaryAction={primaryAction}
        />

        <div className={contentWrapperClassName}>
          {headerSlot ? (
            <div className={cn("px-4 pt-6 sm:px-16", bodyClassName)}>
              {headerSlot}
            </div>
          ) : null}

          {/*
            左右留白加在父级，而不是内容可编辑区本身。

          块把手（左侧的 + 与拖拽把手）的位置按如下公式算出：

              把手.left = 内容根元素.getBoundingClientRect().left - 52

          `52` 是上游写死的常量（`HANDLE_OFFSET`），既不可配，也无可稳定覆盖的
          选择器：类名是哈希的。

          于是唯一能动的量是内容根元素的左边缘，并且必须让其真的往右移动。
          把留白写成内容区自身的 `padding-left` 不行：内边距在盒子内部，
          `getBoundingClientRect().left` 保持不变，把手仍在容器外面。

          留白档位：
            · 移动端 `px-4`（16px），与前台阅读版心同档
              （`components/site/page-renderer.tsx` 用 `px-4 sm:px-6`）；
            · `sm` 及以上 `px-16`（64px），与改动之前一致。

          移动端档位小于 `HANDLE_OFFSET`（52px），窄屏悬停时把手会落到内容根
          元素左侧、可能探出视口。窄屏不以鼠标悬停为主要输入，触屏用点按与
          滑动，故保留该取舍；桌面端档位未变，把手行为不变。

          改动留白时需同步核对把手位置与 `scripts/probe-editor-placeholder.ts`。
        */}
        <div className={cn("relative px-4 sm:px-16", bodyClassName)}>
          <RichTextPlugin
            contentEditable={contentEditable}
            placeholder={
              /*
                空编辑器里，提示与真正的光标必须落在同一个点上。先前修过几次而
                每次都没修对，原因是只核了横向与字号，漏了纵向的两项相加。

                纵向：首行行盒的顶端 = 内容区的上内边距 + 首段的上外边距。

                  1. 内容区 `ContentEditable` 的上内边距 `py-4`（16px）；
                  2. 首段的上外边距 `my-4`（16px），见 `editor-theme.ts` 的
                     `paragraph`。自动生成的空文档就是一段，浮层只算第 1 项时，
                     首行比浮层低 16px，看起来就是「光标落在提示下面」。

                所以浮层取 `top-8`（2rem = `py-4` + `my-4`）。

                行盒高度：首行住在段落里，行高由 `paragraph` 的 `leading-7` 决定，
                浮层必须同值。先前写 `leading-relaxed`，行盒矮一截，基线再偏两个像素。

                字号与内容区同值（`text-base`）；段落不设字号，继承内容区。

                横向：`left-4 / sm:left-16` 对父级 `px-4 / sm:px-16`。

                改动任何一侧都要同时核对 `scripts/probe-editor-placeholder.ts`：
                断言从两侧的类名现算期望值，不写死数字。像素级观感仍需人眼确认。
              */
              <div className="pointer-events-none absolute top-8 left-4 text-base leading-7 text-muted-foreground sm:left-16">
                {placeholder}
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />

          <EditorContextMenuPlugin />
          <HistoryPlugin />
          <ListPlugin />
          {/*
            ⚠️ 待办列表**不在** `ListPlugin` 里。

            Lexical 把列表拆成了两个扩展，而 `ListPlugin` 只装前一个（无序、有序）。
            待办那一条命令由另一个扩展注册 —— 不补这一行的话，工具栏那个按钮按下去
            dispatchCommand 返回 false，什么也不发生。见 `plugins/check-list.tsx`。
          */}
          <CheckListPlugin />
          {/*
            ⚠️ Tab 缩进**也不在** `ListPlugin` 里。

            `registerList` 不注册 Tab，而缩进那两个内部函数没有导出 —— 所以列表里
            按 Tab 此前是「焦点直接跳出编辑器」。见 `plugins/list-tab.tsx`。
          */}
          <ListTabPlugin />
          <TablePlugin />
          {/*
            选中一段文字时浮出的格式条，以及写作+、文笔提升的入口与结果卡。
            两者共用同一条浮层：卡片打开期间入口收起，见 `ai/ai-rewrite-layer.tsx`。
          */}
          <AiRewriteLayer title={aiTitle} />
          {/* 光标落进表格、代码块这类块里时，在块旁边浮出来的控件。 */}
          <NodeToolbar />
          {/* 悬停某一块时，在它左边浮出「插入 / 搬动」的把手。 */}
          <BlockHandle />
          {/*
            悬停提示区、横幅、标签时，在它**右上角**浮出省略号按钮。

            与上面那个把手是一对：一个在左、一个在右。它不并进 `NodeToolbar`，
            因为那个的触发条件是「光标在块里面」，而这三个块光标永远进不去。
          */}
          <BlockStateToolbar />
          {/* 补一条官方没做的：在表格下面按退格先选中它，再按一次删掉。 */}
          <TableBackspacePlugin />
          {/*
            点图片与相册时，保住 mousedown 阶段设好的整块选中。
            根因与触发路径见 plugins/decorator-selection-guard.tsx 文件头。
          */}
          <DecoratorSelectionGuardPlugin />
          {/* 把「整块被选中」这件事画出来 —— Lexical 对 ElementNode 不标任何东西。 */}
          <BlockHighlightPlugin />
          {/* 两端分散的最后一行。Lexical 没有这个对齐取值，靠它把状态画成 DOM 属性。 */}
          <AlignLastPlugin />
          {/* 代码块的语法高亮（`@lexical/react` 里没有现成的，自己包一层）。 */}
          <CodeHighlightPlugin />
          {onEditorReady ? <EditorBridge onReady={onEditorReady} /> : null}
          {/* 作者敲出一个地址时就地把它变成链接（不再有「插入链接」那个入口）。 */}
          <AutoLinkPlugin />
          {/* 作者敲 `## ` 这类 Markdown 记号时就地转换。 */}
          <MarkdownShortcutPlugin transformers={IMPORT_TRANSFORMERS} />
          <MarkdownPastePlugin />
          <OnChangePlugin onChange={handleChange} />
          {onStartPayAtBlock ? (
            <ArticlePaywallContextMenuPlugin onStartPayAtBlock={onStartPayAtBlock} />
          ) : null}
          <ExternalValueSync value={value} lastEmitted={lastEmitted} />
          </div>
        </div>
      </div>
      </ChatFormProvider>
      </EditorContextMenuProvider>
    </LexicalComposer>
  );
}
