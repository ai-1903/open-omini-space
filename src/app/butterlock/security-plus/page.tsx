import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SecurityPlusGate } from "@/components/security/security-plus-gate";
import { requireEditor } from "@/lib/auth/guard";
import { hasMigrationGrant } from "@/lib/security/migration-grant";
import {
  ensureUnlockPath,
  migrationRequiresUnlock,
} from "@/lib/services/settings-encryption";

/**
 * 「数据库需要更新」引导页 —— `/butterlock/security-plus`。
 *
 * 为什么是顶级路由：后台的锁定门只拦 `/dashboard/**`，所以本页天生在门外面。判定为
 * 「还有旧值没迁完」时，后台会把每一次请求都送到本页；本页不能再被同一道门拦回去，
 * 否则成死循环。
 *
 * 形态：一句标题加一颗按钮。用户 2026-10-15 明确「不需要副标题，只给一个按钮」，所以
 * 说明段、第二颗按钮、取消与返回一律不做 —— 本页不是让人选择做什么，而是一件必须做完
 * 的事。
 *
 * 为什么不伪装：解锁页装成普通口令界面，是为了不向陌生人泄露站点的锁定姿势；本页只在
 * 解锁成功之后出现，读者是站主本人，可以直接说人话。视觉仍与解锁页同族（深灰底、
 * 居中、白字），免得从解锁页跳过来像换了一个站。
 */
export const metadata: Metadata = { title: "数据库需要更新" };

export default async function SecurityPlusPage() {
  /*
    无「刚解锁」凭据就不渲染本页：把人送回解锁页，重新证明一次持有恢复密钥。

    跳解锁页而不是 `/dashboard` —— 跳 /dashboard 会把请求交给后台的锁定门，门看见
    「还没迁完」又送回本页，于是打转。`ensureUnlockPath()` 在锁定态也读得出来（走的
    是非解密路径），所以该句在任何分支里都安全。

    凭据本身是 httpOnly cookie，客户端组件读不到，因此该判只能在服务端做。动作入口另
    有一道同样的判：页面挡的是「渲染」，真正决定能不能迁移的是动作一侧。
  */
  if (!(await hasMigrationGrant())) {
    /*
      授权按保护级别分工，交互不变（同门、同页、同颗按钮）：

        · 高级保护：钥匙只由站长的恢复密钥包着，迁移必须有人在场证明持钥 ——
          送回解锁页重新证明一次，解锁动作会补发凭据。
        · 标准保护：不存在解锁，凭据永远发不出来。授权改为管理员会话；
          未登录则回后台，后台门会先放出登录页，登录后把请求送回本页。
    */
    if (await migrationRequiresUnlock()) {
      redirect(`/dashboard/butterflyLock/${await ensureUnlockPath()}`);
    }

    const auth = await requireEditor("admin");
    if (!auth.ok) redirect("/dashboard");
  }

  return <SecurityPlusGate />;
}
