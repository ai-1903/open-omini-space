"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { CopyButton } from "@/components/ui/copy-button";
import {
  clearPasskeysAction,
  clearTotpAction,
  resetPasswordAction,
} from "@/lib/actions/users";

/**
 * 「重置密码 / 清除 Passkey / 清除双重验证」这三件事的**交互流程**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是一个 hook 而不是一个组件
 * ══════════════════════════════════════════════════════════════════════════
 * 同样三件事，站主要两个入口：
 *
 *   - **列表页**：行右侧的省略号菜单里，三项快速操作；
 *   - **编辑页**：凭据那一段里的三个按钮。
 *
 * 两处的**触发器长得完全不同**（一个是菜单项、一个是按钮），而**流程一字不差**
 * （确认 → 调服务 → 出错怎么报 → 成功怎么展示新密码 → 刷新）。
 * 做成组件就得让菜单项里塞一个按钮，或者给组件加一个 `as` 参数 —— 那是把
 * 差异挤进 props 里。hook 让两边各自渲染，流程只有一份。
 *
 * ── ⚠️ 坑 27：第二个弹窗**必须**写在第一个的 `await` 之后 ─────────────────
 * `ModalProvider` 同一时刻只持有一个弹窗，`open()` 会先把还开着的那个结算成
 * `cancel` 再换 resolver。于是在确认弹窗的 `onPrimary` 里开第二个，等
 * `handlePrimary` 返回后那句结算的是**你刚开的新弹窗** —— 它一闪而过，
 * 而且**没有任何报错**。下面 `resetPassword` 里那句注释标出了正确的位置。
 */

export type UserCredentialTarget = {
  userId: string;
  /** 说话时用谁来称呼。昵称优先，界面已经拼好传进来。 */
  name: string;
  /** 有没有本地口令。没有 = 纯 OIDC 用户，「重置密码」的含义不同。 */
  hasPassword: boolean;
  /** 名下几枚 Passkey。0 表示菜单项该是禁用的。 */
  passkeyCount: number;
  /** 有没有双重验证的凭据（已确认**或**待确认）。 */
  hasTotpCredential: boolean;
};

export function useUserCredentialActions(target: UserCredentialTarget) {
  const modal = useModal();
  const toast = useToast();
  const router = useRouter();
  const [pending, setPending] = React.useState(false);

  /**
   * 重置密码。
   *
   * ── 两个弹窗，两种语气 ──────────────────────────────────────────────────
   * 第一个是**确认**（warning）：它警告的是「他现在的密码立刻作废」。
   * 第二个是**告知**（info）：它要说的不是「小心」，而是「**记下来**」——
   * 那串密码只存在到弹窗关掉为止。两者的按钮文案因此也不同
   * （「重置密码」/「我已记下」），而不是同一个「确定」。
   */
  async function resetPassword() {
    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: `重置 ${target.name} 的密码？`,
      description: "当前密码将立即作废，新密码仅显示一次。",
      content: (
        <div className="space-y-2">
          <p>
            系统将生成随机密码，
            <strong className="font-medium text-foreground">在下一步单独显示</strong>。
          </p>
          {target.hasPassword ? null : (
            <p>
              该账号通过统一身份登录，重置后
              <strong className="font-medium text-foreground">可以使用密码登录本站</strong>。
            </p>
          )}
        </div>
      ),
      primaryLabel: "重置密码",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await resetPasswordAction({ userId: target.userId });

      if (!result.ok) {
        toast.error("重置失败", result.message);
        return;
      }

      /*
        ⚠️ 第二个弹窗在这里 —— 在第一个 `await` **之后**，不在它的 `onPrimary` 里。
        理由见文件头那段（坑 27）：那不只是一个「一闪而过」的外观问题，
        而是「没有任何报错、typecheck 与 build 都抓不到」的那种失效。
      */
      await modal.open({
        size: "md",
        variant: "info",
        title: "新的密码",
        description: "此密码仅显示一次，请立即记录并交给本人。",
        content: (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
            <code className="font-mono text-sm break-all select-all">
              {result.data.password}
            </code>
            <CopyButton value={result.data.password} label="复制新密码" withText />
          </div>
        ),
        primaryLabel: "我已记下",
      });

      // `hasPassword` 可能刚从 false 变成 true，列表要重取一次。
      toast.success("密码已重置");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  /**
   * 清掉全部 Passkey。
   *
   * 确认框里会点明一件**管理员最容易低估**的事：清掉之后这个人还剩不剩第二因素。
   * 站主要的是「丢设备的人靠这一下回得来」，而它同时是一次真实的**安全性降级**
   * —— 后者不必吓人，但必须说出口。
   */
  async function clearPasskeys() {
    const losesSecondFactor = !target.hasTotpCredential;

    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: `清除 ${target.name} 的全部 Passkey？`,
      description: "凭据删除后无法恢复，本人需要重新登记。",
      content: (
        <div className="space-y-2">
          <p>该账号名下的 {target.passkeyCount} 枚 Passkey 将被删除。</p>
          {losesSecondFactor ? (
            <p>
              该账号没有双重验证，清除后将
              <strong className="font-medium text-foreground">不再有第二因素</strong>
              ，仅凭密码即可登录。
            </p>
          ) : null}
        </div>
      ),
      primaryLabel: "清除 Passkey",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await clearPasskeysAction({ userId: target.userId });

      if (!result.ok) {
        toast.error("清除失败", result.message);
        return;
      }

      toast.success(
        result.data.removed > 0
          ? `已清除 ${result.data.removed} 枚 Passkey`
          : "该账号名下没有 Passkey，未做更改",
      );
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  /** 关掉双重验证（连同恢复码，服务层在一个事务里做）。 */
  async function clearTotp() {
    const losesSecondFactor = target.passkeyCount === 0;

    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: `清除 ${target.name} 的双重验证？`,
      description: "验证器绑定与恢复码将一并删除，双重验证停止拦截。",
      content: (
        <div className="space-y-2">
          <p>
            验证器 App 将停止生效，
            <strong className="font-medium text-foreground">已发出的恢复码一并作废</strong>。
          </p>
          {losesSecondFactor ? (
            <p>
              该账号没有 Passkey，清除后将
              <strong className="font-medium text-foreground">不再有第二因素</strong>
              ，仅凭密码即可登录。
            </p>
          ) : null}
        </div>
      ),
      primaryLabel: "清除双重验证",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await clearTotpAction({ userId: target.userId });

      if (!result.ok) {
        toast.error("清除失败", result.message);
        return;
      }

      toast.success(
        result.data.disabled ? "双重验证已停用" : "该账号尚未启用双重验证，未做更改",
      );
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return { resetPassword, clearPasskeys, clearTotp, pending };
}
