"use client";

import { ShuffleIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { pickRandomAction } from "@/lib/actions/search";

/**
 * 「随便看看」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么按下去要往返一次服务端
 * ══════════════════════════════════════════════════════════════════════════
 * 抽签发生在**按下的那一刻**，所以它必须是一个请求。服务端渲染时抽好、渲染成一个
 * 链接的话，同一个页面上的那个链接永远指向同一条 —— 连按几次都在原地打转，而
 * 「每次都不一样」正是这个按钮的全部意思。
 *
 * 候选集在服务端（索引在进程内存里），所以这次往返是必须的，不是疏忽。
 *
 * ⚠️ 拿到 `null` 时什么都不做，也不报错。按契约，它只在**一条可看的都没有**时
 * 出现（见 `pickRandom`）；那种时候页面本来就没有可以让它跳过去的地方，弹一句
 * 「暂时没有内容」比一次无声的点击更让人困惑。
 */
export function RandomPickButton() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const pick = () => {
    startTransition(async () => {
      const target = await pickRandomAction();
      if (target === null) return;

      router.push(target.url);
    });
  };

  return (
    <button
      type="button"
      onClick={pick}
      disabled={pending}
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
    >
      <ShuffleIcon className="size-3.5" aria-hidden="true" />
      随便看看
    </button>
  );
}
