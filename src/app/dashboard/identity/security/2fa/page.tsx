import { InfoIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { IdentityMfaFeature } from "@/components/dashboard/identity-mfa-feature";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { getMfaFeatures } from "@/lib/identity/mfa/features";

/**
 * 双重验证 —— **全站总开关**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页管的是「全站要不要这一枚因素」，不是「某个人的凭据」
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-13 定的分工：
 *
 *   · **重置某个人的** 2FA / Passkey → 在 `/dashboard/users/**` 那边；
 *   · **全站开不开这一枚因素** → 在这一页。
 *
 * 所以这里没有用户列表，也不该有 —— 一旦这一页出现「改谁」的入口，
 * 它就会在某个版本里变成「管理员改别人的第二因素」，而那正是
 * `docs/identity-center/mfa.md` §六那条口径要挡的东西（那八条端点刻意不接受 `userId`）。
 *
 * ⚠️ 这一页从前是骨架，写着「排在 P4」。**那不是「还没做完」** —— 站主当时定的是
 * 「后台那两页不用做」（第二因素只有「用户自助」一个入口）。2026-09-13 他改了口径：
 * 加一层**全站维度的开关**，于是这两页有了真实内容。
 */
export const metadata: Metadata = { title: `双重验证 · ${IDENTITY_NAME}` };

export default async function IdentityTwoFactorPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const features = await getMfaFeatures();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">双重验证</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          全站范围内是否要求一次性验证码。
        </p>
      </header>

      <IdentityMfaFeature
        feature="totp"
        label="双重验证"
        enabled={features.totp}
        description="用户可在账户安全页启用。启用后，此类账号登录时需再提供一次验证码或恢复码。"
        onCopy="停用后，全站不再要求一次性验证码，包括已经启用的账号。验证器密钥与恢复码保留，重新启用即恢复。"
      />

      {/*
        ⚠️ 这一块是**指路**，不是装饰。

        站长要找「重置某个人的双重验证」时，最自然的反应是在这一页找它 ——
        而它按站主定的分工在「用户管理」下面。不写一句的话，他会以为那个功能没做。
      */}
      <p className="bg-card flex items-start gap-2.5 rounded-xl border border-dashed border-border/70 p-4 text-xs leading-relaxed text-muted-foreground">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          清除某个用户的双重验证位于{" "}
          <Link
            href="/dashboard/users"
            className="underline underline-offset-2 hover:no-underline"
          >
            用户管理
          </Link>{" "}
          内，不在此页。
        </span>
      </p>
    </div>
  );
}
