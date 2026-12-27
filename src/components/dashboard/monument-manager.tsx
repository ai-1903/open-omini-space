"use client";

import { Loader2Icon, SaveIcon } from "lucide-react";
import * as React from "react";

import { ListStatus } from "@/components/dashboard/content-list";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Button } from "@/components/ui/button";
import {
  RecordTable,
  type RecordTableColumn,
} from "@/components/dashboard/record-table";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createMonumentEntry,
  deleteMonumentEntries,
  fetchMonumentEntries,
  setMonumentEntriesEnabled,
  updateMonumentEntry,
} from "@/lib/actions/monument";
import type {
  MonumentEntryView,
} from "@/lib/services/monument";
import type { MonumentKind, MonumentLevel } from "@/lib/db/schema";

type MonumentRow = MonumentEntryView & { updatedLabel: string };

type Draft = {
  title: string;
  message: string;
  kind: MonumentKind;
  startsOn: string;
  endsOn: string;
  level: MonumentLevel;
  enabled: boolean;
  sortOrder: string;
};


/**
 * 重复方式与等级的中文标签。
 *
 * 键值只进库与接口，界面一律用下列中文标签渲染：Select 的收起态、列表说明与徽标
 * 都不直接显示 annual / single / normal / zero。
 */
const KIND_LABELS: Record<MonumentKind, string> = {
  annual: "每年同月同日",
  single: "单日",
};

const LEVEL_LABELS: Record<MonumentLevel, string> = {
  normal: "常规",
  zero: "0 级（触发整页效果）",
};

const KIND_OPTIONS = (Object.keys(KIND_LABELS) as MonumentKind[]).map(
  (value) => ({ value, label: KIND_LABELS[value] }),
);

const LEVEL_OPTIONS = (Object.keys(LEVEL_LABELS) as MonumentLevel[]).map(
  (value) => ({ value, label: LEVEL_LABELS[value] }),
);

const EMPTY_DRAFT: Draft = {
  title: "",
  message: "",
  kind: "annual",
  startsOn: "",
  endsOn: "",
  level: "normal",
  enabled: true,
  sortOrder: "0",
};

function draftOf(entry: MonumentEntryView): Draft {
  return {
    title: entry.title,
    message: entry.message ?? "",
    kind: entry.kind,
    startsOn: entry.startsOn,
    endsOn: entry.endsOn ?? "",
    level: entry.level,
    enabled: entry.enabled,
    sortOrder: String(entry.sortOrder),
  };
}

/**
 * 纪念日管理。
 *
 * 列表读取经 `fetchMonumentEntries`，写入分别经 create/update/delete 三条动作。
 * 0 级纪念日会在当天触发前台的整页效果，列表中用独立标记说明。
 *
 * 列表形状交给 `RecordTable`：选择、全选、批量操作条与其他后台列表同一套样式，
 * 不再另写一份工具栏。批量启用/停用与批量删除各走一次中台动作，服务端校验
 * 所选 id 全部存在并在事务里执行。
 * 新建与编辑共用右侧抽屉，保存后刷新列表。
 */
export function MonumentManager({
  initialEntries,
}: {
  initialEntries: MonumentRow[];
}) {
  const toast = useToast();
  const modal = useModal();

  const [entries, setEntries] = React.useState<MonumentRow[]>(initialEntries);
  const [editing, setEditing] = React.useState<MonumentEntryView | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [pending, setPending] = React.useState(false);

  function patchDraft(patch: Partial<Draft>) {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  async function reload() {
    const result = await fetchMonumentEntries({});
    if (!result.ok) {
      toast.error("读取失败", result.message);
      return;
    }

    setEntries(
      result.data.map((entry) => ({
        ...entry,
        updatedLabel: new Date(entry.updatedAt).toLocaleString("zh-CN"),
      })),
    );
  }

  function closeEditor() {
    setDraft(null);
    setEditing(null);
  }

  async function save() {
    if (!draft) return;

    const payload = {
      title: draft.title,
      message: draft.message.trim() === "" ? null : draft.message,
      kind: draft.kind,
      startsOn: draft.startsOn,
      endsOn: draft.endsOn.trim() === "" ? null : draft.endsOn,
      level: draft.level,
      enabled: draft.enabled,
      sortOrder: Number.parseInt(draft.sortOrder, 10) || 0,
    };

    setPending(true);
    try {
      const result = editing
        ? await updateMonumentEntry({ for: editing.id, with: payload })
        : await createMonumentEntry({ with: payload });

      if (!result.ok) {
        toast.error("保存失败", result.message);
        return;
      }

      toast.success("已保存");
      setDraft(null);
      setEditing(null);
      await reload();
    } finally {
      setPending(false);
    }
  }

  async function setEnabledMany(ids: readonly string[], enabled: boolean) {
    if (ids.length === 0) return;

    setPending(true);
    try {
      /*
        一次调用，不循环：服务端校验所选 id 全部存在并在同一个事务里更新，
        中途失败不会留下改了一半的列表。
      */
      const result = await setMonumentEntriesEnabled({ for: [...ids], to: enabled });

      if (!result.ok) {
        toast.error("操作失败", result.message);
      } else {
        toast.success(
          enabled ? `已启用 ${result.data.updated} 条` : `已停用 ${result.data.updated} 条`,
        );
      }

      await reload();
    } finally {
      setPending(false);
    }
  }

  async function removeMany(ids: readonly string[]) {
    if (ids.length === 0) return;

    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: ids.length > 1 ? `删除 ${ids.length} 条纪念日？` : "删除纪念日？",
      description: "删除后当天不再命中，操作不可撤销。",
      content: (
        <p className="text-muted-foreground">
          {ids.length > 1
            ? `将删除选中的 ${ids.length} 条。`
            : entries.find((entry) => entry.id === ids[0])?.title ?? ""}
        </p>
      ),
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      // 与批量启停同一条规矩：一次调用、服务端事务，不逐条删。
      const result = await deleteMonumentEntries({ for: [...ids] });

      if (!result.ok) {
        toast.error("删除失败", result.message);
      } else {
        toast.success(`已删除 ${result.data.updated} 条`);
      }

      await reload();
    } finally {
      setPending(false);
    }
  }

  /*
    列交给 RecordTable 画：表头、选择框、批量操作条都由该组件统一，与友链、一言的
    列表保持一致。标题列可点开编辑；状态列保留单条启停开关，方便不选直接切换。
  */
  const columns: RecordTableColumn<MonumentRow>[] = [
    {
      key: "title",
      header: "标题",
      title: true,
      cell: (entry) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{entry.title}</span>
          {entry.level === "zero" ? (
            <Badge variant="secondary">0 级</Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: "range",
      header: "日期",
      cell: (entry) => (
        <span className="text-sm text-muted-foreground">
          {entry.startsOn}
          {entry.endsOn ? ` 至 ${entry.endsOn}` : ""}
        </span>
      ),
    },
    {
      key: "kind",
      header: "重复方式",
      cell: (entry) => (
        <span className="text-sm text-muted-foreground">
          {KIND_LABELS[entry.kind]}
        </span>
      ),
    },
    {
      key: "status",
      header: "状态",
      cell: (entry) => (
        <div className="flex items-center gap-2">
          <ListStatus tone={entry.enabled ? "success" : "secondary"}>
            {entry.enabled ? "启用" : "已停用"}
          </ListStatus>
          <Switch
            checked={entry.enabled}
            onCheckedChange={() => void setEnabledMany([entry.id], !entry.enabled)}
            aria-label={entry.enabled ? "停用" : "启用"}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        当天命中的条目会显示在前台；0 级条目会触发整页效果。
      </p>

      <SideDrawer
        open={draft !== null}
        onOpenChange={(open) => { if (!open && !pending) closeEditor(); }}
        title={editing ? "编辑纪念日" : "新建纪念日"}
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
            <FormField id="monument-title" label="标题">
              <Input
                id="monument-title"
                value={draft.title}
                onChange={(event) =>
                  patchDraft({ title: event.target.value })
                }
              />
            </FormField>

            <FormField id="monument-message" label="说明" multiline>
              <Textarea
                id="monument-message"
                value={draft.message}
                onChange={(event) =>
                  patchDraft({ message: event.target.value })
                }
              />
            </FormField>

            <FormField id="monument-kind" label="重复方式" width="compact">
              <Select
                value={draft.kind}
                onValueChange={(value) =>
                  patchDraft({ kind: value as MonumentKind })
                }
                items={KIND_OPTIONS}
                /*
                  收起态的 trigger 从 `items` 取标签；缺少 items 时 Base UI
                  会直接打印库里的英文键值。
                */
              >
                <SelectTrigger id="monument-kind" className="w-full">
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

            <FormField id="monument-level" label="等级" width="compact">
              <Select
                value={draft.level}
                onValueChange={(value) =>
                  patchDraft({ level: value as MonumentLevel })
                }
                items={LEVEL_OPTIONS}
              >
                <SelectTrigger id="monument-level" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEVEL_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>

            <div className="grid gap-3 sm:grid-cols-2">
              <DateField
                id="monument-start"
                label="开始日期"
                value={draft.startsOn}
                onChange={(value) => patchDraft({ startsOn: value })}
              />

              <DateField
                id="monument-end"
                label="结束日期"
                hint="留空表示只有一天。"
                value={draft.endsOn}
                onChange={(value) => patchDraft({ endsOn: value })}
              />
            </div>

            <FormField id="monument-sort" label="排序" width="compact">
              <Input
                id="monument-sort"
                inputMode="numeric"
                value={draft.sortOrder}
                onChange={(event) =>
                  patchDraft({ sortOrder: event.target.value })
                }
              />
            </FormField>

            <div className="flex items-center gap-2 pt-1">
              <Switch
                id="monument-enabled"
                checked={draft.enabled}
                onCheckedChange={(value: boolean) =>
                  patchDraft({ enabled: value })
                }
              />
              <Label htmlFor="monument-enabled">启用</Label>
            </div>
          </div>
        )}
      </SideDrawer>

      <RecordTable
        rows={entries}
        columns={columns}
        dividerFrom="title"
        labelOf={(entry) => entry.title}
        empty="尚无纪念日。新建一条，前台当天就会命中。"
        create={{
          label: "新建纪念日",
          onClick: () => {
            setEditing(null);
            setDraft({ ...EMPTY_DRAFT });
          },
        }}
        edit={{
          onClick: (entry) => {
            setEditing(entry);
            setDraft(draftOf(entry));
          },
        }}
        remove={(ids) => void removeMany(ids)}
        busy={pending}
        batch={(ids) => [
          {
            label: "停用",
            variant: "outline",
            disabled: pending,
            run: () => void setEnabledMany(ids, false),
          },
          {
            label: "启用",
            variant: "outline",
            disabled: pending,
            run: () => void setEnabledMany(ids, true),
          },
        ]}
      />
    </div>
  );
}
