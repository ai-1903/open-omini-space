"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookHeartIcon,
  BookOpenIcon,
  FilmIcon,
  Gamepad2Icon,
  LayoutGridIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  MoreHorizontalIcon,
  SaveIcon,
  SearchIcon,
  Trash2Icon,
  TvIcon,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import {
  formatGenreInput,
  parseGenreInput,
  readRomanceExtras,
  ROMANCE_KIND_LABELS,
  ROMANCE_KIND_ORDER,
  ROMANCE_PLATFORM_IDS,
  ROMANCE_PLATFORM_LABELS,
  ROMANCE_RECOMMENDATION_LABELS,
  ROMANCE_RECOMMENDATION_ORDER,
  ROMANCE_STATUS_OPTIONS_BY_KIND,
  ROMANCE_VIDEO_SPEC_IDS,
  ROMANCE_VIDEO_SPEC_LABELS,
  romanceMetaLine,
  romancePlatformIconSrc,
  romanceRatingLabel,
  romanceVideoSpecIconSrc,
  type RomanceKind,
  type RomanceRecommendation,
} from "@/components/site/romance-model";
import { ImagePickerField } from "@/components/media/image-picker-field";
import { RomanceMediaIcon } from "@/components/site/romance-media-icon";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { InputAction } from "@/components/ui/input-action";
import { Label } from "@/components/ui/label";
import { FilterCapsule } from "@/components/ui/filter-capsule";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createRomanceEntry,
  deleteRomanceEntries,
  deleteRomanceEntry,
  fetchRomanceEntries,
  fetchRomanceEntry,
  fetchRomanceStats,
  reorderRomanceEntries,
  searchRomanceMedia,
  setRomanceEntriesPublished,
  setRomanceEntryPublished,
  updateRomanceEntry,
  type RomanceMediaCandidate,
} from "@/lib/actions/romance";
import type {
  RomanceEntrySummary,
  RomanceEntryView,
  RomanceStats,
} from "@/lib/services/romance";
import { cn } from "@/lib/utils";

/**
 * 浪漫绮绘的收录管理。
 *
 * 列表经后台动作读取（含草稿），搜索在服务端按标题与创作者匹配；类型筛选同样
 * 交给服务端（`in.kind`），切换后重取第一页并重置游标与选中项；发布状态仍是
 * 本地筛选，只在已加载窗口内生效。写入分 create / update / delete 三条动作，
 * 发布状态与排序各走一条专用动作。
 *
 * 类型计数取 `fetchRomanceStats` 的 `byKind`（全库口径），不从已加载的一页里
 * 累加：分页之后局部求和会把「已加载」误读成「共收录」。
 *
 * 重排只在未筛选时可用：请求体要求全量 id 顺序，而筛选后的列表只是全量的一段。
 *
 * 封面经图片选择器填写。平台与视频规格是按类型的可选项：游戏选平台，影视选规格，
 * 提交时另一项清空，避免换类型后留下不相关的值。
 */

const PAGE_SIZE = 50;


type PublishedFilter = "all" | "published" | "draft";

type Draft = {
  kind: RomanceKind;
  title: string;
  creator: string;
  year: string;
  cover: string;
  portraitCover: string;
  status: string;
  recommendation: RomanceRecommendation | "";
  progress: string;
  genres: string;
  description: string;
  review: string;
  rating: string;
  externalUrl: string;
  sortOrder: string;
  published: boolean;
  platforms: string[];
  videoSpecs: string[];
};

const EMPTY_DRAFT: Draft = {
  kind: "movie",
  title: "",
  creator: "",
  year: "",
  cover: "",
  portraitCover: "",
  status: "",
  recommendation: "",
  progress: "",
  genres: "",
  description: "",
  review: "",
  rating: "",
  externalUrl: "",
  sortOrder: "0",
  published: false,
  platforms: [],
  videoSpecs: [],
};

const KIND_OPTIONS = ROMANCE_KIND_ORDER.map((kind) => ({
  value: kind,
  label: ROMANCE_KIND_LABELS[kind],
}));

const KIND_FILTER_OPTIONS = [
  { value: "all", label: "全部" },
  ...ROMANCE_KIND_ORDER.map((kind) => ({
    value: kind,
    label: ROMANCE_KIND_LABELS[kind],
  })),
];

function kindFilterIcon(kind: string): React.ReactNode {
  return kind === "novel" ? (
    <BookOpenIcon aria-hidden className="size-4" />
  ) : kind === "anime" ? (
    <TvIcon aria-hidden className="size-4" />
  ) : kind === "game" ? (
    <Gamepad2Icon aria-hidden className="size-4" />
  ) : kind === "movie" ? (
    <FilmIcon aria-hidden className="size-4" />
  ) : (
    <LayoutGridIcon aria-hidden className="size-4" />
  );
}

const RECOMMENDATION_OPTIONS = [
  { value: "none", label: "未标注" },
  ...ROMANCE_RECOMMENDATION_ORDER.map((value) => ({
    value,
    label: ROMANCE_RECOMMENDATION_LABELS[value],
  })),
];

const PUBLISHED_FILTER_OPTIONS: Array<{
  value: PublishedFilter;
  label: string;
}> = [
  { value: "all", label: "全部" },
  { value: "published", label: "已发布" },
  { value: "draft", label: "草稿" },
];

function draftOf(entry: RomanceEntryView): Draft {
  return {
    kind: entry.kind,
    title: entry.title,
    creator: entry.creator ?? "",
    year: entry.year === null ? "" : String(entry.year),
    cover: entry.cover ?? "",
    portraitCover: entry.portraitCover ?? "",
    status: entry.status ?? "",
    recommendation: entry.recommendation ?? "",
    progress: entry.progress ?? "",
    genres: formatGenreInput(entry.genres),
    description: entry.description ?? "",
    review: entry.review ?? "",
    rating: entry.rating === null ? "" : String(entry.rating),
    externalUrl: entry.externalUrl ?? "",
    sortOrder: String(entry.sortOrder),
    published: entry.published,
    platforms: readRomanceExtras(entry, "platforms"),
    videoSpecs: readRomanceExtras(entry, "videoSpecs"),
  };
}

function nullable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parseOptionalInteger(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (!/^-?\d+$/.test(trimmed)) return undefined;

  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** 平台与规格的勾选项，按固定顺序排列。 */
const PLATFORM_CHOICES = ROMANCE_PLATFORM_IDS.map((id) => ({
  value: id,
  label: ROMANCE_PLATFORM_LABELS[id],
  icon: romancePlatformIconSrc(id) ?? "",
}));

const VIDEO_SPEC_CHOICES = ROMANCE_VIDEO_SPEC_IDS.map((id) => ({
  value: id,
  label: ROMANCE_VIDEO_SPEC_LABELS[id],
  icon: romanceVideoSpecIconSrc(id) ?? "",
}));

export function RomanceManager({
  initialItems,
  initialCursor,
  initialStats,
  enabled,
}: {
  initialItems: RomanceEntrySummary[];
  initialCursor: string | null;
  /** 首屏一并取好的全库统计，用于类型计数与空态判据。 */
  initialStats: RomanceStats | null;
  /** 启用开关的当前值。关闭时给出说明，收录仍可维护。 */
  enabled: boolean;
}) {
  const toast = useToast();
  const modal = useModal();

  const [items, setItems] = React.useState(initialItems);
  const [cursor, setCursor] = React.useState(initialCursor);
  const [stats, setStats] = React.useState<RomanceStats | null>(initialStats);
  /*
    请求序号。类型切换、搜索与加载更多都走同一条读取通道，而响应到达顺序并不
    保证与发出顺序一致：序号只增不减，只有最新一次请求的响应可以写入状态，
    旧响应直接丢弃。缺少该判据时，快速切换类型会让先发的旧类型结果覆盖新类型。
  */
  const requestSeq = React.useRef(0);
  const [keyword, setKeyword] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [kindFilter, setKindFilter] = React.useState<string>("all");
  const [publishedFilter, setPublishedFilter] =
    React.useState<PublishedFilter>("all");

  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [openingEdit, setOpeningEdit] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>(
    {},
  );
  const [pending, setPending] = React.useState(false);
  const [reordering, setReordering] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(
    () => new Set(),
  );
  const [bulkPending, setBulkPending] = React.useState(false);

  /*
    影视检索状态。入口只在类型为 movie 时出现：TMDB 只接电影，把检索按钮摆在
    小说或游戏表单上会给出一个永远匹配不到的结果。
  */
  const [mediaSearch, setMediaSearch] = React.useState<{
    phase: "idle" | "loading" | "done";
    items: RomanceMediaCandidate[];
    error: string | null;
  }>({ phase: "idle", items: [], error: null });
  /*
    检索请求序号，判据同列表读取：连续点击或改词后只接受最新一次响应，
    旧响应直接丢弃。
  */
  const mediaSeq = React.useRef(0);

  const sortable =
    keyword.trim() === "" &&
    publishedFilter === "all" &&
    kindFilter === "all";

  const visible = items.filter((entry) => {
    if (kindFilter !== "all" && entry.kind !== kindFilter) return false;
    if (publishedFilter === "published" && !entry.published) return false;
    if (publishedFilter === "draft" && entry.published) return false;
    return true;
  });

  /*
    类型计数取全库统计。统计读取失败时保持 null，界面显示占位；写 0 会被读成
    「该类型确无收录」。
  */
  const kindCounts = stats?.byKind ?? null;

  const groups = ROMANCE_KIND_ORDER.map((kind) => ({
    kind,
    items: visible.filter((entry) => entry.kind === kind),
  })).filter((group) => group.items.length > 0);

  const flat = kindFilter !== "all";

  function patchDraft(patch: Partial<Draft>) {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  /** 类型筛选走服务端：`in.kind` 收窄读取范围，未选类型时不带该条件。 */
  function kindScope(kind: string) {
    return kind === "all"
      ? ({ scope: "dashboard" } as const)
      : ({ scope: "dashboard", kind } as const);
  }

  /**
   * 重取第一页。
   *
   * `matching` 与 `kind` 由调用方显式传入，不从 state 读：事件处理器里刚
   * setState 的值在同一轮渲染里还读不到，读 state 会拿到切换前的旧值。
   */
  async function loadFirst(next: { matching: string; kind: string }) {
    const seq = ++requestSeq.current;

    setLoading(true);
    setError(null);

    const matching = next.matching.trim();

    const [result, statsResult] = await Promise.all([
      fetchRomanceEntries({
        in: kindScope(next.kind),
        matching: matching === "" ? undefined : matching,
        limit: PAGE_SIZE,
      }),
      fetchRomanceStats({ in: "dashboard" }),
    ]);

    // 旧请求：响应已过期，不写状态；loading 由最新一次请求收尾。
    if (seq !== requestSeq.current) return;

    setLoading(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setItems(result.data.items);
    setCursor(result.data.nextCursor);
    if (statsResult.ok) setStats(statsResult.data);
  }

  async function loadMore() {
    if (cursor === null || loading) return;

    const seq = ++requestSeq.current;

    setLoading(true);
    setError(null);

    const matching = keyword.trim();

    const result = await fetchRomanceEntries({
      in: kindScope(kindFilter),
      matching: matching === "" ? undefined : matching,
      limit: PAGE_SIZE,
      cursor,
    });

    if (seq !== requestSeq.current) return;

    setLoading(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setItems((previous) => [...previous, ...result.data.items]);
    setCursor(result.data.nextCursor);
  }

  /** 收起检索结果，并丢弃在途请求的响应。 */
  function resetMediaSearch() {
    mediaSeq.current += 1;
    setMediaSearch({ phase: "idle", items: [], error: null });
  }

  async function startEdit(entry: RomanceEntrySummary) {
    if (openingEdit) return;

    resetMediaSearch();
    setOpeningEdit(true);
    setFieldErrors({});

    const result = await fetchRomanceEntry({ for: entry.id, in: "dashboard" });
    setOpeningEdit(false);

    if (!result.ok) {
      toast.error("读取失败", result.message);
      return;
    }

    setEditingId(entry.id);
    setDraft(draftOf(result.data));
  }

  function startCreate() {
    resetMediaSearch();
    setEditingId(null);
    setFieldErrors({});
    setDraft({ ...EMPTY_DRAFT });
  }

  function closeEditor() {
    resetMediaSearch();
    setDraft(null);
    setEditingId(null);
    setFieldErrors({});
  }

  /** 用标题检索 TMDB 电影条目。检索词取表单当前标题。 */
  async function searchMedia() {
    if (draft === null) return;

    const matching = draft.title.trim();

    if (matching === "") {
      setMediaSearch({
        phase: "done",
        items: [],
        error: "先填写标题，再按标题检索。",
      });
      return;
    }

    const seq = ++mediaSeq.current;

    setMediaSearch({ phase: "loading", items: [], error: null });

    const result = await searchRomanceMedia({ matching });

    if (seq !== mediaSeq.current) return;

    if (!result.ok) {
      setMediaSearch({ phase: "done", items: [], error: result.message });
      return;
    }

    setMediaSearch({ phase: "done", items: result.data.items, error: null });
  }

  /**
   * 把选中的条目写入映射字段。
   *
   * 覆盖范围：标题、创作者、年份、横版封面（背景图）、竖版封面（海报）、题材、
   * 简介、评分、外部作品页。个人字段保持原值：感想、推荐、进度、平台、视频规格、
   * 发布状态、排序、状态文字。
   *
   * 评分在表单与校验收的是 1–10 的整数，而上游给的是一位小数，因此四舍五入到
   * 整数；上游无评分（空串）时不改原值。
   */
  function applyMediaCandidate(candidate: RomanceMediaCandidate) {
    const mapped: Partial<Draft> = {
      title: candidate.title,
      creator: candidate.creators.join("、"),
      year: candidate.year ?? "",
      cover: candidate.backdropUrl ?? "",
      portraitCover: candidate.posterUrl ?? "",
      genres: candidate.genres.join("、"),
      description: candidate.overview ?? "",
      externalUrl: candidate.externalUrl,
    };

    const rating = candidate.rating === "" ? null : Number(candidate.rating);

    if (rating !== null && Number.isFinite(rating)) {
      mapped.rating = String(Math.min(10, Math.max(1, Math.round(rating))));
    }

    patchDraft(mapped);
    resetMediaSearch();
  }

  async function loadPreservingLoaded(next: { matching: string; kind: string }) {
    const scrollY = window.scrollY;
    const targetCount = Math.max(PAGE_SIZE, items.length);
    const seq = ++requestSeq.current;

    setLoading(true);
    setError(null);

    const matching = next.matching.trim();
    const collected: RomanceEntrySummary[] = [];
    let nextCursor: string | null = null;
    let remaining = targetCount;

    const statsPromise = fetchRomanceStats({ in: "dashboard" });

    while (remaining > 0) {
      const pageLimit = Math.min(100, remaining);
      const result = await fetchRomanceEntries({
        in: kindScope(next.kind),
        matching: matching === "" ? undefined : matching,
        limit: pageLimit,
        cursor: nextCursor ?? undefined,
      });

      if (seq !== requestSeq.current) return;

      if (!result.ok) {
        setLoading(false);
        setError(result.message);
        return;
      }

      collected.push(...result.data.items);
      nextCursor = result.data.nextCursor;
      remaining -= pageLimit;
      if (nextCursor === null || result.data.items.length === 0) break;
    }

    const statsResult = await statsPromise;
    if (seq !== requestSeq.current) return;

    setLoading(false);
    setItems(collected);
    setCursor(nextCursor);
    if (statsResult.ok) setStats(statsResult.data);
    requestAnimationFrame(() => window.scrollTo({ top: scrollY }));
  }

  async function save() {
    if (draft === null || pending) return;

    const year = parseOptionalInteger(draft.year);
    const sortOrder = parseOptionalInteger(draft.sortOrder);
    const rating = parseOptionalInteger(draft.rating);

    const localErrors: Record<string, string[]> = {};

    if (year === undefined) localErrors.year = ["年份需要是整数。"];
    if (sortOrder === undefined) localErrors.sortOrder = ["排序需要是整数。"];
    if (
      rating === undefined ||
      (rating !== null && (rating < 1 || rating > 10))
    ) {
      localErrors.rating = ["评分需要是 1 到 10 之间的整数。"];
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    const payload = {
      kind: draft.kind,
      title: draft.title.trim(),
      creator: nullable(draft.creator),
      year,
      cover: nullable(draft.cover),
      portraitCover: nullable(draft.portraitCover),
      status: nullable(draft.status),
      recommendation: draft.recommendation === "" ? null : draft.recommendation,
      progress: nullable(draft.progress),
      genres: parseGenreInput(draft.genres),
      description: nullable(draft.description),
      review: nullable(draft.review),
      rating,
      externalUrl: nullable(draft.externalUrl),
      sortOrder: sortOrder ?? 0,
      published: draft.published,
      platforms: draft.kind === "game" ? draft.platforms : [],
      videoSpecs: draft.kind === "movie" ? draft.videoSpecs : [],
    };

    setPending(true);
    setFieldErrors({});

    try {
      const result = editingId
        ? await updateRomanceEntry({ for: editingId, with: payload })
        : await createRomanceEntry({ with: payload });

      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? {});
        toast.error("保存失败", result.message);
        return;
      }

      toast.success(editingId ? "记录已更新" : "记录已新增");
      closeEditor();
      await loadPreservingLoaded({ matching: keyword, kind: kindFilter });
    } finally {
      setPending(false);
    }
  }

  async function remove(entry: RomanceEntrySummary) {
    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: "删除收录？",
      description: "删除后不可恢复，前台立即停止呈现该记录。",
      content: <p className="text-muted-foreground">{entry.title}</p>,
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    const result = await deleteRomanceEntry({ for: entry.id });

    if (!result.ok) {
      toast.error("删除失败", result.message);
      return;
    }

    toast.success("记录已删除");
    await loadFirst({ matching: keyword, kind: kindFilter });
  }

  async function togglePublished(entry: RomanceEntrySummary) {
    const result = await setRomanceEntryPublished({
      for: entry.id,
      to: !entry.published,
    });

    if (!result.ok) {
      toast.error("操作失败", result.message);
      return;
    }

    setItems((previous) =>
      previous.map((item) =>
        item.id === entry.id ? { ...item, published: !entry.published } : item,
      ),
    );
  }

  function toggleSelected(id: string) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllVisible() {
    setSelectedIds(new Set(visible.map((entry) => entry.id)));
  }

  async function bulkSetPublished(published: boolean) {
    const ids = [...selectedIds];
    if (ids.length === 0 || bulkPending) return;

    setBulkPending(true);

    try {
      const result = await setRomanceEntriesPublished({ for: ids, to: published });

      if (!result.ok) {
        toast.error("批量操作失败", result.message);
        return;
      }

      toast.success(
        published
          ? `已启用 ${result.data.updated} 条。`
          : `已停用 ${result.data.updated} 条。`,
      );
      setSelectedIds(new Set());
      await loadFirst({ matching: keyword, kind: kindFilter });
    } finally {
      setBulkPending(false);
    }
  }

  async function bulkRemove() {
    const ids = [...selectedIds];
    if (ids.length === 0 || bulkPending) return;

    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: `删除 ${ids.length} 条收录？`,
      description: "删除后不可恢复，前台立即停止呈现选中记录。",
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setBulkPending(true);

    try {
      const result = await deleteRomanceEntries({ for: ids });

      if (!result.ok) {
        toast.error("批量删除失败", result.message);
        return;
      }

      toast.success(`已删除 ${result.data.updated} 条。`);
      setSelectedIds(new Set());
      await loadFirst({ matching: keyword, kind: kindFilter });
    } finally {
      setBulkPending(false);
    }
  }

  /**
   * 取全部记录的 id 顺序。
   *
   * 重排请求要求全量 id，而列表可能只加载了一页；此处沿游标翻完再提交。任何一页
   * 失败即中止，不提交不完整的顺序。
   */
  async function fetchAllIds(): Promise<string[] | null> {
    const ids: string[] = [];
    let nextCursor: string | null = null;

    for (let page = 0; page < 20; page += 1) {
      const result = await fetchRomanceEntries({
        in: "dashboard",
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

    toast.error("读取顺序失败", "记录分页过多，稍后重试。");
    return null;
  }

  async function move(entry: RomanceEntrySummary, direction: -1 | 1) {
    if (reordering) return;

    const at = items.findIndex((item) => item.id === entry.id);
    const neighbour = items[at + direction];
    if (!neighbour) return;

    setReordering(true);

    try {
      const ids = await fetchAllIds();
      if (ids === null) return;

      const from = ids.indexOf(entry.id);
      const to = ids.indexOf(neighbour.id);

      if (from < 0 || to < 0) {
        toast.error("重排失败", "记录列表已变化，刷新后重试。");
        return;
      }

      const next = [...ids];
      [next[from], next[to]] = [next[to], next[from]];

      const result = await reorderRomanceEntries({ with: { ids: next } });

      if (!result.ok) {
        toast.error("重排失败", result.message);
        return;
      }

      await loadFirst({ matching: keyword, kind: kindFilter });
    } finally {
      setReordering(false);
    }
  }

  const errorOf = (field: string) => fieldErrors[field]?.[0];

  /*
    空态分三种来源，措辞需要能区分：搜索词无匹配、该类型在服务端确无收录
    （按 kind 取回空窗口）、已加载窗口内被发布状态筛空。合并成一句「无记录」
    会让站主误判成写入未生效。
  */
  function emptyMessage(): string {
    if (loading) return "正在读取。";

    if (keyword.trim() !== "") {
      return "未找到匹配的记录。清除搜索词后可查看全部收录。";
    }

    if (items.length === 0) {
      if (kindFilter !== "all") {
        return `「${ROMANCE_KIND_LABELS[kindFilter as RomanceKind]}」下暂无收录。`;
      }

      return "尚未收录内容。";
    }

    return cursor === null
      ? `已加载的 ${items.length} 条中无符合发布状态的记录。`
      : `已加载的 ${items.length} 条中无符合发布状态的记录，可继续加载。`;
  }

  return (
    <div className="space-y-5">
      {enabled ? null : (
        <div className="rounded-xl bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          浪漫绮绘当前未启用，前台不显示入口与书架。收录可先行维护，
          启用后生效。启用开关在
          <Link
            href="/dashboard/romance/settings"
            className="ml-1 font-medium text-foreground underline-offset-4 hover:underline"
          >
            浪漫绮绘设置
          </Link>
          中。
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card p-3">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void loadFirst({ matching: keyword, kind: kindFilter });
          }}
        >
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索标题或创作者"
            aria-label="搜索收录"
            className="h-8 w-60"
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
                void loadFirst({ matching: "", kind: kindFilter });
              }}
            >
              清除
            </Button>
          )}
        </form>

        <div className="flex items-center gap-2">
          <p className="text-xs text-muted-foreground">
            已加载 {items.length} 条{cursor === null ? "" : "，可继续加载"}
          </p>
          <Button size="sm" onClick={startCreate}>
            <PlusIcon data-icon="inline-start" />
            新增收录
          </Button>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {ROMANCE_KIND_ORDER.map(
              (kind) =>
                `${ROMANCE_KIND_LABELS[kind]} ${
                  kindCounts === null ? "—" : kindCounts[kind]
                }`,
            ).join(" · ")}
            <span className="ml-2 text-muted-foreground/70">
              已加载 {items.length} 条
              {cursor === null ? "" : "，可继续加载"}
            </span>
          </p>

          <div className="flex items-center gap-2">
            <FilterCapsule
              icon={kindFilterIcon(kindFilter)}
              value={kindFilter}
              options={KIND_FILTER_OPTIONS}
              onChange={(next) => {
                /*
                  类型是服务端筛选：切换后重取第一页。游标与选中项先清空，
                  避免旧类型的选择跨到新类型的列表里；items 暂留，写回前由
                  本地 kind 判据过滤，不会露出其它类型的行。
                */
                setKindFilter(next);
                setSelectedIds(new Set());
                setCursor(null);
                void loadFirst({ matching: keyword, kind: next });
              }}
              ariaLabel="按类型筛选"
            />
            <FilterCapsule
              icon={<CircleCheckIcon aria-hidden className="size-4" />}
              value={publishedFilter}
              options={PUBLISHED_FILTER_OPTIONS.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              onChange={(next) => {
                setPublishedFilter(next as PublishedFilter);
              }}
              ariaLabel="按发布状态筛选"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                selectedIds.size === visible.length
                  ? setSelectedIds(new Set())
                  : selectAllVisible()
              }
              disabled={visible.length === 0 || bulkPending}
            >
              {selectedIds.size === visible.length && visible.length > 0
                ? "取消全选"
                : "全选本页"}
            </Button>
            {selectedIds.size === 0 ? null : (
              <span className="text-xs text-muted-foreground">
                已选 {selectedIds.size} 条
              </span>
            )}
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={selectedIds.size === 0 || bulkPending}
                >
                  <MoreHorizontalIcon aria-hidden data-icon="inline-start" />
                  批量操作
                  <ChevronDownIcon aria-hidden className="size-3.5" />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuItem onClick={() => void bulkSetPublished(true)}>
                批量启用
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void bulkSetPublished(false)}>
                批量停用
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => void bulkRemove()}
              >
                批量删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <SideDrawer
        open={draft !== null}
        onOpenChange={(open) => { if (!open && !pending) closeEditor(); }}
        title={editingId ? "编辑收录" : "新增收录"}
        className="max-w-2xl"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={closeEditor} disabled={pending}>取消</Button>
            <Button size="sm" onClick={() => void save()} disabled={pending}>
              {pending ? <Loader2Icon data-icon="inline-start" className="animate-spin" /> : <SaveIcon data-icon="inline-start" />}
              保存
            </Button>
          </>
        }
      >
        {draft !== null && (
          <div className="space-y-4">
            <div className="space-y-4">
              <FormField id="romance-kind" label="类型" width="compact">
                <Select
                  value={draft.kind}
                  onValueChange={(value) => {
                    patchDraft({ kind: value as RomanceKind });
                    // 切到非影视类型时收起检索结果：结果只用于电影条目。
                    if (value !== "movie") resetMediaSearch();
                  }}
                  items={KIND_OPTIONS}
                >
                  <SelectTrigger id="romance-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {KIND_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>

              <FormField
                id="romance-title"
                label="标题"
                error={errorOf("title")}
                description={
                  errorOf("title")
                    ? undefined
                    : draft.kind === "movie"
                      ? "可检索 TMDB 影视条目，选择结果后覆盖作品信息。"
                      : undefined
                }
              >
                <InputAction
                  action={
                    draft.kind === "movie" ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label="按标题检索影视资料"
                        title="按标题检索影视资料"
                        disabled={mediaSearch.phase === "loading"}
                        onClick={() => void searchMedia()}
                      >
                        {mediaSearch.phase === "loading" ? (
                          <Loader2Icon className="animate-spin" />
                        ) : (
                          <SearchIcon />
                        )}
                      </Button>
                    ) : null
                  }
                >
                  <Input
                    id="romance-title"
                    value={draft.title}
                    aria-invalid={errorOf("title") ? true : undefined}
                    aria-describedby={
                      errorOf("title")
                        ? "romance-title-error"
                        : draft.kind === "movie"
                          ? "romance-title-description"
                          : undefined
                    }
                    onChange={(event) =>
                      patchDraft({ title: event.target.value })
                    }
                  />
                </InputAction>
              </FormField>

              <FormField
                id="romance-creator"
                label="创作者"
                description="作者、导演、制作方或开发商。"
              >
                <Input
                  id="romance-creator"
                  value={draft.creator}
                  aria-describedby="romance-creator-description"
                  onChange={(event) =>
                    patchDraft({ creator: event.target.value })
                  }
                />
              </FormField>

              <FormField id="romance-year" label="年份" width="compact" error={errorOf("year")}>
                <Input
                  id="romance-year"
                  inputMode="numeric"
                  value={draft.year}
                  aria-invalid={errorOf("year") ? true : undefined}
                  aria-describedby={errorOf("year") ? "romance-year-error" : undefined}
                  onChange={(event) =>
                    patchDraft({ year: event.target.value })
                  }
                />
              </FormField>

              <FormField
                id="romance-status"
                label="状态"
                width="compact"
                description={`常用值：${ROMANCE_STATUS_OPTIONS_BY_KIND[draft.kind].map((item) => item.label).join("、")}。`}
              >
                <Input
                  id="romance-status"
                  value={draft.status}
                  aria-describedby="romance-status-description"
                  onChange={(event) =>
                    patchDraft({ status: event.target.value })
                  }
                />
              </FormField>

              <FormField
                id="romance-progress"
                label="进度"
                width="compact"
                description="自由文本，例如 26/26 或 第三章。"
              >
                <Input
                  id="romance-progress"
                  value={draft.progress}
                  aria-describedby="romance-progress-description"
                  onChange={(event) =>
                    patchDraft({ progress: event.target.value })
                  }
                />
              </FormField>

              <FormField id="romance-recommendation" label="评价" width="compact">
                <Select
                  value={draft.recommendation === "" ? "none" : draft.recommendation}
                  onValueChange={(value) => {
                    patchDraft({
                      recommendation:
                        value === "none"
                          ? ""
                          : (value as RomanceRecommendation),
                    });
                  }}
                  items={RECOMMENDATION_OPTIONS}
                >
                  <SelectTrigger
                    id="romance-recommendation"
                    className="w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RECOMMENDATION_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>

              <FormField
                id="romance-rating"
                label="评分"
                width="compact"
                error={errorOf("rating")}
                description={errorOf("rating") ? undefined : "1 到 10 的整数，留空表示不评分。"}
              >
                <Input
                  id="romance-rating"
                  inputMode="numeric"
                  value={draft.rating}
                  aria-invalid={errorOf("rating") ? true : undefined}
                  aria-describedby={errorOf("rating") ? "romance-rating-error" : "romance-rating-description"}
                  onChange={(event) =>
                    patchDraft({ rating: event.target.value })
                  }
                />
              </FormField>
            </div>

            {/*
              检索结果以列表给出。点选一条即写入映射字段；个人字段保持表单
              当前值，选择不覆盖。
            */}
            {mediaSearch.phase === "idle" ? null : (
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium">
                    {mediaSearch.phase === "loading"
                      ? "正在检索影视资料。"
                      : "检索结果"}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={mediaSearch.phase === "loading"}
                    onClick={resetMediaSearch}
                  >
                    关闭
                  </Button>
                </div>

                {mediaSearch.error === null ? null : (
                  <p className="mt-2 text-xs text-destructive" role="alert">
                    {mediaSearch.error}
                  </p>
                )}

                {mediaSearch.phase === "done" &&
                mediaSearch.error === null &&
                mediaSearch.items.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    未找到匹配的影视条目。
                  </p>
                ) : null}

                {mediaSearch.items.length === 0 ? null : (
                  <ul className="mt-2 space-y-1">
                    {mediaSearch.items.map((candidate) => (
                      <li key={candidate.id}>
                        <button
                          type="button"
                          onClick={() => applyMediaCandidate(candidate)}
                          className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {candidate.title}
                              {candidate.year === null
                                ? ""
                                : `（${candidate.year}）`}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                              {candidate.creators.length === 0
                                ? "未提供导演"
                                : candidate.creators.join("、")}
                              {candidate.genres.length === 0
                                ? ""
                                : ` · ${candidate.genres.join("、")}`}
                            </span>
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {candidate.rating === ""
                              ? "未评分"
                              : `${candidate.rating} 分`}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <ImagePickerField
              id="romance-cover"
              label="横版封面"
              value={draft.cover}
              onChange={(value) => patchDraft({ cover: value })}
              hint="用于详情页与横幅；留空时回退竖版封面。"
            />

            <ImagePickerField
              id="romance-portrait-cover"
              label="竖版封面"
              value={draft.portraitCover}
              onChange={(value) => patchDraft({ portraitCover: value })}
              hint="用于列表瀑布流；留空时回退横版封面。"
            />

            <FormField
              id="romance-genres"
              label="题材"
              description="用顿号或逗号分隔，最多 20 项。第一项用于前台书架分组。"
            >
              <Input
                id="romance-genres"
                value={draft.genres}
                aria-describedby="romance-genres-description"
                onChange={(event) =>
                  patchDraft({ genres: event.target.value })
                }
                placeholder="奇幻、悬疑、日常"
              />
            </FormField>

            {draft.kind === "game" ? (
              <MediaChoiceGroup
                label="游戏平台"
                hint="勾选该作品所在的平台，可多选。"
                choices={PLATFORM_CHOICES}
                selected={draft.platforms}
                onToggle={(value) => {
                  patchDraft({
                    platforms: draft.platforms.includes(value)
                      ? draft.platforms.filter((item) => item !== value)
                      : [...draft.platforms, value],
                  });
                }}
              />
            ) : null}

            {draft.kind === "movie" ? (
              <MediaChoiceGroup
                label="设备属性标签"
                hint="勾选该作品支持的规格，可多选。"
                choices={VIDEO_SPEC_CHOICES}
                selected={draft.videoSpecs}
                onToggle={(value) => {
                  patchDraft({
                    videoSpecs: draft.videoSpecs.includes(value)
                      ? draft.videoSpecs.filter((item) => item !== value)
                      : [...draft.videoSpecs, value],
                  });
                }}
              />
            ) : null}

            <FormField id="romance-description" label="简介" multiline>
              <Textarea
                id="romance-description"
                value={draft.description}
                rows={3}
                onChange={(event) =>
                  patchDraft({ description: event.target.value })
                }
                placeholder="作品简介，最多 2000 字。"
              />
            </FormField>

            <FormField id="romance-review" label="短评" multiline>
              <Textarea
                id="romance-review"
                value={draft.review}
                rows={7}
                spellCheck={false}
                onChange={(event) =>
                  patchDraft({ review: event.target.value })
                }
                placeholder="个人评价与记录。"
              />
            </FormField>

            <div className="space-y-4">
              <FormField
                id="romance-external"
                label="外部作品页"
                error={errorOf("externalUrl")}
                description={errorOf("externalUrl") ? undefined : "只接受 http(s) 地址，留空表示不提供。"}
              >
                <Input
                  id="romance-external"
                  value={draft.externalUrl}
                  aria-invalid={errorOf("externalUrl") ? true : undefined}
                  aria-describedby={errorOf("externalUrl") ? "romance-external-error" : "romance-external-description"}
                  onChange={(event) =>
                    patchDraft({ externalUrl: event.target.value })
                  }
                  placeholder="https://…"
                />
              </FormField>

              <FormField
                id="romance-sort"
                label="排序"
                width="compact"
                error={errorOf("sortOrder")}
                description={errorOf("sortOrder") ? undefined : "数值小的排在前面。列表中的上移与下移会重写全部顺序。"}
              >
                <Input
                  id="romance-sort"
                  inputMode="numeric"
                  value={draft.sortOrder}
                  aria-invalid={errorOf("sortOrder") ? true : undefined}
                  aria-describedby={errorOf("sortOrder") ? "romance-sort-error" : "romance-sort-description"}
                  onChange={(event) =>
                    patchDraft({ sortOrder: event.target.value })
                  }
                />
              </FormField>
            </div>

            <div className="flex items-center gap-2">
              <Switch
                id="romance-published"
                checked={draft.published}
                onCheckedChange={(value: boolean) =>
                  patchDraft({ published: value })
                }
              />
              <Label htmlFor="romance-published">发布到前台</Label>
            </div>

            {Object.entries(fieldErrors)
              .filter(
                ([key]) =>
                  ![
                    "title",
                    "year",
                    "rating",
                    "externalUrl",
                    "sortOrder",
                  ].includes(key),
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
          </div>
        )}
      </SideDrawer>

      {error === null ? null : (
        <p className="text-sm text-destructive" role="alert">
          读取失败：{error}
        </p>
      )}

      {visible.length === 0 ? (
        <Card>
          <p className="py-16 text-center text-sm text-muted-foreground">
            {emptyMessage()}
          </p>
        </Card>
      ) : flat ? (
        <Card>
          <ul>
            {visible.map((entry) => (
              <RomanceRow
                key={entry.id}
                entry={entry}
                sortable={sortable}
                reordering={reordering}
                openingEdit={openingEdit}
                selected={selectedIds.has(entry.id)}
                onToggleSelected={toggleSelected}
                onMove={move}
                onEdit={startEdit}
                onDelete={remove}
                onTogglePublished={togglePublished}
              />
            ))}
          </ul>
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <section key={group.kind} className="space-y-2">
              <header className="flex items-center justify-between px-1">
                <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
                  {ROMANCE_KIND_LABELS[group.kind]}
                </h2>
                <span className="text-xs text-muted-foreground">
                  {group.items.length} 条
                </span>
              </header>
              <Card>
                <ul>
                  {group.items.map((entry) => (
                    <RomanceRow
                      key={entry.id}
                      entry={entry}
                      sortable={sortable}
                      reordering={reordering}
                      openingEdit={openingEdit}
                      selected={selectedIds.has(entry.id)}
                      onToggleSelected={toggleSelected}
                      onMove={move}
                      onEdit={startEdit}
                      onDelete={remove}
                      onTogglePublished={togglePublished}
                    />
                  ))}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {sortable
            ? "未筛选时可调整顺序。"
            : "筛选或搜索状态下不能调整顺序；清除条件后可重排。"}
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
    </div>
  );
}

/* 列表行                                                                      */

function RomanceRow({
  entry,
  sortable,
  reordering,
  openingEdit,
  onMove,
  onEdit,
  onDelete,
  onTogglePublished,
  selected,
  onToggleSelected,
}: {
  entry: RomanceEntrySummary;
  sortable: boolean;
  reordering: boolean;
  openingEdit: boolean;
  selected: boolean;
  onToggleSelected: (id: string) => void;
  onMove: (entry: RomanceEntrySummary, direction: -1 | 1) => Promise<void>;
  onEdit: (entry: RomanceEntrySummary) => Promise<void>;
  onDelete: (entry: RomanceEntrySummary) => Promise<void>;
  onTogglePublished: (entry: RomanceEntrySummary) => Promise<void>;
}) {
  const metaParts = [
    romanceMetaLine(entry),
    entry.status,
    entry.progress,
    entry.rating === null ? null : romanceRatingLabel(entry.rating),
  ].filter(
    (part): part is string => part !== null && part !== undefined && part !== "",
  );

  return (
    <li className="flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-0 hover:bg-muted/40">
      <input
        type="checkbox"
        checked={selected}
        onChange={() => onToggleSelected(entry.id)}
        aria-label={`选择 ${entry.title}`}
        className="size-4 shrink-0 accent-foreground"
      />
      <span
        aria-hidden
        className="grid h-14 w-10 shrink-0 place-items-center overflow-hidden rounded-md bg-muted"
      >
        {entry.cover === null ? (
          <BookHeartIcon className="size-4 text-muted-foreground" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 封面地址由站主填写
          <img
            src={entry.cover}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium">{entry.title}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {ROMANCE_KIND_LABELS[entry.kind]}
          </span>
          {entry.recommendation === null ? null : (
            <span
              className={cn(
                "rounded px-1.5 py-0.5 text-[10px]",
                entry.recommendation === "recommend"
                  ? "bg-success/10 text-success"
                  : entry.recommendation === "negative"
                    ? "bg-caution/10 text-caution"
                    : "bg-muted text-muted-foreground",
              )}
            >
              {ROMANCE_RECOMMENDATION_LABELS[entry.recommendation]}
            </span>
          )}
          {entry.published ? null : (
            <span className="rounded bg-warning/10 px-1.5 py-0.5 text-[10px] text-warning">
              草稿
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {metaParts.length === 0 ? "未标注" : metaParts.join(" · ")}
        </p>
        {entry.genres.length === 0 ? null : (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">
            {entry.genres.join("、")}
          </p>
        )}
      </div>

      <div className="hidden shrink-0 items-center gap-0.5 md:flex">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`上移 ${entry.title}`}
          disabled={!sortable || reordering}
          onClick={() => void onMove(entry, -1)}
        >
          <ArrowUpIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`下移 ${entry.title}`}
          disabled={!sortable || reordering}
          onClick={() => void onMove(entry, 1)}
        >
          <ArrowDownIcon />
        </Button>
      </div>

      <Switch
        checked={entry.published}
        onCheckedChange={() => void onTogglePublished(entry)}
        aria-label={entry.published ? "撤回发布" : "发布到前台"}
      />

      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`编辑 ${entry.title}`}
          disabled={openingEdit}
          onClick={() => void onEdit(entry)}
        >
          <PencilIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`删除 ${entry.title}`}
          onClick={() => void onDelete(entry)}
        >
          <Trash2Icon />
        </Button>
      </div>
    </li>
  );
}

/* 平台勾选                                                                    */

/*
  游戏平台与设备属性标签都保留原来的自绘胶囊样式：用户明确说此处不适合分组列表
  （属于图标型标签，不是长清单）。
*/
function MediaChoiceGroup({
  label,
  hint,
  choices,
  selected,
  onToggle,
}: {
  label: string;
  hint: string;
  choices: ReadonlyArray<{ value: string; label: string; icon: string }>;
  selected: readonly string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-1.5">
        {choices.map((choice) => {
          const active = selected.includes(choice.value);

          return (
            <button
              key={choice.value}
              type="button"
              aria-pressed={active}
              onClick={() => onToggle(choice.value)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                active
                  ? "border-primary/40 bg-primary/10 font-medium text-foreground"
                  : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {choice.icon === "" ? null : (
                <RomanceMediaIcon src={choice.icon} className="size-3.5" />
              )}
              {choice.label}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

