import { ArrowLeftIcon, ExternalLinkIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { EssayEditor } from "@/components/editor/essay-editor";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { getEssayById, listEssayTopics } from "@/lib/services/essays";

/**
 * 随笔编辑器。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  路由挂在列表下面，与文章的编辑器不同
 * ══════════════════════════════════════════════════════════════════════════
 * 文章的编辑器在 `/dashboard/editor/<id>`，理由写在那个页面的注释里（它是个可以挂到
 * 任意页面的模块，挂在列表下会让侧边栏把「文章列表」当成当前页高亮）。
 *
 * 随笔这一条走的是另一条路：管理员 2026-09-13 要求后台的随笔功能都放在 `/dashboard`
 * 的「随笔」一级侧边栏下，而瞬息也是这个形状（`/dashboard/moments/<id>/edit`）。
 * 高亮在这里不是问题 —— 侧边栏那一项的 `match` 是 `prefix`，在编辑器里它高亮成
 * 「随笔」是符合预期的，因为确实身在这个分区里。
 */
export async function generateMetadata(
  props: PageProps<"/dashboard/essays/[id]/edit">,
): Promise<Metadata> {
  /*
    ⚠️ 鉴权必须在读库**之前** —— 这个函数与下面那个页面体是分别执行的，
    页面体里那句 requireEditor() 拦不住它。

    原先的顺序是先 getEssayById 再拼标题，于是未登录的人请求这个地址时，
    body 会被拦成 null，但响应里仍然带着「编辑 — <标题>」。两个后果：

      · 任意一篇**草稿的标题**可被未授权者读出来；
      · 「编辑 — X」与「未找到随笔」的差别成了一个存在性探针，可以拿来
        枚举有效的随笔 id。

    未通过鉴权时返回一个固定标题，一个字都不从库里读。
  */
  const auth = await requireEditor();
  if (!auth.ok) return { title: "编辑随笔" };

  const { id } = await props.params;
  const essay = await getEssayById(id);

  return { title: essay ? `编辑 — ${essay.title}` : "未找到随笔" };
}

export default async function EssayEditorPage(
  props: PageProps<"/dashboard/essays/[id]/edit">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const { id } = await props.params;

  /*
    两处取数并发。专题列表是给侧栏那个下拉用的 —— 随笔的专题是低频增删的一组，
    一次给全即可（不做分页，理由见 `services/essays.ts` 的 `listEssayTopics`）。
  */
  const [essay, topics] = await Promise.all([
    getEssayById(id),
    listEssayTopics(),
  ]);

  if (!essay) notFound();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link
          href="/dashboard/essays"
          className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          全部随笔
        </Link>

        <span className="font-mono text-[11px] text-muted-foreground">
          /essays/{essay.slug}
        </span>

        {essay.status === "published" ? (
          <Link
            href={`/essays/${essay.slug}`}
            target="_blank"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
          >
            查看公开页面
            <ExternalLinkIcon className="size-3" />
          </Link>
        ) : null}
      </div>

      <EssayEditor essay={essay} topics={topics} />
    </div>
  );
}
