"use client";

import { useModal } from "@/components/feedback/modal";

/**
 * 通用权限模态窗。
 *
 * 用途
 *
 * 组件申请受保护能力（定位、地图、将来的其它能力）时，先由本组件询问站主。
 * 两个按钮固定为「始终允许」与「拒绝」，两者都是明确的退出路径；按 Escape 或点击
 * 遮罩按「拒绝」处理，并记录该结果。拒绝之后再次申请仍会重新询问。
 *
 * 实现复用全站 `ModalProvider`：焦点陷阱、Escape、滚动锁定与退场动画与其它弹窗
 * 一致，不另起一套浮层。
 *
 * 为什么是 hook 而不是一个常驻组件
 *
 * 调用点在事件处理里，需要 `await` 一个结果再继续或中止请求；promise 化正好对应
 * 该用法，与 `useModal` 的其余调用点相同。
 */

export type PermissionChoice = "allow" | "deny";

export type PermissionModalRequest = {
  /** 弹窗标题。写清申请者与能力，例如「允许云集成使用浏览器定位？」。 */
  title: string;
  /** 说明申请的能力与用途。省略时只显示标题。 */
  description?: string;
  /** 允许按钮文案，默认「始终允许」。 */
  allowLabel?: string;
  /** 拒绝按钮文案，默认「拒绝」。 */
  denyLabel?: string;
};

export type PermissionModalApi = {
  /** 打开权限模态窗并等待站主选择。 */
  askPermission: (request: PermissionModalRequest) => Promise<PermissionChoice>;
};

export function usePermissionModal(): PermissionModalApi {
  const modal = useModal();

  return {
    askPermission: async (request) => {
      const result = await modal.open({
        size: "sm",
        variant: "confirm",
        title: request.title,
        description: request.description,
        primaryLabel: request.allowLabel ?? "始终允许",
        cancelLabel: request.denyLabel ?? "拒绝",
      });

      return result.action === "primary" ? "allow" : "deny";
    },
  };
}
