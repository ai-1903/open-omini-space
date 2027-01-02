"use client";

import { RefreshCwIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { ListStatus } from "@/components/dashboard/content-list";
import { RecordWorkbench } from "@/components/dashboard/record-workbench";
import type { RecordTableColumn } from "@/components/dashboard/record-table";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { ColorField } from "@/components/ui/color-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteLinkerLinksAction,
  checkAllLinkerLinks,
  probeLinkerLinksAction,
  saveLinkerLinkAction,
  setLinkerReviewStatusAction,
  setLinkerVisibilityAction,
} from "@/lib/actions/linker";
import type { AdminLinkerLink } from "@/lib/linker/service";
import {
  LINKER_REACHABILITY_LABELS,
  LINKER_REVIEW_STATUS_LABELS,
} from "@/lib/linker";
import { cn } from "@/lib/utils";

/**
 * 后台的链接表格：新建、修改、删除、批量删除、连通检测。
 *
 * 列表与展开表单的形状交给共享的 `RecordWorkbench`：点击新建或编辑之后，表单在列表
 * 下方原地展开，与其他后台列表同一套动画；不再另开弹窗。
 *
 * ⚠️ **按钮只是界面表现，每个操作都会在服务端重新鉴权。** 这里隐藏按钮从来不是
 * 安全边界。
 */

type Category = { id: string; name: string };

/** 编辑表单的草稿。卡片色拆成十六进制与不透明度两栏，保存时再合成存储格式。 */
type Draft = {
  name: string;
  url: string;
  description: string;
  iconUrl: string;
  accentHex: string;
  /** 0 至 100 的整数百分比。 */
  accentAlpha: number;
  categoryId: string;
};

const EMPTY_DRAFT: Draft = {
  name: "",
  url: "",
  description: "",
  iconUrl: "",
  accentHex: "",
  accentAlpha: 40,
  categoryId: "",
};

/**
 * 已存的卡片色转成编辑表单的两栏。
 *
 * 库里的格式是 `R G B / A`（前台申请表与友链卡片都按该格式读写），后台表单需要的是
 * 十六进制加百分比；此前仅识别 `#rrggbb`，于是从申请表进来的颜色一打开编辑就变成
 * 默认灰，保存一次还会把原值覆盖掉。
 */
function parseStoredAccent(raw: string | null): {
  hex: string;
  alpha: number;
} {
  if (raw === null) return { hex: "", alpha: 40 };

  const trimmed = raw.trim();
  if (trimmed === "") return { hex: "", alpha: 40 };

  const hex = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex) return { hex: `#${hex[1]!.toLowerCase()}`, alpha: 100 };

  const channels =
    /^(?:rgb\(\s*)?(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*(?:\/\s*([\d.]+)\s*)?\)?$/i.exec(
      trimmed,
    );
  if (!channels) return { hex: "", alpha: 40 };

  const toHex = (part: string) =>
    Math.min(255, Number(part)).toString(16).padStart(2, "0");
  const alpha = Number(channels[4] ?? "1");

  return {
    hex: `#${toHex(channels[1]!)}${toHex(channels[2]!)}${toHex(channels[3]!)}`,
    alpha: Number.isFinite(alpha)
      ? Math.round(Math.min(1, Math.max(0, alpha)) * 100)
      : 100,
  };
}

/**
 * 编辑表单的两栏合成存储格式。
 *
 * 空十六进制表示不自定颜色，返回空串（服务层会存成 null，前台使用默认配色）。
 * 写成 `R G B / A` 与前台申请表一致，见 `lib/db/schema.ts` 的 accent_color。
 */
function serializeAccent(draft: Draft): string {
  if (!/^#[0-9a-f]{6}$/i.test(draft.accentHex)) return "";

  const channels = [1, 3, 5].map((offset) =>
    Number.parseInt(draft.accentHex.slice(offset, offset + 2), 16),
  );

  return `${channels.join(" ")} / ${(draft.accentAlpha / 100).toFixed(2)}`;
}

function draftOf(link: AdminLinkerLink | null): Draft {
  if (link === null) return EMPTY_DRAFT;

  const accent = parseStoredAccent(link.accentColor);

  return {
    name: link.name,
    url: link.url,
    description: link.description,
    iconUrl: link.iconUrl ?? "",
    accentHex: accent.hex,
    accentAlpha: accent.alpha,
    categoryId: link.categoryId ?? "",
  };
}

export function LinkerLinksTable({
  links,
  categories,
}: {
  links: AdminLinkerLink[];
  categories: readonly Category[];
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  /* 分段 */

  async function remove(ids: readonly string[]) {
    if (ids.length === 0) return;

    const confirmed = await modal.open({
      variant: "confirm",
      title: ids.length > 1 ? `删除 ${ids.length} 条链接` : `删除当前链接`,
      description: "删除之后不能恢复。",
      primaryLabel: "删除",
    });

    if (confirmed.action !== "primary") return;

    setBusy(true);
    try {
      const done = await deleteLinkerLinksAction(ids);
      if (done.ok) toast.success(`已删除 ${done.data.deleted} 条`);
      else toast.error("删除失败", done.message);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /* 分段 */

  async function setVisibility(ids: readonly string[], isVisible: boolean) {
    setBusy(true);
    try {
      const done = await setLinkerVisibilityAction(ids, isVisible);
      if (done.ok) toast.success(isVisible ? "已设为显示" : "已设为隐藏");
      else toast.error("操作失败", done.message);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function approve(ids: readonly string[]) {
    setBusy(true);
    try {
      const done = await setLinkerReviewStatusAction(ids, "approved");
      if (done.ok) toast.success("已通过");
      else toast.error("操作失败", done.message);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * 立刻检测选中的这几条。
   *
   * 忽略缓存窗口，判定仍遵守「连续两次确定失败才判失联」。
   */
  async function probe(ids: readonly string[]) {
    if (ids.length === 0) return;

    setBusy(true);
    try {
      const done = await probeLinkerLinksAction(ids);
      if (done.ok) toastProbeSummary(done.data);
      else toast.error("检测失败", done.message);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * 一键检测全部链接。
   *
   * 服务端一次取全部 id，沿用同一条检测实现：并发上限、超时与三档判定都在服务层，
   * 不因为「一次测全部」而改成串行或放开并发。按钮本身可重复点，结果写回库之后
   * 列表的连通状态会刷新出来。
   */
  async function probeAll() {
    setBusy(true);
    try {
      const done = await checkAllLinkerLinks({ in: "dashboard" });
      if (done.ok) toastProbeSummary(done.data);
      else toast.error("检测失败", done.message);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function toastProbeSummary(summary: {
    probed: number;
    online: number;
    offline: number;
    unknown: number;
    wentOffline: number;
  }) {
    const base = `检测 ${summary.probed} 条：可访问 ${summary.online}，不可访问 ${summary.offline}，未知 ${summary.unknown}`;
    const text =
      summary.wentOffline > 0
        ? `${base}；其中 ${summary.wentOffline} 条由可访问转为不可访问`
        : base;

    if (summary.offline > 0 || summary.wentOffline > 0) {
      toast.warning("检测完成", text);
    } else {
      toast.success("检测完成", text);
    }
  }

  /* 分段 */

  const columns: RecordTableColumn<AdminLinkerLink>[] = [
    {
      key: "site",
      header: "站点",
      title: true,
      cell: (link) => (
        <div className="flex flex-col">
          <span className="font-medium">{link.name}</span>
          <a
            href={link.url}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-muted-foreground hover:underline"
          >
            {link.url}
          </a>
        </div>
      ),
    },
    {
      key: "category",
      header: "分类",
      cell: (link) => (
        <span className="text-sm text-muted-foreground">
          {link.categoryName ?? "未分类"}
        </span>
      ),
    },
    {
      key: "status",
      header: "状态",
      cell: (link) => (
        <div className="flex flex-wrap gap-1">
          <ListStatus
            tone={
              link.reviewStatus === "approved"
                ? "success"
                : link.reviewStatus === "pending"
                  ? "warning"
                  : link.reviewStatus === "rejected"
                    ? "destructive"
                    : "secondary"
            }
          >
            {LINKER_REVIEW_STATUS_LABELS[link.reviewStatus]}
          </ListStatus>
          {link.isVisible ? null : <ListStatus tone="secondary">已隐藏</ListStatus>}
        </div>
      ),
    },
    {
      key: "reachability",
      header: "连通",
      cell: (link) => <ReachabilityBadge value={link.reachability} />,
    },
  ];

  return (
    <RecordWorkbench
      rows={links}
      columns={columns}
      labelOf={(link) => link.name}
      empty="还没有链接。新建一条，或者等前台提交申请。"
      createLabel="新建链接"
      createTitle="新建链接"
      formPresentation="drawer"
      editTitle={(link) => `编辑「${link.name}」`}
      createForm={(context) => (
        <LinkEditorForm
          link={null}
          categories={categories}
          onClose={context.close}
          onSaved={context.onSaved}
        />
      )}
      editForm={(link, context) => (
        <LinkEditorForm
          link={link}
          categories={categories}
          onClose={context.close}
          onSaved={context.onSaved}
        />
      )}
      onSaved={() => router.refresh()}
      remove={(ids) => void remove(ids)}
      busy={busy}
      dividerFrom="site"
      batch={(ids) => [
        { label: "通过", run: () => void approve(ids) },
        {
          label: "检测",
          icon: <RefreshCwIcon data-icon="inline-start" />,
          run: () => void probe(ids),
        },
        { label: "显示", run: () => void setVisibility(ids, true) },
        { label: "隐藏", run: () => void setVisibility(ids, false) },
      ]}
      toolbar={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            共 {links.length} 条链接。检测结果按站点的最近一次响应更新。
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void probeAll()}
          >
            <RefreshCwIcon data-icon="inline-start" />
            检查全部链接
          </Button>
        </div>
      }
    />
  );
}

/**
 * 新建与编辑共用的展开表单。
 *
 * 草稿在本地保存；保存成功后由 `RecordWorkbench` 收起面板并刷新列表。
 */
function LinkEditorForm({
  link,
  categories,
  onClose,
  onSaved,
}: {
  link: AdminLinkerLink | null;
  categories: readonly Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(link));
  const [saving, setSaving] = React.useState(false);

  const patch = (next: Partial<Draft>) =>
    setDraft((previous) => ({ ...previous, ...next }));

  async function save() {
    setSaving(true);
    try {
      const result = await saveLinkerLinkAction({
        id: link?.id,
        values: {
          name: draft.name,
          url: draft.url,
          description: draft.description,
          iconUrl: draft.iconUrl,
          accentColor: serializeAccent(draft),
          categoryId: draft.categoryId === "" ? null : draft.categoryId,
          // 可见性是单独一项，不在本表单内 —— 编辑内容不应顺带将其改掉。
          isVisible: link?.isVisible ?? true,
          sortOrder: link?.sortOrder ?? 0,
        },
      });

      if (result.ok) {
        toast.success(link === null ? "链接已创建" : "链接已更新");
        onSaved();
        return;
      }

      const firstField = result.fieldErrors
        ? Object.values(result.fieldErrors)[0]?.[0]
        : undefined;
      toast.error("保存失败", firstField ?? result.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="linker-link-name">站点名称</Label>
          <Input
            id="linker-link-name"
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="linker-link-url">站点链接</Label>
          <Input
            id="linker-link-url"
            value={draft.url}
            placeholder="https://example.com"
            onChange={(event) => patch({ url: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            以 https:// 开头，指向站点根，不要带路径。
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="linker-link-description">站点描述</Label>
        <Textarea
          id="linker-link-description"
          rows={2}
          value={draft.description}
          onChange={(event) => patch({ description: event.target.value })}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="linker-link-icon">图标地址</Label>
          <Input
            id="linker-link-icon"
            value={draft.iconUrl}
            onChange={(event) => patch({ iconUrl: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            可选。https 地址，以图片扩展名结尾。
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="linker-link-category">分类</Label>
          <Select
            value={draft.categoryId || "__none__"}
            items={[
              { value: "__none__", label: "未分类" },
              ...categories.map((category) => ({
                value: category.id,
                label: category.name,
              })),
            ]}
            onValueChange={(next) =>
              patch({ categoryId: !next || next === "__none__" ? "" : next })
            }
          >
            <SelectTrigger id="linker-link-category" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">未分类</SelectItem>
              {categories.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  {category.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <ColorField
          id="linker-link-accent"
          label="卡片色"
          value={draft.accentHex}
          onChange={(next) => patch({ accentHex: next.slice(0, 7) })}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={String(draft.accentAlpha)}
            inputMode="numeric"
            aria-label="卡片色不透明度（百分比）"
            className="w-20"
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (!Number.isFinite(parsed)) return;
              patch({ accentAlpha: Math.min(100, Math.max(0, Math.round(parsed))) });
            }}
          />
          <span className="text-xs text-muted-foreground">% 不透明度</span>
          {draft.accentHex === "" ? null : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => patch({ accentHex: "", accentAlpha: 40 })}
            >
              清除
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          留空则使用前台默认配色。保存格式与前台申请表的「卡片色」一致。
        </p>
      </div>

      <div className="pt-2 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5 [&>button]:max-sm:w-full sm:flex sm:items-center sm:gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? "保存中…" : "保存"}
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
      </div>
    </form>
  );
}

/**
 * 连通状态。
 *
 * 三档颜色按「能不能去处理」分：可访问绿色；未知灰色（超时与 4xx/5xx 都落进来，
 * 说明不了任何事）；不可访问黄色（对方不可访问不是本站的错误）。
 */
function ReachabilityBadge({
  value,
}: {
  value: AdminLinkerLink["reachability"];
}) {
  const tone = {
    online: "border-success/30 bg-success/10 text-success",
    unknown: "border-border bg-muted text-muted-foreground",
    offline: "border-warning/30 bg-warning/10 text-warning",
  }[value];

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-xs",
        tone,
      )}
    >
      {LINKER_REACHABILITY_LABELS[value]}
    </span>
  );
}
