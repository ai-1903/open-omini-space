import type { Metadata } from "next";

import { UserForm } from "@/components/dashboard/user-form";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";

/**
 * 新建用户。
 *
 * ⚠️ 它与 `/dashboard/users/manage/<uid>/edit` **共用同一张表单**
 * （`components/dashboard/user-form.tsx`）—— 站主 2026-09-12 明确要求的。
 * 那边文件头写了「哪两处有意不同、为什么」，改表单前先读那一段。
 *
 * ── 为什么是独立一页，而不是列表页上的一个弹窗 ──────────────────────────
 * 站主没直说新建该怎么做，但他对**编辑**说了「不要弹窗」——
 * 而编辑那边不要弹窗的理由（表单有一屏、填到一半刷新会丢、地址栏里看不出来在干什么）
 * 对新建一字不差地成立。两处做成同一个形状，也就省掉了「为什么这一个可以弹窗」的问题。
 */
export const metadata: Metadata = { title: "新建用户" };

export default async function NewUserPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">新建用户</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          创建一个账号并设定初始密码。
        </p>
      </header>

      <UserForm mode="create" />
    </div>
  );
}
