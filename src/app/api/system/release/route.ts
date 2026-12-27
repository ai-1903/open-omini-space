import { NextResponse } from "next/server";

import { requireEditor } from "@/lib/auth/guard";
import { describeDeployment } from "@/lib/update/release";
import { runningRelease } from "@/lib/update/feed";

/**
 * 后台那个更新页面用来「看后端回来没有」的那一条。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么存在，以及为什么不能省
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 装完一个更新之后应用会**退出**，容器重启，新的进程才开始服务。那一段时间里
 * 浏览器那个页面还在，但它的每一条请求都连不上 —— 这正是「假活」进度页要渲染的
 * 场景：黑屏 + 一条慢慢走的进度条。
 *
 * 页面要能回答一个问题：**后端回来了没有，回来的是不是新那一版？**
 * 这一条就是那个答案。判断「回来了」靠 `startedAt` 变了（不是「请求成功了」——
 * 重启之前请求也可能成功，那正是要区分的两件事）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要登录
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 它只回版本号，本身不敏感。但一个**不要求登录**的版本号端点等于挂一块公告牌，
 * 写着「这个站跑的是哪一版、有哪些已知问题可以直接打」—— 对自托管站点来说，
 * 那是白白送出去的信息。要求登录不花任何代价：要轮询它的人本来就是登录着的管理员。
 *
 * ⚠️ 会话在重启期间不会丢（它存在库里，cookie 也在浏览器上），所以重启回来之后
 * 这条请求照样能过鉴权。
 */

/**
 * 进程启动时刻。**这是这个端点最有价值的那一个字段。**
 *
 * 模块顶层的表达式，所以它在进程起来、第一次有人 import 到它时求值一次 ——
 * 重启之后它就是一个新的值，而页面的轮询正是靠这个变化判断「换了一个进程」。
 */
const STARTED_AT = new Date().toISOString();

/** 它必须每次都真的算一遍。缓存住的话，重启前后读到的是同一个值 —— 而那就没用了。 */
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireEditor("admin");

  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const [release, deployment] = await Promise.all([runningRelease(), describeDeployment()]);

  return NextResponse.json(
    {
      ok: true,
      data: {
        version: release.version,
        build: release.build,
        /** 这一刻这个进程是什么时候起来的。重启之后它会变。 */
        startedAt: STARTED_AT,
        /** 跑的是哪个槽。不支持 A/B 的部署是 null。 */
        slot: deployment.current,
        ab: deployment.ab,
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
