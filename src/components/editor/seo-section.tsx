"use client";

import type { LexicalEditor } from "lexical";
import { WandSparklesIcon } from "lucide-react";
import * as React from "react";

import {
  DIGEST_EMPTY_RESULT_MESSAGE,
  DigestFieldButton,
  DigestFieldNotice,
  FEED_PANEL_COPY,
  digestFeedWrite,
  useDigest,
  type DigestFeedValues,
  type DigestField,
  type DigestWriteResult,
} from "@/components/editor/ai/entry";
import { Section } from "@/components/editor/settings-primitives";
import { Button } from "@/components/ui/button";
/*
  ⚠️ 从 `lib/excerpt` 引进来，不在这里再写一次截断。

  那个函数是按**码点**切的（emoji 不会被劈成半个代理对），而这个面板上的字段
  正是最可能出现 emoji 的地方之一（摘要有时候就是一句话心情）。自己写一版
  `slice` 的话，那个差别不会当场显露，只会让人在某个输入框里看到一个乱码方块。
*/
import { truncateText } from "@/lib/excerpt";
import { collectPlainText, firstBlockText } from "@/lib/lexical/plain-text";
import { SEO_TITLE_SEPARATOR } from "@/lib/seo";
import { cn } from "@/lib/utils";

/**
 * 推流优化面板的设置。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  「获取」按钮绑在**编辑器**上，不绑在工具栏上
 * ══════════════════════════════════════════════════════════════════════════
 * 它要读的是正文的第一段，而正文只有编辑器知道。工具栏是**屏幕上一根横条**，
 * 与「这个页面上正在编辑的是哪篇文档」没有关系 —— 把它做成工具栏的一个按钮，
 * 等于让一个位置固定的控件去猜它该读谁。
 *
 * 所以这里收的是 `editor` 实例：谁渲染这个面板，谁把它正在编辑的那个交进来。
 * 没有编辑器时（理论上不会发生，但类型上允许）按钮不显示，而不是点了没反应。
 *
 * 蝶儿导读的一次点击写两个字段：推流标题与推流摘要，撤销同时写回两个旧值。
 * 控制器因此由本面板持有：两个值位于 `ArticleSettings` 的同一份草稿，
 * 只有本层能一次写入两列。
 *
 * 写入落在草稿上，与面板其余控件同一节奏：保存按钮才落库。撤销只改草稿，
 * 不额外发起请求。
 *
 * 裁切是调用方传参的，不是写死的。
 * 50 这个数只在这里出现一次，而它只是**默认值** —— `truncateText` 与
 * `excerptFrom` 都收长度。以后别的功能要裁别的长度，直接调那两个，不必回来改这里。
 */

/** 「获取」按钮填进输入框的初值保留多少字。 */
export const FILL_PREVIEW_LENGTH = 50;

/**
 * 本面板管的两个值，不含摘要。
 *
 * ⚠️ 摘要此前也在这里，于是它同时存在于两个地方：本面板一个框、编辑器右侧栏顶部
 * 一个框，各自一份 state、各自一条写入路径。两个框改的是同一个字段，最后一次写入
 * 赢 —— 而另一个框还显示着旧值，看起来像「改了没生效」。
 *
 * 摘要归编辑器，不归本面板：摘要是列表页与搜索结果里的一句话，不是推流信息的
 * 一部分（只在推流优化摘要留空时兜底）。更要紧的是新建文章时面板不渲染
 * （每一项都要 `article.id`），摘要却在新建时就需要填写。
 * 所以摘要留在 `article-editor.tsx` 顶部输入框里，本面板不另出第二份。
 */
type SeoValues = {
  seoTitle: string;
  seoDescription: string;
};

/**
 * 一行「输入框 + 获取」。
 *
 * ⚠️ 获取按钮在 `onMouseDown` 里阻止默认行为。
 *
 * 不拦的话，按下时输入框先失焦、光标跳走 —— 而写入发生在随后的渲染里，看起来像是
 * 「点了之后内容闪了一下又没了」。这在编辑器里是一个反复出现的坑，理由与工具栏
 * 那几个按钮同一条。
 */
function Field({
  id,
  label,
  hint,
  value,
  rows,
  onFill,
  action,
  disabled,
  onChange,
  onCommit,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  /** 有它才显示「获取」。没有编辑器时不给。 */
  onFill?: () => void;
  /** 区域级按钮，排在标签行右端；推流按钮由该槽位落到区域右上。 */
  action?: React.ReactNode;
  /** 生成在途时禁用编辑：结果回来会覆盖字段，中途手改会被一并冲掉。 */
  disabled?: boolean;
  rows?: number;
  onChange: (next: string) => void;
  /** 失去焦点时提交。逐键提交会对每一次按键发一次服务端动作。 */
  onCommit?: () => void;
}) {
  const shared = cn(
    "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none",
    "focus:border-primary",
  );

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs text-muted-foreground">
          {label}
        </label>

        <div className="flex items-center gap-1">
          {onFill ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              title={hint ?? "从正文自动获取"}
              aria-label={`${label}：从正文自动获取`}
              onMouseDown={(event) => {
                event.preventDefault();
                onFill();
              }}
            >
              <WandSparklesIcon className="size-3.5" aria-hidden />
              获取
            </Button>
          ) : null}

          {action}
        </div>
      </div>

      {rows === undefined ? (
        <input
          id={id}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onCommit}
          className={cn(shared, "h-8")}
        />
      ) : (
        <textarea
          id={id}
          rows={rows}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onCommit}
          className={cn(shared, "resize-y")}
        />
      )}
    </div>
  );
}

export function SeoSection({
  editor,
  title,
  values,
  onChange,
  onCommit,
  siteTitle,
}: {
  /** 正在编辑的那份文档。为 `null` 时「获取」按钮不显示。 */
  editor: LexicalEditor | null;
  /** 文档标题。推流标题的「获取」由标题与站点名拼出来。 */
  title: string;
  values: SeoValues;
  onChange: (patch: Partial<SeoValues>) => void;
  /** 提交（失去焦点时）。逐键提交会对每一次按键发一次服务端动作。 */
  onCommit: () => void;
  /** 站点名。由服务端递下来 —— 客户端不该为一次拼接去问一次设置。 */
  siteTitle: string;
}) {
  /*
    ⚠️ 读第一段要在 `editor.read()` 里做 —— `firstBlockText` 会遍历整棵树，
    而那件事只在编辑器上下文里成立。在外面调会抛「没有活动的编辑器」。
  */
  const fillBody = React.useCallback(
    () =>
      editor === null
        ? ""
        : editor.getEditorState().read(() => firstBlockText()),
    [editor],
  );

  const fillSeo = React.useCallback(() => {
    const text = fillBody();

    onChange({
      /*
        推流标题的「获取」填的是完整的页面标题，「标题 + 分隔 + 站点名」。

        该值会原样进 `generateMetadata` 的 `absolute`，不再拼站点名，因此必须自带。
        作者随后可以修改，修改之后仍是一个完整标题。
      */
      seoTitle: `${title}${SEO_TITLE_SEPARATOR}${siteTitle}`,
      ...(text === "" ? {} : { seoDescription: truncateText(text, FILL_PREVIEW_LENGTH) }),
    });
  }, [fillBody, onChange, siteTitle, title]);

  /*
    蝶儿导读：一次点击写一对值。

    正文取编辑器的纯文本投影（与 `article-editor.tsx` 同一条），不读草稿里存的
    Lexical state：投影只做一次，编辑器上下文里取得的是作者此刻看到的正文。

    撤销依靠写入方报回旧值对，控制器不再读一遍。控制器只持有 `readValue` 一条读
    单值的通道，推流的两个值在草稿里是两列；写入时记下被覆盖的成对值，撤销才可能
    把两个字段一起写回。
  */
  const readFeedText = React.useCallback(
    () => (editor === null ? "" : editor.getEditorState().read(() => collectPlainText())),
    [editor],
  );

  /* 控制器按字段读值，推流只对应标题列；成对的旧值由 `writeFeed` 报回。 */
  const readFeedValue = React.useCallback(
    (field: DigestField) => (field === "feed" ? values.seoTitle : ""),
    [values.seoTitle],
  );

  const writeFeed = React.useCallback(
    async (
      field: DigestField,
      value: string,
      feed: DigestFeedValues | null,
    ): Promise<DigestWriteResult> => {
      if (field !== "feed") {
        return { ok: false, message: DIGEST_EMPTY_RESULT_MESSAGE };
      }

      const written = digestFeedWrite({
        current: { title: values.seoTitle, content: values.seoDescription },
        value,
        feed,
      });

      onChange({ seoTitle: written.next.title, seoDescription: written.next.content });

      return { ok: true, previous: written.previous };
    },
    [onChange, values.seoDescription, values.seoTitle],
  );

  const readFeedTitle = React.useCallback(() => title, [title]);

  const feedDigest = useDigest({
    kind: "article",
    readTitle: readFeedTitle,
    readFullText: readFeedText,
    readValue: readFeedValue,
    writeValue: writeFeed,
  });

  const feedLoading = feedDigest.view("feed").status === "loading";

  return (
    <Section
      title={FEED_PANEL_COPY.sectionTitle}
      hint="留空时由标题与正文首段自动兜底。填写的值会原样用于搜索结果与分享卡片。"
    >
      <div className="space-y-3">
        <Field
          id="meta-seo-title"
          label={FEED_PANEL_COPY.titleLabel}
          hint="填成「标题 - 站点名」"
          value={values.seoTitle}
          disabled={feedLoading}
          onFill={editor === null ? undefined : fillSeo}
          /*
            区域右上：`Section` 的标题行未提供控件位置，因此推流按钮排在区域首行
            的右端，与「获取」并列。一次点击写下面两个字段，所以按钮只有一枚。
          */
          action={
            feedDigest.visible("feed") ? (
              <DigestFieldButton
                field="feed"
                view={feedDigest.view("feed")}
                onRun={() => feedDigest.run("feed")}
              />
            ) : null
          }
          onChange={(next) => onChange({ seoTitle: next })}
          onCommit={onCommit}
        />

        <DigestFieldNotice
          view={feedDigest.view("feed")}
          undoLabel="撤销推流优化"
          onUndo={() => feedDigest.undo("feed")}
        />

        <Field
          id="meta-seo-description"
          label={FEED_PANEL_COPY.summaryLabel}
          value={values.seoDescription}
          rows={3}
          disabled={feedLoading}
          onChange={(next) => onChange({ seoDescription: next })}
          onCommit={onCommit}
        />
      </div>
    </Section>
  );
}
