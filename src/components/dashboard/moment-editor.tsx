"use client";

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  ImagesIcon,
  ImagePlusIcon,
  Loader2Icon,
  SendIcon,
  XIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { MediaGalleryModal } from "@/components/media/media-gallery-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { pushContentUpdateAction } from "@/lib/actions/realtime";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { uploadMediaAction } from "@/lib/actions/media";
import { discardMomentUploadAction, saveMomentAction } from "@/lib/actions/moments";
import type { Media, MomentStatus } from "@/lib/db/schema";
import { appendProbe, probeMediaFile } from "@/lib/media-probe";
import type { MomentWithRelations } from "@/lib/services/moments";
import { MOMENT_COLLECTION } from "@/lib/settings/content";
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
}: {
  /** `null` 表示新建。 */
  moment: MomentWithRelations | null;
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            {moment === null ? "新瞬息" : "编辑瞬息"}
            {moment === null ? null : (
              <Badge variant={status === "published" ? "default" : "secondary"}>
                {STATUS_LABEL[status]}
              </Badge>
            )}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            一段短文字；单独成行的链接会渲染成卡片，图片与视频附于文字之后。
          </p>
        </div>
      </div>

      {/* ------------------------------ 正文 ------------------------------ */}
      <Card>
        <CardContent className="space-y-2">
          <Label htmlFor="moment-content">正文</Label>
          <Textarea
            id="moment-content"
            rows={6}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            aria-invalid={fieldErrors.content ? true : undefined}
            placeholder="此刻在想什么…"
          />
          <div className="flex items-center justify-between gap-3">
            <p
              className={
                overLimit
                  ? "text-xs text-destructive"
                  : "text-xs text-muted-foreground"
              }
            >
              {contentLength} / {MAX_MOMENT_CONTENT_LENGTH}
            </p>
            {fieldErrors.content ? (
              <p className="text-xs text-destructive">{fieldErrors.content.join(" ")}</p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------ 附件 ------------------------------ */}
      <Card>
        <CardContent className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label>附件</Label>
              <p className="mt-1 text-xs text-muted-foreground">
                图片或视频，排在正文之后。可从相册选择，也可直接上传；用条目上的
                箭头调整顺序。
              </p>
            </div>

            <div className="flex shrink-0 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => setPickerOpen(true)}
              >
                <ImagesIcon />
                从相册选
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => fileInput.current?.click()}
              >
                {busy === "uploading" ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <ImagePlusIcon />
                )}
                上传
              </Button>
            </div>
          </div>

          {/*
            `accept` 只过滤文件选择器里的条目，**不是**校验 —— 真正的把关在服务端的
            类型白名单。两者都要有：前者省掉一次注定失败的往返，后者才拦得住人。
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

          {attachments.length === 0 ? (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={busy !== null}
              className="flex w-full flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-4 py-8 text-center transition-colors hover:bg-muted/40"
            >
              <ImagePlusIcon className="size-4 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">
                尚无附件。可从相册选择，也可上传。
              </span>
            </button>
          ) : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {attachments.map((item, index) => (
                <li key={item.id} className="group relative">
                  {item.mimeType.startsWith("video/") ? (
                    /*
                      视频用 `preload="metadata"` 只拉文件头画第一帧 —— 一屏几个视频
                      各自缓冲会把带宽同时开好几路，而这里只需要一张静止的封面。
                    */
                    <video
                      src={item.url}
                      preload="metadata"
                      muted
                      className="aspect-square w-full rounded-lg border border-border/70 object-cover"
                    />
                  ) : (
                    /* eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生 */
                    <img
                      src={item.url}
                      alt={item.alt}
                      className="aspect-square w-full rounded-lg border border-border/70 object-cover"
                    />
                  )}

                  {/*
                    左上角是**序号**，不是装饰。顺序会被写成 `sort_order`，而网格在换行
                    处的阅读顺序并不像人以为的那么显然 —— 三列排到第四格时，它在第二行
                    行首，但屏幕上它紧挨着第一格的下面。
                  */}
                  <span className="absolute top-1 left-1 grid size-5 place-items-center rounded-md bg-card/85 text-[10px] font-medium text-muted-foreground backdrop-blur">
                    {index + 1}
                  </span>

                  {/*
                    前后排列用两个按钮，不做拖拽。

                    拖拽在两种情况下都不如一次点击确定：手指拖（触屏没有 hover，也没有
                    「拖到哪一格」的清晰反馈）与「把最后一张拖到最前面」（要经过中间每一
                    格的判定）。而这些附件通常只有几张，一次挪一格的代价可以忽略。
                  */}
                  <div className="absolute inset-x-1 bottom-1 flex justify-between opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      aria-label="往前移"
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      className="grid size-6 place-items-center rounded-md bg-card/85 text-muted-foreground backdrop-blur transition-colors hover:text-foreground disabled:invisible"
                    >
                      <ChevronLeftIcon className="size-3.5" />
                    </button>

                    <button
                      type="button"
                      aria-label="往后移"
                      disabled={index === attachments.length - 1}
                      onClick={() => move(index, 1)}
                      className="grid size-6 place-items-center rounded-md bg-card/85 text-muted-foreground backdrop-blur transition-colors hover:text-foreground disabled:invisible"
                    >
                      <ChevronRightIcon className="size-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    aria-label="移除此附件"
                    onClick={() => void remove(item)}
                    className="absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-card/85 text-muted-foreground opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-destructive"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ------------------------------ 保存 ------------------------------ */}
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border/70 pt-4">
        {message ? (
          <p className="mr-auto text-sm text-destructive">{message}</p>
        ) : null}

        {/*
          「降到草稿」这条路的说法随当前状态而变：一条草稿上没有「撤回」可言，而一条
          已发布的内容上，「保存草稿」听起来像保存但不发布 —— 两句话说的是同一件事，
          但只有一句在当时的语境里读得通。
        */}
        <Button
          type="button"
          variant="outline"
          disabled={!canSave}
          onClick={() => void save("draft")}
        >
          {status === "published" ? <ClockIcon /> : null}
          {status === "published" ? "撤回为草稿" : "保存草稿"}
        </Button>

        <Button
          type="button"
          disabled={!canSave}
          onClick={() => void save("published")}
        >
          {busy === "saving" ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <SendIcon />
          )}
          {status === "published" ? "保存并更新" : "发布"}
        </Button>
      </div>

      {/*
        相册选择器。**多选** —— 一次挑几张是常态，而「挑一张、关掉、再开一次」的开销
        全在重复的那几步上。

        不给 `initialItems`：它自己会去拉第一页。这里没有像文章编辑器那样先查一次库，
        因为这个浮层只在被打开时才需要数据，而它在整个编辑过程里可能一次都不开。
      */}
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
