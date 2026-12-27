"use client";

import { useState, useTransition } from "react";

import { migratePendingEncryptionAction } from "@/lib/actions/butterfly-lock";

/**
 * 「数据库需要更新」页的正文：一句标题加一颗按钮。
 *
 * 为什么只有一颗按钮：用户 2026-10-15 明确「不要副标题，只给一个按钮」。本页不是
 * 「选择做什么」的地方，而是一件必须做完的事 —— 更新没完成之前，后台会把每一次请求
 * 都送回来，所以第二颗按钮（取消 / 返回）无处可去，按下去只会回到同一个地址。
 *
 * 成功后为什么是整页跳转：动作成功时会在响应里清掉短命凭据（Set-Cookie），而客户端
 * 导航把响应当成 RSC 载荷处理，清 cookie 的响应头会被丢掉、凭据于是留在浏览器里。
 * 所以用 `window.location.assign` 走一次真正的整页请求 —— 同一条教训见
 * `components/identity/consent-actions.tsx` 的文件头。
 *
 * 失败为什么留在原地：跳走会回到同一个地址（后台的门把「还没迁完」的请求送来），
 * 于是成死循环。失败本来就可以重试，按钮留着，人再按一次即可。
 *
 * 凭据与迁移都在服务端：动作在缺少「刚解锁」cookie 时会拒绝，所以本页即使被直接打开，
 * 按下去也只会得到一句失败提示。
 */

export function SecurityPlusGate() {
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);

  function run() {
    setProblem(null);

    startTransition(async () => {
      const result = await migratePendingEncryptionAction();

      if (!result.ok) {
        /*
          直接显示服务端返回的消息：消息本身面向用户、不含细节。留一句兜底，用于
          服务端给空串的情形（正常路径不会是空串）。
        */
        setProblem(result.message === "" ? "更新未完成，请重试。" : result.message);
        return;
      }

      window.location.assign(result.data.redirectTo);
    });
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-zinc-900 px-6 text-white">
      <div className="w-full max-w-xs space-y-6 text-center">
        <h1 className="text-base font-medium">数据库需要更新</h1>

        {problem ? (
          <p role="alert" className="text-xs leading-relaxed text-red-300">
            {problem}
          </p>
        ) : null}

        <button
          type="button"
          onClick={run}
          disabled={pending}
          className="w-full rounded-lg bg-white/15 py-2 text-sm text-white transition-colors hover:bg-white/25 disabled:opacity-50"
        >
          {pending ? "请稍候…" : "开始更新"}
        </button>
      </div>
    </main>
  );
}
