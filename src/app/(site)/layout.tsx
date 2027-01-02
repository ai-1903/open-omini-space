import { customAssetManifest } from "@/lib/services/custom-assets";
import type { ReactNode } from "react";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { PageEnter } from "@/components/perf/page-enter";
import { SiteShell } from "@/components/site-shell";
import {
  EMAIL_VERIFICATION_PATH,
  emailActivationRequiredFor,
  isEmailVerificationPath,
} from "@/lib/auth/email-gate";
import { getCurrentUser } from "@/lib/auth/session";
import { PATHNAME_HEADER } from "@/proxy";

/*
  尘世主题的导航栏自定义样式。由本组布局引入，因此只作用于带常规外壳的前台页面；
  搜索组无常规导航栏，不引入该文件。
*/
import "@/styles/mortal.css";
import "@/styles/page-templates.css";

/**
 * 公开站点的外壳 —— 带常规页头页脚的那一份。
 *
 * 前台绝大多数页面都在这个组下。**搜索页不在**：它整站模仿搜索引擎的形态，首页上没有
 * 导航栏、结果页上的头部是「站点图标 + 缩小的搜索框」，两样都不是常规页头页脚能给的。
 * 所以它有自己的路由组 `(search)`，那边走 `chrome={false}`。
 *
 * ⚠️ 两组共享的东西一点都不少 —— 蝴蝶锁、维护模式拦截、绑定缓冲、实时通知订阅，
 * 全在 `SiteShell` 里，只有一份。搜索页没有绕开任何一道关卡，它只是没有页头页脚。
 *
 * 这个文件原本装着一整套说明（为什么 shell 在这一层、为什么不接管 `<main>`、为什么
 * 要 `await connection()`）。那些都跟着代码搬进了 `components/site-shell.tsx` ——
 * 解释写在它描述的那段代码旁边，而不是留在一个已经不做那件事的文件里。
 *
 * ── 邮箱激活门（2026-10 加）
 * 此为界面引导该半：未激活的人只要还在前台，就被送到等待页。其本身不是
 * 安全边界 —— 写操作的拒绝在 `requireUser()`，该才是服务端关口；此处做的是
 * 「别让他在一个用不了的功能里到处点，最后才发现自身缺一步」。
 *
 * 两个例外，缺一个就会死锁：
 *
 *   1. `/verify-email/*` —— 等待页本身与邮件链接的落点。拦住前者等于无限重定向；
 *      拦住后者等于「唯一能自证的地址也不让进」。
 * 2. 未登录访客 —— 没登录的人不归此道门管（他连「谁没验证」都无从谈起）。
 *
 * 判据本身在 `lib/auth/email-gate.ts`，该文件是唯一登记处。
 *
 * 该判据只在 `(site)` 分组生效。`(search)` 与 `/dashboard` 不经过此处 ——
 * 搜索页是公开只读的检索入口（写操作另有 `requireUser`），后台是管理员与编辑的
 * 地盘（邮箱门刻意不锁他们，理由见 `email-gate.ts`）。
 */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();

  if (user !== null && (await emailActivationRequiredFor(user))) {
    /*
      路径取自 proxy 写进请求头的 `x-pathname`。

 该层不自身推导路径：App Router 的布局拿不到当前 URL。proxy 是每个
 请求都经过的该层把路径放进请求头（同一份也被后台蝴蝶锁与页头使用）。
    */
    const pathname = (await headers()).get(PATHNAME_HEADER) ?? "";

    if (!isEmailVerificationPath(pathname)) {
      redirect(EMAIL_VERIFICATION_PATH);
    }
  }

  const assets = await customAssetManifest();
  return (
    <>
      <SiteShell chrome>
        {/*
          ⚠️ 这一层**只包正文，不包页头页脚**。

          页头页脚在新旧两页里都在，它们不该跟着演一遍进场 —— 那读起来是「整页闪了
          一下」，而不是「这一页的内容铺开了」。包在这一层里面，它们就照旧待着。

          它靠路径当 key 决定要不要重跑，所以 RSC 刷新与定位到 # 都不会触发。
          理由写在 `components/perf/page-enter.tsx` 的文件头。
        */}
        <PageEnter>{children}</PageEnter>
      </SiteShell>
      {assets.css && <link rel="stylesheet" href={`/api/custom-assets/css?v=${assets.version}`} />}
      {assets.js && <script defer src={`/api/custom-assets/js?v=${assets.version}`} />}
    </>
  );
}
