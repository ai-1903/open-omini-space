"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { ok, type ActionResult } from "@/lib/errors";
import { rebuildIndex } from "@/lib/search/index";
import type { RandomPick } from "@/lib/search/contract";
import { pickRandom } from "@/lib/search/query";

/**
 * 搜索的 Server Actions。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要「手动重建」这个按钮
 * ══════════════════════════════════════════════════════════════════════════
 * 索引有自己的 TTL（见 `lib/search/index.ts`），所以内容变了最多一分钟之后自然
 * 就是新的 —— 日常不需要任何人管它。
 *
 * 这个按钮回答的是另外两件事：
 *
 *   1. **「我刚发布的东西，现在就想搜到。」** TTL 是一分钟，而等这一分钟没有意义。
 *   2. **「索引到底建没建、建了多少条。」** 索引在进程内存里，没有任何界面能看到
 *      它 —— 而搜索出问题时，第一个要问的就是这个问题。没有这个按钮的话，那件事
 *      只能靠 `docker exec` 进去看日志猜。
 *
 * ⚠️ 它是**同步**的：这个 Action 会一直等到索引建完才返回。理由是整个过程只有几秒
 * （详见 `rebuildIndex` 的说明），而做一个「后台任务 + 轮询进度」的机制，代价远大于
 * 它省下的那几秒等待。等到语料真的大到几秒都建不完时，该改的是索引方案，不是这里。
 */
export type SearchIndexFormState =
  | ActionResult<{ documents: number; ms: number }>
  | null;

/**
 * ⚠️ 它**不收参数** —— 没有「哪一个状态」要接着。
 *
 * `useActionState` 要求 action 是 `(上一状态, 载荷) => 新状态` 的形状，而这里是
 * `() => 新状态`：函数少收参数在类型上完全合法，而多声明一个用不着的形参只会让
 * 读的人以为它参与了状态推演。表单里也没有字段可提交（见 `SearchIndexPanel`）。
 */
export async function rebuildSearchIndexAction(): Promise<SearchIndexFormState> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await rebuildIndex();

  /*
    让后台那一页重新渲染 —— 它会显示「上次重建」与「索引了多少条」，而这两样刚刚变了。
    不刷新的话，页面上那个数字会停在重建之前，看起来像按钮没生效。
  */
  revalidatePath("/dashboard/settings/appearance/layout");

  return ok(result);
}

/**
 * 「随便看看」—— 抽一条，把地址交给调用方自己去跳。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是一个 Action，而不是页面里算好一个 `<Link>`
 * ══════════════════════════════════════════════════════════════════════════
 * 服务端渲染时抽一条、渲染成一个链接，看起来更省事 —— 但那样每按一次都在同一个
 * 地址上打转：链接的 `href` 是上次渲染时定下的，客户端导航过去还是那一条。「随便
 * 看看」的整个意思就是**每次都不一样**，而那要求抽签发生在按下的那一刻。
 *
 * ⚠️ **不要求编辑权限**：这是前台任何访客都能按的按钮。它只读、不改任何东西。
 */
export async function pickRandomAction(): Promise<RandomPick | null> {
  return pickRandom();
}
