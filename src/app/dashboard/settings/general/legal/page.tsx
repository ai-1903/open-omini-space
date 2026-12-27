import { redirect } from "next/navigation";

import { legalHref } from "@/components/dashboard/legal-nav";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { LEGAL_DOCUMENT_IDS } from "@/lib/legal/documents";

/**
 * 「法律与监管」本身不是一个页面，它是一族三个页面。
 *
 * ⚠️ **这一跳是必须的。** 侧边栏那一项指向的就是这个地址，而它必须落到**某一篇**
 * 文稿上 —— 不跳的话会得到一页什么都没有的「请选择」，而人点一个菜单项时想要的
 * 是内容，不是一个目录。
 *
 * 落到第一篇（`LEGAL_DOCUMENT_IDS[0]`，许可证）而不是别的：目录顺序是站主定的，
 * 第一项就是他的默认。
 */
export default async function LegalIndexPage() {
  const auth = await requireEditor();

  /*
    会话失效时走 `redirectToLogin` 而不是裸跳 `/dashboard`：裸跳不带 `session=expired`，
    人落到登录界面时看不到「你是被踢出来的」提示，只会以为自己点错了。
  */
  if (!auth.ok) redirectToLogin();

  redirect(legalHref(LEGAL_DOCUMENT_IDS[0]));
}
