"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  FileAudioIcon,
  Loader2Icon,
  MusicIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SaveIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "motion/react";

import { useModal } from "@/components/feedback/modal";
import { usePickerBridge } from "@/components/media/use-picker";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createMusicTrack,
  deleteMusicTrack,
  deleteMusicTracks,
  fetchMusicTracks,
  reorderMusicTracks,
  setMusicTracksEnabled,
  updateMusicTrack,
} from "@/lib/actions/music";
import { EASE, motionDurationMs } from "@/lib/motion";
import type { MusicTrackDraft, MusicTrackView } from "@/lib/services/music";
import { cn } from "@/lib/utils";

/**
 * 音乐舱的曲目管理。
 *
 * 列表经已登记的分页动作 `fetchMusicTracks` 读取；写入分别经 create/update/delete
 * 三条动作，重排经 `reorderMusicTracks`。控制台可见停用曲目，前台只读取启用项。
 *
 * 重排在搜索结果里不可用：重排的请求体是全量 id 顺序，而搜索结果只是全量顺序的
 * 一段。搜索状态下禁用移动，清除搜索后可用。
 *
 * 行内试听用本地 audio 元素播放 `audioUrl`，不经过动作层，也不改变数据。
 */

const PAGE_SIZE = 20;
const LYRICS_MAX = 100_000;

const ENTER_S = motionDurationMs("--duration-slow", 300) / 1000;
const EXIT_S = motionDurationMs("--duration-base", 200) / 1000;
const SPRING = { type: "spring", stiffness: 380, damping: 34 } as const;
const RUBBER_SPRING = { stiffness: 300, damping: 30 } as const;
const RUBBER_MAX_PX = 64;
const RUBBER_DAMPING = 0.3;
const RUBBER_RELEASE_MS = 140;

type Draft = {
  title: string;
  artist: string;
  album: string;
  audioUrl: string;
  cover: string;
  lyrics: string;
  durationSeconds: string;
  sortOrder: string;
  enabled: boolean;
};

const EMPTY_DRAFT: Draft = {
  title: "",
  artist: "",
  album: "",
  audioUrl: "",
  cover: "",
  lyrics: "",
  durationSeconds: "0",
  sortOrder: "0",
  enabled: true,
};

const LYRICS_PLACEHOLDER = `[00:00.00] 第一句
[00:05.20] 第二句
[00:11.40] 第三句`;

function draftOf(track: MusicTrackView): Draft {
  return {
    title: track.title,
    artist: track.artist ?? "",
    album: track.album ?? "",
    audioUrl: track.audioUrl,
    cover: track.cover ?? "",
    lyrics: track.lyrics,
    durationSeconds: String(track.durationSeconds),
    sortOrder: String(track.sortOrder),
    enabled: track.enabled,
  };
}

function durationLabel(seconds: number): string {
  if (seconds <= 0) return "未知";
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function toNullable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * 滚动到边界时的橡皮筋位移。
 *
 * 列表是内部滚动容器：滚到顶继续向上、或滚到底继续向下时，按阻尼累积一个位移，
 * wheel 停止后由弹簧回到零。减弱动效或触控板缩放手势下不介入。触摸端沿用系统
 * 自身的 overscroll，不在此重复实现。
 */
function useRubberBand(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  const offset = useMotionValue(0);
  const spring = useSpring(offset, RUBBER_SPRING);

  React.useEffect(() => {
    if (!enabled) {
      offset.set(0);
      return;
    }

    const element = scrollRef.current;
    if (!element) return;

    let releaseTimer: number | null = null;

    const release = () => {
      if (releaseTimer !== null) window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => offset.set(0), RUBBER_RELEASE_MS);
    };

    const onWheel = (event: WheelEvent) => {
      // 触控板的双指缩放会带 ctrlKey，不作为滚动处理。
      if (event.ctrlKey) return;

      const atTop = element.scrollTop <= 0;
      const atBottom =
        element.scrollTop + element.clientHeight >=
        element.scrollHeight - 1;
      const overTop = event.deltaY < 0 && atTop;
      const overBottom = event.deltaY > 0 && atBottom;

      if (!overTop && !overBottom) {
        if (Math.abs(offset.get()) > 0.1) offset.set(0);
        return;
      }

      event.preventDefault();

      // 向上越界（deltaY 为负）时内容向下让，向下越界时内容向上让。
      const next = offset.get() - event.deltaY * RUBBER_DAMPING;
      offset.set(Math.max(-RUBBER_MAX_PX, Math.min(RUBBER_MAX_PX, next)));
      release();
    };

    element.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      element.removeEventListener("wheel", onWheel);
      if (releaseTimer !== null) window.clearTimeout(releaseTimer);
      offset.set(0);
    };
  }, [enabled, offset, scrollRef]);

  return spring;
}

export function MusicManager({
  initialItems,
  initialCursor,
  enabled,
}: {
  initialItems: MusicTrackView[];
  initialCursor: string | null;
  /** 启用开关的当前值。关闭时页面给出说明，曲目仍可维护。 */
  enabled: boolean;
}) {
  const toast = useToast();
  const modal = useModal();
  const reduceMotion = useReducedMotion();

  const [items, setItems] = React.useState(initialItems);
  const [cursor, setCursor] = React.useState(initialCursor);
  const [keyword, setKeyword] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>(
    {},
  );
  const [pending, setPending] = React.useState(false);
  const [reordering, setReordering] = React.useState(false);

  const [previewId, setPreviewId] = React.useState<string | null>(null);
  const [previewSrc, setPreviewSrc] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(false);

  /* 批量操作：选择态是 UI 状态，提交后重新读取列表。 */
  const [selecting, setSelecting] = React.useState(false);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [batchPending, setBatchPending] = React.useState(false);

  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const rubber = useRubberBand(scrollRef, !reduceMotion);

  const matching = keyword.trim() === "" ? undefined : keyword.trim();
  const sorted = keyword.trim() === "";
  const lyricsLength = draft?.lyrics.length ?? 0;
  const lyricsOver = lyricsLength > LYRICS_MAX;

  const groups = [
    { id: "enabled", label: "已启用", items: items.filter((item) => item.enabled) },
    {
      id: "disabled",
      label: "已停用",
      items: items.filter((item) => !item.enabled),
    },
  ].filter((group) => group.items.length > 0);

  function patchDraft(patch: Partial<Draft>) {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  function toggleSelected(id: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exitSelecting() {
    setSelecting(false);
    setSelected(new Set());
  }

  async function batchSetEnabled(nextEnabled: boolean) {
    if (selected.size === 0 || batchPending) return;

    setBatchPending(true);
    const result = await setMusicTracksEnabled({
      for: [...selected],
      to: nextEnabled,
    });
    setBatchPending(false);

    if (!result.ok) {
      toast.error("批量操作失败", result.message);
      return;
    }

    toast.success(`已${nextEnabled ? "启用" : "停用"} ${result.data.updated} 首`);
    exitSelecting();
    await loadFirst(keyword);
  }

  async function batchDelete() {
    if (selected.size === 0 || batchPending) return;

    const confirmed = await modal.confirm({
      variant: "warning",
      title: `删除选中的 ${selected.size} 首曲目？`,
      description: "曲目与歌词会一起删除，无法撤销。",
      primaryLabel: "删除",
      cancelLabel: "取消",
    });
    if (!confirmed) return;

    setBatchPending(true);
    const result = await deleteMusicTracks({ for: [...selected] });
    setBatchPending(false);

    if (!result.ok) {
      toast.error("批量删除失败", result.message);
      return;
    }

    toast.success(`已删除 ${result.data.updated} 首`);
    exitSelecting();
    await loadFirst(keyword);
  }

  async function loadFirst(nextMatching: string) {
    setLoading(true);
    setError(null);

    const result = await fetchMusicTracks({
      matching: nextMatching.trim() === "" ? undefined : nextMatching.trim(),
      limit: PAGE_SIZE,
    });

    setLoading(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setItems(result.data.items);
    setCursor(result.data.nextCursor);
    exitSelecting();
  }

  async function loadMore() {
    if (cursor === null) return;

    setLoading(true);
    setError(null);

    const result = await fetchMusicTracks({
      matching,
      limit: PAGE_SIZE,
      cursor,
    });

    setLoading(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setItems((previous) => [...previous, ...result.data.items]);
    setCursor(result.data.nextCursor);
  }

  function stopPreview() {
    setPreviewId(null);
    setPreviewSrc(null);
    setPlaying(false);
  }

  function togglePreview(track: MusicTrackView) {
    if (previewId === track.id) {
      stopPreview();
      return;
    }

    setPreviewId(track.id);
    setPreviewSrc(track.audioUrl);
  }

  async function save() {
    if (!draft) return;

    const payload: MusicTrackDraft = {
      title: draft.title.trim(),
      artist: toNullable(draft.artist),
      album: toNullable(draft.album),
      audioUrl: draft.audioUrl.trim(),
      cover: toNullable(draft.cover),
      lyrics: draft.lyrics,
      durationSeconds: Math.max(
        0,
        Number.parseInt(draft.durationSeconds, 10) || 0,
      ),
      sortOrder: Number.parseInt(draft.sortOrder, 10) || 0,
      enabled: draft.enabled,
    };

    setPending(true);
    setFieldErrors({});

    try {
      const result = editingId
        ? await updateMusicTrack({ for: editingId, with: payload })
        : await createMusicTrack({ with: payload });

      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? {});
        toast.error("保存失败", result.message);
        return;
      }

      toast.success(editingId ? "曲目已更新" : "曲目已添加");
      setDraft(null);
      setEditingId(null);
      await loadFirst(keyword);
    } finally {
      setPending(false);
    }
  }

  async function toggle(track: MusicTrackView) {
    const result = await updateMusicTrack({
      for: track.id,
      with: { enabled: !track.enabled },
    });

    if (!result.ok) {
      toast.error("操作失败", result.message);
      return;
    }

    setItems((previous) =>
      previous.map((item) =>
        item.id === track.id ? { ...item, enabled: !track.enabled } : item,
      ),
    );
  }

  async function remove(track: MusicTrackView) {
    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: "删除曲目？",
      description: "删除后不可恢复，前台立即停止呈现该曲目。",
      content: <p className="text-muted-foreground">{track.title}</p>,
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    const result = await deleteMusicTrack({ for: track.id });

    if (!result.ok) {
      toast.error("删除失败", result.message);
      return;
    }

    if (previewId === track.id) stopPreview();

    toast.success("曲目已删除");
    await loadFirst(keyword);
  }

  /**
   * 拉取全量曲目 id（按当前顺序）。
   *
   * 重排请求要的是全量顺序，而列表可能只加载了一页。此处沿游标翻完，供一次移动使用；
   * 曲目量小，代价可接受。任何一页失败即中止，不提交不完整的顺序。
   */
  async function fetchAllIds(): Promise<string[] | null> {
    const ids: string[] = [];
    let nextCursor: string | null = null;

    for (let page = 0; page < 50; page += 1) {
      const result = await fetchMusicTracks({
        limit: 100,
        cursor: nextCursor ?? undefined,
      });

      if (!result.ok) {
        toast.error("读取顺序失败", result.message);
        return null;
      }

      ids.push(...result.data.items.map((item) => item.id));
      nextCursor = result.data.nextCursor;

      if (nextCursor === null) return ids;
    }

    toast.error("读取顺序失败", "曲目分页过多，请稍后重试。");
    return null;
  }

  /**
   * 把一条曲目在所属分组内上移或下移一格。
   *
   * 分组只是显示层：真实顺序仍是全量 sortOrder。移动取「同组内相邻的一条」，
   * 再在请求体里交换两条曲目的 id 位置，其余曲目的相对位置保持不变。
   */
  async function move(track: MusicTrackView, direction: -1 | 1) {
    if (reordering) return;

    const siblings = items.filter((item) => item.enabled === track.enabled);
    const at = siblings.findIndex((item) => item.id === track.id);
    const neighbour = siblings[at + direction];
    if (!neighbour) return;

    const previousItems = items;

    setReordering(true);

    setItems((current) => {
      const next = [...current];
      const from = next.findIndex((item) => item.id === track.id);
      const to = next.findIndex((item) => item.id === neighbour.id);
      if (from < 0 || to < 0) return current;
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });

    try {
      const ids = await fetchAllIds();
      if (ids === null) {
        setItems(previousItems);
        return;
      }

      const from = ids.indexOf(track.id);
      const to = ids.indexOf(neighbour.id);

      if (from < 0 || to < 0) {
        setItems(previousItems);
        toast.error("重排失败", "曲目列表已变化，请刷新后重试。");
        return;
      }

      const next = [...ids];
      [next[from], next[to]] = [next[to], next[from]];

      const result = await reorderMusicTracks({ with: { ids: next } });

      if (!result.ok) {
        setItems(previousItems);
        toast.error("重排失败", result.message);
      }
    } finally {
      setReordering(false);
    }
  }

  const errorOf = (field: string) => fieldErrors[field]?.[0];

  return (
    <div className="space-y-5">
      {enabled ? null : (
        <div className="rounded-xl bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          音乐舱当前未启用，前台不显示入口与播放器。曲目可以先在这里维护，
          启用后生效。启用开关在
          <Link
            href="/dashboard/music/settings"
            className="ml-1 font-medium text-foreground underline-offset-4 hover:underline"
          >
            音乐舱设置
          </Link>
          中。
        </div>
      )}

      {/* ── 工具栏 ───────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card p-3">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            stopPreview();
            void loadFirst(keyword);
          }}
        >
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索曲名、艺人或专辑"
            aria-label="搜索曲目"
            className="h-8 w-64"
          />
          <Button type="submit" size="sm" variant="outline" disabled={loading}>
            搜索
          </Button>
          {keyword.trim() === "" ? null : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={loading}
              onClick={() => {
                setKeyword("");
                stopPreview();
                void loadFirst("");
              }}
            >
              清除
            </Button>
          )}
        </form>

        <div className="flex items-center gap-2">
          <p className="text-xs text-muted-foreground">
            共 {items.length} 首{cursor === null ? "" : "，已加载一页"}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={items.length === 0}
            onClick={() => (selecting ? exitSelecting() : setSelecting(true))}
          >
            {selecting ? "退出批量" : "批量选择"}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditingId(null);
              setFieldErrors({});
              setDraft({ ...EMPTY_DRAFT });
            }}
          >
            <PlusIcon data-icon="inline-start" />
            新建曲目
          </Button>
        </div>
      </div>

      {selecting ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <span className="text-xs text-muted-foreground">
            已选 {selected.size} / {items.length} 首
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setSelected(
                selected.size === items.length
                  ? new Set()
                  : new Set(items.map((item) => item.id)),
              )
            }
          >
            {selected.size === items.length ? "取消全选" : "全选"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={selected.size === 0 || batchPending}
            onClick={() => void batchSetEnabled(true)}
          >
            启用选中
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={selected.size === 0 || batchPending}
            onClick={() => void batchSetEnabled(false)}
          >
            停用选中
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={selected.size === 0 || batchPending}
            onClick={() => void batchDelete()}
          >
            {batchPending ? "处理中…" : "删除选中"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={exitSelecting}>
            取消
          </Button>
        </div>
      ) : null}

      {/* ── 编辑表单：高度与透明度由弹簧驱动 ──────────────────────────── */}
      <AnimatePresence initial={false}>
        {draft ? (
          <motion.div
            key="editor"
            initial={reduceMotion ? false : { height: 0, opacity: 0, y: -6 }}
            animate={{ height: "auto", opacity: 1, y: 0 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : {
                    height: 0,
                    opacity: 0,
                    y: -6,
                    transition: { duration: EXIT_S, ease: EASE.exit },
                  }
            }
            transition={
              reduceMotion
                ? { duration: 0 }
                : { ...SPRING, opacity: { duration: ENTER_S } }
            }
            className="overflow-hidden"
          >
            <Card>
              <CardHeader>
                <CardTitle>{editingId ? "编辑曲目" : "新建曲目"}</CardTitle>
              </CardHeader>

              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="music-title">标题</Label>
                    <Input
                      id="music-title"
                      value={draft.title}
                      aria-invalid={errorOf("title") ? true : undefined}
                      onChange={(event) =>
                        patchDraft({ title: event.target.value })
                      }
                    />
                    {errorOf("title") ? (
                      <p className="text-xs text-destructive" role="alert">
                        {errorOf("title")}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="music-artist">艺人（可选）</Label>
                    <Input
                      id="music-artist"
                      value={draft.artist}
                      onChange={(event) =>
                        patchDraft({ artist: event.target.value })
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="music-album">专辑（可选）</Label>
                    <Input
                      id="music-album"
                      value={draft.album}
                      onChange={(event) =>
                        patchDraft({ album: event.target.value })
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="music-duration">时长（秒）</Label>
                    <Input
                      id="music-duration"
                      inputMode="numeric"
                      value={draft.durationSeconds}
                      onChange={(event) =>
                        patchDraft({ durationSeconds: event.target.value })
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      0 表示未知；仅用于列表展示。
                    </p>
                  </div>
                </div>

                <PickerField
                  kind="file"
                  label="音乐文件"
                  value={draft.audioUrl}
                  errorMessage={errorOf("audioUrl")}
                  hint="从文件管理器选择音频文件；选择结果即播放地址。"
                  onChange={(value) => patchDraft({ audioUrl: value })}
                />

                <PickerField
                  kind="icon"
                  label="专辑图片（可选）"
                  value={draft.cover}
                  hint="从图片管理器选择一张图片；选择结果即封面地址。"
                  onChange={(value) => patchDraft({ cover: value })}
                />

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="music-lyrics">歌词（LRC，可选）</Label>
                    <span
                      className={cn(
                        "text-xs tabular-nums",
                        lyricsOver
                          ? "text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      {lyricsLength} / {LYRICS_MAX}
                    </span>
                  </div>
                  <Textarea
                    id="music-lyrics"
                    value={draft.lyrics}
                    rows={9}
                    spellCheck={false}
                    aria-invalid={
                      errorOf("lyrics") || lyricsOver ? true : undefined
                    }
                    onChange={(event) =>
                      patchDraft({ lyrics: event.target.value })
                    }
                    placeholder={LYRICS_PLACEHOLDER}
                    className="font-mono text-xs leading-relaxed"
                  />
                  {errorOf("lyrics") ? (
                    <p className="text-xs text-destructive" role="alert">
                      {errorOf("lyrics")}
                    </p>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      每行以 [mm:ss.xx] 开头，例如 [00:12.30]。
                      上限 {LYRICS_MAX} 字符；不做格式强校验。
                    </p>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="music-sort">排序</Label>
                    <Input
                      id="music-sort"
                      inputMode="numeric"
                      value={draft.sortOrder}
                      onChange={(event) =>
                        patchDraft({ sortOrder: event.target.value })
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      数值小的排在前面。列表中的上移与下移会重写全部顺序。
                    </p>
                  </div>

                  <div className="flex items-center gap-2 pt-6">
                    <Switch
                      id="music-enabled"
                      checked={draft.enabled}
                      onCheckedChange={(value: boolean) =>
                        patchDraft({ enabled: value })
                      }
                    />
                    <Label htmlFor="music-enabled">启用</Label>
                  </div>
                </div>

                {Object.entries(fieldErrors)
                  .filter(
                    ([key]) =>
                      key !== "title" && key !== "audioUrl" && key !== "lyrics",
                  )
                  .map(([key, messages]) =>
                    messages[0] ? (
                      <p
                        key={key}
                        className="text-xs text-destructive"
                        role="alert"
                      >
                        {messages[0]}
                      </p>
                    ) : null,
                  )}

                <div className="flex items-center justify-end gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDraft(null);
                      setEditingId(null);
                      setFieldErrors({});
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void save()}
                    disabled={pending}
                  >
                    {pending ? (
                      <Loader2Icon
                        data-icon="inline-start"
                        className="animate-spin"
                      />
                    ) : (
                      <SaveIcon data-icon="inline-start" />
                    )}
                    保存
                  </Button>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {error ? (
        <p className="text-sm text-destructive" role="alert">
          读取失败：{error}
        </p>
      ) : null}

      {/* ── 曲目列表：内部滚动 + 边界橡皮筋 ───────────────────────────── */}
      {items.length === 0 ? (
        <Card>
          <p className="py-16 text-center text-sm text-muted-foreground">
            {loading ? "正在读取。" : "尚无曲目。"}
          </p>
        </Card>
      ) : (
        <div
          ref={scrollRef}
          className="max-h-[min(64vh,720px)] overflow-y-auto overscroll-contain rounded-xl"
        >
          <motion.div style={{ y: rubber }} className="space-y-5 pb-1">
            <LayoutGroup>
              {groups.map((group) => (
                <section key={group.id} className="space-y-2">
                  <header className="flex items-center justify-between px-1">
                    <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
                      {group.label}
                    </h2>
                    <span className="text-xs text-muted-foreground">
                      {group.items.length} 首
                    </span>
                  </header>

                  <ul className="overflow-hidden rounded-xl bg-card">
                    <AnimatePresence initial={false}>
                      {group.items.map((track, index) => {
                        const rowPlaying = previewId === track.id && playing;

                        return (
                          <motion.li
                            key={track.id}
                            layout={!reduceMotion}
                            initial={{ opacity: 0, y: reduceMotion ? 0 : -8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={
                              reduceMotion
                                ? { opacity: 0 }
                                : {
                                    opacity: 0,
                                    y: -6,
                                    transition: {
                                      duration: EXIT_S,
                                      ease: EASE.exit,
                                    },
                                  }
                            }
                            transition={
                              reduceMotion
                                ? { duration: 0 }
                                : { ...SPRING, opacity: { duration: ENTER_S } }
                            }
                            className={cn(
                              "group flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-0",
                              rowPlaying ? "bg-primary/5" : "hover:bg-muted/50",
                            )}
                          >
                            {selecting ? (
                              <input
                                type="checkbox"
                                checked={selected.has(track.id)}
                                onChange={() => toggleSelected(track.id)}
                                aria-label={`选择 ${track.title}`}
                                className="size-4 shrink-0 cursor-pointer rounded border-border accent-[var(--primary)]"
                              />
                            ) : null}

                            <button
                              type="button"
                              aria-label={
                                rowPlaying
                                  ? `暂停预览 ${track.title}`
                                  : `试听 ${track.title}`
                              }
                              aria-pressed={rowPlaying}
                              onClick={() => togglePreview(track)}
                              className="relative shrink-0 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            >
                              <CoverArt src={track.cover} className="size-11" />
                              <span
                                className={cn(
                                  "absolute inset-0 grid place-items-center rounded-lg bg-foreground/45 text-background transition-opacity",
                                  rowPlaying
                                    ? "opacity-100"
                                    : "opacity-0 group-hover:opacity-100",
                                )}
                              >
                                {rowPlaying ? (
                                  <PauseIcon className="size-4" />
                                ) : (
                                  <PlayIcon className="size-4" />
                                )}
                              </span>
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    "truncate text-sm font-medium",
                                    rowPlaying && "text-primary",
                                  )}
                                >
                                  {track.title}
                                </span>
                                {rowPlaying ? (
                                  <PlayingBars
                                    reduced={Boolean(reduceMotion)}
                                  />
                                ) : null}
                              </div>
                              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                {track.artist ?? "未填写艺人"}
                                {track.album ? ` · ${track.album}` : ""}
                              </p>
                            </div>

                            <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:block">
                              {durationLabel(track.durationSeconds)}
                            </span>

                            <div className="hidden shrink-0 items-center gap-0.5 md:flex">
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`上移 ${track.title}`}
                                disabled={
                                  !sorted || reordering || index === 0
                                }
                                onClick={() => void move(track, -1)}
                              >
                                <ArrowUpIcon />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`下移 ${track.title}`}
                                disabled={
                                  !sorted ||
                                  reordering ||
                                  index === group.items.length - 1
                                }
                                onClick={() => void move(track, 1)}
                              >
                                <ArrowDownIcon />
                              </Button>
                            </div>

                            <Switch
                              checked={track.enabled}
                              onCheckedChange={() => void toggle(track)}
                              aria-label={
                                track.enabled ? "停用曲目" : "启用曲目"
                              }
                            />

                            <div className="flex shrink-0 items-center gap-0.5">
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`编辑 ${track.title}`}
                                onClick={() => {
                                  setEditingId(track.id);
                                  setFieldErrors({});
                                  setDraft(draftOf(track));
                                }}
                              >
                                <PencilIcon />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`删除 ${track.title}`}
                                onClick={() => void remove(track)}
                              >
                                <Trash2Icon />
                              </Button>
                            </div>
                          </motion.li>
                        );
                      })}
                    </AnimatePresence>
                  </ul>
                </section>
              ))}
            </LayoutGroup>
          </motion.div>
        </div>
      )}

      {sorted ? null : (
        <p className="text-xs text-muted-foreground">
          搜索结果中不能调整顺序；清除搜索后可重排。
        </p>
      )}

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          已加载 {items.length} 条{cursor === null ? "，全部" : ""}。
        </p>

        {cursor === null ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void loadMore()}
          >
            {loading ? "正在读取" : "加载更多"}
          </Button>
        )}
      </div>

      {/*
        行内试听只播放 audioUrl，不经过动作层。切歌时用 key 重挂元素，
        autoPlay 在新的 src 上重新触发。
      */}
      <audio
        key={previewSrc ?? "idle"}
        src={previewSrc ?? undefined}
        autoPlay
        preload="metadata"
        className="hidden"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          stopPreview();
          toast.error("无法试听", "音频地址不可访问或格式不受支持。");
        }}
      />
    </div>
  );
}

/**
 * 音乐文件与专辑图片的选择字段。
 *
 * 两处都走现有的媒体选择桥 `usePickerBridge`：文件管理器挑音频、图片管理器挑封面。
 * 本组件只显示选择结果与「选择/清除」，不自建上传表单；选择器自带的上传能力仍在
 * 选择器内部。返回值即存储地址，与动作层的 audioUrl / cover 字段一致。
 */
function PickerField({
  kind,
  label,
  value,
  hint,
  errorMessage,
  onChange,
}: {
  kind: "file" | "icon";
  label: string;
  value: string;
  hint: string;
  errorMessage?: string;
  onChange: (value: string) => void;
}) {
  const picker = usePickerBridge();

  async function choose() {
    const picked = await picker.pick(kind);
    if (picked !== null) onChange(picked);
  }

  const id = kind === "file" ? "music-audio-picker" : "music-cover-picker";
  const empty = value === "";

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>

      <div className="flex items-center gap-2 rounded-lg bg-muted/40 p-2">
        {kind === "icon" ? (
          <CoverArt src={empty ? null : value} className="size-10" />
        ) : (
          <span
            aria-hidden
            className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
          >
            <FileAudioIcon className="size-4" />
          </span>
        )}

        <p
          id={id}
          className={cn(
            "min-w-0 flex-1 truncate font-mono text-xs",
            empty ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {empty
            ? kind === "file"
              ? "尚未选择音乐文件"
              : "尚未选择图片"
            : value}
        </p>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void choose()}
        >
          {kind === "file" ? "选择文件" : "选择图片"}
        </Button>

        {empty ? null : (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`清除${label}`}
            onClick={() => onChange("")}
          >
            <XIcon />
          </Button>
        )}
      </div>

      {errorMessage ? (
        <p className="text-xs text-destructive" role="alert">
          {errorMessage}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{hint}</p>
      )}

      {picker.element}
    </div>
  );
}

/** 封面缩略图。无封面或加载失败时退化为中性图标块。 */
function CoverArt({
  src,
  className,
}: {
  src: string | null;
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);

  if (src === null || failed) {
    return (
      <span
        aria-hidden
        className={cn(
          "grid place-items-center rounded-lg bg-muted text-muted-foreground",
          className,
        )}
      >
        <MusicIcon className="size-5" />
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- 封面来自站主填写的任意地址
    <img
      src={src}
      alt=""
      onError={() => setFailed(true)}
      className={cn("rounded-lg object-cover", className)}
    />
  );
}

/** 播放态的三根跳动竖条。减弱动效时静止。 */
function PlayingBars({ reduced }: { reduced: boolean }) {
  const barDelay = motionDurationMs("--duration-instant", 100) / 1000;
  const barLoop = motionDurationMs("--duration-slower", 500) / 1000;

  return (
    <span aria-hidden className="flex h-3 items-end gap-0.5">
      {[0, 1, 2].map((index) => (
        <motion.span
          key={index}
          className="w-0.5 rounded-full bg-primary"
          initial={{ height: "40%" }}
          animate={
            reduced
              ? { height: "60%" }
              : { height: ["30%", "100%", "30%"] }
          }
          transition={
            reduced
              ? { duration: 0 }
              : {
                  duration: barLoop,
                  repeat: Number.POSITIVE_INFINITY,
                  repeatType: "reverse",
                  delay: index * barDelay,
                }
          }
        />
      ))}
    </span>
  );
}
