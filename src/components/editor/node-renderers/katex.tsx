"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import katex from "katex";
import {
  $getRoot,
  $isElementNode,
  COMMAND_PRIORITY_BEFORE_EDITOR,
  REDO_COMMAND,
  UNDO_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import * as React from "react";

import {
  isKatexType,
  removeKatexNode,
  setEquation,
} from "@/lib/lexical/katex-node";
import { cn } from "@/lib/utils";

/*
  ⚠️ 样式在这里就地 import，不进 `globals.css`。

  KaTeX 的排版高度依赖它自己那张表（上下标位置、分数线粗细、间距全由 CSS 定），
  少了它出来的是一堆挤在一起的字符，而不是「样式差一点」。跟着组件走而不是放进
  全局表，是因为**只有真的渲染公式的页面才该付这份代价** —— 它连带二十来个字体
  文件。放进 `globals.css` 就是全站每一页都下载。
*/
import "katex/dist/katex.min.css";

/**
 * 公式（KaTeX）。行内与居中**共用这一个组件**。
 *
 * 节点只有 `equation` 一个字段，两个类型的数据完全同形，差别只在 `isInline()` 与
 * 呈现 —— 所以由调用方传 `displayMode`，而不是写两个几乎一样的组件。
 *
 * 编辑器内可就地修改，前台只读
 *
 * 公式的正文存在节点字段上（`{"equation":"E=mc^2"}`），所以它不是可以打字的容器 ——
 * 要改它就得给一个输入框。于是编辑器里的行为是：
 *
 *   平时    画成公式
 *   点开    就地变成 LaTeX 源码输入框，下方浮出一块实时预览
 *   失焦    写回节点，变回公式
 *
 * 输入框留在原地，是因为作者要改的正是该条公式；预览浮在输入框之外，是因为
 * 作者此刻要在同一屏里同时看到源码与渲染结果，两者都不该被对方挤走。
 *
 * 前台不参与这一套：`editor.isEditable()` 为假时直接画公式，一个交互都没有。
 *
 * 行内输入框与居中输入框的形态
 *
 * 行内公式是句子里的一个词，其输入框不能把该行撑宽：宽度跟着源码长，长到
 * 该行的右边缘就停住（引用、列表、单元格按各自的内容宽度算），之后由输入框
 * 自行横向滚动。滚动条不显示；内容溢出且聚焦时，左右各 8px 渐隐，提示「该格
 * 还有没露出来的字」。
 *
 * 居中公式是一个独立块，输入框固定占满正文宽度，高度跟着源码走。源码里可能有
 * 换行，因此始终全部可见——不做内部滚动，也不给拖拽把手：把高度交给内容，
 * 比交给作者去拖要可靠。
 *
 * 预览浮窗为什么不直接使用 `usePopoverPosition`
 *
 * 该钩子面向工具栏按钮之类「左对齐、固定宽度」的浮层：按锚点的左边缘摆放，
 * 宽度由调用方写死。公式预览需要另一套规则：水平居中于输入框、宽度随预览内容
 * 自适应（上限是正文宽度）、下方优先并可翻到上方、锚点滚出视口时随之隐去，
 * 而且任何时刻都不能盖住正在编辑的单元格。把上述约束塞进共用钩子会改变其现有的
 * 定位口径（该钩子还有避让右侧设置栏的判据）；因此此处单独做定位，共用钩子
 * 一行不动。
 *
 * 写错公式不是错误，而是一种状态
 *
 * 公式是**边写边算**的：作者敲到 `\frac{` 的一半时，那必然是一段不合法的 LaTeX。
 * 如果那时抛异常，整个节点会炸成一片空白，而他只是还没写完。
 *
 * 所以渲染一律用 `throwOnError: false` —— KaTeX 会把解析不了的那部分**原样染成
 * 红色**，那比任何一句我们自己写的提示都有用：它指出了**出问题的那一段**。
 *
 * 底下那句人话的报错是补在它之上的第二道：红色指位置，文字说原因。只给红色的话，
 * 作者知道「这儿坏了」但不知道坏在哪。
 *
 * 撤销重做归编辑器统一管理
 *
 * 输入框里敲的字不在文档历史里（提交之前仅为本地草稿），所以：
 *
 *   工具栏撤销   先把草稿提交并退出编辑，再让编辑器执行一次文档撤销。否则撤销
 *                命令会在「还开着输入框」的时候把文档撤到上一个状态，而输入框
 *                里的草稿随后提交，两件事互相打架。
 *   输入框 Cmd+Z 保持浏览器原生的文本撤销。Lexical 在根元素上监听 keydown 并把
 *                Cmd+Z 转成文档撤销；不拦住的话，作者在输入框里撤销一个字符，
 *                被撤掉的是正文里的东西。所以输入框的 keydown 不再向根冒泡。
 */

/** 浮窗与视口边缘的最小间距。 */
const PREVIEW_MARGIN = 8;

/** 浮窗与输入框之间的间隙。 */
const PREVIEW_GAP = 6;

/** 浮窗高度上限占视口高度的比例。 */
const PREVIEW_HEIGHT_RATIO = 0.6;

/** 可用的上下空间再小就不显示浮窗了 —— 一条细缝既看不清也点不到。 */
const PREVIEW_MIN_HEIGHT = 32;

/** 行内输入框的最小宽度。 */
const INLINE_MIN_WIDTH = 40;

/** 给光标留一点余量，避免「刚好写满」时触发一次无意义的滚动。 */
const INLINE_CARET_ALLOWANCE = 1;

type PreviewMetrics = {
  width: number;
  height: number;
};

/**
 * 试着解析一次，拿到那句人话的报错；解析得过就返回 `null`。
 *
 * ⚠️ KaTeX 抛出来的 `ParseError` 的 `message` 里带着位置（形如
 * 「KaTeX parse error: Expected '}' at position 12」）。那一串正是给人看的，
 * 所以这里不加工它，只去掉 KaTeX 自己加的前缀，免得同一行里出现两个「KaTeX parse
 * error」。
 */
function parseError(source: string, displayMode: boolean): string | null {
  if (source.trim() === "") return null;

  try {
    katex.renderToString(source, { displayMode, throwOnError: true });

    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return message.replace(/^KaTeX parse error:\s*/i, "");
  }
}

/**
 * 找到正文编辑区，用来量「行宽」与「编辑区宽度」。
 *
 * 输入框住在装饰节点的 DOM 里，而装饰节点的宿主是 `contentEditable=false` 的
 * 一层壳；`closest` 会越过该层壳，落在真正的根上。用 `[contenteditable="true"]`
 * 而不是 `[data-content-editor]`：后者是页面上的外层包装，宽度含左右留白，
 * 而此处要的是正文自身的内容宽度。
 */
function contentEditableOf(node: HTMLElement | null): HTMLElement | null {
  return node?.closest<HTMLElement>('[contenteditable="true"]') ?? null;
}

/**
 * 该行走在哪一条「行盒」里。
 *
 * 行宽不是正文编辑区的宽度：引用、列表、表格单元格各自有内边距，段落自身
 * 内容宽度才是该行真正可用的宽度。只按编辑区右边缘去夹输入框，在引用里会把
 * 输入框顶进块的内边距，甚至触发行内块换行。
 *
 * 找不到段落一类的块时退回编辑区本身；`closest` 会跳过装饰节点的宿主 span。
 */
const LINE_BOX_SELECTOR =
  "p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th";

function lineBoxOf(root: HTMLElement, editor: HTMLElement | null): HTMLElement | null {
  const candidate = root.closest<HTMLElement>(LINE_BOX_SELECTOR);

  /*
    命中的块必须仍在编辑区内部。

    编辑器可能被摆在外围页面的段落里（外围页面自身的一层 `<p>`），而 `closest`
    会一路走出去。此种情形下「行宽」按编辑区计算，不能采用外层段落的宽度。
  */
  if (candidate !== null && editor !== null && !editor.contains(candidate)) {
    return editor;
  }

  return candidate ?? editor;
}

/**
 * 行盒的内容右边缘。
 *
 * 段落一类元素的 `getBoundingClientRect().right` 是边框外沿，要扣掉右内边距与
 * 右边框才是内容右边缘。编辑区根自身有一个纵向滚动条，用 `clientWidth` 计算才
 * 不会把滚动条宽度也当成可用空间。
 */
function lineBoxContentRight(
  lineBox: HTMLElement | null,
  editor: HTMLElement | null,
): number {
  if (lineBox === null) {
    return document.documentElement.clientWidth - PREVIEW_MARGIN;
  }

  const rect = lineBox.getBoundingClientRect();
  const style = window.getComputedStyle(lineBox);

  if (lineBox === editor) {
    return (
      rect.left +
      lineBox.clientLeft +
      lineBox.clientWidth -
      (Number.parseFloat(style.paddingRight) || 0)
    );
  }

  return (
    rect.right -
    (Number.parseFloat(style.paddingRight) || 0) -
    (Number.parseFloat(style.borderRightWidth) || 0)
  );
}

/**
 * 从输入框右边框走到行盒内容边缘之间还剩多少横向占用。
 *
 * 公式外面可能不止一层行内盒子：装饰节点宿主、剧透、链接……每一层都可能带
 * 右内边距或右边框。逐层累加，输入框才不会在某处安静地顶出 2px。
 *
 * 输入框自身的内边距与边框不计入此处 —— 已经算进 `chrome`（外壳宽度减
 * 输入框宽度）。此处只加其自身的右外边距，以及每一层祖先的右外边距、内边距
 * 与右边框。
 */
function inlineRightInset(root: HTMLElement, lineBox: HTMLElement | null): number {
  let inset = 0;
  let node: HTMLElement | null = root;

  while (node !== null && node !== lineBox) {
    const style = window.getComputedStyle(node);

    inset += Number.parseFloat(style.marginRight) || 0;

    if (node !== root) {
      inset +=
        (Number.parseFloat(style.paddingRight) || 0) +
        (Number.parseFloat(style.borderRightWidth) || 0);
    }

    node = node.parentElement;
  }

  return inset;
}

/**
 * 从编辑框的 DOM 反查所属的公式节点。
 *
 * 渲染件表里的两个包装函数未把 `nodeKey` 转发给 `KatexView`（见
 * `node-renderers/index.tsx`），而该表不在本次改动范围内。无 key 时，写回与
 * 空公式删除都无从谈起 —— 因此此处自行查找。
 *
 * 反查不能用 `$getNearestNodeFromDOMNode`：装饰节点的宿主被标成
 * `setDOMUnmanaged`，Lexical 没给宿主写 key，从子节点往上找只能找到段落。
 * 换一个方向：枚举编辑器里的公式节点，用 `editor.getElementByKey(key)` 拿到
 * 每个节点的宿主，看哪个宿主包住当前元素。`DecoratorSelectionGuard` 用的也是
 * 上述包含判据，说明宿主可以取到。
 *
 * 只在真正的提交时按需执行一次；公式不多时开销可以忽略。
 */
function resolveKatexKey(
  editor: LexicalEditor,
  element: HTMLElement | null,
): string | null {
  if (element === null) return null;

  const keys: string[] = [];

  editor.getEditorState().read(() => {
    const visit = (node: LexicalNode) => {
      if (isKatexType(node.getType())) keys.push(node.getKey());

      if ($isElementNode(node)) {
        for (const child of node.getChildren()) visit(child);
      }
    };

    visit($getRoot());
  });

  for (const key of keys) {
    const host = editor.getElementByKey(key);

    if (host !== null && host.contains(element)) return key;
  }

  return null;
}

export function KatexView({
  equation,
  displayMode,
  nodeKey,
}: {
  equation: unknown;
  displayMode: boolean;
  /** 渲染件拿到的节点 key。编辑时靠它定位写回哪一个节点。 */
  nodeKey?: string;
}) {
  const [editor] = useLexicalComposerContext();
  const editable = editor.isEditable();

  const source = typeof equation === "string" ? equation : "";

  /** 作者点开的那一次。下面那个「空公式自动进编辑态」是另一回事，见那里。 */
  const [opened, setOpened] = React.useState(false);

  /*
    ⚠️ **空的公式直接就是输入框**，不需要先点一下。

    该判据把「刚由工具栏插入的公式自动进入编辑态」的做法完全消除了 —— 一个无
    内容的公式本身即无可显示的内容，提供输入框是唯一合理的呈现。

    而作者点工具栏的意图就是「在这儿写一条式子」。让他先拿到一个写着「（空公式）」
    的框、再点它一次才能开始写 —— 而那个框只有一行高，并不好点 —— 那一步没有任何
    理由存在。

    换成这个判据之后：插入即可写、清空即回到可写、写完失焦就是公式。没有跨模块的
    状态，也没有 effect。
  */
  const editing = editable && (opened || source.trim() === "");

  const handleDone = React.useCallback(() => setOpened(false), []);

  const html = React.useMemo(() => {
    if (source.trim() === "") return null;

    return katex.renderToString(source, {
      displayMode,
      throwOnError: false,
      /*
        不传 `output`，用默认的 `htmlAndMathml`：MathML 那一份是给读屏软件与复制
        粘贴用的。只要 HTML 会让公式在无障碍那一侧变成一张图。
      */
    });
  }, [source, displayMode]);

  /* ── 编辑态：源码 + 浮出来的实时预览 ────────────────────────────────── */
  if (editing) {
    return (
      <KatexEditor
        editor={editor}
        nodeKey={nodeKey}
        source={source}
        displayMode={displayMode}
        onDone={handleDone}
      />
    );
  }

  /* ── 空公式 ─────────────────────────────────────────────────────────── */
  if (html === null) {
    return (
      <span
        onClick={() => {
          if (!editable) return;
          setOpened(true);
        }}
        className={cn(
          "text-muted-foreground",
          displayMode
            ? "my-4 block rounded-lg border border-dashed border-border px-3.5 py-2.5 text-center text-sm"
            : "mx-0.5 rounded border border-dashed border-border px-1.5 text-sm",
          editable && "cursor-text",
        )}
      >
        {displayMode ? "（空公式）" : "空公式"}
      </span>
    );
  }

  /*
    ── 行内与居中：两套版面，不是同一套加个居中 ──────────────────────────
    行内的公式是**句子里的一个词**：它得跟同一行的字坐在同一条基线上，不能有上下
    外边距（那会撑开整行的行距，看起来像这一段排版跟别处不一样）。

    居中的公式是一个**独立块**：上下留白、横向可滚动。横向滚动这条是必需的 ——
    长公式在窄屏上必然超出宽度，而比滚动更糟的是让它把正文撑出一条横向滚动条。
  */
  const inner = (
    <span
      className={displayMode ? "inline-block text-[1.05em]" : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );

  if (displayMode) {
    return (
      <span
        onClick={() => {
          if (!editable) return;
          setOpened(true);
        }}
        className={cn(
          "my-5 block overflow-x-auto rounded-lg border border-border bg-muted/30 px-4 py-3 text-center",
          // ⚠️ 手型只在编辑器里给。前台点它什么都不该发生，而手型是在许一个空诺。
          editable && "cursor-text",
        )}
      >
        {inner}
      </span>
    );
  }

  return (
    <span
      onClick={() => {
        if (!editable) return;
        setOpened(true);
      }}
      className={cn("mx-0.5 inline-block align-baseline", editable && "cursor-text")}
    >
      {inner}
    </span>
  );
}

/**
 * 编辑态。单独成一个组件，是因为进入编辑即要量 DOM、注册监听、注册命令；
 * 放在 `KatexView` 里会让显示态也带着全套仅为编辑服务的 ref 与 effect。
 */
function KatexEditor({
  editor,
  nodeKey,
  source,
  displayMode,
  onDone,
}: {
  editor: LexicalEditor;
  nodeKey: string | undefined;
  source: string;
  displayMode: boolean;
  onDone: () => void;
}) {
  const [draft, setDraft] = React.useState(source);

  /*
    最新草稿放在 ref 里。

    命令监听与原生事件监听只注册一次；两者要读「此刻输入框里是什么」，又不能因为
    每敲一个字就重新注册一遍。事件里直接写 ref 是最直接的解法 —— 渲染期
    不读该 ref，因此也不违反「渲染应当是纯的」判据。
  */
  const draftRef = React.useRef(source);

  /** 提交只该发生一次：失焦、Esc、工具栏撤销可能在同一轮里撞上。 */
  const doneRef = React.useRef(false);

  /** 渐隐只在聚焦时出现；焦点状态不参与渲染，用一个 ref 记。 */
  const focusedRef = React.useRef(false);

  const rootRef = React.useRef<HTMLSpanElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const mirrorRef = React.useRef<HTMLSpanElement | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const fadeLeftRef = React.useRef<HTMLSpanElement | null>(null);
  const fadeRightRef = React.useRef<HTMLSpanElement | null>(null);

  /** 预览的自然尺寸。滚动与翻转只重排位置，不必每次都重量一遍内容。 */
  const metricsRef = React.useRef<PreviewMetrics>({ width: 0, height: 0 });

  const errorId = React.useId();

  const error = React.useMemo(
    () => parseError(draft, displayMode),
    [draft, displayMode],
  );

  /*
    预览始终用 display 模式渲染。

    行内公式在正文里是一个「词」，但在预览小框里，作者要看的是其排版
    （上下标、分数线是否正常）。用行内模式渲染会把预览压成一行小字，反而看不清；
    居中公式本来就是 display 模式，两边因此用同一套渲染参数。
  */
  const previewHtml = React.useMemo(() => {
    if (draft.trim() === "") return null;

    return katex.renderToString(draft, {
      displayMode: true,
      throwOnError: false,
    });
  }, [draft]);

  /**
   * 把草稿写回节点，并退出编辑态。
   *
   * 空的草稿按删除处理：无内容的公式节点不应继续留在正文里。返回 `true` 表示
   * 本次提交把节点删掉了 —— 工具栏撤销据此决定是否还要继续执行文档撤销（详见
   * 下面的命令监听）。
   */
  const commit = React.useCallback(
    (value: string): boolean => {
      if (doneRef.current) return false;

      doneRef.current = true;

      /*
        `nodeKey` 缺省时需自行找回。

        渲染件表未把 key 转发下来（见 `resolveKatexKey`），因此真实编辑器里
        该 prop 一直是 undefined。不能因此放弃写回 —— 编辑框还在 DOM 里，
        顺着宿主反查得到。
      */
      const key =
        nodeKey ?? resolveKatexKey(editor, rootRef.current);

      if (key === null) {
        onDone();

        return false;
      }

      let removed = false;

      if (value.trim() === "") {
        removeKatexNode(editor, key);
        removed = true;
      } else if (value !== source) {
        /*
          未改过就不要再写一次。

          失焦提交时源码可能一个字都没动；照样写回去会给历史里塞一条空更新，
          于是作者按一次撤销，看上去什么也没发生。
        */
        setEquation(editor, key, value);
      }

      onDone();

      return removed;
    },
    [editor, nodeKey, onDone, source],
  );

  const handleChange = (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const next = event.target.value;

    draftRef.current = next;
    setDraft(next);
  };

  /** 行内输入框左右两侧的渐隐：只在「聚焦 + 真的溢出」时才亮。 */
  const syncFades = React.useCallback(() => {
    if (displayMode) return;

    const input = inputRef.current;
    const left = fadeLeftRef.current;
    const right = fadeRightRef.current;

    if (!input || !left || !right) return;

    /*
      此处不留 1px 的余量。

      `scrollWidth` 与 `clientWidth` 都是整数；文字刚好放下时两者相等，多出
      1px 就是确实被裁掉了。按 `+1` 判断会漏掉该档，作者看不到边缘的渐隐。
    */
    const overflowing = input.scrollWidth > input.clientWidth;
    const visible = focusedRef.current && overflowing;

    left.style.opacity = visible ? "1" : "0";
    right.style.opacity = visible ? "1" : "0";
  }, [displayMode]);

  /**
   * 量出该行还剩多少宽度，把行内输入框夹进去。
   *
   * 宽度由一段隐藏的同字体文本量出来（`mirrorRef`），而不是按字符数估算：
   * LaTeX 里等宽字体照样有制表符、宽字符与转义记号，估出来的宽度会让输入框在
   * 某个字符上忽然跳一格。镜像文本用与输入框完全相同的字体、字号与内边距，
   * 量出来的就是输入框该有的宽度。
   *
   * 可用宽度是「正文右边缘 − 输入框左边缘」，再减掉外壳的边框与内边距。输入框一旦
   * 长到该边界就停住，剩下的交给输入框自身的横向滚动 —— 如此不会把正文撑宽，
   * 也不会因为行内块换行而突然掉到下一行（万一掉下去了，第二趟会按新的左边重算）。
   */
  const applyInlineWidth = React.useCallback(() => {
    if (displayMode) return;

    const input = inputRef.current;
    const root = rootRef.current;
    const mirror = mirrorRef.current;

    if (!input || !root || !mirror) return;

    const editor = contentEditableOf(root);
    const lineBox = lineBoxOf(root, editor);

    for (let pass = 0; pass < 2; pass += 1) {
      const rootRect = root.getBoundingClientRect();
      const inputRect = input.getBoundingClientRect();
      const chrome = Math.max(0, rootRect.width - inputRect.width);
      const trailing = inlineRightInset(root, lineBox);
      const editorRight =
        editor === null
          ? document.documentElement.clientWidth - PREVIEW_MARGIN
          : editor.getBoundingClientRect().left +
            editor.clientLeft +
            editor.clientWidth;
      /*
        行盒一般窄于编辑区；可万一某一段本身横向溢出（`nowrap`、超宽表格），
        也不能让输入框跟着溢出到编辑区之外。取两者中较窄者。
      */
      const contentRight = Math.min(
        lineBoxContentRight(lineBox, editor),
        editorRight,
      );

      const available = Math.max(
        1,
        contentRight - rootRect.left - trailing - chrome,
      );
      const wanted = Math.max(
        INLINE_MIN_WIDTH,
        mirror.getBoundingClientRect().width + INLINE_CARET_ALLOWANCE,
      );

      /*
        剩余宽度连最小宽度都放不下时，先让输入框换到下一行，而不是缩成一条线。

        此种情形只出现在「公式刚好落在行尾」时。缩成 1px 的输入框无法写字；
        换行之后第二趟会按新行的左边重新算，宽度就正常了。

        但如果行盒本身比最小宽度还窄（比如很窄的单元格），换行也换不出空间，
        第二趟就按实际可用宽度收窄 —— 宁可窄成一条缝，也不能顶出正文。
      */
      const width =
        pass === 0 && available < INLINE_MIN_WIDTH
          ? INLINE_MIN_WIDTH
          : Math.min(wanted, available);

      input.style.width = `${Math.floor(width)}px`;

      // 宽度变化可能把行内块挤到下一行；左边变了就按新的位置再量一趟。
      const moved =
        Math.abs(root.getBoundingClientRect().left - rootRect.left) >= 0.5;

      if (!moved) {
        if (available < INLINE_MIN_WIDTH) {
          input.style.width = `${Math.floor(Math.max(1, available))}px`;
        }

        break;
      }
    }
  }, [displayMode]);

  /**
   * 居中公式的输入框跟着内容长高。
   *
   * 先归零再读 `scrollHeight`：不归零的话，上一次留下的固定高度会让 `scrollHeight`
   * 一直等于该高度，删掉行时框就不会缩回去。`overflow-hidden` 保证源码不会
   * 因为半像素舍入误差而出现一条内部滚动条。
   */
  const autoSize = React.useCallback(() => {
    if (!displayMode) return;

    const textarea = textareaRef.current;

    if (!textarea) return;

    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [displayMode]);

  /*
    量预览的自然宽高。

    行内预览的宽度随内容走（短公式就是窄框，长公式到正文宽度为止），居中预览
    则始终与正文同宽 —— 正是其在正文里的呈现方式。先量宽度、把宽度定死，再量
    高度：高度会随宽度折行而变，顺序反了会量到一个按旧宽度排出来的高度。
  */
  const measurePreview = React.useCallback(() => {
    const panel = panelRef.current;
    const root = rootRef.current;

    if (!panel || !root) return;

    const editor = contentEditableOf(root);
    const viewportWidth = document.documentElement.clientWidth;
    const editorWidth =
      editor === null
        ? viewportWidth - PREVIEW_MARGIN * 2
        : editor.clientWidth;
    const widthLimit = Math.max(
      1,
      Math.min(editorWidth, viewportWidth - PREVIEW_MARGIN * 2),
    );

    panel.style.maxWidth = `${widthLimit}px`;
    panel.style.width = displayMode ? `${widthLimit}px` : "max-content";

    const naturalWidth = panel.getBoundingClientRect().width;
    const width = Math.max(1, Math.min(naturalWidth, widthLimit));

    panel.style.width = `${Math.ceil(width)}px`;

    panel.style.height = "auto";
    panel.style.maxHeight = "none";

    const naturalHeight = panel.getBoundingClientRect().height;

    metricsRef.current = {
      width: Math.ceil(width),
      height: Math.max(1, Math.ceil(naturalHeight)),
    };
  }, [displayMode]);

  /*
    把预览摆到输入框下方；下方放不下就翻到上方。

    两条硬约束：

      其一，不盖住正在编辑的单元格。浮窗只在输入框的下边缘之下或上边缘之上，
         中间隔着 `PREVIEW_GAP`；上下都放不下时，宁可把浮窗压到可用空间的高度
         （内部滚动），也不让浮窗压在输入框、光标或输入区上。
      其二，始终留在视口里。高度上限是视口高度的 60%，再按上下两侧实际剩下的
         空间收窄；左右则夹在正文编辑区内，避免压到右侧设置栏。

    滚动只改变锚点位置，不改变内容尺寸，因此此处只重排位置；宽度与高度由
    `measurePreview` 在草稿变化时更新。
  */
  const placePreview = React.useCallback(() => {
    const panel = panelRef.current;
    const root = rootRef.current;

    if (!panel || !root) return;

    const metrics = metricsRef.current;
    const anchorRect = root.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;

    /*
      锚点整块滚出视口时，浮窗跟着离开。

      只夹紧位置是不够的：固定定位的浮窗会停在视口边缘，而锚点已经不在了；
      作者滚回来时浮窗又突然出现，像是浮窗「忘了走」。判据用完整矩形是否与视口
      相交，部分可见时仍然显示。
    */
    const onScreen =
      anchorRect.width > 0 &&
      anchorRect.height > 0 &&
      anchorRect.bottom >= 0 &&
      anchorRect.top <= viewportHeight &&
      anchorRect.right >= 0 &&
      anchorRect.left <= viewportWidth;

    if (!onScreen || metrics.width <= 0 || metrics.height <= 0) {
      panel.style.visibility = "hidden";
      return;
    }

    const editor = contentEditableOf(root);
    let editorLeft = PREVIEW_MARGIN;
    let editorRight = viewportWidth - PREVIEW_MARGIN;

    if (editor !== null) {
      const rect = editor.getBoundingClientRect();

      editorLeft = rect.left + editor.clientLeft;
      editorRight = editorLeft + editor.clientWidth;
    }

    const width = Math.max(
      1,
      Math.min(metrics.width, Math.max(1, editorRight - editorLeft)),
    );

    const spaceBelow =
      viewportHeight - PREVIEW_MARGIN - anchorRect.bottom - PREVIEW_GAP;
    const spaceAbove = anchorRect.top - PREVIEW_GAP - PREVIEW_MARGIN;
    const viewportCap = Math.max(
      1,
      Math.round(viewportHeight * PREVIEW_HEIGHT_RATIO),
    );
    const desiredHeight = Math.min(metrics.height, viewportCap);

    const fitsBelow = desiredHeight <= spaceBelow;
    const fitsAbove = desiredHeight <= spaceAbove;
    const placement: "bottom" | "top" = fitsBelow
      ? "bottom"
      : fitsAbove
        ? "top"
        : spaceBelow >= spaceAbove
          ? "bottom"
          : "top";

    const space = placement === "bottom" ? spaceBelow : spaceAbove;
    const height = Math.min(desiredHeight, Math.max(0, space));

    /*
      只在「可用空间把预览压得比预览自身还矮」时隐藏。

      不能直接拿 `height < PREVIEW_MIN_HEIGHT` 判：一段很矮的预览（比如一行空
      提示）本来就不到 32px，将其藏掉并无道理；只有空间不够、只能露出更少的内容
      时，才说明该侧放不下。
    */
    if (height < Math.min(desiredHeight, PREVIEW_MIN_HEIGHT)) {
      panel.style.visibility = "hidden";
      return;
    }

    const top =
      placement === "bottom"
        ? anchorRect.bottom + PREVIEW_GAP
        : anchorRect.top - PREVIEW_GAP - height;

    // 水平居中于输入框，但夹在正文编辑区里；靠边时允许不完美居中，不许出界。
    const center = anchorRect.left + anchorRect.width / 2;
    const limitLeft = Math.max(PREVIEW_MARGIN, editorLeft);
    const limitRight = Math.min(
      viewportWidth - PREVIEW_MARGIN,
      Math.max(editorRight, limitLeft + width),
    );
    const maxLeft = Math.max(limitLeft, limitRight - width);
    const left = Math.min(Math.max(center - width / 2, limitLeft), maxLeft);

    panel.style.visibility = "visible";
    panel.style.width = `${width}px`;
    panel.style.maxWidth = `${width}px`;
    panel.style.height = `${Math.round(height)}px`;
    panel.style.maxHeight = `${Math.round(height)}px`;
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  }, []);

  /* 输入框自身的键盘与剪贴板边界 */

  /*
    此处全用原生监听，而不是 React 的 `onKeyDown`。

    React 的事件是委托到根容器上的，而 Lexical 的 keydown 监听注册在
    可编辑区根元素上 —— Lexical 比 React 先拿到事件。要让 Lexical 收不到输入框里的
    按键，只能在输入框元素上、在冒泡到可编辑区之前截住。

    截住之后，输入框里的所有按键都按浏览器原生行为走：
      · Cmd+Z / Ctrl+Z 撤销的是输入框里的文字，而不是文档；
      · 方向键、Home/End、Backspace 都只动输入框里的光标；
      · Esc 由此处接收，提交并退出编辑态。

    `beforeinput`、复制、剪切、粘贴也一并截住：Lexical 在根上监听此类事件，而该编辑器
    处理的是文档选区。输入框里的此类事件不该被 Lexical 接管。
  */
  React.useEffect(() => {
    const field = displayMode ? textareaRef.current : inputRef.current;

    if (!field) return;

    const stopPropagation = (event: Event) => event.stopPropagation();

    const handleKeyDown: EventListener = (event) => {
      event.stopPropagation();

      if (!(event instanceof KeyboardEvent)) return;

      if (event.key !== "Escape" || event.isComposing) return;

      event.preventDefault();

      commit(draftRef.current);

      // 退出编辑后把焦点还给正文，作者可以接着往下写。
      editor.focus();
    };

    field.addEventListener("keydown", handleKeyDown);
    field.addEventListener("beforeinput", stopPropagation);
    field.addEventListener("copy", stopPropagation);
    field.addEventListener("cut", stopPropagation);
    field.addEventListener("paste", stopPropagation);
    /*
      拖放也要截住。Lexical 在根上把 drop 当成「把内容放进文档」处理；不拦的话，
      往公式输入框里拖一段文字，输入框拿到一份、文档也可能被塞进一份。
    */
    field.addEventListener("dragstart", stopPropagation);
    field.addEventListener("dragover", stopPropagation);
    field.addEventListener("dragend", stopPropagation);
    field.addEventListener("drop", stopPropagation);
    /*
      输入法组合事件也要截住。

      Lexical 在根上处理 compositionstart 时会把文档选区标成正在组合，还可能
      往正文里插入一个零宽字符。输入框里用中文输入法写 `\text{中文}` 时，该
      组合根本不属于文档；让组合事件冒上去，正文会平白多出一个零宽字符。截在输入框里，
      输入法自身的组合照常工作。
    */
    field.addEventListener("compositionstart", stopPropagation);
    field.addEventListener("compositionupdate", stopPropagation);
    field.addEventListener("compositionend", stopPropagation);

    return () => {
      field.removeEventListener("keydown", handleKeyDown);
      field.removeEventListener("beforeinput", stopPropagation);
      field.removeEventListener("copy", stopPropagation);
      field.removeEventListener("cut", stopPropagation);
      field.removeEventListener("paste", stopPropagation);
      field.removeEventListener("dragstart", stopPropagation);
      field.removeEventListener("dragover", stopPropagation);
      field.removeEventListener("dragend", stopPropagation);
      field.removeEventListener("drop", stopPropagation);
      field.removeEventListener("compositionstart", stopPropagation);
      field.removeEventListener("compositionupdate", stopPropagation);
      field.removeEventListener("compositionend", stopPropagation);
    };
  }, [commit, displayMode, editor]);

  /*
    工具栏的撤销/重做：先提交并退出编辑，再执行文档撤销。

    为何要拦下来，而不是让历史插件直接处理。

    编辑期间输入框里的内容只是本地草稿；如果此时直接执行文档撤销，历史会撤掉
    文档里的某个旧动作，而输入框里的草稿随后才提交 —— 作者看到的是「撤销无反应，
    然后公式变了」。此处的顺序是：提交草稿（草稿成为一条新的历史记录）、退出编辑，
    再派发一次撤销 —— 于是撤销作用在刚提交的本次修改上，也就是「取消本次公式
    编辑」，与作者按撤销的预期一致。

    提交把节点删掉时（刚插入就又清空），不再派发撤销：撤销只会把该空节点恢复
    回来并重新进入编辑态，等于撤销按钮未生效。删除本身就是本次操作的结果。

    输入框内按 Cmd+Z 不会走到此处 —— 上面的原生监听已经把按键截在输入框里了。
  */
  React.useEffect(() => {
    const intercept = (command: LexicalCommand<void>) => () => {
      if (doneRef.current) return false;

      const removed = commit(draftRef.current);

      if (removed) {
        editor.focus();

        return true;
      }

      queueMicrotask(() => {
        editor.dispatchCommand(command, undefined);
        editor.focus();
      });

      return true;
    };

    const unregisterUndo = editor.registerCommand(
      UNDO_COMMAND,
      intercept(UNDO_COMMAND),
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );
    const unregisterRedo = editor.registerCommand(
      REDO_COMMAND,
      intercept(REDO_COMMAND),
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );

    return () => {
      unregisterUndo();
      unregisterRedo();
    };
  }, [commit, editor]);

  /* 尺寸与位置：草稿、窗口、编辑区一变就重排 */

  React.useLayoutEffect(() => {
    if (displayMode) {
      autoSize();
    } else {
      applyInlineWidth();
      syncFades();
    }
  }, [draft, displayMode, autoSize, applyInlineWidth, syncFades]);

  /*
    首帧的聚焦状态。

    `autoFocus` 由 React 在提交阶段处理，但 onFocus 事件未必赶在布局 effect 之前；
    此处直接看一次 `document.activeElement`，免得内容已经溢出、而渐隐要等到
    下一次焦点变化才亮。
  */
  React.useLayoutEffect(() => {
    const field = displayMode ? textareaRef.current : inputRef.current;

    focusedRef.current =
      field !== null && document.activeElement === field;

    syncFades();
  }, [displayMode, syncFades]);

  /*
    宽度/窗口变化时重新量。编辑区本身也会变宽（收起或展开右侧设置栏），所以
    听 ResizeObserver 而不是只听 window.resize。
  */
  React.useEffect(() => {
    const root = rootRef.current;

    if (!root) return;

    const editor = contentEditableOf(root);
    const resize = () => {
      if (displayMode) {
        autoSize();
      } else {
        applyInlineWidth();
        syncFades();
      }
    };

    window.addEventListener("resize", resize);

    let observer: ResizeObserver | null = null;

    if (editor !== null) {
      observer = new ResizeObserver(resize);
      observer.observe(editor);
    }

    /*
      字体加载完成之后要再量一次。等宽字体换上去之后，同一个字符的宽度会变；
      不补该趟，镜像量与输入框都会停在回退字体的尺寸上。
    */
    let cancelled = false;

    if (document.fonts) {
      void document.fonts.ready.then(() => {
        if (!cancelled) resize();
      });
    }

    return () => {
      cancelled = true;
      window.removeEventListener("resize", resize);
      observer?.disconnect();
    };
  }, [displayMode, autoSize, applyInlineWidth, syncFades]);

  /*
    预览的位置在布局阶段就排好，浏览器绘制之前生效，所以不会看到「先按文档流
    闪一下、再跳到浮层」的画面。草稿一变，预览内容与尺寸都可能变，因此每次都
    重新量宽高再排位置。
  */
  React.useLayoutEffect(() => {
    measurePreview();
    placePreview();
  }, [draft, displayMode, measurePreview, placePreview]);

  /*
    滚动要听捕获阶段：正文区自身是一个滚动容器，滚动事件不会冒到 window 上。
    字体加载完成后也重排一次 —— KaTeX 的字体换了，预览的宽高会跟着变。
  */
  React.useEffect(() => {
    const root = rootRef.current;

    if (!root) return;

    const editor = contentEditableOf(root);
    const resize = () => {
      measurePreview();
      placePreview();
    };
    const scroll = (event: Event) => {
      /*
        浮窗内部滚动时不必重排 —— 锚点没动。每滚一帧都去量一次 DOM 反而会
        让预览的滚动发涩。
      */
      const panel = panelRef.current;

      if (
        panel !== null &&
        event.target instanceof Node &&
        panel.contains(event.target)
      ) {
        return;
      }

      placePreview();
    };

    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);

    let observer: ResizeObserver | null = null;

    if (editor !== null) {
      observer = new ResizeObserver(resize);
      observer.observe(editor);
    }

    /*
      首帧之后重量一次。

      首帧的布局 effect 可能运行在样式表应用之前（公式的 CSS 是一起进来的，
      但浏览器何时算完不保证）。此时量到的是「无样式的高度」，浮层的位置会
      按错的值算。下一帧再量一次，样式已经落定。
    */
    const frame = window.requestAnimationFrame(resize);

    let cancelled = false;

    if (document.fonts) {
      void document.fonts.ready.then(() => {
        if (!cancelled) resize();
      });
    }

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
      observer?.disconnect();
    };
  }, [measurePreview, placePreview]);

  const sharedFieldProps = {
    autoFocus: true,
    value: draft,
    onChange: handleChange,
    onFocus: () => {
      focusedRef.current = true;
      syncFades();
    },
    onBlur: () => {
      focusedRef.current = false;
      syncFades();
      commit(draftRef.current);
    },
    "aria-label": "LaTeX 源码",
    "aria-invalid": error !== null,
    "aria-describedby": error !== null ? errorId : undefined,
    dir: "ltr" as const,
    spellCheck: false,
    autoCapitalize: "off" as const,
    autoComplete: "off",
    autoCorrect: "off" as const,
  };

  return (
    <>
      {displayMode ? (
        <span
          ref={rootRef}
          className="my-5 block rounded-lg border border-primary/40 bg-background px-3 py-2"
        >
          <textarea
            {...sharedFieldProps}
            ref={textareaRef}
            rows={1}
            className="block w-full resize-none overflow-hidden border-0 bg-transparent px-0 py-0 font-mono text-sm outline-none"
          />
        </span>
      ) : (
        <span
          ref={rootRef}
          className="relative mx-0.5 inline-block rounded border border-primary/40 bg-background align-baseline"
        >
          {/*
            ⚠️ 行内输入框保持 `inline-block`，不要改成 `block`。

            外壳是 `inline-block` 且 `align-baseline`：如果输入框是块级子元素，
            外壳就没有行盒，基线会退到**底边**，输入框里的字会比同一行的文字
            高出一截。保持行内块之后，外壳的基线就是输入框文字的基线。
          */}
          <input
            {...sharedFieldProps}
            ref={inputRef}
            type="text"
            className="inline-block w-px border-0 bg-transparent px-1 font-mono text-sm outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          />

          {/*
            ⚠️ 镜像文本：只用来量宽度，不可见、不参与点击。

            它与输入框用同一套字体、字号、内边距，`whitespace-pre` 保证连续的
            空格不会被折叠 —— 否则 `a  b` 会量成 `a b`，输入框少一截。

            ⚠️ 外面那层 0×0 + `overflow-hidden` 的盒子不是多余的：绝对定位的
            元素仍然会把「比容器宽」这部分算进祖先的可滚动溢出里。公式一长，
            镜像文本就会把正文顶出一条横向滚动条 —— 而这条输入框的全部目的
            正是不让正文被撑宽。裁在一层零尺寸盒子里，量得到宽度，撑不开版面。
          */}
          <span
            aria-hidden="true"
            className="pointer-events-none invisible absolute top-0 left-0 h-0 w-0 overflow-hidden"
          >
            <span
              ref={mirrorRef}
              dir="ltr"
              className="inline-block whitespace-pre border-0 px-1 font-mono text-sm"
            >
              {draft}
            </span>
          </span>

          {/*
            左右各 8px 的渐隐。宽度写成 `w-2`（8px），颜色用页面的背景色 ——
            编辑区本身就是这个底色，所以渐隐看起来就是「字淡出去」。
          */}
          <span
            ref={fadeLeftRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-background to-transparent opacity-0"
          />
          <span
            ref={fadeRightRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-2 bg-gradient-to-l from-background to-transparent opacity-0"
          />
        </span>
      )}

      {/*
        ⚠️ 浮窗走 `fixed`，但位置全部由上面的 `placePreview` 写进行内样式。

        初始类里的 `invisible` 是必要的：浮层第一次渲染时还没量过位置，先藏起来
        占住布局（量得到高度），排好之后再显形。直接用 `display:none` 量不到高度。
      */}
      <div
        ref={panelRef}
        className="fixed top-0 left-0 z-50 invisible overflow-hidden rounded-xl border border-border bg-popover p-3 shadow-lg"
      >
        <div className="h-full overflow-auto overscroll-contain text-center">
          <div aria-hidden="true">
            {previewHtml === null ? (
              <span className="text-xs text-muted-foreground">还没写内容</span>
            ) : (
              <span dangerouslySetInnerHTML={{ __html: previewHtml }} />
            )}
          </div>

          {error !== null ? (
            <p
              id={errorId}
              className="mt-2 border-t border-border pt-2 text-left text-xs leading-relaxed text-caution"
            >
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}
