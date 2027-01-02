import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { MomentEditor } from "@/components/dashboard/moment-editor";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { getMomentById } from "@/lib/services/moments";
import { getProfile } from "@/lib/site-settings";

/**
 * 编辑一条瞬息。
 *
 * `generateMetadata` 与页面各读一次 —— 这在文章页那条注释里说明过：`getMomentById`
 * 走的是同一个请求内的数据库往返，代价是一次查询，而收益是标题正确，而不是所有瞬息
 * 共用一个 `<title>`。
 */
export async function generateMetadata(
  props: PageProps<"/dashboard/moments/[id]/edit">,
): Promise<Metadata> {
  const { id } = await props.params;
  const moment = await getMomentById(id);

  if (!moment) return { title: "未找到瞬息" };

  const flat = moment.content.replace(/\s+/g, " ").trim();
  const excerpt = flat.length > 24 ? `${flat.slice(0, 24)}…` : flat;

  return { title: `编辑 — ${excerpt}` };
}

export default async function EditMomentPage(
  props: PageProps<"/dashboard/moments/[id]/edit">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const { id } = await props.params;
  const [moment, profile] = await Promise.all([getMomentById(id), getProfile()]);

  // 不存在与「不是 uuid」都落到这里 —— `getMomentById` 对两者一律返回 null。
  if (!moment) notFound();

  return (
    <MomentEditor
      moment={moment}
      author={{ name: profile.name, avatar: profile.avatar }}
    />
  );
}
