"use server";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { publishRealtimeEvent } from "@/lib/realtime/bus";
import type { RealtimeTopic } from "@/lib/realtime/events";

/**
 * 「我改完了，把它推给前台」—— 编辑器那个保存按钮按下之后调这里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它是一个单独的动作，而不是塞进那几个写库的 action 里
 * ══════════════════════════════════════════════════════════════════════════
 * 那几个 action（`patchArticleAction` 之类）**同时**被两条路用着：
 *
 *   · 编辑器的失焦自动保存 / 正文防抖自动保存 —— 写一段正文能触发几十次；
 *   · 保存按钮那一次。
 *
 * 把通知塞进它们里面，就等于让「访客的页面在别人打字的整个过程中反复刷新」。
 * 现有的 `notifyArticleChanged()` 上面那段注释已经把这条论证写下来了，结论是
 * 通知必须是**显式**的（目前只在发布、下线、删除三处调）。
 *
 * 现在多一处：保存按钮。它是作者说「这一篇改好了」的时刻 —— 与自动保存的
 * 区别不在存了多少，而在**他说完了**。
 *
 * ── 所以它凭什么能被单独调用 ────────────────────────────────────────────
 * 保存按钮那一次是一个**序列**（正文 → 侧栏草稿 → 发布状态），序列里任何一步
 * 失败都不该推给前台。让最后一个 action 顺手通知的话，那个判据就散布在三个
 * action 各自的成功分支里；而在这里，调用方在序列**全部成功之后**调一次即可，
 * 判据只有一个地方。
 *
 * `requireDashboardEditorAction` 控制刷新权限（一条 `refresh` 事件会
 * 让所有正在读站的访客刷一次页面），不该是任何人都能拉的。
 *
 * 📌 它**不写库**，所以没有事务、也没有需要回滚的东西。发不出去是允许的
 * （`publishRealtimeEvent` 自己保证不抛 —— 见它上面那段契约）：少刷一次页面
 * 比「数据存进去了、界面却报错」好得多。
 */

/** 能推送的主题。收成一个窄联合，因为这个动作不由外部数据驱动。 */
const PUSHABLE = ["article", "essay", "moment"] as const;

export type PushableTopic = (typeof PUSHABLE)[number];

export async function pushContentUpdateAction(
  topic: PushableTopic,
): Promise<ActionResult<null>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  /*
    ⚠️ 认不出的主题**直接拒绝**，而不是原样发出去。

    `RealtimeTopic` 容许任意字符串（那是给插件留的口子），但这一条通道是我们
    自己的 —— 一个拼错的主题会让事件发到一个没人订阅的地方，而 `publishRealtimeEvent`
    不报错。表现是「保存成功了，前台却没刷新」，两边看起来都正常。
  */
  if (!PUSHABLE.includes(topic)) {
    return fail("VALIDATION", "认不出的推送主题。");
  }

  publishRealtimeEvent({
    topic: topic satisfies RealtimeTopic,
    behavior: "refresh",
    /*
      文案是**访客**看到的那一句。它说的是「什么变了」，不是「我们做了什么」——
      见 `events.ts` 里 `message` 那一条。
    */
    message: SAVE_MESSAGES[topic],
  });

  return ok(null);
}

/**
 * 保存按钮推给访客的那句话。
 *
 * ⚠️ 与发布 / 删除那几处的文案**不同**，虽然都是 `refresh`：那几处说的是
 * 「有一篇新的了」或「这一篇没了」，而这里是「你正在读的这一篇刚被改过」。
 * 用同一句的话，访客会以为是内容列表变了，而他手上这一页其实正是被改的那篇。
 */
const SAVE_MESSAGES: Record<PushableTopic, string> = {
  article: "这篇文章刚刚更新",
  essay: "这篇随笔刚刚更新",
  moment: "瞬息刚刚更新",
};
