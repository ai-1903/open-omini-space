"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { revokeSessionAction } from "@/lib/actions/identity-console";

/**
 * 撤销一个令牌。
 *
 * ── 为什么理由要问，而且必填 ────────────────────────────────────────────
 * `identity_tokens` 上有一条约束要求 `revoked_at` 与 `revoked_reason` 同时写 ——
 * 也就是说「为什么撤销」这件事在数据层就是必填的。界面上给它一个默认值（比如
 * 「管理员操作」）会让那条约束变成形式：真正需要答案的时候，库里躺着的是一句
 * 每次都一样的废话。
 *
 * ── ⚠️ 撤销一行不等于退出那个设备 ────────────────────────────────────────
 * 一个会话在这里是三条令牌（access / refresh / id）。refresh 那一行才是长期凭据。
 * 所以撤销 access 时这句提示必须说出来 —— 不说的话，站长撤完发现那个应用几分钟后
 * 又活了，会以为是撤销没生效，而实际上是撤错了行。
 */
export function SessionRevokeButton({
  id,
  kind,
  subject,
}: {
  id: string;
  kind: "access" | "refresh" | "id";
  /** 给弹窗标题用的人类可读描述，例如「张三 · 手机应用」。 */
  subject: string;
}) {
  const modal = useModal();
  const toast = useToast();
  const router = useRouter();

  const [pending, setPending] = React.useState(false);

  async function revoke() {
    const result = await modal.open({
      variant: "form",
      size: "md",
      title: `撤销会话：${subject}`,
      description: "撤销后此令牌立即失效。",
      content:
        kind === "refresh" ? (
          <p className="text-muted-foreground">
            这是 refresh 令牌，即长期令牌。撤销后，该应用将无法再换取新的
            access 令牌。
          </p>
        ) : (
          <p className="text-muted-foreground">
            这是 {kind} 令牌。仅撤销此行并不等于退出该设备。
            应用可使用同一会话的 refresh 令牌换取新的 access 令牌。如需真正登出，
            请一并撤销本组中的 refresh 令牌。
          </p>
        ),
      fields: [
        {
          type: "textarea",
          name: "reason",
          label: "撤销理由",
          rows: 2,
          required: true,
          placeholder: "简述撤销原因",
          description: "写进令牌的撤销理由，事后可查。",
        },
      ],
      primaryLabel: "撤销",
    });

    if (result.action !== "primary") return;

    setPending(true);
    try {
      const response = await revokeSessionAction({
        id,
        reason: result.values?.reason ?? "",
      });

      if (response.ok) {
        toast.success("会话已撤销");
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
