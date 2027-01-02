"use client";

import { LexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import * as React from "react";
import { LinkedImageBoundary } from "@/components/media/image-interaction";

/*
  ⚠️ **公式的样式表必须在客户端这一层 import。**

  `core.tsx` 自己把 LaTeX 渲成 HTML（`katex.renderToString`），但那串 HTML 要靠
  `katex.min.css` 才立得起来 —— 少了它，那 550 条规则一条都不在页面的 CSS 里。

  实测（2026-09-19，0.20.6-rc.1 的产物）：`katex.min.css` 落在
  `1guj05pojpyy8.css` 这个 chunk 里，而文章详情页只引 `0eyajv_ccd_ag.css` 与
  `3c8cvqygzccykd.css` —— 于是前台公式全散。编辑器那边是由
  `node-renderers/katex.tsx` 顺带import 进去的，前台不走那个文件，就漏了。

  ⚠️ 不能放在 `core.tsx`：那支要在纯 Node 里跑（探针），而 Node 加载 CSS 会当场
  抛语法错 —— 那是那个文件里写着的一条硬约束。
*/
import "katex/dist/katex.min.css";

import { ChatFormProvider } from "@/components/editor/chat-form";
import { AutoLinkCardView } from "@/components/editor/node-renderers/auto-link-card";
import { ChatView } from "@/components/editor/node-renderers/chat";
import { DownloadCardView } from "@/components/editor/node-renderers/download-card";
import { FileView } from "@/components/editor/node-renderers/file";
import { GalleryView } from "@/components/editor/node-renderers/gallery";
import { ImageView } from "@/components/editor/node-renderers/image";
import { LinkCardView } from "@/components/editor/node-renderers/link-card";
import { ModalProvider } from "@/components/feedback/modal";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import { imageLayoutOfSerialized } from "@/lib/lexical/image-layout";

import { RichContentCore, type Anchor, type Node, type Views } from "./core";

/**
 * 前台正文的入口：**核心渲染 + 客户端那一层**。
 *
 * 核心在 `core.tsx`，它是个纯函数，不 import 任何需要客户端运行时的东西 ——
 * 所以它能被服务端渲染、也能被探针在纯 Node 里直接调用。
 *
 * 这个文件只做三件核心不该做的事：
 *
 *   一、**把装饰节点的渲染件接上**。下载卡片、相册、对话、链接卡片那几样来自
 *   编辑器，它们 import 了 `@lexical/react` 与几个 provider，也就是说需要客户端运行时。
 *
 *   二、**给它们三个 provider**。卡片与相册的弹层要 `ModalProvider`，对话的编辑浮窗
 *   要 `ChatFormProvider`，而它们内部还会调 `useLexicalComposerContext()` 读
 *   `editor.isEditable()` —— 前台没有编辑器运行时，所以给一个只读桩。
 *
 *   三、**划出客户端边界**。少了 `"use client"`，这个模块会落进服务端模块图，而它
 *   import 的东西里有 `createContext`，构建时当场报
 *   `(0, i.createContext) is not a function`。加上这条指令**不影响服务端出内容**：
 *   客户端组件的首次渲染仍然在服务端跑，而这个核心是纯函数，调一次就出内容。
 */

/**
 * 一个**只读的编辑器桩**。
 *
 * 那几个渲染件从 composer context 里**只读一个值**：`editor.isEditable()`，用来决定
 * 「显示成可编辑的样子还是读者看到的样子」。前台没有编辑器运行时，也不该为了一个
 * 布尔值搬一个进来。
 *
 * ⚠️ 桩上**只有这一个方法**。将来哪个渲染件开始读别的东西，它会当场抛
 * 「is not a function」而不是悄悄拿到 undefined —— 那正是这里想要的失败方式。
 */
const READ_ONLY_EDITOR = {
  isEditable: () => false,
} as unknown as import("lexical").LexicalEditor;

/**
 * 装饰节点的渲染件表。
 *
 * ⚠️ `download-card` 那一支要**剥掉**节点 JSON 里的 `key`、`type`、`version`、
 * `children` 再展开传进去。`key` 是 Lexical 的字段而 React 把它当保留字，
 * `{...props}` 里含 `key` 会当场抛「A props object containing a key prop is being
 * spread into JSX」；另外三个是节点的元数据，不是卡片的字段。
 */
const VIEWS: Views = {
  "download-card": (node) => {
    const card = { ...node };
    const fileKey = typeof card.key === "string" ? card.key : undefined;
    delete card.key;
    delete card.type;
    delete card.version;
    delete card.children;

    return (
      <DownloadCardView
        {...(card as unknown as Parameters<typeof DownloadCardView>[0])}
        fileKey={fileKey}
      />
    );
  },

  gallery: (node) => <GalleryView images={node.images} layout={node.layout} />,

  chat: (node) => <ChatView participants={node.participants} messages={node.messages} />,

  "link-card": (node) => (
    <LinkCardView
      url={node.url}
      title={node.title}
      description={node.description}
      favicon={node.favicon}
      image={node.image}
      cover={node.cover}
      views={node.views}
      likes={node.likes}
      comments={node.comments}
    />
  ),

  image: (node) => (
    <ImageView
      src={node.src}
      altText={node.altText}
      width={node.width}
      height={node.height}
      caption={node.caption}
      thumbhash={node.thumbhash}
 /*
         版式只存在节点的 NodeState 里（序列化成 `$`），前台该条渲染路径不经过
        Lexical —— 其是直接走 JSON 树的（见 `core.tsx` 文件头）。所以在此处把该
        一个键读出来，作为普通 prop 传下去。
 */
      layout={imageLayoutOfSerialized(node)}
    />
  ),

  file: (node) => (
    <FileView
      src={node.src}
      name={node.name}
      size={node.size}
      ext={node.ext}
      display={node.display}
    />
  ),

  "auto-link-card": (node) => <AutoLinkCardView url={node.url} />,
};

/**
 * 正文里的链接交给外链检测一支。
 *
 * 本条必须接上，不是可选优化。少了该口子，文章里的外链会绕过整套机制：不经过站内
 * 中转页，`rel` 也不按设置算，而页面上看不出异常。此种漏只有对照规则读代码才看得出来。
 *
 * 判站内外、要不要中转、`rel` 怎么拼，全在 `OutboundAnchor` 里。本处只负责把树遍历器
 * 给出的几个值转过去。
 */
const ANCHOR: Anchor = ({ href, className, children }) => (
  <OutboundAnchor href={href} className={className}>
    <LinkedImageBoundary>{children}</LinkedImageBoundary>
  </OutboundAnchor>
);

/**
 * 仍在用该委托的 `RichContent` 个数。
 *
 * 见 `useSpoilerReveal` 里为何要计数：页面上可能同时有几份正文，而监听只需一份。
 * 计数降到零时才摘除，中途挂载或卸载其中一份不会把其余份一并断掉。
 */
let spoilerRevealUsers = 0;

/**
 * 一次点击：命中的是剧透就切换揭示状态。
 *
 * 切换的是元素自身的类，函数本身不含状态，所以模块级一份即可。
 */
function onSpoilerClick(event: MouseEvent): void {
  const target = event.target;

  if (!(target instanceof Element)) return;

  const spoiler = target.closest(".spoiler");

  if (spoiler) toggleSpoilerReveal(spoiler);
}

/**
 * 键盘同权。元素带 `tabIndex`，Tab 键可以走到；`Enter` 与空格是按钮的通用约定。
 *
 * 默认行为须拦掉 —— 空格会滚动页面。仅在焦点正落在剧透上时拦。
 */
function onSpoilerKeyDown(event: KeyboardEvent): void {
  if (event.key !== "Enter" && event.key !== " ") return;

  const target = event.target;

  if (!(target instanceof Element)) return;
  if (!target.classList.contains("spoiler")) return;

  event.preventDefault();
  toggleSpoilerReveal(target);
}

/**
 * 切换一个剧透的揭示状态。
 *
 * 拖选要放行：按住鼠标从色块上划过同样触发 `click`，而该次点击的意思是「选中该段」
 * 而不是「揭开」。判据是页面上的选区是否折叠 —— 划完之后选区非折叠。
 */
function toggleSpoilerReveal(spoiler: Element): void {
  const selection = window.getSelection();

  if (selection && !selection.isCollapsed) return;

  spoiler.classList.toggle("spoiler-revealed");
}

/**
 * 剧透的点击定格。
 *
 * 悬停与键盘聚焦只让内容临时露出 —— 指针一移开、焦点一走就盖回去。读者要的是
 * 「点开即保持打开」，该步无纯 CSS 写法，须记住一次状态。状态落在元素自身的
 * `spoiler-revealed` 类上，不进节点、不进数据库：是否点开过属于阅读现场的瞬时
 * 状态，不属于对文章的一次修改。
 *
 * 监听注册在 `document` 上而不是逐个元素注册：正文里剧透的个数由文章决定，而本组件的
 * 挂载时机与各元素的生死对不上（内容切换、客户端导航都会换一批）。一个监听配
 * `closest()` 即可，且不必关心元素何时进入文档。
 *
 * 还要计数：`RichContent` 在页面上可能不止一处，逐处安装会让同一次点击被切换两遍，
 * 而两遍之后回到原点 —— 症状与「点击没生效」一模一样。
 *
 * 该条属增量而不是前提：脚本未运行时悬停与聚焦照常可用，内容一字不少。
 */
function useSpoilerReveal(): void {
  React.useEffect(() => {
    if (spoilerRevealUsers === 0) {
      document.addEventListener("click", onSpoilerClick);
      document.addEventListener("keydown", onSpoilerKeyDown);
    }

    spoilerRevealUsers += 1;

    return () => {
      spoilerRevealUsers -= 1;

      if (spoilerRevealUsers === 0) {
        document.removeEventListener("click", onSpoilerClick);
        document.removeEventListener("keydown", onSpoilerKeyDown);
      }
    };
  }, []);
}

export function RichContent({ state }: { state: Node }) {
  useSpoilerReveal();

  return (
    <ModalProvider>
      <ChatFormProvider>
        <LexicalComposerContext.Provider
          value={
            [READ_ONLY_EDITOR, () => {}] as unknown as React.ContextType<
              typeof LexicalComposerContext
            >
          }
        >
          <RichContentCore state={state} views={VIEWS} anchor={ANCHOR} />
        </LexicalComposerContext.Provider>
      </ChatFormProvider>
    </ModalProvider>
  );
}

export type { Node };
