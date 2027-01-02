import type { Metadata } from "next";

import { MomentEditor } from "@/components/dashboard/moment-editor";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { getProfile } from "@/lib/site-settings";

export const metadata: Metadata = { title: "新瞬息" };

/**
 * 新建一条瞬息。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页**不写库**，与 `/dashboard/editor/new` 不同
 * ══════════════════════════════════════════════════════════════════════════
 * 文章那边是一个带副作用的 GET：渲染时先插一篇占位草稿，再重定向到它的编辑页。
 * 它的注释里写着已知取舍 —— 浏览器后退回来会再建一篇草稿。
 *
 * 瞬息做不到那样：**正文是必填的**（数据库那条 CHECK，也写在 schema 的注释里），
 * 所以「一条空瞬息」不是一个能存在的状态。要复制那个流程，就得先插一段「（写点
 * 什么…）」的假正文 —— 而它会成为一条能被发布的真实内容，作者手滑就发出去了。
 *
 * 于是这里只是一张空表单，真正的创建发生在按下保存的那一刻（见 `saveMomentAction`
 * 里 `id === null` 那一支）。多出来的好处是：打开新建页又离开，什么都不留下。
 */
/*
  不接 `PageProps`：这一页既没有动态段也没有 searchParams 要读。声明一个用不上的
  参数只会换来一条 lint 警告，而「它不需要任何输入」本身就是一句有用的话。
*/
export default async function NewMomentPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const profile = await getProfile();

  return (
    <MomentEditor
      moment={null}
      author={{ name: profile.name, avatar: profile.avatar }}
    />
  );
}
