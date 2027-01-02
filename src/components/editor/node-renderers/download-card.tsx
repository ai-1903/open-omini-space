"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getNodeByKey } from "lexical";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  LockIcon,
  PencilIcon,
} from "lucide-react";
import * as React from "react";

import type { InsertField } from "@/components/editor/insert-form";
import { FILE_GLYPHS } from "@/components/media/file-tile";
import {
  usePickerBridge,
  type PickerBridge,
} from "@/components/media/use-picker";
import { useModal, type ModalField } from "@/components/feedback/modal";
import { Button } from "@/components/ui/button";
import type { DownloadCardData } from "@/lib/lexical/node-shapes";
import {
  fileAppearance,
  fileColorClass,
} from "@/lib/file-appearance";
import { $isDownloadCardNode } from "@/lib/lexical/nodes/download-card";
import { extensionOf } from "@/lib/media-extensions";
import { cn } from "@/lib/utils";

/**
 * 下载卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  同一个组件同时是编辑器和前台的渲染件
 * ══════════════════════════════════════════════════════════════════════════
 * 前台 `ContentBody` 与编辑器共用同一份 `CONTENT_NODES` 与同一个
 * `ensureNodeRenderers()`，所以这里写一次两边都有。**两边靠 `editor.isEditable()`
 * 分岔**：
 *
 *   编辑器    卡片右上角是「编辑」，点开弹表单改这一块
 *   前台      卡片上是「获取」，点开弹下载信息（提取码、密码、前往下载）
 *
 * 两者不共用同一个弹窗 —— 它们要的东西完全不同：一个要改数据，一个要拿数据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  弹窗走项目那套 `useModal`
 * ══════════════════════════════════════════════════════════════════════════
 * `ModalProvider` 挂在根布局上，所以这一层够得着，不存在「某些页面没有」的处境。
 * 编辑那一侧用 `variant: "form"` 直接拿到带字段的表单。
 *
 * ⚠️ 改完要写回**节点**，而写入是按 nodeKey 定位的、不依赖编辑器选区 ——
 * 这正是「写入」与「插入」的根本差别：插入必须先把焦点要回编辑器，写入不用。
 * nodeKey 由 `node-renderers/index.tsx` 那张表在 `decorate` 里额外传进来。
 */

/**
 * 表单字段与节点字段一一对应，顺序就是弹窗里的顺序。
 *
 * ⚠️ 它**导出**出去了，因为创建与编辑要用同一份。
 *
 * 创建那条路在工具栏里（插一张新卡），编辑这条在下面（改已有的那张）。两份字段表
 * 的话，加一个字段时只改一边就会得到「新建时问得到、编辑时改不了」—— 而那个
 * 字段看上去像是没保存住。
 */
export const DOWNLOAD_CARD_FIELDS: readonly InsertField[] = [
  {
    name: "title",
    label: "资源名",
    placeholder: "课程设计源码",
    required: true,
  },
  { name: "url", label: "下载地址", placeholder: "https://", required: true },
  {
    name: "description",
    label: "说明",
    placeholder: "这一份包含什么、怎么用",
    multiline: true,
  },
  { name: "netdisk", label: "网盘", placeholder: "baidu / aliyun / 直链" },
  { name: "key", label: "提取码" },
  { name: "passcode", label: "解压密码" },
  { name: "size", label: "文件大小", placeholder: "1.2 GB" },
  { name: "author", label: "来源" },
  /*
    ⚠️ 图标放在**最后**，而不是挨着上面的资源名。

    它是这一张卡上唯一一个纯装饰的字段，而前面那八个都是内容。插在中间会把
    「填内容」这件事打断；放在末尾，作者想改就改、不想改直接跳过。

    📌 留空时按下载地址的扩展名推一个（`.zip` 出压缩包图标、`.pdf` 出文档图标），
    所以它**不是必填** —— 大多数卡片根本不需要填它。
  */
  { name: "icon", label: "图标", placeholder: "留空按下载地址自动判断" },
];

/**
 * 字段表 + 两个挑选动作。
 *
 * ⚠️ 「哪一格配哪个选择器」只有这一处说了算。
 *
 * 不加在 `DOWNLOAD_CARD_FIELDS` 上是因为那是一张**静态表**，而 `run` 要拿到
 * 当前这一份的挑选桥 —— 插在表上就只能是个占位，真正的动作还得在调用点补一次。
 * 于是「哪一格有按钮」会分裂成两处，而漏掉一处的症状是那一格没有按钮。
 *
 * 📌 插入表单与编辑弹窗都用它。
 */
export function downloadCardFields(
  pick: PickerBridge["pick"],
): readonly InsertField[] {
  return DOWNLOAD_CARD_FIELDS.map((field) => {
    // 下载地址：从文件库里挑一个附件，把它的地址填进来。
    if (field.name === "url") {
      return { ...field, action: { label: "选择", run: () => pick("file") } };
    }

    // 图标：从相册里挑一张图，盖住按扩展名推出来的那个。
    if (field.name === "icon") {
      return {
        ...field,
        action: { label: "选择图片", run: () => pick("icon") },
      };
    }

    return field;
  });
}

/**
 * 按什么来判断这个资源是什么类型。
 *
 * ⚠️ **先看下载地址，再看资源名**，这个顺序是有理由的。
 *
 * 下载地址多半带着扩展名（`…/源码.zip`），那是一手信息。而网盘分享链接没有
 * （`pan.baidu.com/s/xxxx`），那时资源名常常是「课程设计源码.zip」这种 ——
 * 作者写的名字里带扩展名是很常见的。
 *
 * 两个都没有就得到兜底的那个通用图标，那也是一件说得清的事。
 */
function iconSourceOf(card: DownloadCardData): string {
  return extensionOf(card.url) === "" ? card.title : card.url;
}

/** 把表单返回的那一格一格的值收成一张卡。 */
export function toDownloadCard(
  values: Record<string, string>,
  existingCardId?: string,
): DownloadCardData {
  const cardId = existingCardId?.trim();
  return {
    ...(cardId ? { cardId } : {}),
    title: values.title ?? "",
    url: values.url ?? "",
    description: values.description ?? "",
    netdisk: values.netdisk ?? "",
    key: values.key ?? "",
    passcode: values.passcode ?? "",
    size: values.size ?? "",
    author: values.author ?? "",
    icon: values.icon ?? "",
  };
}

/** 卡片上显示的那几项「元信息」。空的不显示。 */
function metaOf(card: DownloadCardData): string[] {
  return [card.netdisk, card.size, card.author].filter(
    (part): part is string => typeof part === "string" && part.trim() !== "",
  );
}

/* -------------------------------------------------------------------------- */
/* 编辑（只在编辑器里）                                                        */
/* -------------------------------------------------------------------------- */

export function useEditDownloadCard(pick: PickerBridge["pick"]) {
  const [editor] = useLexicalComposerContext();
  const modal = useModal();

  return React.useCallback(async (nodeKey: string) => {
    const current = editor.getEditorState().read(() => {
      const node = $getNodeByKey(nodeKey);

      return $isDownloadCardNode(node) ? node.getCard() : null;
    });

    if (current === null) return;

    const result = await modal.open({
      title: "编辑下载卡片",
      variant: "form",
      size: "md",
      primaryLabel: "保存",
      fields: downloadCardFields(pick).map((field): ModalField => {
        return {
          type: field.multiline === true ? "textarea" : "text",
          name: field.name,
          label: field.label,
          description: field.description,
          placeholder: field.placeholder,
          defaultValue:
            String(current[field.name as keyof DownloadCardData] ?? "") ||
            (field.initial ?? ""),
          required: field.required,
          action: field.action,
          visibleWhen: field.visibleWhen,
        };
      }),
    });

    if (result.action !== "primary" || !editor.isEditable()) return;

    const values = result.values ?? {};

    editor.update(() => {
      const node = $getNodeByKey(nodeKey);

      // 类型收窄交给这个判据 —— 它本身就是 `node is DownloadCardNode`。
      if (!$isDownloadCardNode(node)) return;

      /*
        ⚠️ 整份替换，不是一个字段一个字段地对。

        表单给的是**完整**结果，没填的字段是空串。逐字段合并的话，作者把「提取码」
        清空之后旧值会留下来 —— 而他在界面上明明删掉了。
      */
      node.setCard({ ...node.getCard(), ...toDownloadCard(values, current.cardId) });
    });
  }, [editor, modal, pick]);
}

/* -------------------------------------------------------------------------- */
/* 获取（只在前台）                                                            */
/* -------------------------------------------------------------------------- */

/** 一格「值 + 复制」。值是密码类的东西，所以用只读输入框而不是纯文字。 */
function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = React.useState(false);

  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">
        {label}
      </span>
      <input
        readOnly
        value={value}
        className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          /*
            ⚠️ 写剪贴板要走异步 API，且它可能失败（非安全上下文、用户没授权）。
            失败时不能假装成功 —— 那样作者会去别处粘出一个旧值。
          */
          void navigator.clipboard
            .writeText(value)
            .then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => setCopied(false));
        }}
        aria-label={`复制${label}`}
      >
        {copied ? (
          <CheckIcon className="size-3.5" aria-hidden />
        ) : (
          <CopyIcon className="size-3.5" aria-hidden />
        )}
      </Button>
    </div>
  );
}

function useShowDownload(card: DownloadCardData) {
  const modal = useModal();

  return React.useCallback(() => {
    void modal.open({
      title: card.title === "" ? "文件下载" : card.title,
      description: card.description,
      size: "sm",
      variant: "info",
      primaryLabel: "前往下载",
      cancelLabel: "关闭",
      content: (
        <div className="space-y-2">
          {card.size !== undefined && card.size !== "" ? (
            <p className="text-xs text-muted-foreground">大小 {card.size}</p>
          ) : null}

          {card.passcode !== undefined && card.passcode !== "" ? (
            <CopyRow label="密码" value={card.passcode} />
          ) : null}

          {card.key !== undefined && card.key !== "" ? (
            <CopyRow label="提取码" value={card.key} />
          ) : null}
        </div>
      ),
      /*
        ⚠️ 主要动作是「打开一个新窗口」，不是一个服务端动作。

        弹窗只负责告诉作者按钮被按了，真正的跳转由这里做 —— 交给弹窗去做的话，
        `useModal` 就得知道「有些主要动作会离开本站」，那是它的职责之外。
      */
      onPrimary: () => {
        if (card.url !== "") window.open(card.url, "_blank", "noopener");
      },
    });
  }, [card, modal]);
}

/**
 * 卡片左边那个方块：它的图标。
 *
 * ── 三档，从上往下 ──────────────────────────────────────────────────────
 *   1. 作者挑了图标        用它
 *   2. 按扩展名推得出来    用那一类的图标与颜色（`.zip` 棕色压缩包、`.pdf` 红色文档）
 *   3. 推不出来            通用文件图标
 *
 * ⚠️ 第 2 档是**默认行为**，不是缺省兜底。作者填一个 `…/源码.zip` 的地址，他期待的
 * 就是看到一个压缩包图标 —— 而这一档让他在**什么都不用填**的情况下拿到它。
 * 第 3 档才是「真的看不出来」。
 *
 * 📌 颜色与图标类别的映射只有一份（`lib/file-appearance.ts`），媒体库与选择器用的
 * 也是它 —— 同一份文件在三处长得一样。
 */
function CardIcon({
  icon,
  card,
}: {
  /** 可选：`DownloadCardData` 上这一项是可选的。 */
  icon: string | undefined;
  card: DownloadCardData;
}) {
  if (icon !== undefined && icon !== "") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生，尺寸不定，不走 next/image
      <img
        src={icon}
        alt=""
        loading="lazy"
        className="size-8 shrink-0 rounded-md object-cover"
      />
    );
  }

  const { color, glyph } = fileAppearance(iconSourceOf(card));
  const Icon = FILE_GLYPHS[glyph];

  return (
    <Icon className={cn("size-8 shrink-0", fileColorClass(color))} aria-hidden />
  );
}

/* -------------------------------------------------------------------------- */

export function DownloadCardView(
  props: DownloadCardData & { nodeKey?: string; fileKey?: string },
) {
  const [editor] = useLexicalComposerContext();
  const modal = useModal();
  const editable = editor.isEditable();

  const card: DownloadCardData = {
    cardId: props.cardId,
    title: props.title ?? "",
    url: props.url ?? "",
    description: props.description ?? "",
    netdisk: props.netdisk ?? "",
    key: props.key ?? "",
    passcode: props.passcode ?? "",
    size: props.size ?? "",
    author: props.author ?? "",
    icon: props.icon ?? "",
    paid: props.paid === true,
    unlockWithArticle: props.unlockWithArticle !== false,
    price: props.price ?? "",
    currency: props.currency ?? "",
    locked: props.locked === true,
    offerId: props.offerId ?? "",
  };

  const picker = usePickerBridge();
  const edit = useEditDownloadCard(picker.pick);
  const show = useShowDownload(card);

  const handleFrontAction = React.useCallback(() => {
    if (card.locked) {
      void modal.open({
        title: "资源暂不可用",
        description: "当前无法下载此资源。",
        size: "sm",
        variant: "info",
        primaryLabel: "知道了",
      });
      return;
    }
    show();
  }, [card.locked, modal, show]);

  const meta = metaOf(card);

  return (
    <>
      <div
        className={cn(
          "my-5 flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3",
          // 前台的卡片可以点整块，所以给一个手型；编辑器里点整块会误触发编辑。
          !editable && "cursor-pointer transition-colors hover:border-primary/40",
        )}
        onClick={editable ? undefined : handleFrontAction}
        role={editable ? undefined : "button"}
        tabIndex={editable ? undefined : 0}
        onKeyDown={
          editable
            ? undefined
            : (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  handleFrontAction();
                }
              }
        }
      >
      <CardIcon icon={card.icon} card={card} />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium">
            {card.title === "" ? "未命名资源" : card.title}
          </p>
        </div>

        {card.description !== "" ? (
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
            {card.description}
          </p>
        ) : null}

        {meta.length > 0 ? (
          <p className="mt-1 text-[11px] text-muted-foreground/70">
            {meta.join(" · ")}
          </p>
        ) : null}
      </div>

      {editable ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          /*
            ⚠️ `onMouseDown` 里阻止默认行为，动作也写在那里。

            与编辑器里其余浮层同一条：按钮抢走焦点的话，光标就离开当前块了。
            拆成 onMouseDown + onClick 的话，中间任何一环没接上按钮就是死的，
            而现象恰好是「点了没反应」。
          */
          onMouseDown={(event) => {
            event.preventDefault();
            void edit(props.nodeKey ?? "");
          }}
        >
          <PencilIcon className="size-3.5" aria-hidden />
          编辑
        </Button>
      ) : card.locked ? (
        <Button
          type="button"
          size="sm"
          onClick={(event) => {
            event.stopPropagation();
            handleFrontAction();
          }}
        >
          <LockIcon className="size-3.5" aria-hidden />
          已锁定
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          onClick={(event) => {
            event.stopPropagation();
            show();
          }}
        >
          <DownloadIcon className="size-3.5" aria-hidden />
          获取
        </Button>
      )}
      </div>

      {/*
        ⚠️ 选择器挂在这里，但它**自己 portal 到 body** —— 所以放在哪一层都不影响
        它出现的位置，摆在这儿只是因为它属于这张卡。

        前台永远不渲染它：那一边 `picker.pick` 一次都不会被调用，`element` 始终是
        `null`，于是那个动态 import 也不会发生（见 `use-picker.tsx` 顶上那段）。
      */}
      {picker.element}
    </>
  );
}
