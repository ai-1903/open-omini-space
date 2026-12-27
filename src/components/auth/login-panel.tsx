"use client";

import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

import { AuthPanel } from "@/components/auth/auth-panel";

/**
 * 独立登录页里的表单卡片。
 *
 * 存在的理由只有一条：`AuthPanel` 需要 `onSuccess` 回调，而函数不能从服务端组件传给
 * 客户端组件。页面因此把可序列化的 props 交给本组件，登录成功后的跳转在组件内完成。
 *
 * 跳转用的是客户端导航：会话由 Server Action 的响应种下，与顶栏登录窗走的是同一
 * 条路（顶栏在成功后 `router.refresh()`，把登录状态反映到页头）。
 */
export function LoginPanel({
  redirectTo = "/",
  ...props
}: Omit<ComponentProps<typeof AuthPanel>, "onSuccess"> & {
  /** 登录成功后的落点。只接受站内路径，由页面校验后传入。 */
  redirectTo?: string;
}) {
  const router = useRouter();

  return (
    <div className="rounded-2xl border border-border/70 bg-popover p-0 shadow-2xl">
      <AuthPanel
        {...props}
        onSuccess={() => {
          router.replace(redirectTo);
          router.refresh();
        }}
      />
    </div>
  );
}
