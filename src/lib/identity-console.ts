/**
 * 统一身份中心 · 后台控制台的导航树，纯数据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这个文件不放在 `lib/identity/` 下面
 * ══════════════════════════════════════════════════════════════════════════
 * `lib/identity/**` 是**服务层**（数据表、令牌、OIDC 端点），按分工归冰糖。
 * 这里放的是**导航**——分组标题、菜单文案、路由地址，没有一条来自数据库，
 * 也不该被服务层 import。混进去会让「哪块是谁的」这条线变模糊，而那条线是
 * 这次并行开发唯一防止撞车的东西。
 *
 * ── 为什么是纯数据 ──────────────────────────────────────────────────────
 * 与 `lib/nav.ts`、`lib/settings/registry.ts` 同一条约定：**不 import React、
 * 不 import lucide-react**。`components/dashboard/nav-icons.ts` 要把这里的
 * 图标**名字**映射成组件，而它自己不能被拖进客户端边界——所以名字与组件必须
 * 分居两个文件。
 */

import { IDENTITY_NAME } from "@/lib/brand";

/** 导航用到的图标名，组件映射在 `components/dashboard/nav-icons.ts`。 */
export type IdentityIconName =
  | "dashboard"
  | "general"
  | "security"
  | "apps"
  | "status";

/** 一个模块：一条真实路由，一页。 */
export type IdentitySection = {
  href: string;
  label: string;
};

/**
 * 一个分组：自己有一页概览，下面挂若干模块。
 *
 * `href` 指向**分组概览页**，不是一个重定向到「碰巧排第一的那个模块」的地址。
 * 这一条是从设置系统抄来的，理由也一样：分组标题必须是个真实目的地，否则
 * 「展开哪一组」就失去了唯一的判据。
 */
export type IdentityGroup = {
  id: string;
  href: string;
  label: string;
  /** 概览页上那句说明。一句话讲清这一组统辖什么。 */
  description: string;
  icon: IdentityIconName;
  sections: readonly IdentitySection[];
};

/**
 * 仪表盘：独立入口，不属于任何分组。
 *
 * 它回答的是「身份中心现在什么状态」，不是「我要配哪一项」——和分组不是一类东西，
 * 所以单独摆一行，与设置导航里「返回 / 仪表盘」的处理一致。
 */
export const IDENTITY_HOME = {
  href: "/dashboard/identity",
  label: "仪表盘",
} as const;

/**
 * 分组与模块。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠ 路由形状：`/分组` 是概览页，`/分组/模块` 是模块页
 * ══════════════════════════════════════════════════════════════════════════
 * 四组都统一成这个样子（与 `/dashboard/settings/<组>/<模块>` 同构）。
 *
 * 交接文档里「应用管理」原本写的是 `/dashboard/identity/apps` —— 而那正好是
 * 「应用与接入」这一组的**概览页**位置，两者会撞在同一个地址上。已挪到
 * `/apps/clients`，并在协商区标了出来。
 *
 * 「站点互联」留在 `/dashboard/identity/interkeys`、没有收进 `/apps/` 下面：
 * 它管的是**站点之间**的密钥，与「应用接入」是两件事，只是恰好都由同一个分组
 * 统辖。
 */
export const IDENTITY_NAV: readonly IdentityGroup[] = [
  {
    id: "general",
    href: "/dashboard/identity/general",
    label: "全局设置",
    description: `运行模式、对外呈现的名称与外观，以及对应用开放的权限范围。`,
    icon: "general",
    sections: [
      /*
        📌 「运行模式」排在第一个，因为它是这一组其余各项的**前提**：身份中心关着的
        时候，下面那几项配了也没人读。

        ⚠️ 它与设置系统里「统一身份中心」那一组**不重复** —— 那组的三个 section 是
        基础文本 / 外观设计 / 账号绑定，模式这一项在注册表里**刻意没有 section**
        （见 `settings/registry.ts` 里那段「注册了、界面在别处」）。所以这一格是
        真页面，而不是像「基础文本」那样的指路卡片。
      */
      {
        href: "/dashboard/identity/general/mode",
        label: "运行模式",
      },
      {
        href: "/dashboard/identity/general/branding",
        label: "基础文本",
      },
      {
        href: "/dashboard/identity/general/appearance",
        label: "外观设计",
      },
      {
        href: "/dashboard/identity/general/scopes",
        label: "作用域与权限",
      },
    ],
  },
  {
    id: "security",
    href: "/dashboard/identity/security",
    label: "安全",
    description:
      `密钥、凭据、会话与审计。${IDENTITY_NAME}整个安全面。这里每一样动过都要留痕。`,
    icon: "security",
    sections: [
      {
        href: "/dashboard/identity/security/keys",
        label: "密钥管理",
      },
      {
        href: "/dashboard/identity/security/passkey",
        label: "Passkey",
      },
      {
        href: "/dashboard/identity/security/2fa",
        label: "双重验证",
      },
      {
        href: "/dashboard/identity/security/sessions",
        label: "会话与设备",
      },
      {
        href: "/dashboard/identity/security/audit",
        label: "审计日志",
      },
    ],
  },
  {
    id: "apps",
    href: "/dashboard/identity/apps",
    label: "应用与接入",
    description:
      `谁在使用此${IDENTITY_NAME}：产品与它下面的应用、用户授权过谁，以及站点之间的互联密钥。`,
    icon: "apps",
    sections: [
      {
        href: "/dashboard/identity/apps/products",
        label: "产品管理",
      },
      {
        href: "/dashboard/identity/apps/clients",
        label: "应用管理",
      },
      {
        href: "/dashboard/identity/apps/consents",
        label: "授权记录",
      },
      {
        href: "/dashboard/identity/interkeys",
        label: "站点互联",
      },
    ],
  },
  {
    id: "status",
    href: "/dashboard/identity/status",
    label: "状态与端点",
    description:
      `${IDENTITY_NAME}对外提供服务的地址。接产品时从这里抄。`,
    icon: "status",
    sections: [
      {
        href: "/dashboard/identity/status/endpoints",
        label: "端点信息",
      },
      /*
        ⚠️ **「连接测试」原来在这里，2026-09-12 拿掉了**（站主定）。

        它测的是「本站配的那台远端身份中心通不通」，而那件事只对**一个**页面
        有意义 —— 「站点互联」。摆在这里的话，同一件事会有两个入口，
        而「改一处忘一处不会有任何提示」正是那种最容易被留到最后的债。

        所以它现在只在 `/dashboard/identity/interkeys` 上。

        📌 分组名也跟着从「状态与诊断」改成「状态与端点」——
        「诊断」指的正是被拿掉的那一半，留着它会让这一组承诺一件它不再有的事。
      */
    ],
  },
];

/**
 * 全部模块，摊平。
 *
 * 侧边栏靠它判断「当前页属于哪一组」—— 只展开那一组，其余的收起来。这与设置
 * 导航用的是同一条判据：**从 URL 派生，不留本地状态**，所以离开分组就是关掉它。
 */
export function identitySections(
  groups: readonly IdentityGroup[] = IDENTITY_NAV,
): IdentitySection[] {
  return groups.flatMap((group) => [...group.sections]);
}

/**
 * 当前地址落在哪一组。
 *
 * 先比模块、再退到分组自己的地址，两个都算「在这组里」—— 否则站在分组概览页上时
 * 侧边栏会把这一组收起来，看起来像什么都没选中。
 *
 * ⚠ 用 `href + "/"` 而不是裸的 `startsWith(href)`，与 `lib/nav.ts` 的 `isLinkActive`
 * 同一个理由：`/dashboard/identity/security-archive` 不该点亮「安全」。
 */
export function activeIdentityGroup(
  pathname: string,
  groups: readonly IdentityGroup[] = IDENTITY_NAV,
): string | null {
  for (const group of groups) {
    if (isUnder(pathname, group.href)) return group.id;

    const hit = group.sections.some((section) => isUnder(pathname, section.href));
    if (hit) return group.id;
  }

  return null;
}

function isUnder(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
