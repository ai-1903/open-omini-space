"use client";

import { $isCodeNode } from "@lexical/code";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $isTableNode } from "@lexical/table";
import { $findMatchingParent } from "@lexical/utils";
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import {
  CheckIcon,
  EllipsisIcon,
  InfoIcon,
  ImageUpIcon,
  LayoutPanelLeftIcon,
  Trash2Icon,
} from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { useModal } from "@/components/feedback/modal";
import { useEditDownloadCard } from "@/components/editor/node-renderers/download-card";
import { nodeMenuItems } from "./context-menu/node-actions";
import { useEditorMenuItems } from "./context-menu/provider";

import { usePickerBridge } from "@/components/media/use-picker";
import {
  LAYOUT_GRID,
  LAYOUT_ROW,
  toGalleryImages,
  usableImages,
} from "@/components/editor/node-renderers/gallery";
import {
  ContentTableNode,
  TABLE_VARIANTS,
  type TableVariant,
} from "@/lib/lexical/nodes/content-table";
import { writeGallery, writeNodeFields } from "@/lib/lexical/create-nodes";
import {
  IMAGE_LAYOUT_CENTER,
  IMAGE_LAYOUT_FULL,
  imageLayoutOfSerialized,
  setImageLayout,
} from "@/lib/lexical/image-layout";
import { extensionOf } from "@/lib/media-extensions";
import { cn } from "@/lib/utils";
import {
  CODE_LANGUAGE_OPTIONS,
  getCodeLanguageFriendlyName,
} from "@/lib/code-highlight";

/**
 * 光标/选中所在的块旁边浮出来的一条控件。
 *
 * ── 其服务两类目标 
 *
 * 1. 光标落进块里的：表格、代码块。跟着光标走，浮在块的右上角外侧，
 * 默认只有一颗省略号，点开是该块的样式/语言选项。
 * 2. 整块被选中的：图片、相册。该等块是装饰节点，光标进不去，点击会把此类节点
 * 选成「节点选区」（见 `lib/lexical/decorator-selection.ts`）。此类节点要的是一排
 * 直接的图标按钮：信息 / 替换 / 布局 / 删除 —— 每一样都是一次动作，不需要
 * 再展开一层菜单选「哪一种」。
 *
 * 两类共用同一个定位机制（fixed、每次渲染重算 rect、不抢焦点），但交互形态按
 * 目标自身的需要分开。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里最要紧的一件事：**点它不能让编辑器失焦**
 * ══════════════════════════════════════════════════════════════════════════
 * 浮窗是「光标在某块里」才出现的东西。而按钮一旦抢走焦点，光标就不在那块里了 ——
 * 浮窗随即判定「不该显示」，于是**在手指还没抬起来的时候消失**。作者看到的是
 * 一个点不中的按钮。
 *
 * 两道防线：
 *
 *   1. 每个可点的东西都在 `onMouseDown` 里阻止默认行为，**并且把动作也写在那里**，
 *      不拆成 onMouseDown + onClick —— 那是两个事件，中间任何一环没接上按钮就是
 *      死的，而现象恰好是「点了没反应」，看不出是哪一环断的。
 *   2. **不用项目的 `DropdownMenu` / `Popover`。** 那些组件打开时会把焦点搬进
 *      菜单里 —— 那是它们的正确行为，只是与这里的需要相反。
 *
 * 同族的问题在 `floating-toolbar.tsx` 里也处理过一次（那一处只需第 1 条的前半句，
 * 因为它没有展开态）。
 *
 * ── 装饰块该排为什么也不搬进 `BlockEllipsis` 
 * 相册的右上角本来就有省略号（`block-ellipsis.tsx`，悬停显形）。本组件该排是
 * 点击选中之后才出现的，位置在块的右侧外沿、并且要管的是「该块本身」。
 * 两者触发条件不同（悬停 / 选中），外观也不同（一颗省略号 / 一排图标），硬合成
 * 一个就会出现「悬停时也浮出一排、选中时又只有省略号」的混乱。
 */

/** 光标所在的那个块。 */
type TableTarget = {
  kind: "table";
  element: HTMLElement;
  key: string;
  variant: TableVariant;
};

type CodeTarget = {
  kind: "code";
  element: HTMLElement;
  key: string;
  language: string;
};

/**
 * 整块被选中的装饰节点。
 *
 * `json` 是 `exportJSON()` 的快照：信息弹层要显示的该几项、以及图片版式，全在里面
 * （图片的版式在 `$` 里，见 `lib/lexical/image-layout.ts`）。快照由更新监听每次
 * 重取，所以弹层打开着改了版式，勾选状态会跟着换。
 */
type DecoratorTarget = {
  kind: "image" | "gallery";
/**
 * 真正画出来的该块（装饰节点宿主里 React 渲染的根元素，一张图 / 一个相册块）。
 *
 * 定位必须量其，不能量宿主。Lexical 给该等节点造的宿主是一个 inline 的
 * `<span>`，而装饰节点的 React 内容是块级元素 —— 一个 inline 盒子里塞块级孩子，
 * 浏览器会把 inline 盒拆开，其自身的边框盒既可能退化成一个零宽的碎片，也不保证
 * 等于作者看到的范围。拿其去算「块的右侧」会让工具条落在正文左边，而界面上
 * 看不出是量的对象错了。
 */
  element: HTMLElement;
  key: string;
  json: Record<string, unknown>;
};

type BlockTarget = TableTarget | CodeTarget | DecoratorTarget;

/** 装饰块能展开的两个弹层。 */
type DecoratorPanel = "info" | "layout" | null;

/** 从光标所在的节点往上找其属于哪个「块」——表格与代码块走该条。 */
function targetOf(editor: LexicalEditor, node: LexicalNode): BlockTarget | null {
  const table = $findMatchingParent(node, $isTableNode);

  if (table) {
    const element = editor.getElementByKey(table.getKey());

    if (!element) return null;

    return {
      kind: "table",
      element,
      key: table.getKey(),
      variant:
        table instanceof ContentTableNode ? table.getVariant() : "modern",
    };
  }

  const code = $findMatchingParent(node, $isCodeNode);

  if (code) {
    const element = editor.getElementByKey(code.getKey());

    if (!element) return null;

    return {
      kind: "code",
      element,
      key: code.getKey(),
      language: code.getLanguage() ?? "",
    };
  }

  return null;
}

/**
 * 一个装饰节点是不是本组件服务的该两类。
 *
 * 判据用 `getType()`，不用 `instanceof ImageNode`。上游该等类经 `importJSON`
 * 造出来之后与注册表里的类是一份，`instanceof` 本来也能成立；但投影层/消毒层
 * 允许同名覆盖，将来若有人为了改行为注册了一个同名子类，`instanceof` 会先红，
 * 而「其画的是一张图」此件事并未变。类型字符串是节点在 JSON 里的身份。
 */
function decoratorTargetOf(
  editor: LexicalEditor,
  node: LexicalNode,
): DecoratorTarget | null {
  const type = node.getType();

  if (type !== "image" && type !== "gallery") return null;

  const host = editor.getElementByKey(node.getKey());

  if (!host) return null;

 /*
    量「画出来的该块」而不是宿主，理由见 `DecoratorTarget.element` 的注释。
    宿主里还未内容（首帧、或渲染件是空）时退回宿主，至少不会崩。
 */
  const content = host.firstElementChild;

 /*
    走 `exportJSON()` 取属性，理由与 `node-renderers/index.tsx` 该处同一条：
    上游的字段名在打包后不可依赖，`exportJSON()` 才是对外的稳定形状。
 */
  const json = (
    node as unknown as { exportJSON: () => Record<string, unknown> }
  ).exportJSON();

  return {
    kind: type,
    element: content instanceof HTMLElement ? content : host,
    key: node.getKey(),
    json,
  };
}

function findBlockTarget(editor: LexicalEditor): BlockTarget | null {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();

 /*
      ── 节点选区：装饰块被点中/键盘走到时的形状 
      只服务「正好选中一块」的情形。多选是块把手该条路的事（搬动、复制一整段），
      在该类状态下再浮一排「图片布局」出来，会让人以为其只作用于其中一张。
 */
    if ($isNodeSelection(selection)) {
      const nodes = selection.getNodes();

      if (nodes.length !== 1) return null;

      return decoratorTargetOf(editor, nodes[0]);
    }

    if (!$isRangeSelection(selection)) return null;

    return targetOf(editor, selection.anchor.getNode());
  });
}

/**
 * 语言选项引用模块级静态表，编辑态浮窗频繁重渲染，无需每次重算。
 */
const CODE_LANGUAGES = CODE_LANGUAGE_OPTIONS;

/** 表格/代码块该颗省略号按钮的宽度。 */
const ELLIPSIS_BUTTON_WIDTH = 28;

/**
 * 一条可点的选项。
 *
 * ⚠️ 动作写在 `onMouseDown` 里而不是 `onClick`：见文件头第 1 条。
 */
function Option({
  label,
  active,
  onPick,
}: {
  label: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseDown={(event) => {
        event.preventDefault();
        onPick();
      }}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
        "hover:bg-muted",
        active ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <CheckIcon
        className={cn("size-3 shrink-0", active ? "opacity-100" : "opacity-0")}
      />
      {label}
    </button>
  );
}

/* */
/* 装饰块该排图标按钮 */
/* */

/**
 * 一颗图标按钮，悬停时在下方显示其的说明。
 *
 * 说明用纯 CSS（`group-hover`）而不是 Base UI 的 Tooltip：后者打开时会把
 * 焦点搬进浮层，而该正是本组件最不能接受的一件事（见文件头）。
 */
function ToolButton({
  label,
  icon: Icon,
  active,
  danger,
  onPick,
}: {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  danger?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(event) => {
        event.preventDefault();
        onPick();
      }}
      className={cn(
        "group/tool relative flex size-7 items-center justify-center rounded-md transition-colors",
        "text-muted-foreground hover:bg-muted",
        active && "bg-muted text-foreground",
        danger ? "hover:text-destructive" : "hover:text-foreground",
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {/*
        说明浮在按钮下方。`pointer-events-none` 保证其不会挡住下一颗按钮的悬停。
        位置在按钮之下、而工具条又贴着块的右上角 —— 靠视口夹紧保证不会探到屏幕外。
 */}
      <span className="pointer-events-none absolute top-full left-1/2 z-10 mt-1.5 -translate-x-1/2 rounded-md border border-border bg-popover px-1.5 py-0.5 text-[11px] whitespace-nowrap text-popover-foreground opacity-0 shadow-sm transition-opacity group-hover/tool:opacity-100">
        {label}
      </span>
    </button>
  );
}

/* */
/* 信息弹层 */
/* */

function InfoRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[3.25rem_1fr] gap-2 text-xs leading-relaxed">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

/** 尺寸显示成人看得懂的形式；缺任一边就说缺，不编一个 0。 */
function sizeText(json: Record<string, unknown>): string {
  const width = typeof json.width === "number" ? json.width : null;
  const height = typeof json.height === "number" ? json.height : null;

  if (width === null || height === null) return "未知";

  return `${width} × ${height} px`;
}

/**
 * 格式：从地址里的扩展名推。
 *
 * 节点里未 mimeType，只有地址。相册的签名地址（`/ice-img/<令牌>`）不带扩展名，
 * 于是此处老实说「未知」—— 编一个「JPEG」出来比「未知」更糟：作者会拿着其去判断
 * 一张实际可能是 PNG 的图。
 */
function formatText(src: unknown): string {
  if (typeof src !== "string") return "未知";

 // 去掉查询串与锚点再看扩展名：`a.png?x=1` 的扩展名仍是 png。
  const path = src.split(/[?#]/)[0] ?? "";
  const extension = extensionOf(path);

  return extension === "" ? "未知" : extension.toUpperCase();
}

/** 一张图的信息：地址、尺寸、格式、替代文字、说明、版式。 */
function ImageInfo({ json }: { json: Record<string, unknown> }) {
  const src = typeof json.src === "string" ? json.src : "";
  const alt = typeof json.altText === "string" ? json.altText.trim() : "";
  const caption =
    typeof json.caption === "string" ? json.caption.trim() : "";

  return (
    <div className="space-y-2">
      <p className="px-0.5 text-xs font-medium">图片信息</p>
      <dl className="space-y-1.5">
        <InfoRow label="地址">
          {src === "" ? "（空）" : src}
        </InfoRow>
        <InfoRow label="尺寸">{sizeText(json)}</InfoRow>
        <InfoRow label="格式">{formatText(src)}</InfoRow>
        <InfoRow label="替代文字">{alt === "" ? "未填写" : alt}</InfoRow>
        {caption === "" ? null : <InfoRow label="说明">{caption}</InfoRow>}
        <InfoRow label="布局">
          {imageLayoutOfSerialized(json) === IMAGE_LAYOUT_FULL
            ? "通栏"
            : "居中"}
        </InfoRow>
      </dl>
    </div>
  );
}

/** 一个相册的信息：张数、版式，以及各张地址的摘要。 */
function GalleryInfo({ json }: { json: Record<string, unknown> }) {
  const images = usableImages(json.images);

  return (
    <div className="space-y-2">
      <p className="px-0.5 text-xs font-medium">相册信息</p>
      <dl className="space-y-1.5">
        <InfoRow label="张数">
          {images.length === 0 ? "空相册" : `${images.length} 张`}
        </InfoRow>
        <InfoRow label="版式">
          {json.layout === LAYOUT_GRID ? "网格" : "横排"}
        </InfoRow>
        {images.length === 0 ? null : (
          <InfoRow label="地址">
            <ol className="space-y-1">
              {images.map((image, index) => (
                <li key={image.id ?? `${image.url}-${index}`}>
                  <span className="mr-1 text-muted-foreground">
                    {index + 1}.
                  </span>
                  <span className="break-all">{image.url}</span>
                  {image.alt === undefined || image.alt === "" ? null : (
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {image.alt}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </InfoRow>
        )}
      </dl>
    </div>
  );
}

function DecoratorInfoPanel({ target }: { target: DecoratorTarget }) {
  return target.kind === "image" ? (
    <ImageInfo json={target.json} />
  ) : (
    <GalleryInfo json={target.json} />
  );
}

/* */
/* 布局弹层 */
/* */

/** 图片的两种版式。`value` 就是写进 NodeState 的该字符串。 */
const IMAGE_LAYOUT_OPTIONS = [
  { value: IMAGE_LAYOUT_CENTER, label: "居中" },
  { value: IMAGE_LAYOUT_FULL, label: "通栏" },
] as const;

/** 相册的两种版式。`value` 是 `writeGallery` 认的 `layout`。 */
const GALLERY_LAYOUT_OPTIONS = [
  { value: LAYOUT_ROW, label: "横排" },
  { value: LAYOUT_GRID, label: "网格" },
] as const;

function DecoratorLayoutPanel({
  target,
  onPick,
}: {
  target: DecoratorTarget;
  onPick: (value: string) => void;
}) {
  const image = target.kind === "image";

  const options = image ? IMAGE_LAYOUT_OPTIONS : GALLERY_LAYOUT_OPTIONS;

 /*
     相册的默认值是「横排」（判据是「是不是明确要网格」），所以此处也按同一个
    方向归一：只要不是 `grid`，勾选就落在横排上。两处各写一份判据的话，值为
    空/缺失的老文档会在弹层里显示「一个都没选中」。
 */
  const active = image
    ? imageLayoutOfSerialized(target.json)
    : target.json.layout === LAYOUT_GRID
      ? LAYOUT_GRID
      : LAYOUT_ROW;

  return (
    <div>
      <p className="px-2 pt-1 pb-1.5 text-[11px] text-muted-foreground">
        {image ? "图片布局" : "相册布局"}
      </p>
      {options.map((option) => (
        <Option
          key={option.value}
          label={option.label}
          active={active === option.value}
          onPick={() => onPick(option.value)}
        />
      ))}
    </div>
  );
}

/* */
/* 主组件 */
/* */

/**
 * 装饰块工具条的位置与尺寸。
 *
 * 宽度是算出来的常量，不是量出来的：其只用来做视口夹紧，差几个像素不影响
 * 该条判据（真正的位置永远以 `rect.right` 为准）。写死一个完完整像素数只是为了不让
 * 「四颗按钮 + 间距 + 内边距 + 边框」此串算式在每次渲染里重执行一遍。
 */
const DECORATOR_TOOLBAR_WIDTH = 4 * 28 + 3 * 2 + 2 * 2 + 2;
const DECORATOR_TOOLBAR_HEIGHT = 28 + 2 * 2 + 2;
/** 工具条与块之间的水平间距。题目要的是 8px。 */
const DECORATOR_TOOLBAR_GAP = 8;
/** 信息/布局弹层的宽度上限。 */
const PANEL_WIDTH = 320;

export function NodeToolbar() {
  const [editor] = useLexicalComposerContext();
  const [target, setTarget] = React.useState<BlockTarget | null>(null);
 /** 表格/代码块该颗省略号的展开态。 */
  const [open, setOpen] = React.useState(false);
 /** 装饰块的信息/布局弹层。 */
  const [panel, setPanel] = React.useState<DecoratorPanel>(null);
 /** 选图/换图用的选择器桥。只有装饰块该排按钮会用到。 */
  const picker = usePickerBridge();
  const modal = useModal();
  const editDownload = useEditDownloadCard(picker.pick);

 /** 工具条本身（弹层的定位基准，也是「点外面」的判据）。 */
  const containerRef = React.useRef<HTMLDivElement | null>(null);

/**
 * 上一次算出来的目标标识。
 *
 * 用来判「目标换了一块」—— 换块时要把展开的菜单/弹层收起来，否则会拿上一块的
 * 状态去画该块（表格菜单还开着、信息弹层还显示着上一张图的地址）。
 */
  const lastTargetId = React.useRef<string | null>(null);

  /*
    ⚠️ 位置在**每次渲染时**重新算，而不是存进 state。

    `getBoundingClientRect()` 给的是视口坐标，页面上任何一次滚动、任何一段内容
    的高度变化都会让它过期。存起来的话，浮窗会在块已经移开之后还停在原地 ——
    而「它为什么在那儿」很难一眼看出来。
  */
  const [, recompute] = React.useReducer((n: number) => n + 1, 0);

  const mounted = React.useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  React.useEffect(() => {
    return editor.registerUpdateListener(() => {
      const found = findBlockTarget(editor);
      const id = found === null ? null : `${found.kind}:${found.key}`;

      if (id !== lastTargetId.current) {
        lastTargetId.current = id;
        setOpen(false);
        setPanel(null);
      }

      setTarget(found);
      // 光标离开那个块时，展开的面板一起收起来。
      if (!found) setOpen(false);
    });
  }, [editor]);

  /* 滚动或改变窗口大小时重算位置。捕获阶段监听，内层滚动容器也管得着。 */
  React.useEffect(() => {
    if (!target) return;

    window.addEventListener("scroll", recompute, true);
    window.addEventListener("resize", recompute);

    return () => {
      window.removeEventListener("scroll", recompute, true);
      window.removeEventListener("resize", recompute);
    };
  }, [target]);

  const setVariant = React.useCallback(
    (variant: TableVariant, key?: string) => {
      editor.update(() => {
        const selection = $getSelection();

        const node = key !== undefined ? $getNodeByKey(key)
          : $isRangeSelection(selection) ? $findMatchingParent(selection.anchor.getNode(), $isTableNode)
            : null;

        if (node instanceof ContentTableNode) node.setVariant(variant);
      });

      setOpen(false);
    },
    [editor],
  );

  const setLanguage = React.useCallback(
    (language: string, key?: string) => {
      editor.update(() => {
        const selection = $getSelection();

        const node = key !== undefined ? $getNodeByKey(key)
          : $isRangeSelection(selection) ? $findMatchingParent(selection.anchor.getNode(), $isCodeNode)
            : null;

        if ($isCodeNode(node)) node.setLanguage(language);
      });

      setOpen(false);
    },
    [editor],
  );

 /* 装饰块的动作 */

/**
 * 应用一种版式。图片走 NodeState（`setImageLayout`），相册走其自身的 `layout`
 * 字段（`writeGallery`）—— 两条存储路径不同，但都是「写回该块」。
 */
  const applyLayout = React.useCallback(
    (key: string, kind: DecoratorTarget["kind"], value: string) => {
      if (kind === "image") {
        setImageLayout(
          editor,
          key,
          value === IMAGE_LAYOUT_FULL ? IMAGE_LAYOUT_FULL : IMAGE_LAYOUT_CENTER,
        );
        return;
      }

      writeGallery(editor, key, {
        layout: value === LAYOUT_GRID ? LAYOUT_GRID : LAYOUT_ROW,
      });
    },
    [editor],
  );

/**
 * 换一张图。
 *
 * 用 `pickImage()` 而不是 `pick("icon")`：后者只回一个地址，而一张图在节点里
 * 还存着替代文字、宽高与占位图散列（见 `image.tsx` 文件头）。只换地址的话，换完
 * 宽度会塌、加载前无占位块 —— 而该是此图原本就有的东西。
 */
  const replaceImage = React.useCallback(
    async (key: string) => {
      setPanel(null);

      const media = await picker.pickImage();

 // 取消 = 该趟不算数，不是「清空此图」。
      if (media === null || !editor.isEditable()) return;

      writeNodeFields(editor, key, "image", {
        src: media.url,
 /*
          替代文字为空时退回文件名 —— 与工具栏插入一张图该条同源
          （`editor-toolbar.tsx` 里 `createImageNode(media.url, media.filename)`）。
          一张正文配图未 alt，读屏软件会念成「图片」，该正是此句话要避免的。
 */
        altText: media.alt === "" ? media.filename : media.alt,
        width: media.width ?? undefined,
        height: media.height ?? undefined,
        thumbhash: media.thumbhash ?? undefined,
      });
    },
    [editor, picker],
  );

/**
 * 重新挑一组图。
 *
 * 与相册省略号菜单里该条同一条路：把当前该块里的图按顺序传过去做预勾选，
 * 挑完用 `writeGallery` 整份写回（顺序就是选择器交回来的顺序）。版式不动。
 */
  const replaceGallery = React.useCallback(
    async (target: DecoratorTarget) => {
      setPanel(null);

      const current = usableImages(target.json.images);

      const picked = await picker.pickMany(
        "images",
        current.map((image) => ({ id: image.id ?? "", url: image.url })),
      );

      if (picked === null || !editor.isEditable()) return;

      writeGallery(editor, target.key, {
        images: toGalleryImages(picked),
      });
    },
    [editor, picker],
  );

/**
 * 从正文里移除该块。
 *
 * 相册删的是完完整相册块（不是其中一张）—— 工具条服务的是「该块」，而一张图
 * 的删除入口在相册块自身的省略号菜单里（该里按张改）。任务也是此么要求的。
 */
  const removeTarget = React.useCallback(
    (key: string) => {
      setOpen(false);
      setPanel(null);

      editor.update(
        () => {
          const node = $getNodeByKey(key);

          if (node === null) return;

          const selection = $getSelection();
          const previous = node.getPreviousSibling();
          const next = node.getNextSibling();

          node.remove();

 /*
             节点选区里必须把该 key 摘掉。

            选区对象是独立的：节点删了，选区里可能还留着其的 key（Lexical 的
            提交逻辑只对空选区做清理）。留着的话下一次更新会拿着一个不存在的 key
            去读节点 —— 该是「删完之后别处莫名其妙报错」的来源。
 */
          if ($isNodeSelection(selection)) selection.delete(key);

 /*
            删掉的是整块时，光标得有个落点。优先前一块的末尾，其次后一块的开头
            （该正是删除之前光标所在的位置）；都对不上（比如整篇只有该块）就
            落到根末尾。
 */
          const after = $getSelection();

          const empty =
            after === null ||
            ($isNodeSelection(after) && after.getNodes().length === 0);

          if (!empty) return;

          if ($isElementNode(previous)) previous.selectEnd();
          else if ($isElementNode(next)) next.selectStart();
          else $getRoot().selectEnd();
        },
        { discrete: true },
      );
    },
    [editor],
  );

  /*
    浮窗展开时，把那一块也标出来 —— 与「整块被选中」用的是同一个视觉。

    作者点开这个浮窗，就是在说「我要动这一块」。不标的话，浮窗悬在旁边而块本身
    没有任何变化，看不出它在管谁 —— 页面上同时有几张表格时尤其明显。

     装饰块（图/相册）是「工具条在 = 该块被选中」，所以此类节点只要出现工具条就
    标。此类节点的高亮不能指望 `BlockHighlightPlugin` 的 `data-block-active`：该位
    挂载于该 inline 宿主 span 上（见 `DecoratorTarget.element` 的注释），而此处
    挂载于真正画出来的元素上，轮廓才画得出来。

    用**另一个属性**（`data-toolbar-open`）而不是复用 `data-block-active`：
    后者由 `BlockHighlightPlugin` 每次选区变化时全量重写，两边共用一个属性的话，
    浮窗刚加上去就会在下一个 tick 被清掉。
  */
  const expanded =
    open ||
    panel !== null ||
    target?.kind === "image" ||
    target?.kind === "gallery";

  React.useEffect(() => {
    if (!target || !expanded) return;

    const element = target.element;

    element.setAttribute("data-toolbar-open", "true");

    return () => element.removeAttribute("data-toolbar-open");
  }, [target, expanded]);

 /*
    信息/布局弹层：点击外部或 Esc 关闭。

     判据是「点在不在工具条容器里」，而不是「点在不在该颗按钮上」—— 弹层本身
    也是容器的一部分，点选项时不该关闭其。
 */
  React.useEffect(() => {
    if (panel === null) return;

    const onDown = (event: MouseEvent) => {
      const node = event.target;

      if (!(node instanceof Node)) return;
      if (containerRef.current?.contains(node)) return;

      setPanel(null);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPanel(null);
    };

    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [panel]);

  const menuItems = React.useMemo(() => {
    const readDecorator = (key: string) => editor.getEditorState().read(() => {
      const node = $getNodeByKey(key);
      return node ? decoratorTargetOf(editor, node) : null;
    });

    return nodeMenuItems({
      imageLayouts: IMAGE_LAYOUT_OPTIONS,
      galleryLayouts: GALLERY_LAYOUT_OPTIONS,
      codeLanguages: CODE_LANGUAGES.map(([value, label]) => ({ value, label })),
      tableVariants: TABLE_VARIANTS.map((value) => ({ value, label: value === "modern" ? "现代" : "学术" })),
      image: (key) => {
        const target = readDecorator(key);
        if (target?.kind !== "image") return null;
        return {
          key,
          alt: typeof target.json.altText === "string" ? target.json.altText : "",
          src: typeof target.json.src === "string" ? target.json.src : "",
        };
      },
      layout: applyLayout,
      currentLayout: (key, kind) => {
        const target = readDecorator(key);
        if (target?.kind !== kind) return null;
        return kind === "image" ? imageLayoutOfSerialized(target.json)
          : target.json.layout === LAYOUT_GRID ? LAYOUT_GRID : LAYOUT_ROW;
      },
      alt: async ({ key, alt }) => {
        const result = await modal.open({
          title: "编辑替代文本", variant: "form", size: "md", primaryLabel: "保存",
          fields: [{ type: "text", name: "alt", label: "替代文本", defaultValue: alt }],
        });
        if (result.action === "primary" && editor.isEditable()) {
          writeNodeFields(editor, key, "image", { altText: result.values?.alt ?? "" });
        }
      },
      replaceImage,
      replaceGallery: (key) => {
        const target = readDecorator(key);
        if (target?.kind === "gallery") return replaceGallery(target);
        return Promise.resolve();
      },
      editDownload,
      language: (key, value) => setLanguage(value, key),
      tableVariant: (key, value) => {
        if (value === "modern" || value === "academic") setVariant(value, key);
      },
      remove: removeTarget,
    });
  }, [applyLayout, editDownload, editor, modal, removeTarget, replaceGallery, replaceImage, setLanguage, setVariant]);
  useEditorMenuItems(menuItems);

  if (!mounted || !target) return <>{picker.element}</>;

 /*
    SSR 守卫。createPortal 的第二个参数在渲染期求值，而服务端未 document。
    缺了该判断，编辑器整页在服务端渲染时抛 ReferenceError，浏览器拿到 500，
    而现场看到的是工具栏点了没反应，与根因隔得很远。
 */
  if (typeof document === "undefined") return null;

  const rect = target.element.getBoundingClientRect();

 /* 装饰块 */

  if (target.kind === "image" || target.kind === "gallery") {
 /*
      ── 位置：块的右侧 8px，然后夹进视口 
      要求是「在块右侧 8px」。块的右边本来就可能贴着视口右边（窄窗口、宽图），
      直接加 8px 会让其半个身子探出屏幕 —— 而 `fixed` 的东西不参与页面滚动，
      探出去的部分未任何滚动条能到达。

      所以先按意图算，再夹到 [8, 视口宽 - 工具条宽 - 8] 里。夹完其会盖住块的
      右沿一点 —— 该比「看不见」好：宁可重叠，也不能让按钮消失。
 */
    const maxLeft = Math.max(
      DECORATOR_TOOLBAR_GAP,
      window.innerWidth - DECORATOR_TOOLBAR_WIDTH - DECORATOR_TOOLBAR_GAP,
    );
    const left = Math.min(
      Math.max(rect.right + DECORATOR_TOOLBAR_GAP, DECORATOR_TOOLBAR_GAP),
      maxLeft,
    );

    const maxTop = Math.max(
      DECORATOR_TOOLBAR_GAP,
      window.innerHeight - DECORATOR_TOOLBAR_HEIGHT - DECORATOR_TOOLBAR_GAP,
    );
    const top = Math.min(
      Math.max(rect.top + 4, DECORATOR_TOOLBAR_GAP),
      maxTop,
    );

 /*
      弹层往哪边开。

      · 横向：优先从工具条左沿往右开；右侧放不下时改成右对齐（往左开），
        如此其落在块该侧、而不是探出视口。
      · 纵向：块下方放不下时往上开 —— 与菜单该条同一个理由。

       弹层用绝对定位挂载于工具条里（不是再一层 portal）：如此「点击外部」
      的判据可以只查一个容器，且弹层会跟着工具条一起被卸载。
 */
    const panelWidth = Math.min(
      PANEL_WIDTH,
      window.innerWidth - DECORATOR_TOOLBAR_GAP * 2,
    );
    const panelLeftViewport = Math.min(
      Math.max(left, DECORATOR_TOOLBAR_GAP),
      window.innerWidth - panelWidth - DECORATOR_TOOLBAR_GAP,
    );
    const panelOffsetLeft = panelLeftViewport - left;

    const spaceBelow = window.innerHeight - top - DECORATOR_TOOLBAR_HEIGHT - 8;
    const openUp = spaceBelow < 240;

    const panelMaxHeight = Math.max(
      120,
      openUp
        ? top - DECORATOR_TOOLBAR_GAP - 4
        : spaceBelow - DECORATOR_TOOLBAR_GAP,
    );

    return <>{picker.element}{createPortal(
      <div
        ref={containerRef}
        role="toolbar"
        aria-label={target.kind === "image" ? "图片操作" : "相册操作"}
 /* 按钮固定在块的右上角外沿 —— 位置稳定。 */
        style={{ left, top }}
        className="fixed z-50 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 shadow-sm"
      >
        <ToolButton
          label="图片信息"
          icon={InfoIcon}
          active={panel === "info"}
          onPick={() => setPanel((previous) => (previous === "info" ? null : "info"))}
        />
        <ToolButton
          label="替换图片"
          icon={ImageUpIcon}
          onPick={() => {
            void (target.kind === "image"
              ? replaceImage(target.key)
              : replaceGallery(target));
          }}
        />
        <ToolButton
          label="图片布局"
          icon={LayoutPanelLeftIcon}
          active={panel === "layout"}
          onPick={() =>
            setPanel((previous) => (previous === "layout" ? null : "layout"))
          }
        />
        <ToolButton
          label="删除图片"
          icon={Trash2Icon}
          danger
          onPick={() => removeTarget(target.key)}
        />

        {panel === null ? null : (
          <div
            style={{
              left: panelOffsetLeft,
              width: panelWidth,
              maxHeight: panelMaxHeight,
              ...(openUp
                ? { bottom: "calc(100% + 4px)" }
                : { top: "calc(100% + 4px)" }),
            }}
            className="absolute overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md"
          >
            {panel === "info" ? (
              <DecoratorInfoPanel target={target} />
            ) : (
              <DecoratorLayoutPanel
                target={target}
                onPick={(value) => applyLayout(target.key, target.kind, value)}
              />
            )}
          </div>
        )}


      </div>,
      document.body,
    )}</>;
  }

 /* 表格 / 代码块 */

  const isTable = target.kind === "table";
 /*
     先把此三项取出来，不在 JSX 的 `.map()` 回调里直接读 `target.xxx`。

    该两个 `.map()` 回调是在渲染期创建的闭包，而 `target` 是从 `useState`
    解构出来的联合类型。在闭包里做判别式收窄，TypeScript 在跨过一层函数边界时
    不保证还认得出「刚才已经排除了装饰块」。取出值之后，闭包里只碰字符串。

    （此不是纯风格问题：直接在回调里写 `target.language` 会报
    「`language` 不存在于 `DecoratorTarget`」，尽管运行时该支根本走不到。）
 */
  const activeVariant =
    target.kind === "table" ? target.variant : ("modern" as TableVariant);
  const codeLanguage = target.kind === "code" ? target.language : "";
  const buttonLabel = isTable
    ? "表格样式"
    : codeLanguage === ""
      ? "代码语言"
      : `代码语言：${getCodeLanguageFriendlyName(codeLanguage)}`;

  /*
    ── 菜单往哪边开 ────────────────────────────────────────────────────
    ⚠️ 判据里**要把菜单自己的宽度算进去**。

    先前只算了按钮那 28px 与一点余量（44），于是「右边够放按钮」就判定为够 ——
    而真正要放下的是菜单，表格那档 160px、语言那档 208px。结果在窄窗口里菜单
    直接从浏览器右边探出去，作者看不见它。

    ⚠️ 移动的是**菜单**，不是按钮。

    按钮贴在块的右上角是一个稳定的位置感 —— 作者知道该往哪看。把它翻到左边
    会一边一个位置，每张表的位置都不一样。所以按钮不动，只让菜单换个方向开。
  */
  const GAP = 6;
  const MENU_WIDTH = isTable ? 160 : 208;

  const menuOnLeft =
    rect.right +
      8 +
      ELLIPSIS_BUTTON_WIDTH +
      GAP +
      MENU_WIDTH >
    window.innerWidth;

  return <>{picker.element}{createPortal(
    <div
      /* 按钮固定在块的右上角外沿 —— 位置稳定，菜单再按需换方向。 */
      style={{ left: rect.right + 8, top: rect.top + 4 }}
      className="fixed z-50"
    >
      <button
        type="button"
        title={buttonLabel}
        aria-label={buttonLabel}
        aria-expanded={open}
        // 阻止默认行为 + 就地切换。理由见文件头那一段。
        onMouseDown={(event) => {
          event.preventDefault();
          setOpen((value) => !value);
        }}
        className={cn(
          "flex size-7 items-center justify-center rounded-md border border-border",
          "bg-popover text-muted-foreground shadow-sm transition-colors",
          "hover:text-foreground",
          open && "text-foreground",
        )}
      >
        <EllipsisIcon className="size-3.5" />
      </button>

      {open ? (
        /*
          展开方向跟着按钮走：按钮被挤到块左边时，菜单要往左开 ——
          往右开就正好盖在块上，而那正是作者此刻在看的东西。
        */
        <div
          /*
            纵向也要夹住。

            上面一段只算了左右。菜单是 `absolute top-0`，与按钮齐平，而按钮贴在块
            的右上角；块靠近视口底部时，菜单下半截会探到屏幕外，`fixed` 的东西不
            参与页面滚动，多出来的部分没有滚动条能到达。

            上限取「按钮位置到视口底部还剩多少」，再减一点余量。语言一档本就是几十
            项、本就滚动，此处只是把滚动区的高度按可用空间收一收。
          */
          style={{ maxHeight: Math.min(288, Math.max(120, window.innerHeight - rect.top - 12)) }}
          className={cn(
            "absolute top-0 max-h-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md",
            // 语言是几十项，表格只有两个选项。
            isTable ? "w-40" : "w-52",
            menuOnLeft ? "right-full mr-1.5" : "left-full ml-1.5",
          )}
        >
          {isTable
            ? TABLE_VARIANTS.map((variant) => (
                <Option
                  key={variant}
                  label={variant === "modern" ? "现代（多线表）" : "学术三线表"}
                  active={activeVariant === variant}
                  onPick={() => setVariant(variant)}
                />
              ))
            : CODE_LANGUAGES.map(([value, label]) => (
                <Option
                  key={value}
                  label={label}
                  /*
                    比友好名而不是比原始值：Prism 的语言名有别名，
                    `js` 与 `javascript` 是同一个东西，直接比会让已有的选择
                    看起来没被选中。
                  */
                  active={
                    getCodeLanguageFriendlyName(codeLanguage) ===
                    getCodeLanguageFriendlyName(value)
                  }
                  onPick={() => setLanguage(value)}
                />
              ))}
        </div>
      ) : null}
    </div>,
    document.body,
  )}</>;
}
