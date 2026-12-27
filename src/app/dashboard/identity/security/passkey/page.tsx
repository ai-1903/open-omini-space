import { InfoIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { IdentityMfaFeature } from "@/components/dashboard/identity-mfa-feature";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { getMfaFeatures } from "@/lib/identity/mfa/features";

/**
 * Passkey —— **全站总开关**。
 *
 * 与双重验证那一页是同一个形状、同一条分工（个人的凭据在「用户管理」下，
 * 全站开不开在这一页），理由写在那一页的文件头。
 *
 * ⚠️ 站主 2026-09-13：「这里面做一个全局开关：启用/关闭 passkey、2FA 的 toggle」。
 * 所以这一页**不做**凭据列表 —— 那是「用户的凭据」，属于用户自己那一页
 * （`/account/.../settings` 的「账户安全」）与后台的用户管理。
 */
export const metadata: Metadata = { title: `Passkey · ${IDENTITY_NAME}` };

export default async function IdentityPasskeyPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const features = await getMfaFeatures();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Passkey</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          全站范围内是否要求 Passkey。
        </p>
      </header>

      <IdentityMfaFeature
        feature="passkey"
        label="Passkey"
        enabled={features.passkey}
        description="用户可在账户安全页登记。登记后，此类账号登录时可用设备上的生物识别替代一次性验证码。"
        onCopy="停用后，全站不再要求 Passkey，包括已经登记的凭据。凭据保留，重新启用即恢复。"
      />

      <p className="bg-card flex items-start gap-2.5 rounded-xl border border-dashed border-border/70 p-4 text-xs leading-relaxed text-muted-foreground">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          清除某个用户的 Passkey 位于{" "}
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
