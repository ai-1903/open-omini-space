"use client";

import {
  ChatNode,
  FileNode,
  GalleryNode,
  ImageNode,
  KaTeXBlockNode,
  KaTeXInlineNode,
  LinkCardNode,
} from "@haklex/rich-headless";
import * as React from "react";

import { installImageLayoutPersistence } from "@/lib/lexical/image-layout";
import { AutoLinkCardNode } from "@/lib/lexical/nodes/auto-link-card";
import { DownloadCardNode } from "@/lib/lexical/nodes/download-card";

import { DownloadCardView } from "./download-card";
import { ChatView } from "./chat";
import { FileView } from "./file";
import { GalleryView } from "./gallery";
import { ImageView } from "./image";
import { KatexView } from "./katex";
import { AutoLinkCardView } from "./auto-link-card";
import { LinkCardView } from "./link-card";
import { installSpoilerRenderer } from "./spoiler";

/**
 * 给那些 headless 节点挂上渲染。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是「改原型」，而不是继承一个子类
 * ══════════════════════════════════════════════════════════════════════════
 * `@haklex/rich-headless` 是 headless 包：它 40 个节点里那 26 个 DecoratorNode
 * 的 `decorate()` 一律返回 `null`，所以在编辑器与前台都是完全空白的一格。
 *
 * 按理该继承一个子类、只覆盖 `decorate`。**但那条路走不通** —— 这些节点的
 * `clone()` / `importJSON()` 内部会 `new` 它们自己的类，而 Lexical 会检查
 * 「造出来的节点与注册的那个类是不是同一个」，对不上就抛
 * 「Type xxx in node Yyy does not match registered node Zzz」。
 * （表格那边踩过同一个坑，那次能绕开是因为创建入口只有我自己那一个。）
 *
 * 改原型是更轻的一条路：**不新建类、不改注册表、不动序列化**，
 * 只是把 `decorate` 这一个方法换掉。数据形状一个字节都没变。
 *
 * ── 代价 ────────────────────────────────────────────────────────────────
 * 它是**全局副作用**，所以必须显式调用、并且幂等。放在模块作用域里顺手执行
 * 是最省事的写法，但那会让「import 一个模块」变成一件有副作用的事 —— 而这类
 * 事情一旦出问题就很难查。所以给了一个具名的安装函数。
 *
 * ⚠️ 必须在编辑器**渲染节点之前**调用。`decorate()` 只在节点渲染时被读一次，
 * 晚于第一次渲染的话，那些块第一次显示仍是空白。
 */

/**
 * 一张「类型 → 渲染件」的表。
 *
 * ⚠️ 走**表**而不是给每个节点各写一段安装代码。这些节点的机制完全一样
 * （都是 `headlessDecorator()` 造出来的，`exportJSON()` 给的就是那几行字段），
 * 逐个抄一遍只会让「新加一个节点要记得改三处」这件事反复发生。
 *
 * 渲染件的 props 统一收**一整个 JSON 对象**，由渲染件自己声明要哪些字段、缺了
 * 怎么退。于是加一个新节点真的只是往表里加一行。
 */
const RENDERERS: ReadonlyArray<
  readonly [
    nodeClass: { prototype: object },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 每个渲染件收的字段各不相同，这张表只关心「能接一个对象并画出来」
    view: React.ComponentType<any>,
  ]
> = [
  [FileNode, FileView],
  [LinkCardNode, LinkCardView],
  [ImageNode, ImageView],
  [GalleryNode, GalleryView],
  [ChatNode, ChatView],
  [DownloadCardNode, DownloadCardView],
  [AutoLinkCardNode, AutoLinkCardView],
  /*
    ⚠️ 公式那两个节点**数据完全同形**（都只有 `equation`），差别只在行内与块级。
    所以共用同一个渲染件，由这张表的第三列把 `displayMode` 补进去。

    单独写两个组件的话，两边会各自演化出一点不一样的内边距 —— 而那看起来像是
    「行内公式和居中公式不是一套东西」。
  */
  [
    KaTeXInlineNode,
    (props: Record<string, unknown>) => (
      <KatexView equation={props.equation} displayMode={false} />
    ),
  ],
  [
    KaTeXBlockNode,
    (props: Record<string, unknown>) => (
      <KatexView equation={props.equation} displayMode />
    ),
  ],
];

export function installNodeRenderers(): void {
 /*
     图片版式的 NodeState 要在此处补一段序列化路径。

    上游该等装饰节点的 `exportJSON()` / `importJSON()` 不带 `$`（NodeState 的序列化
    位置），不补的话版式刷新一次就丢，而且不报错 —— 见 `lib/lexical/image-layout.ts`
    文件头。补丁必须在首次解析之前装好，而本函数由 `rich-text-editor.tsx` 在模块
    加载时调用，正是该时机。
 */
  installImageLayoutPersistence(ImageNode);

  /*
    ⚠️ 剧透走的是另一条路（它是 `ElementNode`，没有 `decorate`），
    所以不在这张表里 —— 理由见 `./spoiler.ts` 的文件头。
  */
  installSpoilerRenderer();

  for (const [nodeClass, View] of RENDERERS) {
    /*
      ⚠️ 断言是必要的：haklex 把 `decorate()` 的返回类型声明成了 `null`
      （它本来就不打算提供渲染）。运行期当然可以返回任何 React 节点。
    */
    (
      nodeClass.prototype as unknown as {
        decorate: () => React.ReactNode;
      }
    ).decorate = function (this: {
      exportJSON: () => unknown;
      getKey: () => string;
    }) {
      /*
        注意：走 `exportJSON()` 取属性，不读取实例上的私有字段。
        haklex 打包后字段名会被压缩，`exportJSON()` 是对外稳定的结构。
        同时须将 `key` 从展开对象中剥离（如 `DownloadCardNode` 的密码/文件 key）：
        React 禁止在 `{...props}` 中包含保留字 `key`，剥离后通过 `fileKey` 透传。
      */
      const raw = this.exportJSON() as Record<string, unknown>;
      const { key: rawKey, ...restProps } = raw;

      return (
        <View
          {...restProps}
          fileKey={typeof rawKey === "string" ? rawKey : undefined}
          /*
            ⚠️ `nodeKey` 是**额外**给的，不在 exportJSON 里。

            渲染件要能改自己那一块（例如下载卡片点开弹表单编辑），而「我是哪一块」
            只有 key 说得清。把它塞进 exportJSON 是不行的 —— 那个形状是要写进
            数据库的，key 是一次性的、存进去没有意义。

            既有那批渲染件不接这个 prop，多传一个对它们是透明的。
          */
          nodeKey={this.getKey()}
        />
      );
    };
  }
}

/** 幂等：重复安装只是把同一批函数再写一遍。 */
let installed = false;

export function ensureNodeRenderers(): void {
  if (installed) return;

  installed = true;
  installNodeRenderers();
}
