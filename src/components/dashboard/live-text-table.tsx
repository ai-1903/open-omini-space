"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import {
  EMPTY_DRAFT,
  LiveTextEditor,
  type LiveTextDraft,
} from "@/components/dashboard/live-text-editor";
import { ListStatus } from "@/components/dashboard/content-list";
import { RecordWorkbench } from "@/components/dashboard/record-workbench";
import type { RecordTableColumn } from "@/components/dashboard/record-table";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import {
  deleteLiveTextsAction,
  setLiveTextStatusAction,
} from "@/lib/actions/live-text";
import { LIVE_TEXT_STATUS_LABELS } from "@/lib/live-text/model";
import type { AdminLiveText } from "@/lib/live-text/service";

/**
 * 后台的一言列表。
 *
 * 列表与抽屉表单的形状交给共享的 `RecordWorkbench`：选择、批量操作菜单、新建与编辑
 * 在列表下方原地展开、弹簧进出场，都与其他后台列表同一套。独立编辑页仍保留，按地址
 * 可以直接打开。
 *
 * 编辑所需的完整草稿由列表页随数据一起传入（`drafts`），所以点「编辑」立即回填，
 * 不再为一次点击多走一个读取动作。
 */
export function LiveTextTable({
  texts,
  drafts,
}: {
  texts: AdminLiveText[];
  drafts: Readonly<Record<string, LiveTextDraft>>;
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  async function changeStatus(
    ids: readonly string[],
    status: "published" | "draft",
  ) {
    setBusy(true);
    const result = await setLiveTextStatusAction(ids, status);
    setBusy(false);

    if (!result.ok) {
      toast.error("操作失败", result.message);
      return;
    }

    toast.success(
      status === "published"
        ? `已发布 ${result.data.updated} 条`
        : `已转为草稿 ${result.data.updated} 条`,
    );
  }

  async function remove(ids: readonly string[]) {
    const confirmed = await modal.confirm({
      title: `删除 ${ids.length} 条一言？`,
      description: "段落、对话人与消息将一并删除，无法撤销。",
      variant: "warning",
      primaryLabel: "删除",
    });

    if (!confirmed) return;

    setBusy(true);
    const result = await deleteLiveTextsAction(ids);
    setBusy(false);

    if (!result.ok) {
      toast.error("删除失败", result.message);
      return;
    }

    toast.success(`已删除 ${result.data.deleted} 条`);
  }

  const columns: RecordTableColumn<AdminLiveText>[] = [
    {
      key: "content",
      header: "正文",
      /*
        ⚠️ 标了 `title` 之后这一格整体可点 —— 站主点那条一言本身就能进去编辑，
        不必去够最右边那个只有图标的按钮。
      */
      title: true,
      className: "max-w-80",
      cell: (text) => <span className="line-clamp-2 text-sm">{text.content}</span>,
    },
    {
      key: "status",
      header: "状态",
      className: "w-24",
      cell: (text) => (
        <ListStatus tone={text.status === "published" ? "success" : "secondary"}>
          {LIVE_TEXT_STATUS_LABELS[text.status]}
        </ListStatus>
      ),
    },
    {
      key: "publishedAt",
      header: "发布时间",
      className: "w-32",
      cell: (text) => (
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatDate(text.publishedAt)}
        </span>
      ),
    },
    {
      key: "byline",
      header: "出处 / 作者",
      className: "w-40",
      cell: (text) => (
        <span className="text-xs text-muted-foreground">
          {[text.source, text.author].filter(Boolean).join(" · ") || "—"}
        </span>
      ),
    },
  ];

  return (
    <RecordWorkbench
      rows={texts}
      columns={columns}
      labelOf={(text) => text.content.slice(0, 20)}
      empty="还没有一言。点「新建一言」写第一条。"
      createLabel="新建一言"
      formPresentation="drawer"
      createTitle="新建一言"
      editTitle={() => "编辑一言"}
      createForm={(context) => (
        <LiveTextEditor
          id={null}
          initial={EMPTY_DRAFT}
          onDone={context.onSaved}
          onCancel={context.close}
          onPendingChange={context.setPending}
        />
      )}
      editForm={(text, context) => {
        const draft = drafts[text.id];
        if (draft === undefined) return null;

        return (
          <LiveTextEditor
            id={text.id}
            initial={draft}
            onDone={context.onSaved}
            onCancel={context.close}
            onPendingChange={context.setPending}
          />
        );
      }}
      onSaved={() => router.refresh()}
      remove={(ids) => void remove(ids)}
      busy={busy}
      dividerFrom="content"
      batch={(ids) => [
        { label: "发布", run: () => void changeStatus(ids, "published") },
        { label: "转为草稿", run: () => void changeStatus(ids, "draft") },
      ]}
    />
  );
}

/**
 * 列表上的日期。
 *
 * ⚠️ **没有发布时间的显示成「—」而不是「未发布」**：状态那一列已经说了这件事，
 * 这一列要说的是「什么时候说的」。两列说同一句话时，其中一列就没有存在意义了。
 */
function formatDate(value: Date | null): string {
  if (!value) return "—";

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}
