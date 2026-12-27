"use client";

import * as React from "react";

import { FloatingCard } from "@/components/editor/floating-card";
import { useModal, type ModalField } from "@/components/feedback/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { PopoverDocumentRect } from "@/hooks/use-popover-position";

/**
 * 工具栏里的插入表单。
 *
 * 多字段表单（下载卡片等）走项目 Modal：项目里 ModalProvider 位于根布局，
 * 不存在缺少 provider 的页面。
 *
 * 链接是例外。地址与显示文字可以边看正文边填；Modal 会遮住正文、把焦点锁进弹层，
 * 提交之前看不到落点。链接表单因此改为非模态浮窗，贴着选区光标出现，正文保持可编辑。
 * 浮窗的打开、关闭与焦点归还见下方 `LinkFormPopover`。
 *
 * 无论哪条路，浏览器原生输入框一律不用。
 *
 * `window.prompt` 能用，但一次只问一个字段：「语气 + 内容」一类的字段要问好几次，
 * 中途取消会留下只插入一半的内容。该接口还阻塞页面、样式不受控、也不能粘贴公式。
 */

/**
 * 一个待填的字段。
 *
 * ⚠️ 它是本文件的**对外形状**，与 `ModalField` 刻意分开：那个类型是项目弹窗的
 * 通用形状（还含 secret、color、select 这些编辑器的插入表单用不到的东西），
 * 直接把它当接口会让每个调用点都看见一堆无关的分支。
 */
export type InsertField = {
  name: string;
  label: string;
  placeholder?: string;
  description?: string;
  /** 单行还是多行。内容类的字段（提示文本、公式）用多行。 */
  multiline?: boolean;
  /** 开关字段（渲染为 Switch，提交 "true" / "false"）。 */
  toggle?: boolean;
  /** 预填值。 */
  initial?: string;
  /** 必填。空着提交会被弹窗挡下 —— 比插一个空块进去再让作者发现要好。 */
  required?: boolean;
  /** 条件显隐：依据当前表单值动态展示/隐藏，高度变化由弹窗被动动画驱动。 */
  visibleWhen?: (values: Record<string, string>) => boolean;
  /**
   * 这一格由一个**挑选**动作填：输入框右边多一个按钮。
   *
   * ⚠️ 形状与 `ModalField["action"]` 逐字相同，而它是**故意**重复一遍的。
   *
   * 上面那段说了两个类型为什么分开：插入表单只用到弹窗能力里的一小部分。把
   * `ModalField` 整个引进来当接口，等于让每个调用点都看见 secret、color、select
   * 那些它永远用不到的分支 —— 而这一项恰好是两边**都**用得上的那一个。
   *
   * 📌 于是这里多一份声明，换来的是「插入表单的形状不跟着弹窗漂移」。
   */
  action?: {
    /** 按钮上的字。 */
    label: string;
    /** 点了之后做什么。返回的字符串写进这一格；返回 `null` 表示不改。 */
    run: () => Promise<string | null>;
  };
};

/** 一次插入表单要问的东西。 */
export type InsertFormSpec = {
  title: string;
  fields: readonly InsertField[];
};

function toModalFields(fields: readonly InsertField[]): ModalField[] {
  return fields.map((field) => {
    if (field.toggle === true) {
      return {
        type: "switch" as const,
        name: field.name,
        label: field.label,
        description: field.description,
        defaultValue: field.initial ?? "false",
        visibleWhen: field.visibleWhen,
      };
    }
    return {
      type: field.multiline === true ? "textarea" : "text",
      name: field.name,
      label: field.label,
      description: field.description,
      placeholder: field.placeholder,
      defaultValue: field.initial,
      required: field.required,
      action: field.action,
      visibleWhen: field.visibleWhen,
    };
  });
}

/**
 * 打开一个插入表单，等作者填完。
 *
 * 作者提交了就返回各字段的值，取消（按 Esc、点背景、按取消）返回 `null`。
 *
 * ⚠️ 拿到 `null` 时**什么都不要做** —— 取消的语义是「这一趟不算数」，
 * 而不是「用空值插一个进去」。
 */
export function useInsertForm() {
  const modal = useModal();

  return React.useCallback(
    async ({
      title,
      fields,
    }: InsertFormSpec): Promise<Record<string, string> | null> => {
      const result = await modal.open({
        title,
        variant: "form",
        size: "md",
        primaryLabel: "插入",
        fields: toModalFields(fields),
      });

      if (result.action !== "primary") return null;

      return result.values ?? null;
    },
    [modal],
  );
}

export type LinkDismissReason = "escape" | "cancel" | "outside";

export type LinkFormValues = {
  url: string;
  text: string;
  card: boolean;
};

/** 地址只接受 http(s) 完整地址，或单斜杠开头的站内路径。 */
export function normalizeLinkHref(raw: string): string | null {
  const value = raw.trim();

  if (value === "" || /\s/.test(value)) return null;

  if (/^https?:\/\//i.test(value)) {
    try {
      return new URL(value).hostname === "" ? null : value;
    } catch {
      return null;
    }
  }

  if (value.startsWith("/") && !value.startsWith("//")) return value;

  return null;
}

/*
  宽高上限用 CSS 长度表达：窗口窄时按视口收缩，不把像素值钉死。宽度仍取
  20rem（320px）的数值，定位钩子首帧即可按该值把左右夹进编辑器正文区。
*/
const PANEL_WIDTH = 320;
const PANEL_MAX_WIDTH = "calc(100vw - 1rem)";
const PANEL_MAX_HEIGHT = "calc(100dvh - 1rem)";

/**
 * 链接表单浮窗。
 *
 * 非模态：无遮罩、无焦点陷阱；正文保持可编辑，点击正文不关闭。点击浮窗与正文
 * 之外的区域、按 Esc、按取消都关闭，未提交的内容丢弃。Esc 与取消把焦点交还
 * 编辑器，提交由调用方在落笔前交还。
 *
 * 定位使用冻结的文档坐标，滚动与改窗口时跟随；浮层渲染到 `document.body`，
 * 避开工具栏层叠上下文，并让右侧设置栏的避让生效。外观、层级与尺寸交给
 * `FloatingCard`，此处只声明链接表单需要的尺寸。
 */
export function LinkFormPopover({
  mode,
  anchor,
  editorRoot,
  initialUrl,
  initialText,
  initialCard,
  cardAvailable,
  onSubmit,
  onDismiss,
}: {
  mode: "create" | "edit";
  anchor: PopoverDocumentRect;
  editorRoot: HTMLElement | null;
  initialUrl: string;
  initialText: string;
  initialCard: boolean;
  cardAvailable: boolean;
  onSubmit: (values: LinkFormValues) => void;
  onDismiss: (reason: LinkDismissReason) => void;
}) {
  const [url, setUrl] = React.useState(initialUrl);
  const [text, setText] = React.useState(initialText);
  const [card, setCard] = React.useState(initialCard);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const urlRef = React.useRef<HTMLInputElement | null>(null);
  const cardId = React.useId();

  React.useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const panel = panelRef.current;

      if (!(event.target instanceof Node)) return;
      if (panel?.contains(event.target)) return;
      if (editorRoot?.contains(event.target)) return;

      onDismiss("outside");
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      event.preventDefault();
      event.stopPropagation();
      onDismiss("escape");
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [editorRoot, onDismiss]);

  const trimmed = url.trim();
  const href = normalizeLinkHref(url);
  const invalid = trimmed !== "" && href === null;
  const canSubmit = href !== null;

  const title = mode === "edit" ? "编辑链接" : "插入链接";
  const textHint = mode === "edit" ? "留空时保留原显示文字" : "留空时使用链接地址";
  const cardHint = cardAvailable
    ? "整段只有一条链接时，前台显示为预览卡片"
    : "仅整段只有一条链接的段落可启用";

  return (
    <FloatingCard
      panelRef={panelRef}
      initialFocusRef={urlRef}
      anchorRect={anchor}
      stayWithin={editorRoot}
      size={{
        width: PANEL_WIDTH,
        maxWidth: PANEL_MAX_WIDTH,
        maxHeight: PANEL_MAX_HEIGHT,
      }}
      role="dialog"
      ariaLabel={title}
      className="p-3 overflow-y-auto"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (href === null) return;

          /*
            新建时显示文字留空，链接文字取地址本身。编辑时留空由 `applyLink`
            保留原文，因此原样交出空串。
          */
          const nextText = mode === "create" && text.trim() === "" ? href : text;

          onSubmit({ url: href, text: nextText, card });
        }}
      >
        <h2 className="text-sm font-medium">{title}</h2>

        <div className="mt-3 space-y-3">
          <div className="flex items-center gap-3">
            <span className="w-8 shrink-0 text-xs text-muted-foreground">
              链接
            </span>
            <Input
              ref={urlRef}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https:// 或 /posts/hello"
              aria-label="链接地址"
              aria-invalid={invalid}
              className="h-8 flex-1 text-sm"
            />
          </div>

          {invalid ? (
            <p className="text-xs text-destructive">
              地址需要是完整的 http(s) 链接，或以 / 开头的站内路径。
            </p>
          ) : null}

          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <span className="w-8 shrink-0 text-xs text-muted-foreground">
                显示
              </span>
              <Input
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder="显示文字"
                aria-label="显示文字"
                className="h-8 flex-1 text-sm"
              />
            </div>
            <p className="pl-11 text-[11px] leading-relaxed text-muted-foreground">
              {textHint}
            </p>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-lg bg-muted/40 px-2.5 py-2">
            <div className="min-w-0">
              <Label htmlFor={cardId} className="text-xs">
                渲染为链接卡片
              </Label>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                {cardHint}
              </p>
            </div>
            <Switch
              id={cardId}
              checked={card}
              disabled={!cardAvailable}
              onCheckedChange={setCard}
            />
          </div>
        </div>

        <div className="mt-3 flex justify-end gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onDismiss("cancel")}
          >
            取消
          </Button>
          <Button type="submit" size="sm" disabled={!canSubmit}>
            {mode === "edit" ? "保存" : "插入"}
          </Button>
        </div>
      </form>
    </FloatingCard>
  );
}
