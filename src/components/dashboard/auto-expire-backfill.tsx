"use client";

import { CalendarClockIcon } from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { backfillAutoExpireAction } from "@/lib/actions/articles";
import { AUTO_EXPIRE_DAYS } from "@/lib/settings/content";

/**
 * 给已有的文章补上有效期。
 *
 * 自动规则只在**发布那一刻**跑（见 `services/articles.ts` 里的 `applyAutoExpire`），
 * 所以开关打开之前发布的那些文章不会自己长出日期来。这个按钮就是那次性的补齐。
 *
 * ── 为什么是一个按钮，而不是开关一变就弹窗 ──────────────────────────────
 * 它是一次批量的写库操作，而且**没有撤销**。把「我打开了一个开关」和「请把三百篇文章
 * 改一遍」当成同一个意图，等于让一次误点变成一次不可逆的批量修改。按钮把两件事分开：
 * 开关说的是规则，按钮说的才是「现在就用这条规则处理存量」。
 *
 * ── 为什么读的是已保存的值，而不是表单里的草稿 ──────────────────────────
 * 因为回填真的会去读数据库里的规则。让按钮跟着草稿亮起来，会造出一个「看起来能点、
 * 点了却按旧规则办事」的按钮 —— 比让它先保持灰的更糟。
 */
export function AutoExpireBackfillCard({ hasPolicy }: { hasPolicy: boolean }) {
  const modal = useModal();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);

  async function run() {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: "为既有文章回填有效期？",
      description: `所有已发布且尚未设置有效期的文章，将补上「发布日 + ${AUTO_EXPIRE_DAYS} 天」；已手动填写者保持原样。此操作不可撤销。`,
      primaryLabel: "开始回填",
    });

    if (!confirmed) return;

    setBusy(true);
    try {
      const result = await backfillAutoExpireAction();

      if (!result.ok) {
        toast.error("回填失败", result.message);
      } else if (result.data.updated === 0) {
        toast.info("无待回填的文章", "已发布的文章均已设置有效期。");
      } else {
        toast.success(`已为 ${result.data.updated} 篇文章完成有效期回填`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-dashed bg-card">
      <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">为既有文章回填</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {hasPolicy
              ? "按已保存的规则，一次性为既有文章补齐有效期。"
              : "启用自动失效（总开关，或至少选中一个分类）并保存后，方可回填。"}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !hasPolicy}
          onClick={() => void run()}
        >
          <CalendarClockIcon />
          {busy ? "回填中…" : "开始回填"}
        </Button>
      </CardContent>
    </Card>
  );
}
