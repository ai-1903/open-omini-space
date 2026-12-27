"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { revokeConsentAction } from "@/lib/actions/identity-console";

/**
 * 撤销一条授权。
 *
 * ── 为什么这里不问理由 ──────────────────────────────────────────────────
 * 令牌那边的撤销理由在数据层是必填的（`identity_tokens_revocation_consistent`），
 * 而 `identity_consents` 没有那一列 —— 它只有 `revoked_at`。给令牌写的那句理由由
 * 服务层固定成「管理员撤销授权」，所以这里没有可填的东西，问了也是白问。
 *
 * ── ⚠️ 撤的到底是什么，必须说清 ─────────────────────────────────────────
 * 这一页唯一会真出事的地方：只标 `consents.revoked_at` 的话，界面上那条记录变成
 * 「已撤销」，而那个应用手里的 refresh 令牌照样能换 —— 一次看起来成功的撤销，
 * 实际什么都没挡住。服务层两件事一起做，这里负责让站主**知道**它在做什么。
 */
export function ConsentRevokeButton({
  id,
  subject,
}: {
  id: string;
  /** 人类可读描述，例如「张三 · 手机应用」。 */
  subject: string;
}) {
  const modal = useModal();
  const toast = useToast();
  const router = useRouter();

  const [pending, setPending] = React.useState(false);

  async function revoke() {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: `撤销授权：${subject}`,
      description: "此应用将不能再以该用户的名义访问。",
      content: (
        <p className="text-muted-foreground">
          该用户在此应用下的<strong>全部令牌</strong>将一并撤销（不仅限于本次授权
          记录）。该应用下次刷新时将无法获取新的访问令牌，用户需重新授权。
        </p>
      ),
      primaryLabel: "撤销授权",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const response = await revokeConsentAction({ id });

      if (response.ok) {
        toast.success("授权已撤销");
        router.refresh();
      } else {
        toast.error("撤销失败", response.message);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => void revoke()}
    >
      撤销
    </Button>
  );
}
