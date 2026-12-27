/**
 * 前台「用户中心」的导航树，纯数据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是纯数据（不 import React、不 import lucide-react）
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `lib/nav.ts`、`lib/identity-console.ts` 同一条约定：图标名与组件分居两个文件，
 * 否则 `components/account/account-nav.tsx` 那个客户端组件会把图标库拖进客户端边界。
 *
 * ── 地址为什么存「段」而不是完整路径 ────────────────────────────────────
 * 每一项的真实地址是 `/account/id/<uid>/<segment>` —— **uid 是运行时才知道的**，
 * 不能写死在这份数据里。所以这里存相对的 `segment`，由渲染时拼上当前 uid。
 *
 * 拼这一下的地方只有一处（`account-nav.tsx` 的 `hrefFor()`）：两处各拼一次的话，
 * 「哪一段算当前项」的判据迟早会有两种，而症状是**侧边栏高亮错了**——
 * 那种错不会被任何测试抓到，只会让人觉得「这页有点怪」。
 */

/**
 * 用户中心的根地址。
 *
 * ⚠️ **这个字符串全仓只在这里写一次。**

  上面两条路径都从它拼（`accountNavHref` 与用户中心那一层的 `basePath`），另
  有两个不经过这张表的调用方也读它（登录之后跳哪、解绑身份之后 revalidate 哪）。
  在四处各写一遍字面量的话，改地址时漏掉某一处的症状是一个 404 链接 ——
  而 `check:routes` 查不出它（那个字符串仍然是一个合法地址）。
 */
export const USER_CENTER_ROOT = "/account/user-center";

/** 用户中心里的一个功能项。 */
export type AccountNavItem = {
  /** 相对 `/account/id/<uid>` 的路径段。**不带斜杠、不带 uid。** */
  segment: string;
  label: string;
  /** 列表里那句说明。移动端是列表项的第二行，桌面端是 title。 */
  description: string;
  /**
   * 危险项（账户注销）。渲染成红色。
   *
   * ⚠️ 它**只是外观**，不是权限。真的拦在服务端 —— 与项目里
   * 「前端显示不是安全边界」那条一致。
   */
  danger?: boolean;
};

/**
 * 侧边列表。
 *
 * 📌 第一轮只有一项。站主的原话是「先做一个『账户设置』页面，在账户设置里可以设置
 * 账户信息 / 社交绑定 / 隐私与数据 / 账户注销 / 账户安全」—— 所以那五样是**账户设置
 * 页里的分区**，不是这一层的列表项。
 *
 * ⚠️ 但这一层是数据驱动的：要加一项（比如评论管理），往 `ACCOUNT_NAV` 里加一条即可，
 * **渲染那三个组件一行都不用改**。
 */
export const ACCOUNT_NAV: readonly AccountNavItem[] = [
  {
    segment: "profile",
    label: "个人信息",
    description: "昵称、iCerya ID、签名与社交地址。",
  },
  {
    segment: "security",
    label: "登录与安全性",
    description: "邮箱、密码、双重验证与 Passkey。",
  },
  {
    segment: "comments",
    label: "评论管理",
    description: "你发过的评论，可以逐条隐藏或恢复显示。",
  },
  {
    segment: "privacy",
    label: "隐私",
    description: "主页列出以下内容。",
  },
];

/**
 * 「个人信息」那一页的地址。
 *
 * ⚠️ 它有一个本站之外的第二用途：从站上的这一页会把用户**送去远端主站**的同一个
 * 地址（`${主站 origin}${这个字符串}`）。那是一个 `pnpm check:routes` 验证不到的
 * 地址 —— 它校验的是本站的路由表 —— 所以这个字符串必须与本站那一页**同源**。
 * 在这里再写一遍 `/account/user-center/profile` 的话，将来改地址时漏掉的就是
 * **别人站点上的一个 404**，而它不会在任何一道检查里出现。
 */
export const PROFILE_EDIT_PATH = `${USER_CENTER_ROOT}/profile`;

/**
 * 拼出某一项的完整地址。**只有这一处拼。**
 *
 * ⚠️ **地址里没有 uid**（2026-09-18 改）。用户中心是「自己的」，所以它不需要、
 * 也不该有一个可以填别人编号的位置 —— 「只能打开自己的」这条判据因此不靠一层
 * 判断去挡，而是没有这条路。带 uid 的那种地址（`/account/id/<uid>/settings`）
 * 只为管理员查看他人而留，不在这一份导航里。
 */
export function accountNavHref(segment: string): string {
  return segment.length === 0
    ? USER_CENTER_ROOT
    : `${USER_CENTER_ROOT}/${segment}`;
}

/**
 * 当前地址落在哪一项上。没落在任何一项上返回 `null`。
 *
 * 判据用 `===` 或 `prefix + "/"`，不用裸的 `startsWith` —— 与 `lib/nav.ts` 的
 * `isLinkActive` 同一个理由：`/account/id/1/settings-archive` 不该点亮「账户设置」。
 */
export function activeAccountItem(
  pathname: string,
  items: readonly AccountNavItem[] = ACCOUNT_NAV,
): string | null {
  for (const item of items) {
    const href = accountNavHref(item.segment);

    if (pathname === href || pathname.startsWith(`${href}/`)) {
      return item.segment;
    }
  }

  return null;
}
