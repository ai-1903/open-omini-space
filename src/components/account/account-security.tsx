import { getMfaStatus, listPasskeys } from "@/lib/identity/mfa";
import { requireUser } from "@/lib/auth/guard";

import { SecurityPanel, type SecuritySummary } from "./security-panel";

/**
 * 「账户安全」这一块的取数层。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它做的是**投影**，不是转发
 * ══════════════════════════════════════════════════════════════════════════
 * `getMfaStatus()` 返回的 `MfaStatus` 里带着 `confirmedAt: Date` 等这一页用不上的
 * 东西。直接递给客户端组件的话，**身份中心的内部形状就成了我界面的形状** ——
 * 那边加一个字段、改一次结构，我这边就得跟着动。
 *
 * 所以这里只留四个数（`SecuritySummary`），与站主给的口径一致：
 * **用户/身份模块内部怎么改，不能影响外部怎么调用。**
 *
 * ── 为什么这一层自己 `requireUser` ──────────────────────────────────────
 * 账户设置页把「是不是本人」判完了才渲染它，但**取数要的是 `user.id`（uuid）**，
 * 而页面手里那个投影（`AccountViewer`）刻意只带 `uid` 与 `role`。
 * 与其把一个内部 uuid 塞进投影，不如在这一层用现成的 `requireUser("site")` ——
 * 它返回的 `Actor` 本来就带 `{ id, uid, role }`，是**已有的**稳定接口。
 *
 * ⚠️ 它只给**本人**取数。管理员看别人的这一块时拿到的是 null（写操作本来也只认
 * 当前登录的人，见 `docs/identity-center/mfa.md` §六）。
 */
export async function AccountSecurity() {
  const auth = await requireUser("site");
  if (!auth.ok) return null;

  const [status, credentials] = await Promise.all([
    getMfaStatus(auth.data.id),
    listPasskeys(auth.data.id),
  ]);

  const summary: SecuritySummary = {
    totpEnabled: status.totp.enabled,
    totpPending: status.totp.pending,
    recoveryCodesRemaining: status.recoveryCodesRemaining,
    passkeys: status.passkeys,
    /*
      ⚠️ 凭据列表也在这里取，**不让客户端挂载后再去问一次**。

      两个理由。一是那样会多出一段「先空着、再填上」的中间态，而这一块本来就
      知道答案；二是它让客户端组件在 effect 里同步改状态，而那会触发一轮多余的
      渲染（lint 也拦）。

      ⚠️ 两个时刻**转成字符串**再交出去 —— 服务端那份是 `Date`，而跨到客户端之后
      它就是一个串。在这里转，客户端那一侧的形状才是诚实的。
    */
    passkeyList: credentials.map((item) => ({
      id: item.id,
      name: item.name,
      backedUp: item.backedUp,
      deviceType: item.deviceType,
      createdAt: item.createdAt.toISOString(),
      lastUsedAt: item.lastUsedAt === null ? null : item.lastUsedAt.toISOString(),
    })),
  };

  return <SecurityPanel summary={summary} />;
}
