"use client";

import {
  CheckIcon,
  CloudIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileVideoIcon,
  HardDriveIcon,
  Loader2Icon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { AgeMaskThumb } from "@/components/media/age-mask";
import {
  MediaSourceBadge,
  mediaSourceOf,
} from "@/components/media/media-source-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { CopyButton } from "@/components/ui/copy-button";
import { UploadRing } from "@/components/ui/upload-ring";
import {
  deleteMediaAction,
  deleteMediaBatchAction,
  listUploadTargetsAction,
  loadMediaPageAction,
  updateMediaMetaAction,
  uploadMediaAction,
} from "@/lib/actions/media";
import type { Media } from "@/lib/db/schema";
import {
  FILE_GLYPHS,
  FileKindIcon,
  FileTile,
} from "@/components/media/file-tile";
import {
  fileAppearance,
  fileBadgeText,
  fileColorClass,
} from "@/lib/file-appearance";
import { formatBytes } from "@/lib/format";
import { useMediaUrl } from "@/lib/media/url";
import { isMediaMime } from "@/lib/media-kind";
import type { MediaKind, MediaListItem } from "@/lib/services/media";
import { formatDateTime, type TimeContext } from "@/lib/time";
import { appendProbe, probeMediaFile } from "@/lib/media-probe";
import {
  AGE_RATINGS,
  ageRatingMeta,
  type AgeRating,
} from "@/lib/settings/content";
import {
  MEDIA_COLLECTION_FIELD,
  MEDIA_FILE_FIELD,
  MEDIA_TARGET_FIELD,
  MEDIA_TARGET_LOCAL,
} from "@/lib/validation/media";
import { cn } from "@/lib/utils";

/**
 * 媒体库。系统资源、头像、相册三个页面共用这一个组件，只是传进来的分类不同。
 *
 * ── 分类是参数而不是写死的枚举 ──────────────────────────────────────────
 * 组件不知道「相册」和「头像」有什么区别，它只知道自己在展示**某一个分类**。新增一个
 * 分类时不需要碰这里。
 *
 * ── 首屏由服务端给，后续批次走 Action ──────────────────────────────────
 * 第一页随页面一起渲染出来（首屏不必等一次往返），之后的每一批由「加载更多」去取。
 * 客户端只持有**追加进来的**那些页，第一页始终以 props 为准 —— 这样在增删之后
 * `router.refresh()` 一下，第一页就是新的，不需要在客户端维护两份真相。
 */

/** 每批取多少个。 */
const PAGE_SIZE = 30;

/**
 * 列表与选择器里显示的名字。
 *
 * 显示名为空表示站主未另起称呼，回落到原始文件名。下载始终使用原始文件名，见
 * `FileDetailPanel` 的 download 属性。
 */
function displayLabelOf(media: Pick<Media, "displayName" | "filename">): string {
  return media.displayName === "" ? media.filename : media.displayName;
}

export function MediaLibrary({
  collectionSlug,
  collectionLabel,
  allowUpload,
  accept,
  kind,
  initialItems,
  total,
  time,
  storageTargets = [],
  uploadCollections = [],
}: {
  collectionSlug: string;
  /**
   * 只取媒体、只取文件，或两者都要（省略）。
   *
   * ⚠️ 它与分类是**两条正交的轴**，不要合成一个。
   *
   * 分类回答「这个东西是干什么用的」（相册、头像、评论配图），这一条回答「它是
   * 什么」（有没有一帧画面可以铺在网格上）。「文件管理」那一页同时用着两者 ——
   * 一个上传错了分类的 `.zip` 仍然该出现在文件管理里，而不该只因为它在相册那一档
   * 就消失。
   */
  kind?: MediaKind;
  /**
   * 选择框让挑什么，由**服务端**算好递下来（媒体 MIME + 设置里放行的扩展名）。
   *
   * ⚠️ `null` 表示「不要写 `accept` 这个属性」，与空串**不是**一回事 ——
   * `accept=""` 会让选择框什么都不让选。名单没设限时给的就是 `null`。
   */
  accept: string | null;
  collectionLabel: string;
  /**
   * 这个分类允不允许在后台主动上传。
   *
   * 「系统资源」与「头像」是 false：它们装的是别处落下来的东西（设置页的图标与背景、
   * 用户在自己主页传的头像）。给它们摆一个上传按钮，等于说「你可以往这儿放东西」，
   * 而放进去的东西不属于任何一个功能，也没有任何地方会引用它。
   */
  allowUpload: boolean;
  /**
   * 首屏媒体行 + 源对象直链（`directUrl`）。
   *
   * 直链只对「本站上传、字节落在公有读目标」的行有值，其余为 null。服务端算好递下来：
   * 客户端组件够不着存储目标表，也不该为了一个展示地址再去信任一次目标配置。
   */
  initialItems: readonly MediaListItem[];
  total: number;
  /**
   * 格式化时间用的上下文，由服务端页面递下来。
   *
   * 客户端组件拿不到它 —— `site-settings.ts` 顶着 `server-only`。而**必须**由服务端
   * 给：这里原来直接调不传时区的 `formatDateTime`，服务端渲染时用服务器的时区、
   * 水合时用浏览器的，两者不同就是一次 hydration mismatch。
   */
  time: TimeContext;
  /**
   * 存储目标的 id 与名称，用于在详情里说明一个文件落在哪里。
   *
   * 由服务端页面查好递下来，因为本组件是客户端组件，够不着存储目标表。只取展示要用
   * 的两列，endpoint 与桶名留在服务端。
   */
  storageTargets?: readonly { id: string; label: string }[];
  /**
   * 拖拽上传时可选的分类。
   *
   * 由服务端页面递下来：媒体页给全部分类，文件管理页同样给全部（文件可归到任意
   * 分类，分类只说明用途）。空数组时退回当前分类。
   */
  uploadCollections?: readonly { slug: string; label: string }[];
}) {
  const router = useRouter();
  const toast = useToast();
  const modal = useModal();

  /** 第一页之外、由「加载更多」追加进来的部分。与 `initialItems` 同形，含直链。 */
  const [extraItems, setExtraItems] = React.useState<MediaListItem[]>([]);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [uploading, setUploading] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);

  const [selecting, setSelecting] = React.useState(false);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());

  const inputId = `media-upload-${collectionSlug}`;

  const items = React.useMemo(
    () => [...initialItems, ...extraItems],
    [initialItems, extraItems],
  );

  const remaining = Math.max(total - items.length, 0);

  /** 增删之后：丢掉追加的页，让服务端重新给第一页。 */
  const resync = React.useCallback(() => {
    setExtraItems([]);
    setSelected(new Set());
    router.refresh();
  }, [router]);

  /* ------------------------------ 上传 ------------------------------ */

  /**
   * 拖拽上传前先问落点。
   *
   * 拖进来的文件原本直接落到当前分类与存储层默认目标：站主拖完才知道文件去了哪，也不
   * 能在同一次操作里改。改成先选分类与存储目标再上传，参数仍走既有上传动作的
   * MEDIA_COLLECTION_FIELD 与 MEDIA_TARGET_FIELD。
   *
   * 返回 null 表示站主取消；此时不上传，也不留任何副作用。
   */
  async function chooseUploadDestination(): Promise<{
    collectionSlug: string;
    target: string;
  } | null> {
    const asked = await listUploadTargetsAction(false);

    if (!asked.ok) {
      toast.error("无法读取上传位置", asked.message);
      return null;
    }

    /*
      「不指定」是一个合法选项：存储层会取第一个可用目标。把默认项放在最前面，站主
      不改也能直接确认，与既有上传按钮的行为一致。
    */
    const targetOptions = [
      { value: "", label: "默认（由存储层选择）" },
      ...asked.data.options.map((option) => ({
        value: option.id === null ? MEDIA_TARGET_LOCAL : option.id,
        label:
          option.access === "private"
            ? `${option.label}（私有读写）`
            : `${option.label}（公有读）`,
      })),
    ];

    const collectionOptions =
      uploadCollections.length > 0
        ? uploadCollections
        : [{ slug: collectionSlug, label: collectionLabel }];

    const result = await modal.open({
      size: "md",
      variant: "form",
      title: "选择上传位置",
      description: "拖入的文件会按此处选择上传；确认后开始。",
      fields: [
        {
          type: "select",
          name: "collection",
          label: "分类",
          defaultValue: collectionSlug,
          options: collectionOptions.map((option) => ({
            value: option.slug,
            label: option.label,
          })),
          description: "分类说明文件是干什么用的。",
        },
        {
          type: "select",
          name: "target",
          label: "存储目标",
          defaultValue: "",
          options: targetOptions,
          description: "默认由存储层取第一个可用目标；私有目标只能由本站读取。",
        },
      ],
      primaryLabel: "开始上传",
    });

    if (result.action !== "primary" || result.values === undefined) {
      return null;
    }

    return {
      collectionSlug: result.values.collection ?? collectionSlug,
      target: result.values.target ?? "",
    };
  }

  /** 拖拽入口：先选落点，再走统一的上传流程。 */
  async function uploadFromDrop(files: FileList | File[]) {
    if (!allowUpload) return;

    const list = Array.from(files);
    if (list.length === 0) return;

    const destination = await chooseUploadDestination();
    if (destination === null) return;

    await handleFiles(list, destination);
  }

  async function handleFiles(
    files: FileList | File[],
    destination?: { collectionSlug: string; target: string },
  ) {
    // 不允许上传时连拖放也一并关掉 —— 拖进来一个文件却什么也不发生，比没有拖放更让人
    // 困惑。这里的判断与下面那个条件渲染是同一个开关。
    if (!allowUpload) return;

    const list = Array.from(files);
    if (list.length === 0) return;

    const collection = destination?.collectionSlug ?? collectionSlug;

    setUploading((n) => n + list.length);

    await Promise.all(
      list.map(async (file) => {
        try {
          const probe = await probeMediaFile(file);

          const data = new FormData();
          data.set(MEDIA_FILE_FIELD, file);
          data.set(MEDIA_COLLECTION_FIELD, collection);
          if (destination !== undefined) {
            data.set(MEDIA_TARGET_FIELD, destination.target);
          }
          appendProbe(data, probe);

          const result = await uploadMediaAction(data);

          if (result.ok) toast.success("上传成功", file.name);
          else toast.error(`上传失败：${file.name}`, result.message);
        } finally {
          setUploading((n) => n - 1);
        }
      }),
    );

    resync();
  }

  /* --------------------------- 加载更多 --------------------------- */

  async function loadMore() {
    setLoadingMore(true);
    try {
      const result = await loadMediaPageAction({
        collectionSlug,
        kind,
        offset: items.length,
        limit: PAGE_SIZE,
      });

      if (result.ok) setExtraItems((previous) => [...previous, ...result.data.items]);
      else toast.error("加载失败", result.message);
    } finally {
      setLoadingMore(false);
    }
  }

  /* ---------------------------- 选择 ---------------------------- */

  const toggleSelected = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const exitSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  /* ---------------------------- 删除 ---------------------------- */

  /** 单个删除。确认弹窗与批量走同一条路径，措辞略有不同。 */
  async function confirmDeleteOne(item: Media) {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: `删除「${item.filename}」？`,
      description: "此操作不可撤销。",
      primaryLabel: "确认删除",
    });

    if (!confirmed) return;

    const removed = await deleteMediaAction(item.id);
    if (removed.ok) toast.success("已删除", item.filename);
    else toast.error("删除失败", removed.message);

    resync();
  }

  async function confirmDeleteSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;

    const confirmed = await modal.confirm({
      variant: "warning",
      title: `删除选中的 ${ids.length} 个文件？`,
      description: "此操作不可撤销。",
      primaryLabel: `删除 ${ids.length} 个文件`,
    });

    if (!confirmed) return;

    const result = await deleteMediaBatchAction(ids);

    if (!result.ok) {
      toast.error("删除失败", result.message);
    } else if (result.data.failed > 0) {
      // 部分失败要说清楚，而不是笼统一句「操作失败」—— 用户需要知道还剩几个。
      toast.error(
        "部分删除失败",
        `已删除 ${result.data.deleted} 个，${result.data.failed} 个未能删除。`,
      );
    } else {
      toast.success(`已删除 ${result.data.deleted} 个文件`);
    }

    exitSelecting();
    resync();
  }

  /* --------------------------- 详情弹窗 --------------------------- */

  async function openDetail(item: MediaListItem) {
    const result = await modal.open({
      size: "lg",
      variant: "form",
      title: displayLabelOf(item),
      description: "编辑显示名、替代文本与适龄档位。",
      content: (
        <MediaDetail media={item} time={time} storageTargets={storageTargets} />
      ),
      fields: [
        {
          type: "text",
          name: "displayName",
          label: "显示名",
          defaultValue: item.displayName,
          placeholder: item.filename,
          description:
            "列表与选择器里显示的名字。留空表示沿用原始文件名；下载仍使用原始文件名。",
        },
        {
          type: "textarea",
          name: "alt",
          label: "替代文本",
          defaultValue: item.alt,
          rows: 2,
          placeholder: "描述该图片的内容。装饰性图片可留空。",
          description: "留空表示该图片纯粹为装饰。",
        },
        {
          type: "select",
          name: "ageRating",
          label: "适龄档位",
          defaultValue: item.ageRating,
          options: AGE_RATINGS.map((rating) => ({
            value: rating.id,
            label: rating.label,
          })),
          description: "选择 16+ 及以上时，该文件在任何位置均将先行模糊处理。",
        },
      ],
      primaryLabel: "保存",
      secondaryLabel: "删除",
      // 「次要」说的是位置，不是危害程度。删除画成描边按钮会和「取消」长得一样。
      secondaryVariant: "destructive",
    });

    if (result.action === "primary") {
      const saved = await updateMediaMetaAction({
        id: item.id,
        displayName: result.values?.displayName ?? "",
        alt: result.values?.alt ?? "",
        ageRating: (result.values?.ageRating ?? "all") as AgeRating,
      });

      if (saved.ok) toast.success("已保存");
      else toast.error("保存失败", saved.message);

      router.refresh();
      return;
    }

    if (result.action === "secondary") await confirmDeleteOne(item);
  }

  /* ------------------------------ 渲染 ------------------------------ */

  return (
    <div className="space-y-4">
      {/* ── 工具条 ─────────────────────────────────────────────────── */}
      <div className="console-toolbar flex flex-wrap items-center gap-2 rounded-xl px-3 py-2">
        {allowUpload ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading > 0 || selecting}
              nativeButton={false}
              render={<label htmlFor={inputId} className="cursor-pointer" />}
            >
              {/*
                上传中只留一个环，不显示文字：进度本身比「上传中…」更直接，
                按钮宽度也不会随上传个数变化。读屏文案由 UploadRing 的 status 提供。
              */}
              {uploading > 0 ? (
                <UploadRing label={`正在上传 ${uploading} 个文件`} />
              ) : (
                <UploadIcon />
              )}
              {uploading > 0 ? null : `上传到${collectionLabel}`}
            </Button>

            <input
              id={inputId}
              type="file"
              multiple
              /*
                ⚠️ 不要写回一个常量。

                它先前写死在这里，列的是图片与视频那七个 MIME —— 于是站主在设置里
                放行了 zip 之后，这个框仍然只让他挑图片和视频，他选不出一个 zip。

                📌 `undefined` 会整个去掉这个属性（一个真值判断不算数的地方：
                这里用的是三元，见上面那个 prop 的注释）。
              */
              accept={accept ?? undefined}
              className="sr-only"
              onChange={(event) => {
                if (event.target.files) void handleFiles(event.target.files);
                // 重置，否则同一个文件选第二次不会再触发。
                event.target.value = "";
              }}
            />
          </>
        ) : null}

        {items.length > 0 ? (
          selecting ? (
            <>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={selected.size === 0}
                onClick={() => void confirmDeleteSelected()}
              >
                <Trash2Icon />
                删除选中（{selected.size}）
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={exitSelecting}>
                <XIcon />
                取消
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelecting(true)}
            >
              <CheckIcon />
              批量选择
            </Button>
          )
        ) : null}

        <p className="ml-auto text-xs text-muted-foreground">
          {items.length} / {total} 个文件
        </p>
      </div>

      {/* ── 只读分类的说明 ─────────────────────────────────────────── */}
      {!allowUpload ? (
        <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {collectionLabel}不支持上传；仅可查看、编辑元数据与删除。
        </p>
      ) : null}

      {/*
        拖放区覆盖**整个下方区域**，包括网格与空状态。

        文件拖到哪儿都该被接住。一个只在特定小方块里生效的拖放区，用户试两次就会放弃，
        而「拖到任意位置都行」这件事没有任何地方需要说明。
      */}
      <div
        onDragOver={(event) => {
          if (!allowUpload) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void uploadFromDrop(event.dataTransfer.files);
        }}
        className={cn(
          "relative rounded-xl transition-colors",
          /*
            撑起一个最小高度。

            文件少的时候，整块区域只有一两行缩略图，拖放的目标区就变得又矮又难瞄准 ——
            而「拖进来」正是这一页最主要的入口。撑住高度之后，无论有几张图，目标区都一样大。
          */
          "min-h-[26rem]",
          dragging && allowUpload && "bg-primary/5 ring-2 ring-primary/40 ring-offset-2",
        )}
      >
        {items.length === 0 ? (
          <div className="grid h-full min-h-[26rem] place-items-center rounded-xl border border-dashed border-border/70 bg-card px-6 text-center">
            <p className="text-sm text-muted-foreground">
              {allowUpload
                ? "此处尚无文件。可上传或拖入文件。"
                : `${collectionLabel}中尚无文件。`}
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.map((item) => (
              <li key={item.id}>
                <MediaCard
                  media={item}
                  onDelete={() => void confirmDeleteOne(item)}
                  selecting={selecting}
                  selected={selected.has(item.id)}
                  onActivate={() =>
                    selecting ? toggleSelected(item.id) : void openDetail(item)
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ── 加载更多 ───────────────────────────────────────────────── */}
      {remaining > 0 ? (
        <div className="flex justify-center pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? <Loader2Icon className="animate-spin" /> : null}
            {loadingMore ? "加载中…" : `加载更多（剩余 ${remaining}）`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 网格里的一张                                                                 */
/* -------------------------------------------------------------------------- */

const IMAGE_DOWNLOAD_BUFFER_LIMIT = 100 * 1024 * 1024;

async function downloadLibraryImage(src: string, filename: string) {
  const url = new URL(src, window.location.href);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("图片地址无效");

  const link = document.createElement("a");
  link.download = filename;
  if (url.origin === window.location.origin) {
    link.href = url.href;
    link.click();
    return;
  }

  // 跨域地址上的 download 属性会被浏览器忽略，先读取允许跨域访问的图片。
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(url, { credentials: "omit", signal: controller.signal });
    if (!response.ok || !response.body) throw new Error("图片请求未成功");

    let bytes = 0;
    const bounded = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, stream) {
          bytes += chunk.byteLength;
          if (bytes > IMAGE_DOWNLOAD_BUFFER_LIMIT) throw new Error("图片超过下载缓冲上限");
          stream.enqueue(chunk);
        },
      }),
    );
    const objectUrl = URL.createObjectURL(await new Response(bounded).blob());
    link.href = objectUrl;
    try {
      link.click();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
    }
  } finally {
    window.clearTimeout(timer);
  }
}

function ImageCardMenu({
  media,
  onDelete,
  children,
}: {
  media: Media;
  onDelete: () => void;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const url = useMediaUrl(media.url);
  const [downloading, setDownloading] = React.useState(false);

  async function download() {
    setDownloading(true);
    try {
      await downloadLibraryImage(url, media.filename);
    } catch {
      toast.error("下载图片失败", "可在新标签页打开原图后尝试保存。");
    } finally {
      setDownloading(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("图片地址已拷贝");
    } catch {
      toast.error("拷贝图片地址失败");
    }
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
          <ExternalLinkIcon />新标签页打开
        </ContextMenuItem>
        <ContextMenuItem disabled={downloading} onClick={() => void download()}>
          <DownloadIcon />下载图片
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void copy()}>
          <CopyIcon />拷贝图片地址
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={onDelete}>
          <Trash2Icon />删除图片
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function MediaCard({
  media,
  selecting,
  selected,
  onActivate,
  onDelete,
}: {
  media: Media;
  selecting: boolean;
  selected: boolean;
  onActivate: () => void;
  onDelete: () => void;
}) {
  const isVideo = media.mimeType.startsWith("video/");

  /*
    ⚠️ 「这是不是媒体」与「这是不是视频」是**两个**判断，不能用一个 `startsWith`。

    先前这里只有 `isVideo`，其余一律当图片 —— 于是一个 `.zip` 会渲染成一个加载失败
    的 `<img>`，看上去就是一块破损的方块。判据用 `isMediaMime()`：它按 MIME 前缀
    分图片与视频，其余都算**文件**。
  */
  const isMedia = isMediaMime(media.mimeType);

  const button = (
    <button
      type="button"
      onClick={onActivate}
      aria-pressed={selecting ? selected : undefined}
      className={cn(
        "group block w-full overflow-hidden rounded-xl border bg-card text-left transition-colors",
        selected
          ? "border-primary ring-2 ring-primary/40"
          : "border-border/70 hover:border-border hover:bg-muted/40",
      )}
    >
      <div className="relative">
        {/*
          适龄遮罩包住缩略图本身。列表里的读者只是划过，所以用两秒倒计时那种交互
          （`AgeMaskThumb`），而不是详情页那个按钮。
        */}
        <AgeMaskThumb
          rating={media.ageRating}
          className="aspect-square bg-muted/60"
        >
          <Thumb media={media} isVideo={isVideo} isMedia={isMedia} />
        </AgeMaskThumb>

        {/* 外链来源角标。勾选角标在左上，这一个在右下，两者不抢位置。 */}
        <MediaSourceBadge source={mediaSourceOf(media)} />

        {selecting ? (
          <span
            aria-hidden
            className={cn(
              "absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-md border backdrop-blur-sm transition-colors",
              selected
                ? "border-primary bg-primary text-primary-foreground"
                : "border-white/70 bg-black/35",
            )}
          >
            {selected ? <CheckIcon className="size-3" /> : null}
          </span>
        ) : null}
      </div>

      <span className="block px-2.5 py-2">
        <span className="flex items-center gap-1.5">
          {/*
            ⚠️ 图标只有两种情形给：视频，以及**文件**。

            图片不给 —— 它的缩略图就在上面，再配一个图标是重复。视频与文件没有
            缩略图，那一行字前面就需要一个东西说明它是什么。
          */}
          {isVideo ? (
            <FileVideoIcon className="size-3 shrink-0 text-muted-foreground" />
          ) : null}
          {!isMedia ? (
            <FileKindIcon
              filename={media.filename}
              className="size-3 shrink-0"
            />
          ) : null}
          <span className="truncate text-xs font-medium">
            {displayLabelOf(media)}
          </span>
        </span>
        <span className="mt-0.5 block text-[10px] text-muted-foreground">
          {formatBytes(media.sizeBytes)}
          {media.width && media.height ? ` · ${media.width}×${media.height}` : ""}
          {media.durationSeconds !== null
            ? ` · ${media.durationSeconds.toFixed(1)}s`
            : ""}
        </span>
      </span>
    </button>
  );
  return media.mimeType.toLowerCase().startsWith("image/") ? (
    <ImageCardMenu media={media} onDelete={onDelete}>{button}</ImageCardMenu>
  ) : button;
}

/**
 * 缩略图，以及它加载完成之前的占位。
 *
 * 骨架屏用 `animate-pulse` —— 项目里那条 `html[data-skeleton="off"] .animate-pulse`
 * 的规则会自动接管它（关掉骨架屏时把动画停掉、并把不透明度归零，也就是留白等待）。
 * 所以这里不需要知道设置是什么，用对了类名就跟着走。
 */
function Thumb({
  media,
  isVideo,
  isMedia,
}: {
  media: Media;
  isVideo: boolean;
  isMedia: boolean;
}) {
  const [loaded, setLoaded] = React.useState(false);
  const absoluteUrl = useMediaUrl(media.url);

  /*
    ── 文件没有缩略图，所以不给它一个「正在加载」的状态 ────────────────────
    `loaded` 对文件来说永远是 false（没有 `<img>` 或 `<video>` 去触发它），于是
    那块骨架屏会一直闪 —— 一个永远在加载、永远加载不完的方块。文件走一条没有加载
    态的分支，把这件事绕开。
  */
  if (!isMedia) {
    return <FileTile filename={media.filename} />;
  }

  return (
    <>
      {!loaded ? (
        <span
          aria-hidden
          className="absolute inset-0 animate-pulse bg-muted-foreground/15"
        />
      ) : null}

      {isVideo ? (
        /*
          视频只取元数据，不下载内容 —— 一屏几十个视频如果各自开始缓冲，这个页面会同时
          开几十路请求。`preload="metadata"` 让浏览器只拉文件头。
        */
        <video
          src={absoluteUrl}
          muted
          playsInline
          preload="metadata"
          onLoadedData={() => setLoaded(true)}
          className={cn(
            "size-full object-cover transition-opacity duration-(--duration-base)",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生，见 components/media 的说明
        <img
          src={absoluteUrl}
          alt={media.alt}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          // 已经缓存过的图片可能在挂载时就完成加载，`onLoad` 不会再来一次。
          ref={(node) => {
            if (node?.complete) setLoaded(true);
          }}
          className={cn(
            "size-full object-cover transition-opacity duration-(--duration-base)",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </>
  );
}

/**
 * 详情里给非媒体文件看的那一块。
 *
 * 它替代的是「预览」—— 一个附件没有可预览的画面。所以这里给的是**能做的事**：
 * 一个下载入口，和一句它到底是什么。
 */
function FileDetailPanel({ media }: { media: Media }) {
  const { color, glyph } = fileAppearance(media.filename);
  const absoluteUrl = useMediaUrl(media.url);
  const Icon = FILE_GLYPHS[glyph];

  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8">
      <Icon className={cn("size-12", fileColorClass(color))} />

      <div className="text-center">
        <p className="text-sm font-medium break-all">{displayLabelOf(media)}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {fileBadgeText(media.filename)} · {formatBytes(media.sizeBytes)}
        </p>
      </div>

      <a
        href={absoluteUrl}
        download={media.filename}
        className="rounded-lg border border-border px-3 py-1.5 text-xs transition-colors hover:bg-muted/60"
      >
        下载
      </a>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 详情弹窗里的那块只读信息                                                      */
/* -------------------------------------------------------------------------- */

function MediaDetail({
  media,
  time,
  storageTargets,
}: {
  media: MediaListItem;
  time: TimeContext;
  storageTargets: readonly { id: string; label: string }[];
}) {
  const meta = ageRatingMeta(media.ageRating);

  /*
    字节落在哪里。三条判据，次序不能换：

      1. 来源是 external 就先判外链 —— 外链行的 backendId 恒为 null，先判 backendId
         会把外链显示成本机存储；
      2. backendId 为空是本机存储（本站磁盘）；
      3. 其余查目标名。

    存储位置一格回答「文件存在哪里」，地址一格回答「从哪儿取」。
  */
  const external = mediaSourceOf(media) === "external";
  const absoluteUrl = useMediaUrl(media.url);

  /*
    「访问地址」一格显示哪个值：
    公有读目标上的本站上传（服务端算好的 directUrl）给源对象直链，即字节本身的地址；
    站主复用图片时复制该地址，不受站点域名或本站读取端点影响，属后台管理用途。

    其余保持原行为：本机与私有目标给本站映射出来的 /uploads 地址（私有目标的对象地址
    需要签名，裸地址无法读取），外链用其原本地址。

    预览、缩略图与下载一律不走该地址，仍走站内地址：直链不继承本站的响应头
    （nosniff、sandbox CSP），不应成为站内内容的加载入口。
  */
  const accessUrl = useMediaUrl(media.directUrl ?? media.url);

  const storageLabel = external
    ? "外部链接"
    : media.backendId === null
      ? "本机存储"
      : (storageTargets.find((target) => target.id === media.backendId)?.label ??
        "未知目标");

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-lg border border-border/70 bg-muted/40">
        {/*
          ⚠️ 三段，不是两段。

          这里先前只分视频与「其余都当图片」，于是打开一个 `.zip` 的详情会看到
          一张破损的 `<img>` —— 而文件名、体积、类型那几行明明都是对的，看起来像
          「这张图坏了」而不是「这个东西不是图」。

          非媒体走第三支：一块说明它是什么的色板，加一个**下载**入口。附件没有
          可预览的画面，能做的实事是让人把它拿走。
        */}
        {!isMediaMime(media.mimeType) ? (
          <FileDetailPanel media={media} />
        ) : media.mimeType.startsWith("video/") ? (
          <video
            src={absoluteUrl}
            controls
            muted
            playsInline
            preload="metadata"
            className="mx-auto max-h-72 w-full object-contain"
          />
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生，见 components/media 的说明 */}
            <img
              src={absoluteUrl}
              alt={media.alt}
              className="mx-auto max-h-72 object-contain"
            />
            {/*
              图块右下角的云朵角标：与网格用的是同一个组件、同一条判据。只放在图片
              这一支 —— 视频的右下角被播放控件占着，附件一支无画面可挂。详情里
              「存储位置」一行与角标说的是同一件事，角标只是它在画面上的回声，所以
              label 直接用存储位置一行算出来的字，少一处各写一份文案。
            */}
            <MediaSourceBadge
              source={mediaSourceOf(media)}
              label={storageLabel}
            />
          </>
        )}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <Detail label={media.directUrl === null ? "访问地址" : "源地址"}>
          {/*
            地址可长到换行，复制按钮要留在同一行右侧而不是被挤到下一行；
            所以外层用 flex，地址那侧 min-w-0 才允许收缩换行。
            按钮的 label 单独写，因为同一个详情里可能还有别的复制点。
          */}
          <span className="flex items-start gap-1">
            <a
              href={accessUrl}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 font-mono break-all text-primary hover:underline"
            >
              {accessUrl}
            </a>
            <CopyButton
              value={accessUrl}
              label={media.directUrl === null ? "复制访问地址" : "复制源地址"}
              className="shrink-0"
            />
          </span>
          {media.directUrl === null ? null : (
            /*
              说明地址与站内地址形状不同的原因。缺该说明时，站主容易把「地址变了」
              当成故障，或把直链当成可公开引用的站内地址。
            */
            <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
              公有读存储目标上的源对象直链，供后台复用图片；预览、下载与前台访客仍走站内地址。
            </span>
          )}
        </Detail>
        <Detail label="存储位置">
          <Badge variant="secondary">
            {/* 外链与对象存储都用云朵，本机用硬盘，与图块角标同一套图标语义。 */}
            {external || media.backendId !== null ? (
              <HardDriveIcon aria-hidden />
            ) : (
              <CloudIcon aria-hidden />
            )}
            {storageLabel}
          </Badge>
        </Detail>
        <Detail label="文件名">{media.filename}</Detail>
        <Detail label="文件类型">
          {media.mimeType}
        </Detail>
        <Detail label="文件大小">{formatBytes(media.sizeBytes)}</Detail>
        {media.width && media.height ? (
          <Detail label="尺寸">
            {media.width} × {media.height}
          </Detail>
        ) : null}
        {media.durationSeconds !== null ? (
          <Detail label="时长">
            {media.durationSeconds.toFixed(2)} 秒
          </Detail>
        ) : null}
        <Detail label="当前适龄">{meta.label}</Detail>
        <Detail label="上传时间">
          {formatDateTime(media.createdAt, time)}
        </Detail>
      </dl>
    </div>
  );
}

function Detail({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-words", mono && "font-mono")}>
        {children}
      </dd>
    </>
  );
}
