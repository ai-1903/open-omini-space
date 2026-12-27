"use client";

import * as React from "react";

/**
 * 外链检测那两条设置，交给客户端组件读。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 context 而不是逐个传 prop
 * ══════════════════════════════════════════════════════════════════════════
 * 需要知道「外链要不要走中转」的组件散在外壳的各处 —— 页头、页脚、移动端菜单、
 * 搜索框。它们有的在服务端、有的在客户端，而中间隔着的层级与本设置毫无关系。
 * 一层层传的话，每加一层就要多一处转手，而漏掉一处不会有任何报错 —— 只是那一个
 * 链接安静地不中转。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 默认值是**关着**，这是有意的
 * ══════════════════════════════════════════════════════════════════════════
 * 没有 Provider 的地方（后台各页、编辑器的预览）读到的是 `enabled: false`，
 * 也就是一切照旧。
 *
 * 反过来的默认（开着）会让**每一个**在外壳之外的客户端链接都开始要求一个站点地址，
 * 而那里没有 —— 于是它们全被判成外链、全去中转。后台的预览面板会因此每点一个链接
 * 就跳一次中转页，而那与站主的设置无关。
 *
 * 换句话说：默认值选的是「这个功能不存在」那一档。它要生效，必须有人显式地把
 * Provider 摆在树上 —— 那个地方是 `SiteShell`，也就是前台。
 */
export type OutboundPolicyValue = {
  enabled: boolean;
  /** 站点地址（`site.url`）。判站内用。可能是空串，见 `lib/outbound-policy.ts`。 */
  siteUrl: string;
};

const OutboundContext = React.createContext<OutboundPolicyValue>({
  enabled: false,
  siteUrl: "",
});

export function OutboundProvider({
  value,
  children,
}: {
  value: OutboundPolicyValue;
  children: React.ReactNode;
}) {
  return (
    <OutboundContext.Provider value={value}>{children}</OutboundContext.Provider>
  );
}

export function useOutbound(): OutboundPolicyValue {
  return React.useContext(OutboundContext);
}
