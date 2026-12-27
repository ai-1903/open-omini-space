"use client";

import {
  FingerprintIcon,
  KeyRoundIcon,
  MoreHorizontalIcon,
  PencilIcon,
  ShieldOffIcon,
} from "lucide-react";
import Link from "next/link";

import { useUserCredentialActions } from "@/components/dashboard/user-credential-actions";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * 用户列表一行右侧的省略号菜单。
 *
 * ── 菜单里为什么有「编辑资料」，而用户名本身也是个链接 ────────────────────
 * 两个入口指向同一个地方，看起来重复 —— 但它们服务的是两种动作：
 *
 *   - **用户名上的链接**是「我要看这个人」时的顺手一点（表格里最自然的位置）；
 *   - **菜单里的「编辑资料」**是「我已经在这行上、要顺着往下做点什么」时的入口 ——
 *     下面紧挨着就是三个凭据操作，那三件事与改资料常常是一起做的
 *     （「他改邮箱了 → 顺手确认一下 Passkey 还在不在」）。
 *
 * 只有其一的话，第二种场景每次都要先回到最左边那个链接上。
 *
 * ── 三项凭据操作里，没得清的那两项是**禁用**而不是隐藏 ──────────────────
 * 隐藏会让菜单的长度随行而变（同一个菜单在不同行上短一截），而菜单是从上往下
 * 扫的 —— 长度变了，位置就变了，于是人会点错。禁用还多给了 `title` 一句解释，
 * 说清「为什么这个是灰的」。
 *
 * ⚠️ 但**后端不依赖这一点**：服务层对「本来就没有」是幂等的（删 0 条不是错误），
 * 界面上禁用只是别让人白点一次。
 */
export function UserRowActions({
  userId,
  uid,
  name,
  hasPassword,
  passkeyCount,
  hasTotpCredential,
}: {
  userId: string;
  uid: number;
  /** 昵称或用户名，只用于拼提示语。 */
  name: string;
  hasPassword: boolean;
  passkeyCount: number;
  /** 有 TOTP 凭据（已确认**或**待确认）。 */
  hasTotpCredential: boolean;
}) {
  const { resetPassword, clearPasskeys, clearTotp, pending } =
    useUserCredentialActions({
      userId,
      name,
      hasPassword,
      passkeyCount,
      hasTotpCredential,
    });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={pending}
            aria-label={`${name} 的操作`}
          >
            <MoreHorizontalIcon />
          </Button>
        }
      />

      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem
          render={<Link href={`/dashboard/users/manage/${uid}/edit`} />}
        >
          <PencilIcon />
          编辑资料
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem onClick={() => void resetPassword()}>
          <KeyRoundIcon />
          重置密码
        </DropdownMenuItem>

        <DropdownMenuItem
          disabled={passkeyCount === 0}
          title={passkeyCount === 0 ? "该账号名下没有 Passkey。" : undefined}
          onClick={() => void clearPasskeys()}
        >
          <FingerprintIcon />
          清除 Passkey
        </DropdownMenuItem>

        <DropdownMenuItem
          disabled={!hasTotpCredential}
          title={
            hasTotpCredential ? undefined : "该账号尚未启用双重验证。"
          }
          onClick={() => void clearTotp()}
        >
          <ShieldOffIcon />
          清除双重验证
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
