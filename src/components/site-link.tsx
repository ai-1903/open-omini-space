"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { OutboundAnchor } from "@/components/site/outbound-anchor";

/**
 * 一个站内或站外链接。
 *
 * 导航栏与页脚的链接地址都来自设置，而设置允许四种形态：站内路径、页面锚点、
 * `http(s)` 完整地址、`mailto:` / `tel:`。只有前两种该走 `next/link` 的客户端
 * 跳转；后两种交给浏览器。
 *
 * `next/link` 其实也能渲染它们，但那会白白绕一层客户端路由，而且 `mailto:` 配
 * `target="_blank"` 会抢走一个空白窗口 —— 系统已经弹出邮件客户端了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它现在只管「站内还是站外」，站外那些事交出去
 * ══════════════════════════════════════════════════════════════════════════
 * 页头、页脚、移动端菜单、搜索、头像菜单都从这里出，所以外链检测接在这一层能一次
 * 覆盖它们。但那段判断本身不在这个文件里 —— 正文、瞬息、评论、许可协议、链接卡片
 * 也要走同一条规则，而它们长得与这里完全不一样。规则只有一份，见 `OutboundAnchor`。
 *
 * ⚠️ 它曾是**服务端组件**，现在不是。原因只有一个：判定要用站点地址，而那个值在
 * context 里，Hook 在服务端组件里调不了。它的 children 仍然由调用方在服务端渲染好
 * 传进来（元素作为 prop 穿过客户端边界是支持的），所以正文内容没有被搬到客户端。
 */
export function SiteLink({
  href,
  className,
  children,
  onClick,
  follow = false,
}: {
  href: string;
  className?: string;
  children: ReactNode;
  /**
   * 点击时的副作用。移动端菜单用它来收起面板 —— 比监听路由变化再关闭更精准：
   * 用户点了一个链接，菜单就该走，而不是等导航完成。
   */
  onClick?: () => void;
  /**
   * 允许搜索引擎跟随这个站外地址。**只有友情链接该传 `true`。**
   *
   * ⚠️ 它与 `rel="nofollow"` 是同一件事的两面，而这一条与站内的链接无关 ——
   * 站内地址本来就不会带它。
   */
  follow?: boolean;
}) {
  const pathname = usePathname();
  const current = pathname === href ? "page" :
    href.startsWith("/") && href !== "/" && pathname.startsWith(`${href}/`) ? "location" : undefined;
  if (href.startsWith("/") || href.startsWith("#")) {
    return (
      <Link href={href} className={className} onClick={onClick} aria-current={current}>
        {children}
      </Link>
    );
  }

  return (
    <OutboundAnchor
      href={href}
      className={className}
      onClick={onClick}
      follow={follow}
    >
      {children}
    </OutboundAnchor>
  );
}
