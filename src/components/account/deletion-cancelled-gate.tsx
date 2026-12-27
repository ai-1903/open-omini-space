import { DeletionCancelledNotice } from "@/components/account/deletion-cancelled-notice";
import { hasDeletionCancellation } from "@/lib/auth/session";

/**
 * 该说那句话的时候才把提示挂上去 —— 服务端的一半。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要分两层，而不是让提示组件自己问
 * ══════════════════════════════════════════════════════════════════════════
 * 这一层跑在**每一次前台页面渲染**上。第一次判断是一次 Cookie 读，几乎不要钱；
 * 而提示组件一旦挂上，它挂载时会发一次 Server Action。让它自己每次都问，
 * 等于每个访客的每一次导航都多一次往返 —— 挡住的却只是绝大多数人一辈子都不会
 * 遇到的一件事。
 *
 * 与 `components/identity/binding-gate.tsx` 是同一个形状，那条注释把顺序的代价
 * 讲得更全（它在最前面放了一次可以忽略成本的 Cookie 读来挡掉后面几条查询）。
 *
 * ⚠️ 挂在 `components/site-shell.tsx` 里，与它那位邻居并排 —— 那里覆盖前台两个
 * 路由组（常规站点与搜索页），只挂 `(site)/layout.tsx` 会漏掉搜索页。
 */
export async function DeletionCancelledGate() {
  if (!(await hasDeletionCancellation())) return null;

  return <DeletionCancelledNotice />;
}
