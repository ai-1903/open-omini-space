import { TriangleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { EMPTY_DOCUMENT } from "@/lib/lexical/config";
import { createEssay } from "@/lib/services/essays";

export const metadata: Metadata = { title: "写随笔" };

/**
 * 「写随笔」= 建一篇空草稿，然后直接进编辑器。
 *
 * 整个流程在服务端渲染期间完成，不用客户端 effect 触发。这不是风格选择 ——
 * 用 effect 发起写操作会与 React 严格模式的双调用互相抵消（第一次 effect 发起创建、
 * 清理函数随即把结果标记为作废、第二次 effect 被守卫挡住），表现是草稿已经写进数据库
 * 而页面永远停在「正在创建」。文章那边踩过一次，注释记在
 * `dashboard/editor/new/page.tsx`。
 *
 * 不在渲染期间调用 `revalidatePath` / `updateTag` —— 那两个 API 不允许在渲染期执行，
 * Next 会直接抛错。这里也不需要：新建的是草稿，不出现在任何公开页面，而后台列表页
 * 是动态渲染的，跳回去拿到的本来就是最新数据。
 *
 * 已知取舍：这是一次带副作用的 GET。浏览器后退回到本页会再建一篇草稿。对个人站点
 * 可以接受（草稿容易删），换来的是没有客户端竞态。
 *
 * 创建失败时渲染错误面板，不退回空编辑器 —— 文章入口是退回去的，差别在编辑器：
 * 随笔编辑器要求一行已落库的随笔（`essay` 非空，保存走 `patchEssayAction`），
 * 无法在未落库时保存。要做成同一套，得先给随笔编辑器加一个未落库模式。
 * 见 `components/editor/essay-editor.tsx` 的签名与 `article-editor.tsx` 的新建分支。
 */
export default async function NewEssayPage() {
  /*
    ⚠️ 这一道检查不是多余的，尽管 `dashboard/layout.tsx` 里已经有一道。

    Next 会**并行**渲染 layout 与 page —— layout 判定「未登录」并返回登录界面，
    并不阻止这一页继续执行。而这一页的第一件事就是**写库**。于是未登录的人（或任何
    预取、爬虫）访问这个地址，结果是一篇真的草稿被建出来。

    这是实测的，不是推演：未登录 curl 一次文章那条同类路由
    （`/dashboard/editor/new`），库里的「未命名文章」就多一篇。那一条不在这次改动
    的范围里，但这一页没有理由重复它。

    放在 `createEssay` **之前**：检查晚一步，那一行已经进去了。
  */
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const result = await createEssay({
    title: "未命名随笔",
    slug: "",
    // `EMPTY_DOCUMENT` 就是一份 Lexical 文档，所以格式是 lexical。
    content: EMPTY_DOCUMENT,
    contentFormat: "lexical",
    status: "draft",
  });

  // 失败时渲染提示而不是抛错：数据库连不上是可预期的运维状态，
  // 给一句能看懂的话比丢一个错误边界页面更有用。
  if (!result.ok) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-24 text-center">
        <TriangleAlertIcon className="size-6 text-destructive" />
        <p className="text-sm font-medium">随笔创建失败</p>
        <p className="text-sm text-muted-foreground">{result.message}</p>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/dashboard/essays" />}
        >
          返回随笔列表
        </Button>
      </div>
    );
  }

  // redirect 在渲染期间抛出信号，Next 会把它转成跳转，这是受支持的做法。
  redirect(`/dashboard/essays/${result.data.id}/edit`);
}
