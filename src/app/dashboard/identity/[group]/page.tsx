import { ArrowRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { IDENTITY_ICONS } from "@/components/dashboard/nav-icons";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { IDENTITY_NAV } from "@/lib/identity-console";

/**
 * 身份中心一个分组的概览页。
 *
 * ── 为什么分组要有自己的一页 ────────────────────────────────────────────
 * 因为**分组标题必须是个真实目的地**。侧边栏「只展开当前组」，而「当前在哪一组」
 * 这个判据要有地方可落 —— 如果分组只是一行不可点的标签，那么另外三组永远打不开：
 * 收起它们之后没有任何动作能把它们再展开。这一条是从设置系统原样搬来的
 * （`settings/[group]/page.tsx`），理由也一模一样。
 *
 * 做成动态段而不是四个文件，是因为四页除了数据没有任何差别 —— 四个文件意味着
 * 以后加一个分组要记得改五处，而其中一处忘了不会有任何提示。分组表在
 * `lib/identity-console.ts`，这里只负责渲染。
 *
 * ⚠️ 路由是 `/dashboard/identity/[group]`，所以它**也会匹配** `/interkeys`、
 * `/preview` 这类单段地址 —— 静态路由优先，那两个各有自己的页面；真的匹配到
 * 未知分组时走 `notFound()`。
 *
 * Next 16：`params` 是 Promise；`notFound()` 靠抛异常，**禁止 try/catch**。
 */

export function generateStaticParams() {
  return IDENTITY_NAV.map((group) => ({ group: group.id }));
}

export async function generateMetadata(
  props: PageProps<"/dashboard/identity/[group]">,
): Promise<Metadata> {
  const { group: id } = await props.params;
  const group = IDENTITY_NAV.find((candidate) => candidate.id === id);

  return { title: group ? `${group.label} · ${IDENTITY_NAME}` : IDENTITY_NAME };
}

export default async function IdentityGroupPage(
  props: PageProps<"/dashboard/identity/[group]">,
) {
  const { group: id } = await props.params;
  const group = IDENTITY_NAV.find((candidate) => candidate.id === id);
  if (!group) notFound();

  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const Icon = IDENTITY_ICONS[group.icon];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header className="flex items-start gap-4">
        <span
          aria-hidden
          className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted text-foreground"
        >
          <Icon className="size-6" />
        </span>

        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">
            {group.label}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {group.description}
          </p>
        </div>
      </header>

      <ul className="grid gap-3 sm:grid-cols-2">
        {group.sections.map((section) => (
          <li key={section.href}>
            <Link
              href={section.href}
              className="bg-card group flex h-full items-center gap-3 rounded-xl border border-border/70 p-4 transition-colors hover:bg-muted/40"
            >
              <span className="min-w-0 flex-1 text-sm font-medium">
                {section.label}
              </span>

              <ArrowRightIcon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
              />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
