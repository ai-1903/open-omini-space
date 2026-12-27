"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { ImagePickerField } from "@/components/media/image-picker-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  saveLiveTextAction,
  saveLiveTextDetailAction,
} from "@/lib/actions/live-text";
import { LIVE_TEXT_STATUS_LABELS, LIVE_TEXT_STATUSES } from "@/lib/live-text/model";
import type { LiveTextStatus } from "@/lib/db/schema";

/* -------------------------------------------------------------------------- */
/* 草稿的形状                                                                  */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **它们是 `saveLiveTextDetailAction` 收的那个形状**（见服务层的
  `detailInputSchema`），字段名不能改 —— 改了前台提交上去会整份被判成「读不懂」。

  📌 **对话人用 `key`、消息引 `key`，不用库里的 id。** 编辑器里的对话人可能还没
  落库（刚加的一行），所以它只能靠一个本次提交内有效的键被指回来。服务端按提交
  顺序插入、记下键到新 id 的映射，再把消息挂上去。
*/

export type SpeakerDraft = {
  key: string;
  name: string;
  avatarUrl: string;
  isSender: boolean;
};

export type MessageDraft = {
  speakerKey: string | null;
  kind: "text" | "img";
  content: string;
};

export type PartDraft = {
  kind: "markdown" | "chat";
  content: string;
  messages: MessageDraft[];
};

export type LiveTextDraft = {
  content: string;
  status: LiveTextStatus;
  source: string;
  author: string;
  authorAvatarUrl: string;
  defaultAvatarUrl: string;
  tailImageUrl: string;
  sortOrder: number;
  speakers: SpeakerDraft[];
  parts: PartDraft[];
};

export const EMPTY_DRAFT: LiveTextDraft = {
  content: "",
  /*
    新建默认发布（用户 2026-10-15 要求）。数据库列的默认值仍然是 draft：改列默认要
    迁移，而且会让「显式传 draft」的语义变模糊。新建的默认值由空草稿与服务端的 zod
    默认各自给出，两处必须一起改。
  */
  status: "published",
  source: "",
  author: "",
  authorAvatarUrl: "",
  defaultAvatarUrl: "",
  tailImageUrl: "",
  sortOrder: 0,
  speakers: [],
  parts: [],
};

/**
 * 状态下拉的选项。
 *
 * `items` 要的是 {value, label} 形状，标签从 `LIVE_TEXT_STATUS_LABELS` 现取 ——
 * 让收起态与展开态共用一份文案，不在两处各写一次。
 */
const STATUS_OPTIONS = LIVE_TEXT_STATUSES.map((status) => ({
  value: status,
  label: LIVE_TEXT_STATUS_LABELS[status],
}));

/** 一个新的临时键。⚠️ 只在下一次提交里有效，不进库。 */
function newKey(): string {
  return `k${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 一条一言的编辑器 —— 基本字段 + 详情。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 两半是**两个 Action**，按顺序调
 * ══════════════════════════════════════════════════════════════════════════
 * 基本字段与详情在服务端是两条写路径（详情那一半要整体替换、成本高得多）。
 *
 * 📌 新建时**必须先拿到 id**：详情挂在一条一言下面，没有 id 就没有地方挂。
 * 所以顺序是「先存基本字段、拿到 id，再存详情」。第二步失败时第一步已经生效 ——
 * 那不是问题（它本来就是一个合法的草稿），而弹一句「基本字段已保存、详情没存上」
 * 比整份回滚更容易让人理解发生了什么。
 */
export function LiveTextEditor({
  id,
  initial,
  onDone,
  onCancel,
  onPendingChange,
}: {
  /** 已有的一条的 id；新建时是 `null`。 */
  id: string | null;
  initial: LiveTextDraft;
  /**
   * 保存成功后的去处。
   *
   * 从列表打开抽屉时由列表接管：收起表单并刷新列表；省略时保持旧行为 ——
   * 新建后 replace 到该条的编辑页，编辑后刷新当前页。
   */
  onDone?: (result: { id: string; created: boolean }) => void;
  /** 取消/收起的回调；省略时保存栏显示「返回列表」链接。 */
  onCancel?: () => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const toast = useToast();
  const router = useRouter();

  const [draft, setDraft] = React.useState<LiveTextDraft>(initial);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [pending, setPending] = React.useState(false);
  const savedId = React.useRef(id);

  function patch(change: Partial<LiveTextDraft>) {
    setDraft((previous) => ({ ...previous, ...change }));
  }

  async function save() {
    if (pending) return;
    setPending(true);
    onPendingChange?.(true);
    setErrors({});

    let basicSaved = false;
    try {
      const basic = await saveLiveTextAction({
        id: savedId.current ?? undefined,
        values: {
          content: draft.content,
          status: draft.status,
          source: draft.source,
          author: draft.author,
          authorAvatarUrl: draft.authorAvatarUrl,
          defaultAvatarUrl: draft.defaultAvatarUrl,
          tailImageUrl: draft.tailImageUrl,
          sortOrder: draft.sortOrder,
        },
      });

      if (!basic.ok) {
        setErrors(basic.fieldErrors ?? {});
        toast.error("保存失败", basic.message);
        return;
      }

      savedId.current = basic.data.id;
      basicSaved = true;
      const detail = await saveLiveTextDetailAction(basic.data.id, {
        speakers: draft.speakers.map((speaker) => ({
          key: speaker.key,
          name: speaker.name,
          avatarUrl: speaker.avatarUrl,
          isSender: speaker.isSender,
        })),
        parts: draft.parts.map((part) => ({
          kind: part.kind,
          content: part.content,
          messages: part.messages,
        })),
      });

      if (!detail.ok) {
        setErrors(detail.fieldErrors ?? {});
        toast.error(
          "基本字段已保存，详情没存上",
          detail.message,
        );
        return;
      }

      toast.success(
        id ? "已保存" : "已创建",
        `详情：${detail.data.parts} 段 · ${detail.data.speakers} 个对话人 · ${detail.data.messages} 条消息`,
      );

      if (onDone !== undefined) {
        onDone({ id: basic.data.id, created: id === null });
        return;
      }

      if (!id) {
        // 新建完切到编辑态，否则再点一次保存会又建一条。
        router.replace(`/dashboard/live-text/texts/${basic.data.id}`);
      } else {
        router.refresh();
      }
    } catch {
      toast.error(basicSaved ? "基本字段已保存，详情未确认" : "保存失败", "请求未完成，请重试。");
    } finally {
      setPending(false);
      onPendingChange?.(false);
    }
  }

  const contentError = errors.content?.[0];

  return (
    <div className="space-y-6 pb-24">
      {/* ── 基本字段 ─────────────────────────────────────────────────── */}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">正文</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormField
            id="live-text-content"
            label="一言"
            description={contentError ? undefined : "400 字节以内。前台挂件显示此句。"}
            error={contentError}
            multiline
          >
            <Textarea
              id="live-text-content"
              rows={3}
              value={draft.content}
              onChange={(event) => patch({ content: event.target.value })}
              aria-invalid={contentError ? true : undefined}
              aria-describedby={contentError ? "live-text-content-error" : "live-text-content-description"}
            />
          </FormField>

          <div className="space-y-4">
            <Field id="live-text-source" label="出处" hint="书名或作品名。" error={errors.source?.[0]}>
              <Input
                id="live-text-source"
                value={draft.source}
                aria-invalid={errors.source?.[0] ? true : undefined}
                aria-describedby={errors.source?.[0] ? "live-text-source-error" : "live-text-source-description"}
                onChange={(event) => patch({ source: event.target.value })}
              />
            </Field>

            <Field id="live-text-author" label="作者" error={errors.author?.[0]}>
              <Input
                id="live-text-author"
                value={draft.author}
                aria-invalid={errors.author?.[0] ? true : undefined}
                aria-describedby={errors.author?.[0] ? "live-text-author-error" : undefined}
                onChange={(event) => patch({ author: event.target.value })}
              />
            </Field>

            <Field id="live-text-author-avatar" label="作者头像地址" error={errors.authorAvatarUrl?.[0]}>
              <ImagePickerField
                id="live-text-author-avatar"
                value={draft.authorAvatarUrl}
                onChange={(next) => patch({ authorAvatarUrl: next })}
                error={errors.authorAvatarUrl !== undefined}
              />
            </Field>

            <Field
              id="live-text-default-avatar"
              label="默认头像地址"
              hint="对话人未填头像时使用此项。"
              error={errors.defaultAvatarUrl?.[0]}
            >
              <ImagePickerField
                id="live-text-default-avatar"
                value={draft.defaultAvatarUrl}
                onChange={(next) => patch({ defaultAvatarUrl: next })}
                error={errors.defaultAvatarUrl !== undefined}
              />
            </Field>

            <Field id="live-text-tail-image" label="尾部图片地址" error={errors.tailImageUrl?.[0]}>
              <ImagePickerField
                id="live-text-tail-image"
                value={draft.tailImageUrl}
                onChange={(next) => patch({ tailImageUrl: next })}
                error={errors.tailImageUrl !== undefined}
              />
            </Field>

            <Field id="live-text-status" label="发布状态" width="compact">
              <Select
                value={draft.status}
                /*
                  `items` 是收起态显示中文标签的必要条件。Base UI 从已渲染的
                  `SelectItem` 上取标签，而弹出层要打开才挂载 —— 少了该项，收起时
                  卡片上写的是 `draft` / `published`。对照 article-editor.tsx。
                */
                items={STATUS_OPTIONS}
                onValueChange={(value) =>
                  patch({ status: value as LiveTextStatus })
                }
              >
                <SelectTrigger id="live-text-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LIVE_TEXT_STATUSES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {LIVE_TEXT_STATUS_LABELS[status]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </CardContent>
      </Card>

      {/* ── 详情：段落 ───────────────────────────────────────────────── */}

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">详情</CardTitle>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                patch({
                  parts: [
                    ...draft.parts,
                    { kind: "markdown", content: "", messages: [] },
                  ],
                })
              }
            >
              <PlusIcon className="size-4" />
              正文段
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                patch({
                  parts: [
                    ...draft.parts,
                    { kind: "chat", content: "", messages: [] },
                  ],
                })
              }
            >
              <PlusIcon className="size-4" />
              对话段
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            详情可留空；留空时前台挂件仅显示一言。正文段支持 Markdown：
            标题用 ##，图片用 ![说明](地址)。
          </p>

          {draft.parts.length === 0 ? (
            <p className="bg-card rounded-lg border border-dashed border-border/60 p-6 text-center text-sm text-muted-foreground">
              尚无内容。
            </p>
          ) : (
            draft.parts.map((part, index) => (
              <PartRow
                key={index}
                part={part}
                index={index}
                speakers={draft.speakers}
                errors={errors}
                onChange={(next) =>
                  patch({
                    parts: draft.parts.map((item, at) =>
                      at === index ? next : item,
                    ),
                  })
                }
                onRemove={() =>
                  patch({
                    parts: draft.parts.filter((_, at) => at !== index),
                  })
                }
              />
            ))
          )}
        </CardContent>
      </Card>

      {/* ── 对话人 ───────────────────────────────────────────────────── */}

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">对话人</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              patch({
                speakers: [
                  ...draft.speakers,
                  { key: newKey(), name: "", avatarUrl: "", isSender: false },
                ],
              })
            }
          >
            <PlusIcon className="size-4" />
            加一个
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            气泡位于左侧或右侧由对话人决定（启用「我方」者靠右），并非每条消息单独设置。
            未填名字的显示为「？？？」，未填头像的显示为默认头像。
          </p>

          {draft.speakers.length === 0 ? (
            <p className="bg-card rounded-lg border border-dashed border-border/60 p-6 text-center text-sm text-muted-foreground">
              尚无对话人。对话段中的消息需先指定对话人。
            </p>
          ) : (
            draft.speakers.map((speaker, index) => (
              <div
                key={speaker.key}
                className="bg-card grid gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-[1fr_1fr_auto_auto]"
              >
                <Input
                  placeholder="名字"
                  value={speaker.name}
                  onChange={(event) =>
                    patch({
                      speakers: draft.speakers.map((item, at) =>
                        at === index ? { ...item, name: event.target.value } : item,
                      ),
                    })
                  }
                  aria-label="对话人名字"
                />
                <Input
                  placeholder="头像地址"
                  value={speaker.avatarUrl}
                  onChange={(event) =>
                    patch({
                      speakers: draft.speakers.map((item, at) =>
                        at === index
                          ? { ...item, avatarUrl: event.target.value }
                          : item,
                      ),
                    })
                  }
                  aria-label="对话人头像地址"
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={speaker.isSender}
                    onChange={(event) =>
                      patch({
                        speakers: draft.speakers.map((item, at) =>
                          at === index
                            ? { ...item, isSender: event.target.checked }
                            : item,
                        ),
                      })
                    }
                  />
                  我方
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="删除此对话人"
                  onClick={() =>
                    patch({
                      speakers: draft.speakers.filter((_, at) => at !== index),
                      /*
                        ⚠️ 引用它的消息一并清掉指回关系，不改内容。
                        留着悬空引用的话，保存时会被判成「指向一个不在的人」而整份被拒，
                        而站主只是删了一个对话人。
                      */
                      parts: draft.parts.map((item) => ({
                        ...item,
                        messages: item.messages.map((message) =>
                          message.speakerKey === speaker.key
                            ? { ...message, speakerKey: null }
                            : message,
                        ),
                      })),
                    })
                  }
                >
                  <Trash2Icon className="size-4" />
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* ── 保存栏 ───────────────────────────────────────────────────── */}

      <div className="sticky bottom-4 flex items-center gap-3 rounded-xl border border-border/60 bg-card/95 p-3 backdrop-blur">
        <Button type="button" disabled={pending} onClick={() => void save()}>
          {pending ? "保存中" : id ? "保存" : "创建"}
        </Button>
        {onCancel === undefined ? (
          <Button
            variant="outline"
            disabled={pending}
            nativeButton={false}
            render={<Link href="/dashboard/live-text/texts" />}
          >
            返回列表
          </Button>
        ) : (
          <Button variant="outline" disabled={pending} onClick={onCancel}>
            取消
          </Button>
        )}
        {draft.status === "draft" ? (
          <span className="text-xs text-muted-foreground">
            当前是草稿，前台看不到。
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 零件                                                                        */
/* -------------------------------------------------------------------------- */

function Field({
  id,
  label,
  hint,
  error,
  width,
  children,
}: {
  id?: string;
  label: string;
  hint?: string;
  error?: string;
  width?: "compact" | "fill" | "stacked";
  children: React.ReactNode;
}) {
  const generatedId = React.useId();
  return (
    <FormField
      id={id ?? generatedId}
      label={label}
      description={error ? undefined : hint}
      error={error}
      width={width}
    >
      {children}
    </FormField>
  );
}

function PartRow({
  part,
  index,
  speakers,
  errors,
  onChange,
  onRemove,
}: {
  part: PartDraft;
  index: number;
  speakers: SpeakerDraft[];
  errors: Record<string, string[]>;
  onChange: (next: PartDraft) => void;
  onRemove: () => void;
}) {
  const partError = errors[`parts.${index}.content`]?.[0];

  return (
    <div className="bg-card space-y-3 rounded-lg border border-border/60 p-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          第 {index + 1} 段 · {part.kind === "markdown" ? "正文" : "对话"}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="删除此段"
          onClick={onRemove}
        >
          <Trash2Icon className="size-4" />
        </Button>
      </div>

      {part.kind === "markdown" ? (
        <div className="space-y-2">
          <Textarea
            rows={5}
            value={part.content}
            aria-label="本段的 Markdown"
            onChange={(event) => onChange({ ...part, content: event.target.value })}
          />
          {partError ? (
            <p className="text-xs text-destructive">{partError}</p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {part.messages.map((message, messageIndex) => (
            <div
              key={messageIndex}
              className="grid gap-2 sm:grid-cols-[10rem_8rem_1fr_auto]"
            >
              <Select
                value={message.speakerKey ?? "__none__"}
                items={[
                  { value: "__none__", label: "（未指定说话人）" },
                  ...speakers.map((speaker) => ({
                    value: speaker.key,
                    label: speaker.name || "？？？",
                  })),
                ]}
                onValueChange={(value) =>
                  onChange({
                    ...part,
                    messages: part.messages.map((item, at) =>
                      at === messageIndex
                        ? { ...item, speakerKey: value === "__none__" ? null : value }
                        : item,
                    ),
                  })
                }
              >
                <SelectTrigger aria-label="本条的说话人">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">（没有说话人）</SelectItem>
                  {speakers.map((speaker) => (
                    <SelectItem key={speaker.key} value={speaker.key}>
                      {speaker.name || "？？？"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={message.kind}
                items={[
                  { value: "text", label: "文字" },
                  { value: "img", label: "图片" },
                ]}
                onValueChange={(value) =>
                  onChange({
                    ...part,
                    messages: part.messages.map((item, at) =>
                      at === messageIndex
                        ? { ...item, kind: value as "text" | "img" }
                        : item,
                    ),
                  })
                }
              >
                <SelectTrigger aria-label="本条的消息类型">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">文字</SelectItem>
                  <SelectItem value="img">图片</SelectItem>
                </SelectContent>
              </Select>

              <Input
                placeholder={message.kind === "img" ? "https://…" : "消息内容"}
                value={message.content}
                onChange={(event) =>
                  onChange({
                    ...part,
                    messages: part.messages.map((item, at) =>
                      at === messageIndex
                        ? { ...item, content: event.target.value }
                        : item,
                    ),
                  })
                }
                aria-label="本条内容"
              />

              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="删除本条消息"
                onClick={() =>
                  onChange({
                    ...part,
                    messages: part.messages.filter((_, at) => at !== messageIndex),
                  })
                }
              >
                <Trash2Icon className="size-4" />
              </Button>
            </div>
          ))}

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={speakers.length === 0}
            onClick={() =>
              onChange({
                ...part,
                messages: [
                  ...part.messages,
                  {
                    speakerKey: speakers[0]?.key ?? null,
                    kind: "text",
                    content: "",
                  },
                ],
              })
            }
          >
            <PlusIcon className="size-4" />
            加一条消息
          </Button>

          {speakers.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              请先在「对话人」中添加对话人。
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
