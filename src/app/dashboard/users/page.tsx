import { ArrowRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { NAV_ICONS } from "@/components/dashboard/nav-icons";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import type { NavIconName } from "@/lib/nav";

/**
 * 用户那一层**自己的落地页**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主 2026-09-12 的原话：「用户菜单的根页面也是一个类似设置的功能落地页」
 * ══════════════════════════════════════════════════════════════════════════
 * 「类似设置」指的正是这一页的形状：**每件事一张卡片，说清它管什么，点进去**。
 * 参 `/dashboard/settings/page.tsx`（设置落地页）与 `/dashboard/identity`
 * （身份中心仪表盘）—— 三者是同一个意思：进一层之前，先看见这一层是什么。
 *
 * ── 为什么它不是一个 `redirect` 到「用户管理」 ──────────────────────────
 * 那正是设置落地页当初改掉的做法（那一页的文件头写着理由）：重定向意味着
 * 「这一层的入口是谁」由某张清单的**排列顺序**决定，于是调一下顺序就顺手改掉了
 * 一个用户可见的行为，而改动现场完全看不出来。
 *
 * ── ⚠️ 四张卡片里有两张通向**还没做的页面** ─────────────────────────────
 * 「消息管理」与「举报和申诉」是站主明说的「暂时留空」。它们照常出现在这里，
 * 也照常进侧边栏 —— 一个点进去只有一句「还没做」的入口，比一个不存在的入口好：
 * 前者告诉人「这件事规划过」，后者让人以为找不到是自己的问题。
 *
 * 卡片上的措辞因此要说清**它将来是什么**，而不是「即将上线」这种空话。
 */

export const metadata: Metadata = { title: "用户" };

/**
 * 四张卡片。
 *
 * ⚠️ 图标名来自 `NavIconName`，与侧边栏里那四项**取同一份**（`lib/nav.ts` 的
 * `users` 分组）—— 但这里**不直接读那份数据**：侧边栏的 children 顺序与文案会随
 * 「哪一项比较常用」调整，而落地页的卡片还有「说清它管什么」这一层内容。
 * 共用图标、不共用整条记录，改一处不会把另一处带歪。
 */
const ENTRIES: readonly {
  href: string;
  label: string;
  icon: NavIconName;
  description: string;
}[] = [
  {
    href: "/dashboard/users/new",
    label: "新建用户",
    icon: "user-new",
    description: "创建账号并设定初始密码，交给本人即可登录。",
  },
  {
    href: "/dashboard/users/manage",
    label: "用户管理",
    icon: "user-manage",
    description:
      "查看全部账号，修改资料与角色，重置密码、清除 Passkey 与双重验证。",
  },
  {
    href: "/dashboard/users/messages",
    label: "消息管理",
    icon: "messages",
    description: "站内消息与通知的收发记录。",
  },
  {
    href: "/dashboard/users/reports",
    label: "举报和申诉",
    icon: "reports",
    description: "访客提交的举报，以及被停用账号的申诉。",
  },
];

export default async function UsersIndex() {
  /*
    与设置落地页同一条规矩：布局层已经查过一次，页面里再查一次。

    这不是重复劳动 —— `requireEditor` 读的是会话，而**每个页面都是独立的入口**
    （可以直接导航到、可以被 RSC 单独请求）。把判断只留在布局上，等于让这一页的
    保护级别取决于「它挂在哪棵树上」，而那是一行代码之外的、看不见的事实。
  */
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">用户</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          站点账号与登录凭据的管理入口。
        </p>
      </header>

      <ul className="grid gap-3 sm:grid-cols-2">
        {ENTRIES.map((entry) => {
          const Icon = NAV_ICONS[entry.icon];

          return (
            <li key={entry.href}>
              <Link
                href={entry.href}
                className="bg-card group flex h-full items-start gap-3 rounded-xl border border-border/70 p-4 transition-colors hover:bg-muted/40"
              >
                <span
                  aria-hidden
                  className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground"
                >
                  <Icon className="size-4" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{entry.label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {entry.description}
                  </span>
                </span>

                <ArrowRightIcon
                  aria-hidden
                  className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
