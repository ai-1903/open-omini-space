import { noindexRobots } from "@/lib/seo/indexable";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { LegalNav, legalDocumentFromSegment } from "@/components/dashboard/legal-nav";
import { LegalPanel } from "@/components/dashboard/legal-panel";
import { OssPanel } from "@/components/dashboard/oss-panel";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { LEGAL_DOCUMENT_IDS } from "@/lib/legal/documents";

/**
 * 「法律与监管」里的一篇文稿。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是三个路由而不是一页三段
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-18 定的。开放源代码许可说明动辄上百条，隐私政策也长 —— 三份叠在
 * 一张页面上时，想单看其中一份要从另外两份里翻过去。分开之后每一份有自己的地址，
 * 也能直接发给别人。
 *
 * 📌 与 `settings/security/log` 那一片同一个做法：**用链接而不是页面内的状态切换**。
 * 每一篇是不同的内容、不同的长度，做成一个页面里的几块面板，等于把三份都在长的
 * 文稿塞进一个组件，顺带把「别处要链接到某一份」变成做不到的事。
 *
 * ⚠️ 段落名认不出时 `notFound()`，不做别的猜测 —— 与 `check:routes` 那条
 * 「表里有但文件不存在也报错」同一个立场：认不出来的地址就是不存在。
 */
export async function generateMetadata(
  props: PageProps<"/dashboard/settings/general/legal/[document]">,
): Promise<Metadata> {
  const { document } = await props.params;
  const found = legalDocumentFromSegment(document);

  return {
    title: found === null ? "法律与监管" : LABELS[found].title,
    /*
      控制台页面不参与索引。正文是按需加载的缓存内容，搜索引擎无需收录；显式
      声明 noindex 比只依赖登录墙更稳。
    */
    robots: noindexRobots(),
  };
}

/**
 * 侧边栏那一项的名字与这一页标题的关系，与行为日志那一片同一条口径：
 * 侧栏是这一族的名字，这一页是里面**这一篇**的名字。
 */
const LABELS = {
  license: { title: "许可证" },
  privacy: { title: "隐私政策" },
  nda: { title: "内测许可协议" },
  oss: { title: "开放源代码许可说明" },
} as const satisfies Record<(typeof LEGAL_DOCUMENT_IDS)[number], { title: string }>;

export default async function LegalDocumentPage(
  props: PageProps<"/dashboard/settings/general/legal/[document]">,
) {
  const auth = await requireEditor();

  /*
    会话失效时跳回登录界面，不要 `return null` —— 服务端组件渲染出空内容时页面既不
    报错也不跳转，用户只能自己猜是不是网断了。判据与做法见 `lib/auth/guard.ts` 的
    `redirectToLogin`。
  */
  if (!auth.ok) redirectToLogin();

  const { document } = await props.params;
  const found = legalDocumentFromSegment(document);

  if (found === null) notFound();

  return (
    /*
      开放源代码许可说明放宽一档：四列表格在 48rem 的宽度里放不下「介绍」列，而
      介绍是本页的主要内容。另外两份是整页的文稿，窄一点更好读。
    */
    <div
      className={`mx-auto w-full space-y-6 ${
        found === "oss" ? "max-w-5xl" : "max-w-3xl"
      }`}
    >
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">法律与监管</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {LABELS[found].title}
        </p>
      </header>

      <LegalNav current={found} />

      {/*
        开放源代码许可说明走本地清单，其余各份走激活服务器下发的文稿。

        分岔在这里而不是在 LegalPanel 里面：两个面板的数据来源根本不同，一份是本地
        生成的静态数据、随产物走，其余是远端下发、要验签、要缓存与刷新。把两条路塞
        进一个组件，会让「该页为什么没有刷新按钮」变成要在里面翻的问题。
      */}
      {found === "oss" ? <OssPanel /> : <LegalPanel document={found} />}
    </div>
  );
}
