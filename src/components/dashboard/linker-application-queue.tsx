"use client";

import { ListActionHeading, ListRow, ListRowMenu, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { RowCheckbox } from "@/components/ui/row-checkbox";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { setLinkerReviewStatusAction } from "@/lib/actions/linker";
import type { AdminLinkerLink } from "@/lib/linker/service";

/**
 * 前台申请的待审队列。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  通过 = 显示
 * ══════════════════════════════════════════════════════════════════════════
 * 「通过」**同时**把可见性打开（见 `lib/linker/service.ts` 的
 * `setLinkReviewStatus`）。申请进来时 `is_visible` 是 `false` —— 那是对的，
 * 它不该在审核前露面；而站主点下「通过」之后它就该出现。
 *
 * ⚠️ 这里一度是两步（通过 → 再去「链接」页设为显示），而那是个**恶性 bug**：
 * 站主在后台看到「已通过」、在前台什么都看不到，而这与他做的事没有任何可见的联系，
 * 他会以为功能坏了。
 *
 * 📌 想让它不出现的站主，在「链接」那一页点一下「隐藏」—— 那是一个**明确**的动作，
 * 而「通过之后还要再点一次」是一个**必须知道才会做**的动作。
 */
export function LinkerApplicationQueue({
  applications,
}: {
  applications: readonly AdminLinkerLink[];
}) {
  const toast = useToast();
  const modal = useModal();
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = React.useState(false);

  const allSelected =
    applications.length > 0 && selected.size === applications.length;

  function toggle(id: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function decide(
    ids: readonly string[],
    status: "approved" | "rejected",
  ) {
    if (ids.length === 0) return;

    const approving = status === "approved";

    const result = await modal.open({
      variant: "confirm",
      title: approving
        ? ids.length > 1
          ? `通过 ${ids.length} 条申请`
          : "通过这条申请"
        : ids.length > 1
          ? `拒绝 ${ids.length} 条申请`
          : "拒绝这条申请",
      description: approving
        ? "通过后将立即显示于前台。"
        : "拒绝后不会显示于前台。记录保留，可随时改回。",
      primaryLabel: approving ? "通过" : "拒绝",
    });

    if (result.action !== "primary") return;

    setBusy(true);
    try {
      const done = await setLinkerReviewStatusAction(ids, status);

      if (done.ok) {
        toast.success(
          approving ? "已通过，已显示于前台。" : "已拒绝。",
        );
        setSelected(new Set());
      } else {
        toast.error("操作失败", done.message);
      }
    } finally {
      setBusy(false);
    }
  }

  if (applications.length === 0) {
    return (
      <div className="bg-card rounded-xl border border-dashed border-border/70 px-6 py-16 text-center text-sm text-muted-foreground">
        没有待审的申请。
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          共 {applications.length} 条待审
          {selected.size > 0 ? `，已选 ${selected.size} 条` : ""}。
        </p>

        {selected.size > 0 ? (
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void decide([...selected], "approved")}
            >
              通过
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void decide([...selected], "rejected")}
            >
              拒绝
            </Button>
          </div>
        ) : null}
      </div>

      <ListSurface>
        <ListTable>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <RowCheckbox
                  checked={allSelected}
                  aria-label="全选"
                  onCheckedChange={() =>
                    setSelected(
                      allSelected
                        ? new Set()
                        : new Set(applications.map((item) => item.id)),
                    )
                  }
                />
              </TableHead>
              <TableHead>站点</TableHead>
              <TableHead>描述</TableHead>
              <ListActionHeading />
            </TableRow>
          </TableHeader>

          <TableBody>
            {applications.map((application) => (
              <ListRow key={application.id}>
                <TableCell>
                  <RowCheckbox
                    checked={selected.has(application.id)}
                    aria-label={`选择 ${application.name}`}
                    onCheckedChange={() => toggle(application.id)}
                  />
                </TableCell>

                <TableCell>
                  <div className="flex flex-col">
                    <span className="font-medium">{application.name}</span>
                    <a
                      href={application.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-muted-foreground hover:underline"
                    >
                      {application.url}
                    </a>
                  </div>
                </TableCell>

                <TableCell className="text-sm text-muted-foreground">
                  {application.description || "—"}
                </TableCell>

                <TableCell>
                  <ListRowMenu label={`「${application.name}」的操作`} disabled={busy}>
                      <DropdownMenuItem onClick={() => void decide([application.id], "approved")}>通过</DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onClick={() => void decide([application.id], "rejected")}>拒绝</DropdownMenuItem>
                    </ListRowMenu>
                </TableCell>
              </ListRow>
            ))}
          </TableBody>
        </ListTable>
      </ListSurface>
    </div>
  );
}
