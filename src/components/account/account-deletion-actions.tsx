"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useModal } from "@/components/feedback/modal";
import {
  cancelAccountDeletionAction,
  requestAccountDeletionAction,
} from "@/lib/actions/account";

/**
 * 账号注销的两个入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么状态由外面传、而不是这里自己取
 * ══════════════════════════════════════════════════════════════════════════
 * 这一块要显示「还有几天」，而那个数来自 `users.deletion_requested_at` 与
 * `DELETION_GRACE_DAYS` 两样 —— 都在服务端。做成客户端自己取的话，要么把
 * `Date` 与常量一起搬进浏览器包，要么在前台再算一遍天数，而第二份算法迟早与
 * 服务端那份分叉（分叉的症状是「还有 0 天但还没删」这种说不清的状态）。
 *
 * 所以这里只做两件事：按、确认、把结果说出去。状态由页面渲染。
 *
 * ── 成功之后为什么是 `router.refresh()`
 * ────────────────────────────────────────────────────────────────────────
 * 申请与撤销都改的是一份服务端状态（`deletion_requested_at`），而这一块显示的
 * 正是它。Action 里已经 `revalidatePath` 过了，但那一次失效要等下一次导航才看得见
 * —— 而人此刻就停在这一页上按的按钮。`refresh()` 把这一页当场重取一次。
 *
 * ⚠️ 失败的文案**留在这一块里**。页面上别处没有它的位置，而「按了没反应」与
 * 「按了失败」在观感上是同一件事。
 *
 * ── ⚠️ 「撤销」那一支按新口径几乎走不到 ──────────────────────────────────
 * 雪梨 2026-09-18 补上了「申请时结束会话」：申请成功之后撤销这个人的**全部**会话。
 * 于是要看到这一页就得先登录，而登录那一步（`createSession()`）会把注销申请取消。
 * 两条加起来，「冷静期中」这个状态在前台上基本不可达。
 *
 * 仍然留着它：语义上是对的，代价是十几行，而万一将来有哪条登录路径绕开了
 * `createSession()`，它就是唯一还能撤销的地方。**但它不该被当成一条常用的路。**
 */
export function AccountDeletionActions({
  /** 现在是不是在冷静期里。由页面算好。 */
  pending,
  /**
   * 冷静期天数。由服务端页面传入，本文件不写死：权威常量是
   * `lib/services/users.ts` 的 `DELETION_GRACE_DAYS`，而该模块是 server-only，
   * 客户端组件不能直接 import，所以走 prop。
   */
  graceDays,
}: {
  pending: boolean;
  graceDays: number;
}) {
  const router = useRouter();
  const modal = useModal();

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function request(): Promise<void> {
    /*
      ⚠️ 二次确认里把「会怎样」说全。

      注销是一件不可逆的事，而「冷静期」这个词很容易被读成「冷静期结束之后我还要
      再点一次」。这里明说的是**申请之后他会立刻被登出**、以及重新登录一次就能
      撤销 —— 那两句正是他此刻要拿来判断的东西。

      📌 说「重新登录即可撤销」而不是「随时可以撤销」：后者在他被登出之后就成了
      一句做不到的话，而人照着它去操作会卡住。
    */
    const confirmed = await modal.confirm({
      variant: "warning",
      title: "申请注销账号",
      description:
        `申请注销后，你的账户将进入注销流程。${graceDays} 天后自动注销，期间可重新登录并自动取消注销流程。`,
      primaryLabel: "申请注销",
      cancelLabel: "再想想",
    });

    if (!confirmed) return;

    setBusy(true);
    setMessage(null);

    const result = await requestAccountDeletionAction();

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    router.refresh();
  }

  async function cancel(): Promise<void> {
    const confirmed = await modal.confirm({
      variant: "confirm",
      title: "撤销注销申请",
      description: "账号将恢复为正常状态，到期也不会被删除。",
      primaryLabel: "撤销申请",
      cancelLabel: "保持现状",
    });

    if (!confirmed) return;

    setBusy(true);
    setMessage(null);

    const result = await cancelAccountDeletionAction();

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    router.refresh();
  }

  return (
    <div className="space-y-3">
      {pending ? (
        <>
          <p className="text-sm leading-relaxed text-muted-foreground">
            撤销之后账号立即恢复正常，到期也不会被删除。
          </p>
          <Button variant="outline" disabled={busy} onClick={() => void cancel()}>
            {busy ? "正在撤销…" : "撤销注销申请"}
          </Button>
        </>
      ) : (
        <>
          {/*
            该说明不在本处重复（管理员 2026-10-11 指出原文在页面上出现两次）。

            上方 `AccountSettingsView` 的账户注销节已写明注销流程与后果，
            本处只留按钮。同一后果写两遍，读者会误以为其中一遍在讲另一件事。

            二次确认弹窗仍保留完整说明，那是动手前最后一道提示，与页面正文
            属于不同位置。
          */}
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void request()}
          >
            {busy ? "正在申请…" : "申请注销账号"}
          </Button>
        </>
      )}

      {message !== null ? (
        <p className="text-sm leading-relaxed text-destructive">{message}</p>
      ) : null}
    </div>
  );
}
