"use client";

import { FingerprintIcon, KeyRoundIcon, ShieldOffIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useUserCredentialActions } from "@/components/dashboard/user-credential-actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/**
 * 编辑页上的「登录凭据」那一段：重置密码 · 清除 Passkey · 清除双重验证。
 *
 * ── 与列表页那个省略号菜单是**同一套流程** ───────────────────────────────
 * 三个动作的确认弹窗、成功提示、新密码的展示，全部来自
 * `useUserCredentialActions()` —— 这里只是换了一种触发器（按钮而不是菜单项）。
 * 两边各写一遍的话，最先分叉的一定是**确认框里那句后果说明**，
 * 而那正是这些操作里唯一防止误点的东西。
 *
 * ── 为什么每一行都要写清「现在是什么状态」 ──────────────────────────────
 * 一个「清除 Passkey」按钮，在「他有 3 枚」和「他一枚都没有」两种情况下长得一样
 * —— 而第二种情况下点它什么都不会发生（服务层幂等，界面会提示「本来就没有」）。
 * 所以每一行都带上当前状态：数量、开没开、有没有本地口令。
 * 那既是「现在是什么样」，也是「这个按钮按下去会发生什么」的前提。
 */
export function UserCredentialPanel({
  userId,
  name,
  hasPassword,
  passkeyCount,
  totpEnabled,
  totpPending,
}: {
  userId: string;
  name: string;
  hasPassword: boolean;
  passkeyCount: number;
  totpEnabled: boolean;
  totpPending: boolean;
}) {
  const { resetPassword, clearPasskeys, clearTotp, pending } =
    useUserCredentialActions({
      userId,
      name,
      hasPassword,
      passkeyCount,
      hasTotpCredential: totpEnabled || totpPending,
    });

  return (
    <Card>
      <CardContent className="divide-y divide-border/60">
        <Row
          icon={<KeyRoundIcon className="size-4" />}
          title="密码"
          description={
            hasPassword
              ? "重置后当前密码立即作废，新密码仅显示一次。"
              : "此账号通过统一身份登录，重置后可以使用密码登录本站。"
          }
          action={
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => void resetPassword()}
            >
              重置密码
            </Button>
          }
        />

        <Row
          icon={<FingerprintIcon className="size-4" />}
          title="Passkey"
          description={
            passkeyCount > 0
              ? `已登记 ${passkeyCount} 枚。清除后需要由本人重新登记。`
              : "尚未登记 Passkey。"
          }
          action={
            <Button
              variant="outline"
              disabled={pending || passkeyCount === 0}
              onClick={() => void clearPasskeys()}
            >
              清除 Passkey
            </Button>
          }
        />

        <Row
          icon={<ShieldOffIcon className="size-4" />}
          title="双重验证"
          description={
            totpEnabled
              ? "已启用。清除后未使用的恢复码一并作废。"
              : totpPending
                ? "已生成密钥，尚未验证。"
                : "尚未启用双重验证。"
          }
          action={
            <Button
              variant="outline"
              disabled={pending || (!totpEnabled && !totpPending)}
              onClick={() => void clearTotp()}
            >
              清除双重验证
            </Button>
          }
        />
      </CardContent>
    </Card>
  );
}

/** 一行：图标 + 标题 + 说明在左，动作在右。窄屏改成上下排。 */
function Row({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 gap-3">
        <span
          aria-hidden
          className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
        >
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>
      </div>

      <div className="shrink-0">{action}</div>
    </div>
  );
}
