import { TriangleAlertIcon } from "lucide-react";

import { headers } from "next/headers";

import { EssayUnlockGate } from "@/components/site/essay-unlock-gate";
import { findEssayGateHeader } from "@/lib/services/essay-gate";
import {
  isLocked,
  migrationRequiresUnlock,
  readMigrationPendingMarker,
} from "@/lib/services/settings-encryption";
import { PATHNAME_HEADER } from "@/proxy";

/**
 * 带 **HTTP 401** 的那一页。它现在服务两种完全不同的情形。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是 Next 的一个约定文件，不是普通页面
 * ══════════════════════════════════════════════════════════════════════════
 * 当服务端调用 `unauthorized()`（`next/navigation`）时，渲染会**中断**，
 * 改由这个文件来画整页，而**响应状态码是 401**。
 *
 * 这正是我们要的那件事：页面与布局**没有办法自己设置状态码**，而「这一页不许看」
 * 对爬虫、监控、以及任何自动化的东西来说**必须是个错误**，不能是一个看起来正常的
 * 200 页面。
 *
 * ⚠️ 它需要 `experimental.authInterrupts: true`（见 `next.config.ts` 里那段）——
 * 关着的时候 `unauthorized()` 不是 401，而是一个 500。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两种情形，靠 `isLocked()` 分岔
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   一、**蝴蝶锁锁定**（站点级）—— 下面那段固定文案。
 *   二、**一篇私密随笔**（内容级）—— 那封信的信封与密码门。
 *
 * ── 为什么分岔是必须的，以及为什么它没有破坏原来那条契约 ────────────────
 * 这个文件原来写着「**它必须是一段完全固定的文案**」—— 因为锁定的定义就是
 * 「服务端读不出加密设置」，它若靠设置来措辞（站点名、联系邮箱）就会自己先抛错，
 * 于是访客看到的是 500 而不是这一页。
 *
 * ⚠️ 那条契约管的是「**锁定时不能读设置**」，不是「不能读任何东西」。所以这里先问
 * `isLocked()`，锁定那一支**一个字都不读**（`isLocked()` 本身就是为「在渲染最前面
 * 调用」设计的：不写库，判的是「此刻真能打开吗」）。非锁定那一支才去读随笔 ——
 * 那时库是读得动的，读不到就退回固定文案。
 *
 * ⚠️ 失败一律**退回固定文案**，不往上报错：这一页本身是错误页，它再抛错就成了 500，
 * 那比「少显示一封信的信封」严重得多。
 *
 * ── ⚠️ 一处知情后接受的偏离 ──────────────────────────────────────────────
 * 下面要从请求路径反推「现在访问的是哪一篇随笔」，而 `proxy.ts` 里那个常量的注释
 * 写着「别拿它去做路由」。这里是唯一的办法：`unauthorized()` 会中断渲染，
 * **没有任何别的方式把上下文传进这个文件**。
 *
 * 判据是失败方式是否可控 —— 下面那个正则只匹配 `/essays/<单个分段>`，不匹配就退回
 * 固定文案。所以路由万一变了，后果是「门退回成一段通用文案」，**不是漏放行**。
 *
 * 📌 这段正则**不要复制到别处**。要在别处判路由，用文件系统那一套。
 */

/** 内层的固定文案。锁定与「读不到那一篇」两条路都走它。 */
function ServiceDown() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-16 text-center">
      <TriangleAlertIcon className="size-12 text-muted-foreground" aria-hidden />

      <h1 className="mt-6 text-2xl font-semibold tracking-tight">
        服务运行出错
      </h1>

      <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
        这不是你的问题，也不是我们的问题。
      </p>

      <p className="mt-8 font-mono text-xs text-muted-foreground/70">
        错误码：BFL-0000
      </p>
    </main>
  );
}

/*
  ⚠️ 只认**一层** `/essays/<slug>`。

  `/essays/topic/<slug>` 有意不匹配：那是专题页，它没有密码门。
  用 `[^/]+` 而不是 `.*`，正是为了让多段的路径落在外面。
*/
const ESSAY_DETAIL_PATH = /^\/essays\/([^/]+)$/;

export default async function Unauthorized() {
  if (await isLocked()) return <ServiceDown />;

  /*
    未锁定但库还没迁完：本页同样画「本站停止服务」。

    判定放在锁定该支之后是刻意的：锁定分支必须一个字都不读设置（其自身就是
    「设置读不出来」此事），而标记是一行普通设置 —— 未锁定时读其安全。

    只读标记、不执行判定器：本页是错误页，不该在上面存逐域的存在性查询。

    2026-10-17：再加一道保护级别。标准保护下服务端解得开、数据照常读得出来，前台
    无停服理由 —— 停服仅表现于「高级保护下钥匙不在手上」。标准保护下待迁时只拦后台，
    由管理员按一次确认，前台照常服务。
  */
  if (
    (await readMigrationPendingMarker()) === true &&
    (await migrationRequiresUnlock())
  ) {
    return <ServiceDown />;
  }

  const pathname = (await headers()).get(PATHNAME_HEADER);
  const slug = pathname ? ESSAY_DETAIL_PATH.exec(pathname)?.[1] : undefined;
  if (!slug) return <ServiceDown />;

  /*
    `findEssayGateHeader` 只在「已发布 + 私密 + 有密码」时返回东西。
    其余任何情况（草稿、公开、私密但没密码、地址不存在）都是 `null` ——
    也就是说这一页**不会**因为一个随便编的地址就显示出一封信的信封。
  */
  let header = null;
  try {
    header = await findEssayGateHeader(decodeURIComponent(slug));
  } catch {
    // 见上面那条：这一页自己抛错会变成 500，比少显示一个信封严重得多。
    return <ServiceDown />;
  }

  return header ? (
    /* 随笔 401 门控壳：版心与正常详情页一致，解锁后软刷新切换时宽度不跳变。 */
    <main className="min-h-dvh bg-background">
      <div className="mx-auto w-full max-w-3xl px-4 pb-16 pt-8 sm:px-6 sm:pt-10">
        <EssayUnlockGate header={header} />
      </div>
    </main>
  ) : (
    <ServiceDown />
  );
}
