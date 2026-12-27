import type { ReactNode } from "react";

/**
 * 随笔路由段外壳。
 *
 * 旧版的 `.essay-desk` 纸面底层已撤掉：详情与列表都回到站点普通页面底色，
 * 层级由页面内的安静色块建立，不再铺一层灰色桌面。
 */
export default function EssaysLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
