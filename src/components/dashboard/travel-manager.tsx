"use client";

import {
  CarIcon,
  Loader2Icon,
  PencilIcon,
  PlaneIcon,
  PlusIcon,
  SaveIcon,
  ShipIcon,
  TrainFrontIcon,
  Trash2Icon,
} from "lucide-react";
import * as React from "react";
import type { LucideIcon } from "lucide-react";

import { ListStatus } from "@/components/dashboard/content-list";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { ImagePickerField } from "@/components/media/image-picker-field";
import { Badge } from "@/components/ui/badge";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-picker";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { InlineMultiPicker } from "@/components/ui/inline-picker";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { RowCheckbox } from "@/components/ui/row-checkbox";
import { WheelPicker } from "@/components/ui/wheel-picker";
import {
  createTravelRecord,
  deleteTravelRecord,
  deleteTravelRecords,
  fetchTravelRecords,
  setTravelRecordsPublished,
  updateTravelRecord,
} from "@/lib/actions/travel";
import type {
  TravelRecordView,
  TravelTransportKind,
} from "@/lib/services/travel";
import {
  formatDateTime,
  instantToZonedParts,
  zonedWallTimeToInstant,
  type TimeContext,
} from "@/lib/time";

type TravelRow = TravelRecordView & { updatedLabel: string };

type Draft = {
  title: string;
  region: string;
  country: string;
  tag: string;
  transportKind: TravelTransportKind | "";
  carrier: string;
  code: string;
  departure: string;
  arrival: string;
  departAt: string;
  arriveAt: string;
  gateway: string;
  logo: string;
  ticketBackground: string;
  departureCode: string;
  arrivalCode: string;
  boundArticleCategoryIds: string[];
  boundEssayTopicIds: string[];
  boundTags: string;
  startedOn: string;
  endedOn: string;
  summary: string;
  content: string;
  sortOrder: string;
  published: boolean;
};


const TRANSPORT_LABELS: Record<TravelTransportKind, string> = {
  train: "火车",
  flight: "飞机",
  ship: "船",
  driving: "自驾",
};

const TRANSPORT_ICONS: Record<TravelTransportKind, LucideIcon> = {
  train: TrainFrontIcon,
  flight: PlaneIcon,
  ship: ShipIcon,
  driving: CarIcon,
};

const TRANSPORT_OPTIONS: Array<{
  value: TravelTransportKind | "";
  label: string;
}> = [
  { value: "", label: "未设置" },
  { value: "train", label: TRANSPORT_LABELS.train },
  { value: "flight", label: TRANSPORT_LABELS.flight },
  { value: "ship", label: TRANSPORT_LABELS.ship },
  { value: "driving", label: TRANSPORT_LABELS.driving },
];

/**
 * 视口窄于 md 断点时使用移动端形态。
 *
 * 用 `matchMedia` 订阅而不是监听 resize 后读一次宽度：断点只有两种结果，订阅更省，
 * 也不会在 resize 过程中产生成串重渲染。服务端按桌面处理，交互后才挂载移动形态，
 * 首屏不会出现不一致。
 */
function useNarrowViewport(): boolean {
  const query = "(max-width: 767px)";

  const subscribe = React.useCallback((notify: () => void) => {
    if (typeof window === "undefined") return () => {};
    const media = window.matchMedia(query);
    media.addEventListener("change", notify);

    return () => media.removeEventListener("change", notify);
  }, []);

  const snapshot = React.useCallback(() => {
    if (typeof window === "undefined") return false;

    return window.matchMedia(query).matches;
  }, []);

  return React.useSyncExternalStore(subscribe, snapshot, () => false);
}

/** 交通类型的滚轮选项：空值映射为 `__none__`，与 Select 的占位值一致。 */
const TRANSPORT_WHEEL_OPTIONS = TRANSPORT_OPTIONS.map((option) => ({
  value: option.value === "" ? "__none__" : option.value,
  label: option.label,
}));

const EMPTY_DRAFT: Draft = {
  title: "",
  region: "",
  country: "",
  tag: "",
  transportKind: "",
  carrier: "",
  code: "",
  departure: "",
  arrival: "",
  departAt: "",
  arriveAt: "",
  gateway: "",
  logo: "",
  ticketBackground: "",
  departureCode: "",
  arrivalCode: "",
  boundArticleCategoryIds: [],
  boundEssayTopicIds: [],
  boundTags: "",
  startedOn: "",
  endedOn: "",
  summary: "",
  content: "",
  sortOrder: "0",
  published: false,
};

/**
 * ISO 字符串转换为 `<input type="datetime-local">` 的墙上时间。
 *
 * 换算按站点时区，与列表展示和前台一致；浏览器时区不参与。服务端与客户端
 * 因此得到同一个字符串，不会出现水合不一致。
 */
function isoToLocalInput(iso: string | null, zone: string): string {
  if (iso === null || iso === "") return "";

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const parts = instantToZonedParts(date, zone);
  const pad = (value: number) => String(value).padStart(2, "0");

  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(
    parts.hour,
  )}:${pad(parts.minute)}`;
}

/** 站点时区的墙上时间转换为 ISO；空串表示未填写。 */
function localInputToIso(value: string, zone: string): string | null {
  if (value.trim() === "") return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;

  const [, year, month, day, hour, minute] = match;
  const instant = zonedWallTimeToInstant(
    {
      year: Number(year),
      month: Number(month),
      day: Number(day),
      hour: Number(hour),
      minute: Number(minute),
    },
    zone,
  );

  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
}

function draftOf(record: TravelRecordView, zone: string): Draft {
  return {
    title: record.title,
    region: record.region ?? "",
    country: record.country ?? "",
    tag: record.tag ?? "",
    transportKind: record.transportKind ?? "",
    carrier: record.carrier ?? "",
    code: record.code ?? "",
    departure: record.departure ?? "",
    arrival: record.arrival ?? "",
    departAt: isoToLocalInput(record.departAt, zone),
    arriveAt: isoToLocalInput(record.arriveAt, zone),
    gateway: record.gateway ?? "",
    logo: record.logo ?? "",
    ticketBackground: record.ticketBackground ?? "",
    departureCode: record.departureCode ?? "",
    arrivalCode: record.arrivalCode ?? "",
    boundArticleCategoryIds: [...record.boundArticleCategoryIds],
    boundEssayTopicIds: [...record.boundEssayTopicIds],
    boundTags: (record.boundTags ?? []).join(", "),
    startedOn: record.startedOn ?? "",
    endedOn: record.endedOn ?? "",
    summary: record.summary ?? "",
    content: record.content ?? "",
    sortOrder: String(record.sortOrder),
    published: record.published,
  };
}

function optionalText(value: string): string | null {
  return value.trim() === "" ? null : value;
}

/**
 * 标签关键词：中英文逗号分隔，去空、去重、限 20 个、每个 30 字以内。
 *
 * 上限与服务层校验一致；超出的部分直接截断而不是让本次保存失败。
 */
function parseBoundTags(value: string): string[] | null {
  const tags = [
    ...new Set(
      value
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter((tag) => tag !== "")
        .map((tag) => tag.slice(0, 30)),
    ),
  ].slice(0, 20);

  return tags.length === 0 ? null : tags;
}

/**
 * 旅闻纪行管理。
 *
 * 一条旅迹就是一张票：交通类型、承运方、编号、出发/到达、起止时间、站口、
 * LOGO 与票面背景。见证不再在管理端编辑 —— 公开详情里的绑定内容由「页面设计」
 * 与归档服务处理。
 */
export function TravelManager({
  initialItems,
  time,
  categories,
  topics,
}: {
  initialItems: TravelRow[];
  /** 站点时间上下文：时间展示与墙上时间换算都按站点时区。 */
  time: TimeContext;
  /** 每票关联内容的候选：文章分类与随笔专辑。 */
  categories: readonly BindOption[];
  topics: readonly BindOption[];
}) {
  const toast = useToast();
  const modal = useModal();
  const narrow = useNarrowViewport();

  const [items, setItems] = React.useState<TravelRow[]>(initialItems);
  const [cursor, setCursor] = React.useState<string | null>(null);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [editing, setEditing] = React.useState<TravelRecordView | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [pending, setPending] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>(
    {},
  );
  /* 批量操作：所选 id 只按当前列表里的行计算，翻页追加后仍然有效。 */
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [batchPending, setBatchPending] = React.useState(false);

  function patchDraft(patch: Partial<Draft>) {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  function changeTransportKind(kind: TravelTransportKind | "") {
    setDraft((previous) => {
      if (!previous) return previous;

      if (kind === "driving") {
        return {
          ...previous,
          transportKind: kind,
          carrier: "",
          code: "",
          departAt: "",
          arriveAt: "",
          gateway: "",
          logo: "",
          ticketBackground: "",
          departureCode: "",
          arrivalCode: "",
        };
      }

      return {
        ...previous,
        transportKind: kind,
        startedOn: "",
        endedOn: "",
      };
    });
  }

  const selectedIds = React.useMemo(
    () => items.filter((record) => selected.has(record.id)).map((record) => record.id),
    [items, selected],
  );
  const allSelected = items.length > 0 && selectedIds.length === items.length;

  function toggleSelected(id: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function setPublishedMany(ids: readonly string[], published: boolean) {
    if (ids.length === 0) return;

    setBatchPending(true);
    try {
      const result = await setTravelRecordsPublished({
        for: [...ids],
        to: published,
      });

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      toast.success(
        published
          ? `已发布 ${result.data.updated} 条`
          : `已下架 ${result.data.updated} 条`,
      );
      setSelected(new Set());
      await reload();
    } finally {
      setBatchPending(false);
    }
  }

  async function removeMany(ids: readonly string[]) {
    if (ids.length === 0) return;

    const confirmed = await modal.confirm({
      title: ids.length > 1 ? `删除 ${ids.length} 条旅迹？` : "删除旅迹？",
      description: "车票、正文与绑定关系将一并删除，无法撤销。",
      variant: "warning",
      primaryLabel: "删除",
    });

    if (!confirmed) return;

    setBatchPending(true);
    try {
      const result = await deleteTravelRecords({ for: [...ids] });

      if (!result.ok) {
        toast.error("删除失败", result.message);
        return;
      }

      toast.success(`已删除 ${result.data.updated} 条`);
      setSelected(new Set());
      await reload();
    } finally {
      setBatchPending(false);
    }
  }

  function rowsOf(records: TravelRecordView[]): TravelRow[] {
    return records.map((record) => ({
      ...record,
      updatedLabel: new Date(record.updatedAt).toLocaleString("zh-CN"),
    }));
  }

  async function reload(preserveLoaded = false) {
    const scrollY = preserveLoaded ? window.scrollY : null;
    const targetCount = preserveLoaded ? Math.max(50, items.length) : 50;
    const collected: TravelRecordView[] = [];
    let nextCursor: string | null = null;
    let remaining = targetCount;

    while (remaining > 0) {
      const pageLimit = Math.min(100, remaining);
      const result = await fetchTravelRecords({
        limit: pageLimit,
        cursor: nextCursor ?? undefined,
      });

      if (!result.ok) {
        toast.error("读取失败", result.message);
        return;
      }

      collected.push(...result.data.items);
      nextCursor = result.data.nextCursor;
      remaining -= pageLimit;
      if (nextCursor === null || result.data.items.length === 0) break;
    }

    setItems(rowsOf(collected));
    setCursor(nextCursor);
    if (scrollY !== null) {
      requestAnimationFrame(() => window.scrollTo({ top: scrollY }));
    }
  }

  function closeEditor() {
    setDraft(null);
    setEditing(null);
    setFieldErrors({});
  }

  async function save() {
    if (!draft) return;

    const kind = draft.transportKind === "" ? null : draft.transportKind;
    const driving = kind === "driving";

    const departAt = driving
      ? null
      : localInputToIso(draft.departAt, time.zone);
    const arriveAt = driving
      ? null
      : localInputToIso(draft.arriveAt, time.zone);

    const payload = {
      title: draft.title,
      region: optionalText(draft.region),
      country: optionalText(draft.country),
      tag: optionalText(draft.tag),
      transportKind: kind,
      carrier: driving ? null : optionalText(draft.carrier),
      code: driving ? null : optionalText(draft.code),
      departure: optionalText(draft.departure),
      arrival: optionalText(draft.arrival),
      departAt,
      arriveAt,
      gateway: driving ? null : optionalText(draft.gateway),
      logo: driving ? null : optionalText(draft.logo),
      ticketBackground: driving ? null : optionalText(draft.ticketBackground),
      /* 机场三字码只属于航班；其余交通类型不落。 */
      departureCode:
        driving || kind !== "flight"
          ? null
          : optionalText(draft.departureCode),
      arrivalCode:
        driving || kind !== "flight" ? null : optionalText(draft.arrivalCode),
      boundArticleCategoryIds: draft.boundArticleCategoryIds,
      boundEssayTopicIds: draft.boundEssayTopicIds,
      boundTags: parseBoundTags(draft.boundTags),
      /*
        票面时间决定统计用的日期；自驾与旧数据（未设置交通类型）保留手填的起止
        日期，避免编辑旧记录时静默清空日期。
      */
      startedOn:
        driving || kind === null
          ? optionalText(draft.startedOn)
          : departAt === null
            ? null
            : departAt.slice(0, 10),
      endedOn:
        driving || kind === null
          ? optionalText(draft.endedOn)
          : arriveAt === null
            ? null
            : arriveAt.slice(0, 10),
      summary: optionalText(draft.summary),
      content: optionalText(draft.content),
      sortOrder: Number.parseInt(draft.sortOrder, 10) || 0,
      published: draft.published,
    };

    setPending(true);
    setFieldErrors({});

    try {
      const result = editing
        ? await updateTravelRecord({ for: editing.id, with: payload })
        : await createTravelRecord({ with: payload });

      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? {});
        toast.error("保存失败", result.message);
        return;
      }

      toast.success("已保存");
      setDraft(null);
      setEditing(null);
      await reload(true);
    } finally {
      setPending(false);
    }
  }

  async function remove(record: TravelRow) {
    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: "删除旅迹？",
      description: "删除后公开地址不再可访问，操作不可撤销。",
      content: <p className="text-muted-foreground">{record.title}</p>,
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    const result = await deleteTravelRecord({ for: record.id });

    if (!result.ok) {
      toast.error("删除失败", result.message);
      return;
    }

    toast.success("已删除");

    if (editing?.id === record.id) {
      setEditing(null);
      setDraft(null);
    }

    await reload();
  }

  const errorOf = (field: string) => fieldErrors[field]?.[0];
  const driving = draft?.transportKind === "driving";
  const hasKind = draft !== null && draft.transportKind !== "";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          每条旅迹是一张车票或机票；勾选后可批量发布、下架或删除。
        </p>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setFieldErrors({});
            setDraft({ ...EMPTY_DRAFT });
          }}
        >
          <PlusIcon data-icon="inline-start" />
          新建旅迹
        </Button>
      </div>

      <SideDrawer
        open={draft !== null}
        onOpenChange={(open) => { if (!open && !pending) closeEditor(); }}
        title={editing ? "编辑旅迹" : "新建旅迹"}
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
          <div className="space-y-5">
            <div className="space-y-4">
              <FormField id="travel-title" label="标题" error={errorOf("title")}>
                <Input
                  id="travel-title"
                  value={draft.title}
                  aria-invalid={errorOf("title") ? true : undefined}
                  aria-describedby={errorOf("title") ? "travel-title-error" : undefined}
                  onChange={(event) =>
                    patchDraft({ title: event.target.value })
                  }
                />
              </FormField>

              <FormField id="travel-region" label="地区">
                <Input
                  id="travel-region"
                  value={draft.region}
                  onChange={(event) =>
                    patchDraft({ region: event.target.value })
                  }
                />
              </FormField>

              <FormField id="travel-country" label="国家或区域代码" width="compact">
                <Input
                  id="travel-country"
                  value={draft.country}
                  onChange={(event) =>
                    patchDraft({ country: event.target.value })
                  }
                />
              </FormField>

              <FormField id="travel-tag" label="标签" width="compact">
                <Input
                  id="travel-tag"
                  value={draft.tag}
                  onChange={(event) =>
                    patchDraft({ tag: event.target.value })
                  }
                />
              </FormField>

              <FormField id="travel-sort" label="排序" width="compact">
                <Input
                  id="travel-sort"
                  inputMode="numeric"
                  value={draft.sortOrder}
                  onChange={(event) =>
                    patchDraft({ sortOrder: event.target.value })
                  }
                />
              </FormField>

              <div className="flex items-center gap-2 pt-1">
                <Switch
                  id="travel-published"
                  checked={draft.published}
                  onCheckedChange={(value: boolean) =>
                    patchDraft({ published: value })
                  }
                />
                <Label htmlFor="travel-published">已发布</Label>
              </div>
            </div>

            <div className="space-y-4 border-t border-border pt-4">
              <h3 className="text-sm font-medium">票面信息</h3>

              <div className="space-y-4">
                <FormField
                  id="travel-transport"
                  label="交通类型"
                  width="compact"
                  error={errorOf("transportKind")}
                >
                  {narrow ? (
                    /* 移动端：滚轮选择器，选项与桌面下拉同源。 */
                    <WheelPicker
                      ariaLabel="交通类型"
                      value={
                        draft.transportKind === ""
                          ? "__none__"
                          : draft.transportKind
                      }
                      options={TRANSPORT_WHEEL_OPTIONS}
                      onChange={(value) =>
                        changeTransportKind(
                          value === "__none__"
                            ? ""
                            : (value as TravelTransportKind),
                        )
                      }
                    />
                  ) : (
                    <Select
                      value={
                        draft.transportKind === ""
                          ? "__none__"
                          : draft.transportKind
                      }
                      items={TRANSPORT_OPTIONS.map((option) => ({
                        value:
                          option.value === "" ? "__none__" : option.value,
                        label: option.label,
                      }))}
                      onValueChange={(value) =>
                        changeTransportKind(
                          value === "__none__"
                            ? ""
                            : (value as TravelTransportKind),
                        )
                      }
                    >
                      <SelectTrigger
                        id="travel-transport"
                        className="w-full"
                        aria-invalid={
                          errorOf("transportKind") ? true : undefined
                        }
                        aria-describedby={
                          errorOf("transportKind")
                            ? "travel-transport-error"
                            : undefined
                        }
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TRANSPORT_OPTIONS.map((option) => (
                          <SelectItem
                            key={
                              option.value === ""
                                ? "__none__"
                                : option.value
                            }
                            value={
                              option.value === "" ? "__none__" : option.value
                            }
                          >
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </FormField>

                <FormField id="travel-departure" label="出发地">
                  <Input
                    id="travel-departure"
                    value={draft.departure}
                    disabled={!hasKind}
                    onChange={(event) =>
                      patchDraft({ departure: event.target.value })
                    }
                  />
                </FormField>

                <FormField id="travel-arrival" label="到达地">
                  <Input
                    id="travel-arrival"
                    value={draft.arrival}
                    disabled={!hasKind}
                    onChange={(event) =>
                      patchDraft({ arrival: event.target.value })
                    }
                  />
                </FormField>
              </div>

              {hasKind && driving ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <DateField
                    id="travel-start"
                    label="路线开始日期"
                    value={draft.startedOn}
                    onChange={(value) => patchDraft({ startedOn: value })}
                  />
                  <DateField
                    id="travel-end"
                    label="路线结束日期"
                    hint="留空表示不填写结束日期。"
                    value={draft.endedOn}
                    onChange={(value) => patchDraft({ endedOn: value })}
                  />
                </div>
              ) : null}

              {hasKind && !driving ? (
                <div className="space-y-4">
                  {draft.transportKind === "flight" ? (
                    <>
                      <FormField id="travel-departure-code" label="出发机场三字码" width="compact">
                        <Input
                          id="travel-departure-code"
                          value={draft.departureCode}
                          maxLength={8}
                          onChange={(event) =>
                            patchDraft({
                              departureCode: event.target.value.toUpperCase(),
                            })
                          }
                          placeholder="PEK"
                        />
                      </FormField>

                      <FormField id="travel-arrival-code" label="到达机场三字码" width="compact">
                        <Input
                          id="travel-arrival-code"
                          value={draft.arrivalCode}
                          maxLength={8}
                          onChange={(event) =>
                            patchDraft({
                              arrivalCode: event.target.value.toUpperCase(),
                            })
                          }
                          placeholder="SHA"
                        />
                      </FormField>
                    </>
                  ) : null}

                  <FormField id="travel-carrier" label="承运方">
                    <Input
                      id="travel-carrier"
                      value={draft.carrier}
                      onChange={(event) =>
                        patchDraft({ carrier: event.target.value })
                      }
                    />
                  </FormField>

                  <FormField id="travel-code" label="编号" width="compact" error={errorOf("code")}>
                    <Input
                      id="travel-code"
                      value={draft.code}
                      aria-invalid={errorOf("code") ? true : undefined}
                      aria-describedby={errorOf("code") ? "travel-code-error" : undefined}
                      onChange={(event) =>
                        patchDraft({ code: event.target.value })
                      }
                      placeholder="车次 / 航班号"
                    />
                  </FormField>

                  <FormField id="travel-depart-at" label="出发时间" error={errorOf("departAt")}>
                    <Input
                      id="travel-depart-at"
                      type="datetime-local"
                      value={draft.departAt}
                      aria-invalid={
                        errorOf("departAt") ? true : undefined
                      }
                      aria-describedby={errorOf("departAt") ? "travel-depart-at-error" : undefined}
                      onChange={(event) =>
                        patchDraft({ departAt: event.target.value })
                      }
                    />
                  </FormField>

                  <FormField id="travel-arrive-at" label="到达时间" error={errorOf("arriveAt")}>
                    <Input
                      id="travel-arrive-at"
                      type="datetime-local"
                      value={draft.arriveAt}
                      aria-invalid={
                        errorOf("arriveAt") ? true : undefined
                      }
                      aria-describedby={errorOf("arriveAt") ? "travel-arrive-at-error" : undefined}
                      onChange={(event) =>
                        patchDraft({ arriveAt: event.target.value })
                      }
                    />
                  </FormField>

                  <FormField id="travel-gateway" label="站台 / 登机口 / 航站楼">
                    <Input
                      id="travel-gateway"
                      value={draft.gateway}
                      onChange={(event) =>
                        patchDraft({ gateway: event.target.value })
                      }
                    />
                  </FormField>

                  <div>
                    <ImagePickerField
                      id="travel-logo"
                      label="承运方 LOGO"
                      value={draft.logo}
                      onChange={(value) => patchDraft({ logo: value })}
                      hint="从图片管理器选择或上传承运方标志。"
                    />
                  </div>

                  <div>
                    <ImagePickerField
                      id="travel-ticket-background"
                      label="票面背景"
                      value={draft.ticketBackground}
                      onChange={(value) =>
                        patchDraft({ ticketBackground: value })
                      }
                      hint="票面底图；留空则使用默认票面。"
                    />
                  </div>
                </div>
              ) : null}

              {hasKind ? null : (
                <p className="text-xs text-muted-foreground">
                  选择交通类型后填写票面信息；自驾只填路线与日期。
                </p>
              )}
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <div>
                <h3 className="text-sm font-medium">关联内容</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  详情页下方自动列出的内容：所选文章分类下的已发布文章，与所选
                  随笔专辑下的已发布随笔。标签关键词按文章标签匹配，是可选项。
                </p>
              </div>

              <BindOptionGroup
                title="文章分类"
                empty="尚无文章分类。"
                options={categories}
                selected={draft.boundArticleCategoryIds}
                onChange={(ids) =>
                  patchDraft({ boundArticleCategoryIds: ids })
                }
              />

              <BindOptionGroup
                title="随笔专辑"
                empty="尚无随笔专辑。"
                options={topics}
                selected={draft.boundEssayTopicIds}
                onChange={(ids) =>
                  patchDraft({ boundEssayTopicIds: ids })
                }
              />

              <FormField
                id="travel-bound-tags"
                label="标签关键词"
                description="留空表示不按标签匹配。"
              >
                <Input
                  id="travel-bound-tags"
                  value={draft.boundTags}
                  aria-describedby="travel-bound-tags-description"
                  onChange={(event) =>
                    patchDraft({ boundTags: event.target.value })
                  }
                  placeholder="用逗号分隔，例如：高原, 夜行"
                />
              </FormField>
            </div>

            <div className="space-y-4 border-t border-border pt-4">
              <FormField id="travel-summary" label="摘要" multiline>
                <Textarea
                  id="travel-summary"
                  value={draft.summary}
                  onChange={(event) =>
                    patchDraft({ summary: event.target.value })
                  }
                />
              </FormField>

              <FormField id="travel-content" label="正文（Markdown）" width="stacked" multiline>
                <Textarea
                  id="travel-content"
                  value={draft.content}
                  onChange={(event) =>
                    patchDraft({ content: event.target.value })
                  }
                  className="min-h-48 font-mono text-sm"
                />
              </FormField>
            </div>

            {Object.entries(fieldErrors)
              .filter(
                ([key]) =>
                  ![
                    "title",
                    "transportKind",
                    "code",
                    "departAt",
                    "arriveAt",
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

      {items.length === 0 ? (
        <Card>
          <p className="py-16 text-center text-sm text-muted-foreground">
            尚无旅迹。
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <RowCheckbox
                checked={allSelected}
                aria-label="全选旅迹"
                onCheckedChange={(checked) =>
                  setSelected(
                    checked ? new Set(items.map((record) => record.id)) : new Set(),
                  )
                }
              />
              <p className="text-xs text-muted-foreground">
                共 {items.length} 条
                {selectedIds.length === 0
                  ? ""
                  : `，已选 ${selectedIds.length} 条`}
                。
              </p>
            </div>

            {selectedIds.length === 0 ? null : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={batchPending}
                  onClick={() => void setPublishedMany(selectedIds, true)}
                >
                  发布
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={batchPending}
                  onClick={() => void setPublishedMany(selectedIds, false)}
                >
                  下架
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={batchPending}
                  onClick={() => void removeMany(selectedIds)}
                >
                  删除
                </Button>
              </div>
            )}
          </div>

          <ul className="space-y-2">
          {items.map((record) => {
            const kind = record.transportKind;
            const Icon = kind === null ? null : TRANSPORT_ICONS[kind];

            return (
              <li key={record.id}>
                <Card>
                  <CardContent className="flex flex-wrap items-center gap-3 py-3">
                    <RowCheckbox
                      checked={selected.has(record.id)}
                      aria-label={`选择 ${record.title}`}
                      onCheckedChange={() => toggleSelected(record.id)}
                    />
                    <TicketThumb src={record.ticketBackground} />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium">
                          {record.title}
                        </span>
                        {kind === null ? (
                          <Badge variant="outline">未设置交通</Badge>
                        ) : (
                          <Badge variant="secondary">
                            {Icon === null ? null : (
                              <Icon aria-hidden className="size-3" />
                            )}
                            {TRANSPORT_LABELS[kind]}
                          </Badge>
                        )}
                        {record.code === null ? null : (
                          <span className="font-mono text-xs text-muted-foreground">
                            {record.code}
                          </span>
                        )}
                        <ListStatus tone={record.published ? "success" : "secondary"}>
                          {record.published ? "已发布" : "草稿"}
                        </ListStatus>
                      </div>

                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {routeLabel(record)}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {timeLabel(record, time)}
                      </p>
                    </div>

                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="编辑"
                      onClick={() => {
                        setEditing(record);
                        setFieldErrors({});
                        setDraft(draftOf(record, time.zone));
                      }}
                    >
                      <PencilIcon />
                    </Button>

                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="删除"
                      onClick={() => void remove(record)}
                    >
                      <Trash2Icon />
                    </Button>
                  </CardContent>
                </Card>
              </li>
            );
          })}
          </ul>
        </div>
      )}

      {cursor === null ? null : (
        <div className="flex justify-center">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              try {
                const result = await fetchTravelRecords({ limit: 50, cursor });
                if (!result.ok) {
                  toast.error("读取失败", result.message);
                  return;
                }
                setItems((previous) => [
                  ...previous,
                  ...rowsOf(result.data.items),
                ]);
                setCursor(result.data.nextCursor);
              } finally {
                setLoadingMore(false);
              }
            }}
          >
            {loadingMore ? "正在读取" : "加载更多"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 票面背景缩略图；未设置或加载失败时退化为中性块。 */
function TicketThumb({ src }: { src: string | null }) {
  const [failed, setFailed] = React.useState(false);

  if (src === null || src === "" || failed) {
    return (
      <span
        aria-hidden
        className="grid size-11 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
      >
        <TrainFrontIcon className="size-5" />
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- 票面背景来自站主填写的任意地址
    <img
      src={src}
      alt=""
      onError={() => setFailed(true)}
      className="size-11 shrink-0 rounded-lg object-cover"
    />
  );
}

export type BindOption = {
  id: string;
  name: string;
  slug?: string;
};

/**
 * 关联内容的多选列表：共享 InlineMultiPicker（iOS 设置页分组风格）。
 *
 * 候选为空时保留一条空态说明，不渲染空卡片。
 */
function BindOptionGroup({
  title,
  empty,
  options,
  selected,
  onChange,
}: {
  title: string;
  empty: string;
  options: readonly BindOption[];
  selected: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  if (options.length === 0) {
    return (
      <div className="space-y-2">
        <p className="px-1 text-xs font-medium text-muted-foreground">{title}</p>
        <p className="rounded-lg bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
          {empty}
        </p>
      </div>
    );
  }

  return (
    <InlineMultiPicker
      ariaLabel={title}
      caption={title}
      options={options.map((option) => ({
        value: option.id,
        label: option.name,
      }))}
      values={selected}
      onChange={onChange}
    />
  );
}

function routeLabel(record: TravelRecordView): string {
  const from = record.departure ?? "未填写";
  const to = record.arrival ?? "未填写";

  return `${from} 至 ${to}`;
}

function timeLabel(record: TravelRecordView, time: TimeContext): string {
  if (record.transportKind === "driving") {
    const start = record.startedOn ?? "未填写";
    const end = record.endedOn === null ? "" : ` 至 ${record.endedOn}`;

    return `${start}${end}`;
  }

  const depart =
    record.departAt === null
      ? "出发时间未填写"
      : formatDateTime(new Date(record.departAt), time);
  const arrive =
    record.arriveAt === null
      ? ""
      : formatDateTime(new Date(record.arriveAt), time);

  return arrive === "" ? depart : `${depart} 至 ${arrive}`;
}
