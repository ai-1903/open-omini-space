"use client";

import {
  Loader2Icon,
  MapPinIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { MediaGalleryModal } from "@/components/media/media-gallery-modal";
import { ModalPresence } from "@/components/ui/modal-presence";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Textarea } from "@/components/ui/textarea";
import {
  addPhotosAction,
  deletePhotoAction,
  updatePhotoAction,
} from "@/lib/actions/gallery";
import type { GalleryPhotoContract } from "@/lib/data/collections";
import { CLOUD_APP_ID } from "@/lib/cloud/app-id";
import { requestCurrentPosition, requestMapData } from "@/lib/location/gateway";

/**
 * ISO 时间转 `datetime-local` 的输入值。
 *
 * 输入框只认本地时间字符串（`YYYY-MM-DDTHH:mm`），而契约给的是 ISO（UTC）。按
 * 浏览器所在时区换算：站主看到的是本机时钟上的时刻，提交时再换回 ISO。
 */
function toLocalInputValue(iso: string | null): string {
  if (iso === null) return "";

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const pad = (value: number) => String(value).padStart(2, "0");

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 后台的相册管理。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  「添加照片」走的是**相册选择器**，不是文件上传框
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-12：「用户可以选择相册里的照片（调用相册选择器）或上传
 * （调用相册选择器），总之这个功能只需要调用相册选择器传过来照片」。
 *
 * 所以这里只有一个按钮，打开的是 `MediaGalleryModal`（多选）—— 它**自己**
 * 同时提供「挑已有的」与「传新的」两条路（见那个组件的实现）。于是相册这
 * 一侧不需要写任何上传逻辑，连一个文件输入框都不该有：多一个上传入口就多一处
 * 格式与大小校验要跟上（而那一套现在住在「设置 → 文件 → 媒体管理」里）。
 */
export function GalleryManager({
  photos,
}: {
  photos: readonly GalleryPhotoContract[];
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();
  const [picking, setPicking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);

  async function add(mediaIds: string[]) {
    setPicking(false);
    setBusy(true);
    try {
      const result = await addPhotosAction(mediaIds);

      if (!result.ok) {
        toast.error("添加失败", result.message);
        return;
      }

      const { added, skipped, failed } = result.data;
      /*
        把「加了几张、跳过几张、哪几张没成」**逐条说清**，而不是一句笼统的
        「操作完成」—— 站长选了十张，其中两张失败时，他需要知道是哪两张。
        跳过的那几张通常是他自己已经加过的，值得说一句免得他以为漏了。
      */
      toast.success(
        `已添加 ${added} 张${skipped > 0 ? `，${skipped} 张已在相册里` : ""}`,
      );

      if (failed.length > 0) {
        toast.error(`${failed.length} 张没能处理`, failed[0]!.message);
      }

      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function save(input: {
    id: string;
    title: string;
    description: string;
    tags: string;
    takenAt: string;
    locationName: string;
    latitude: number | null;
    longitude: number | null;
  }) {
    /*
      ⚠️ 标签在这里才切分：**界面负责「用户怎么写的」，服务层负责「存什么」**。
      逗号、顿号、空格都是常见的分隔习惯，而这三种写法只在这一层看得到。
    */
    const tags = [
      ...new Set(
        input.tags
          .split(/[,，、\s]+/)
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0),
      ),
    ];

    const result = await updatePhotoAction({ ...input, tags });

    if (!result.ok) {
      toast.error("保存失败", result.message);
      return;
    }

    toast.success("已保存");
    setEditing(null);
    router.refresh();
  }

  async function remove(photo: GalleryPhotoContract) {
    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "从相册里移除这张照片？",
      description: "原始文件保留于媒体库，不会被删除。",
      content: (
        <p className="text-sm text-muted-foreground">
          {photo.title || "未命名照片"}。此操作仅从相册移除，缩略图一并删除。
        </p>
      ),
      primaryLabel: "移除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    const result = await deletePhotoAction(photo.id);
    if (!result.ok) {
      toast.error("移除失败", result.message);
      return;
    }

    toast.success("已从相册移除");
    setEditing((current) => (current === photo.id ? null : current));
    router.refresh();
  }

  const editingPhoto = React.useMemo(
    () => (editing ? photos.find((item) => item.id === editing) ?? null : null),
    [editing, photos],
  );

  return (
    <div className="space-y-4">
      <div className="console-toolbar sticky top-14 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 px-4 py-2.5 shadow-[0_1px_2px_oklch(0_0_0/4%)]">
        <p className="text-sm text-muted-foreground">
          共 {photos.length} 张。点击任意照片可在右侧抽屉编辑信息；前台首页显示最新 7 张。
        </p>
        <Button onClick={() => setPicking(true)} disabled={busy}>
          <PlusIcon data-icon="inline-start" />
          添加照片
        </Button>
      </div>

      {photos.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/70 bg-card px-4 py-12 text-center text-sm text-muted-foreground">
          相册为空。选择「添加照片」可从媒体库选取已有文件，也可上传新文件。
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-0.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {photos.map((photo) => (
            <li key={photo.id} className="group relative aspect-square overflow-hidden bg-muted">
              <button
                type="button"
                onClick={() => setEditing(photo.id)}
                className="relative block size-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                aria-label={`编辑照片：${photo.title || "未命名照片"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.thumbUrl}
                  alt={photo.title || "相册里的照片"}
                  className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  loading="lazy"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/65 via-black/25 to-transparent px-2.5 pt-6 pb-2 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
                  <p className="truncate text-xs font-medium text-white">
                    {photo.title || "未填写标题"}
                  </p>
                  <p className="truncate text-[10px] tabular-nums text-white/75">
                    {photo.width} × {photo.height}
                    {photo.takenAt ? ` · ${photo.takenAt.slice(0, 10)}` : ""}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      <SideDrawer
        open={editingPhoto !== null}
        onOpenChange={(next) => {
          if (!next) setEditing(null);
        }}
        title={editingPhoto?.title || "编辑照片信息"}
        description={
          editingPhoto
            ? `${editingPhoto.width} × ${editingPhoto.height}${editingPhoto.takenAt ? ` · ${editingPhoto.takenAt.slice(0, 10)}` : ""}`
            : undefined
        }
        className="max-w-lg"
      >
        {editingPhoto ? (
          <div className="space-y-5">
            <div className="overflow-hidden border border-border/70 bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={editingPhoto.thumbUrl}
                alt={editingPhoto.title || "相册里的照片"}
                className="max-h-64 w-full object-contain"
              />
            </div>

            <EditForm
              key={editingPhoto.id}
              photo={editingPhoto}
              onCancel={() => setEditing(null)}
              onSave={(input) => void save(input)}
            />

            <div className="border-t border-border/60 pt-4">
              <Button
                type="button"
                variant="destructive"
                className="w-full"
                onClick={() => void remove(editingPhoto)}
              >
                <Trash2Icon data-icon="inline-start" />
                从相册移除这张照片
              </Button>
            </div>
          </div>
        ) : null}
      </SideDrawer>

      {/* 外面这层托住退场 —— 见 components/ui/modal-presence.tsx。 */}
      <ModalPresence>
        {picking ? (
          <MediaGalleryModal
            collectionLabel="相册"
            multiple
            imagesOnly
            privateAccess
            onPick={(picked) => void add(picked.map((item) => item.id))}
            onClose={() => setPicking(false)}
          />
        ) : null}
      </ModalPresence>
    </div>
  );
}

/** 标题 / 描述 / 标签。三个字段都是**人写的**，服务层一个都不生成。 */
function EditForm({
  photo,
  onCancel,
  onSave,
}: {
  photo: GalleryPhotoContract;
  onCancel: () => void;
  onSave: (input: {
    id: string;
    title: string;
    description: string;
    tags: string;
    takenAt: string;
    locationName: string;
    latitude: number | null;
    longitude: number | null;
  }) => void;
}) {
  const [title, setTitle] = React.useState(photo.title);
  const [description, setDescription] = React.useState(photo.description);
  const [tags, setTags] = React.useState(photo.tags.join(", "));
  const [takenAt, setTakenAt] = React.useState(toLocalInputValue(photo.takenAt));
  const [locationName, setLocationName] = React.useState(photo.locationName);
  /** 浏览器定位得到的坐标。未点过「使用当前位置」时为 null，保存时不改动已有坐标。 */
  const [coordinates, setCoordinates] = React.useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [locating, setLocating] = React.useState(false);
  /** 定位与反查的即时说明：失败原因写在此处，不弹窗、不阻止保存。 */
  const [locationNote, setLocationNote] = React.useState("");

  /**
   * 使用当前位置。
   *
   * 经位置网关取坐标（权限与拒绝由网关处理），再经网关的地图代理反查地址。任何一步失败都
   * 只写一行说明并保留手动输入：定位是便利，不是保存的前置条件。
   */
  async function locateCurrentPosition() {
    setLocating(true);
    setLocationNote("");

    try {
      const position = await requestCurrentPosition(CLOUD_APP_ID);
      setCoordinates({
        latitude: position.latitude,
        longitude: position.longitude,
      });

      try {
        const map = await requestMapData(CLOUD_APP_ID, {
          kind: "reverse",
          latitude: position.latitude,
          longitude: position.longitude,
        });
        const place = map.places[0];
        const name = [place?.name, place?.address]
          .filter((value): value is string => typeof value === "string" && value !== "")
          .join(" ");

        if (name === "") {
          setLocationName(
            `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`,
          );
          setLocationNote("地图无返回地址，已填入坐标，可手动改成地址。");
        } else {
          setLocationName(name);
          setLocationNote("已填入地图反查的地址，保存后前台显示。");
        }
      } catch {
        setLocationName(
          `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`,
        );
        setLocationNote("地图服务不可用，已填入坐标，可手动改成地址。");
      }
    } catch {
      setLocationNote("无法获取当前位置（可能未授权或设备不支持），请手动填写地址。");
    } finally {
      setLocating(false);
    }
  }

  const save = () =>
    onSave({
      id: photo.id,
      title,
      description,
      tags,
      takenAt,
      locationName,
      latitude: coordinates?.latitude ?? null,
      longitude: coordinates?.longitude ?? null,
    });

  /*
    ⚠️ 表单包起来之后，**回车天然就能保存** —— 前提是那个按钮是 `type="submit"`。

    站主 2026-09-13 报的「改完标题没法用回车直接保存」就是少了这一层：按钮是个
    普通的 `<Button onClick>`，而它默认的 `type` 在表单里才是 submit、
    在表单外什么都不是 —— 于是回车没有任何东西可触发。

    单行的「标题」与「标签」因此直接就通了；而「描述」是个 `Textarea`，
    回车在那里是**换行**（那是多行框该有的行为），所以它走 Ctrl/Cmd + Enter。
  */
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={`title-${photo.id}`} className="text-xs">
          标题
        </Label>
        <Input
          id={`title-${photo.id}`}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor={`desc-${photo.id}`} className="text-xs">
          描述
          <span className="ml-2 font-normal text-muted-foreground">
            按 Ctrl 或 ⌘ + 回车保存
          </span>
        </Label>
        <Textarea
          id={`desc-${photo.id}`}
          value={description}
          rows={2}
          onChange={(event) => setDescription(event.target.value)}
          onKeyDown={(event) => {
            /*
              多行框里的回车是换行 —— 而那是对的，一段描述本来就会有好几行。
              要在不牺牲换行的前提下给一个键盘的保存方式，就用修饰键：
              这也是编辑器与聊天框里同一条约定。
            */
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              save();
            }
          }}
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor={`taken-${photo.id}`} className="text-xs">
          拍摄时间
        </Label>
        <DatePicker
          id={`taken-${photo.id}`}
          withTime
          value={takenAt}
          onChange={setTakenAt}
          placeholder="选择拍摄时间"
        />
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          留空表示没有可展示的拍摄时间。只影响前台展示，不改原图里的 EXIF。
        </p>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={`location-${photo.id}`} className="text-xs">
            拍摄地点
          </Label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locating}
            onClick={() => void locateCurrentPosition()}
          >
            {locating ? (
              <Loader2Icon data-icon="inline-start" className="animate-spin" />
            ) : (
              <MapPinIcon data-icon="inline-start" />
            )}
            {locating ? "定位中…" : "使用当前位置"}
          </Button>
        </div>
        <Input
          id={`location-${photo.id}`}
          value={locationName}
          placeholder="例如：上海 · 外滩"
          onChange={(event) => setLocationName(event.target.value)}
        />
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          留空表示不记录。填写后前台灯箱的拍摄信息里显示一行；定位只用这一次，前台不触发定位。
        </p>
        {locationNote === "" ? null : (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {locationNote}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <Label htmlFor={`tags-${photo.id}`} className="text-xs">
          标签
        </Label>
        <Input
          id={`tags-${photo.id}`}
          value={tags}
          placeholder="用逗号分开"
          onChange={(event) => setTags(event.target.value)}
        />
      </div>

      <div className="flex items-center gap-1">
        {/* `type="submit"` 是回车能保存的那一半 —— 见上面那段。 */}
        <Button type="submit" size="sm">
          保存
        </Button>
        {/*
          ⚠️ `type="button"` 不是多余的：表单里的按钮**默认就是 submit**，
          不写这一条的话，「取消」会顺手把表单提交一遍 —— 而那时人以为自己取消了。
        */}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  );
}
