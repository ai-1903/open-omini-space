"use client";

import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  ImagesIcon,
  ImagePlusIcon,
  Loader2Icon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { MediaGalleryModal } from "@/components/media/media-gallery-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { pushContentUpdateAction } from "@/lib/actions/realtime";
import { uploadMediaAction } from "@/lib/actions/media";
import { discardMomentUploadAction, saveMomentAction } from "@/lib/actions/moments";
import type { Media, MomentStatus } from "@/lib/db/schema";
import { appendProbe, probeMediaFile } from "@/lib/media-probe";
import type { MomentWithRelations } from "@/lib/services/moments";
import { MOMENT_COLLECTION } from "@/lib/settings/content";
import { cn } from "@/lib/utils";
import {
  MEDIA_COLLECTION_FIELD,
  MEDIA_FILE_FIELD,
} from "@/lib/validation/media";
import { MAX_MOMENT_CONTENT_LENGTH } from "@/lib/validation/moments";

/**
 * 瞬息编辑器。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  新建与编辑是同一个组件
 * ══════════════════════════════════════════════════════════════════════════
 * `moment` 为 `null` 就是新建。这与文章那边不同 —— 那边 `/dashboard/editor/new`
 * 先在服务端插一篇占位草稿再跳进编辑器，而瞬息**做不到**：正文是必填的（数据库那条
 * CHECK），一条空的瞬息根本不存在，要复制那个流程就得先塞一段「（写点什么…）」的
 * 假正文，而它会成为一个手滑就会被发出去的内容。
 *
 * 所以这里直到按下保存才创建那一行，然后由 `router.replace` 把地址换成它的编辑页。
 * 副作用是「打开新建页、什么都没写就离开」不会留下任何东西。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  附件：两条路进来，一条路排顺序
 * ══════════════════════════════════════════════════════════════════════════
 * **上传**的文件落在 `moment` 这个媒体分类里（那一类 `allow_upload: false`，因为它的
 * 内容来自这个编辑器，文件页里不该有第二个入口）；**从相册挑**的文件仍然是相册里那一张
 * —— 站主 2026-09-11 定的：分类是标签，不是归属边界，所以挂进瞬息**不是**把文件搬过来，
 * 不必先移一次。两条路的区别只在「删掉这条瞬息时要不要跟着删文件」上，那个判断在
 * `services/moments.ts` 的 `deleteMoment` 与 `canRemoveMomentAttachment` 里。
 *
 * 顺序是作者排的：格子上的箭头把一张图往前或往后挪一格，最终写成 `moment_media` 的
 * `sort_order`。**上传的先后只是初值**，排过之后以排的为准 —— 所以这里是「先挑、再排」，
 * 而不是「按挑的顺序听天由命」。
 */
const STATUS_LABEL: Record<MomentStatus, string> = {
  draft: "草稿",
  published: "已发布",
};

export function MomentEditor({
  moment,
  author,
}: {
  /** `null` 表示新建。 */
  moment: MomentWithRelations | null;
  author?: { name: string; avatar: string };
}) {
  const router = useRouter();
  const toast = useToast();

  const [content, setContent] = React.useState(moment?.content ?? "");
  const [status, setStatus] = React.useState<MomentStatus>(moment?.status ?? "draft");
  const [attachments, setAttachments] = React.useState<Media[]>(
    moment?.attachments ?? [],
  );

  const [busy, setBusy] = React.useState<"saving" | "uploading" | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const fileInput = React.useRef<HTMLInputElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  // 随正文行数自动撑开高度，保持无框流式输入手感。
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 180)}px`;
  }, [content]);

  /*
    计数按**去掉首尾空白之后**的长度算，与服务端那条 `.trim().max(2000)` 对齐。
    用原始长度的话，作者在结尾多敲几个回车就会看到一个比后端更宽松的数字，而保存时
    才被告知超了。
  */
  const contentLength = content.trim().length;
  const overLimit = contentLength > MAX_MOMENT_CONTENT_LENGTH;
  const canSave = contentLength > 0 && !overLimit && busy === null;

  async function save(nextStatus: MomentStatus) {
    setBusy("saving");
    setMessage(null);
    setFieldErrors({});

    try {
      const result = await saveMomentAction(moment?.id ?? null, {
        content,
        status: nextStatus,
        mediaIds: attachments.map((item) => item.id),
      });

      if (!result.ok) {
        setMessage(result.message);
        setFieldErrors(result.fieldErrors ?? {});
        return;
      }

      setStatus(result.data.status);
      toast.success(nextStatus === "published" ? "已发布" : "已保存为草稿");

      /*
        ── 告诉前台的访客：这一条改完了 ──────────────────────────────────

        ⚠️ **只有已发布的才推。** 一条草稿改动，访客那边一个字都看不到 ——
        推的话是让所有正在读站的人白刷一次页面。

        ⚠️ 它与 `saveMomentAction` **是两件事**，所以没有塞进那个 action 里：
        那个函数还有别的调用方（后台列表里的快捷操作），而「点保存」这个信号只有
        这个按钮知道。

        📌 失败不上报：它只意味着「这一刻正在读的人没刷到」，而内容已经存好了。
      */
      if (nextStatus === "published") {
        void pushContentUpdateAction("moment").catch(() => {
          // 见上：推送失败不影响这次保存的结果。
        });
      }

      if (moment === null) {
        /*
          `replace` 而不是 `push`：新建页留在历史里没有意义 —— 回到它只会得到一张
          空表单，而用户以为自己在「返回上一步」。
        */
        router.replace(`/dashboard/moments/${result.data.id}/edit`);
      } else {
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  async function upload(files: FileList) {
    setBusy("uploading");

    try {
      for (const file of Array.from(files)) {
        const data = new FormData();
        data.set(MEDIA_FILE_FIELD, file);
        data.set(MEDIA_COLLECTION_FIELD, MOMENT_COLLECTION);
        // 尺寸与时长是**建议值**，探不到就是 null，不让上传因此失败。
        appendProbe(data, await probeMediaFile(file));

        const result = await uploadMediaAction(data);

        if (!result.ok) {
          toast.error(`「${file.name}」上传失败`, result.message);
          continue;
        }

        setAttachments((previous) => [...previous, result.data.media]);
      }
    } finally {
      setBusy(null);
      // 清空 input，否则同一个文件选第二次不会触发 change。
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  /**
   * 从相册里挑来的几个文件，**追加**在已有附件之后。
   *
   * ── 为什么去重 ──────────────────────────────────────────────────────────
   * 附件是一个**集合**（服务层 `setMomentAttachments` 收的就是集合语义，`moment_media`
   * 的复合主键也是），同一个文件出现两格在界面上看着像两件事，存下去却只剩一件 ——
   * 那种「界面说三张、存完变两张」的差别看起来像保存丢数据。所以在**加进来**的时候就
   * 挡掉，而不是等保存之后再解释。
   *
   * 已有的那些保持原位：作者已经排过的顺序不该因为又挑了几张就被打乱。
   */
  function addFromAlbum(picked: Media[]) {
    setPickerOpen(false);

    setAttachments((previous) => {
      const existing = new Set(previous.map((item) => item.id));
      return [...previous, ...picked.filter((item) => !existing.has(item.id))];
    });
  }

  /** 把第 `index` 个附件往前（`-1`）或往后（`+1`）挪一格。到边界时什么也不做。 */
  function move(index: number, delta: -1 | 1) {
    setAttachments((previous) => {
      const target = index + delta;
      const moving = previous[index];
      const displaced = previous[target];

      if (!moving || !displaced) return previous;

      const next = [...previous];
      next[index] = displaced;
      next[target] = moving;
      return next;
    });
  }

  async function remove(media: Media) {
    /*
      先从界面上拿掉，再问服务端能不能删文件。

      「已经保存过的那种」不会被删（服务端只删还没挂到任何瞬息上的），它会在下一次
      保存时由附件集合替换摘掉 —— 那时**改的是数据、不是磁盘**，而编辑是一个可逆的
      动作，不该顺手抹掉文件。
    */
    setAttachments((previous) => previous.filter((item) => item.id !== media.id));

    const result = await discardMomentUploadAction(media.id);
    // 删不掉不是错误，见 `discardMomentUploadAction` 的说明。只有真出错才说一声。
    if (!result.ok) toast.error("无法移除附件", result.message);
  }

  const authorInitial = (author?.name?.trim().slice(0, 1) || "我").toUpperCase();

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col py-2 sm:py-4">
      {/* 顶部极简导航条：左侧返回，移动端右侧置顶发布按钮 */}
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Link
            href="/dashboard/moments"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon className="size-4" aria-hidden />
            <span>{moment === null ? "取消" : "返回瞬息"}</span>
          </Link>
          {moment === null ? null : (
            <Badge variant={status === "published" ? "default" : "secondary"}>
              {STATUS_LABEL[status]}
            </Badge>
          )}
        </div>

        <Button
          type="button"
          size="sm"
          disabled={!canSave}
          onClick={() => void save("published")}
          className="rounded-full! px-4! sm:hidden"
        >
          {busy === "saving" ? <Loader2Icon className="animate-spin" /> : null}
          {status === "published" ? "更新" : "发布"}
        </Button>
      </div>

      {/* 无框化发帖主区域：头像 + 透明自增高输入框 + 附件网格 */}
      <div className="flex items-start gap-3.5">
        {author?.avatar ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={author.avatar}
            alt={author.name || "作者头像"}
            className="mt-0.5 size-10 shrink-0 rounded-full object-cover ring-1 ring-border/60"
          />
        ) : (
          <div
            aria-hidden
            className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold text-muted-foreground ring-1 ring-border/60"
          >
            {authorInitial}
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-4">
          <textarea
            ref={textareaRef}
            id="moment-content"
            value={content}
            onChange={(event) => setContent(event.target.value)}
            aria-label="瞬息正文"
            aria-invalid={fieldErrors.content ? true : undefined}
            placeholder="有什么新鲜事？"
            className="block min-h-[180px] w-full resize-none border-0 bg-transparent p-0 text-[16px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/55 sm:min-h-[220px]"
          />

          {fieldErrors.content ? (
            <p className="text-xs text-destructive">{fieldErrors.content.join(" ")}</p>
          ) : null}

          {message ? (
            <p className="text-xs text-destructive">{message}</p>
          ) : null}

          {/*
            `accept` 只过滤文件选择器里的条目，**不是**校验 —— 真正的把关在服务端的
            类型白名单。
          */}
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/*,video/*"
            className="hidden"
            onChange={(event) => {
              const files = event.target.files;
              if (files && files.length > 0) void upload(files);
            }}
          />

          {attachments.length > 0 ? (
            <ul
              className={cn(
                "grid gap-1.5",
                attachments.length === 1
                  ? "grid-cols-1 max-w-sm"
                  : attachments.length === 2
                    ? "grid-cols-2"
                    : "grid-cols-3",
              )}
            >
              {attachments.map((item, index) => (
                <li key={item.id} className="group relative overflow-hidden rounded-xl bg-muted">
                  {item.mimeType.startsWith("video/") ? (
                    <video
                      src={item.url}
                      preload="metadata"
                      muted
                      className="aspect-square w-full object-cover"
                    />
                  ) : (
                    /* eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生 */
                    <img
                      src={item.url}
                      alt={item.alt}
                      className="aspect-square w-full object-cover"
                    />
                  )}

                  {attachments.length > 1 ? (
                    <span className="absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-black/60 text-[10px] font-medium text-white backdrop-blur-sm">
                      {index + 1}
                    </span>
                  ) : null}

                  {attachments.length > 1 ? (
                    <div className="absolute inset-x-1.5 bottom-1.5 flex justify-between opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        aria-label="往前移"
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                        className="grid size-6 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80 disabled:invisible"
                      >
                        <ChevronLeftIcon className="size-3.5" />
                      </button>

                      <button
                        type="button"
                        aria-label="往后移"
                        disabled={index === attachments.length - 1}
                        onClick={() => move(index, 1)}
                        className="grid size-6 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80 disabled:invisible"
                      >
                        <ChevronRightIcon className="size-3.5" />
                      </button>
                    </div>
                  ) : null}

                  <button
                    type="button"
                    aria-label="移除此附件"
                    onClick={() => void remove(item)}
                    className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-destructive"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {/* 底部发帖工具条：左侧图标工具 + 字数，右侧草稿与胶囊发布按钮 */}
      <div className="mt-5 flex items-center justify-between gap-3 border-t border-border/50 pt-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="从相册选择"
            aria-label="从相册选择"
            disabled={busy !== null}
            onClick={() => setPickerOpen(true)}
            className="inline-flex size-9 items-center justify-center rounded-full text-primary transition-colors hover:bg-primary/10 disabled:opacity-45"
          >
            <ImagesIcon className="size-[18px]" aria-hidden />
          </button>

          <button
            type="button"
            title="上传图片或视频"
            aria-label="上传图片或视频"
            disabled={busy !== null}
            onClick={() => fileInput.current?.click()}
            className="inline-flex size-9 items-center justify-center rounded-full text-primary transition-colors hover:bg-primary/10 disabled:opacity-45"
          >
            {busy === "uploading" ? (
              <Loader2Icon className="size-[18px] animate-spin" aria-hidden />
            ) : (
              <ImagePlusIcon className="size-[18px]" aria-hidden />
            )}
          </button>

          <span className="mx-1.5 h-4 w-px bg-border/60" aria-hidden />

          <span
            className={cn(
              "text-xs tabular-nums",
              overLimit ? "font-medium text-destructive" : "text-muted-foreground",
            )}
          >
            {contentLength} / {MAX_MOMENT_CONTENT_LENGTH}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!canSave}
            onClick={() => void save("draft")}
            className="rounded-full! text-muted-foreground hover:text-foreground"
          >
            {status === "published" ? <ClockIcon className="size-3.5" /> : null}
            {status === "published" ? "撤回草稿" : "存草稿"}
          </Button>

          <Button
            type="button"
            disabled={!canSave}
            onClick={() => void save("published")}
            className="hidden rounded-full! px-5! sm:inline-flex"
          >
            {busy === "saving" ? <Loader2Icon className="animate-spin" /> : null}
            {status === "published" ? "保存并更新" : "发布"}
          </Button>
        </div>
      </div>

      {pickerOpen ? (
        <MediaGalleryModal
          multiple
          collectionLabel="相册"
          kind="media"
          onPick={addFromAlbum}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
    </div>
  );
}
