"use client";

import * as React from "react";
import { RotateCw } from "lucide-react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  rebuildSearchIndexAction,
  type SearchIndexFormState,
} from "@/lib/actions/search";
import { labelOfKind } from "@/lib/search/labels";

/**
 * 搜索索引的状态与重建按钮。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它不是设置项
 * ══════════════════════════════════════════════════════════════════════════
 * 它是**动作**，不是配置 —— 注册表里那些键都是「存一个值、渲染时读它」，而这个按钮
 * 按下去只产生一次副作用，没有可以保存的状态。所以它不进注册表、没有键，由
 * `ChromeLayoutPanel` 直接摆在搜索设置下面。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  进度为什么是两个词，不是一个百分比
 * ══════════════════════════════════════════════════════════════════════════
 * 重建分三步：读全库 → 切词 → 建索引。真正耗时的是第三步，而它是一个函数调用，
 * 中途不吐任何东西（MiniSearch 的 `addAll`）—— 服务端没有可以报出来的中间量。
 *
 * 所以这里显示的是**阶段**：「正在读取内容」→「正在建立索引」。两个词都是真的阶段，
 * 只有切换的时刻是**估的**（见 `PHASE_SWITCH_MS`）。
 *
 * 编一个百分比要更糟：它会在内容变多之后停在 90% 不动，而那种「卡住了」的印象比
 * 一句没有百分比的进度更难解释 —— 前者的下一步是去查故障，而其实什么都没坏。
 */

/**
 * 「正在读取内容」切到「正在建立索引」的时刻。
 *
 * ⚠️ **这个数不是量出来的**，是估的：读库只占整个过程的很小一部分。它的作用是让
 * 那两句话不至于在同一个瞬间闪过 —— 一个从不变化的词不叫进度，叫标签。真到了需要
 * 精确进度的那天（语料大到几十秒），该换的是索引方案，不是这个常数。
 */
const PHASE_SWITCH_MS = 700;

export function SearchIndexPanel({
  documents,
  builtAtLabel,
  kinds,
}: {
  documents: number;
  /** 上次重建的时刻，已按站点时区格式化。`null` 表示本次进程里还没建过。 */
  builtAtLabel: string | null;
  /** 索引里实际有哪些类型，由服务端从索引里现收。 */
  kinds: readonly string[];
}) {
  const toast = useToast();

  const [state, formAction, pending] = React.useActionState<
    SearchIndexFormState,
    FormData
  >(rebuildSearchIndexAction, null);

  const [indexing, setIndexing] = React.useState(false);

  /*
    阶段推进。`pending` 是这个 Action 唯一的进度信号 —— 它在 Action 返回时才转回
    false，所以计时器只可能在这一次重建的窗口里跑。

    ⚠️ 这里**只设计时器，不在这里复位** `indexing`。复位放在表单的 `onSubmit` 里：
    那是一个事件处理器，在里头改状态是正常的；而在 effect 体内同步改状态会多触发
    一轮渲染，那正是 eslint 会拦下来的写法。
  */
  React.useEffect(() => {
    if (!pending) return;

    const timer = window.setTimeout(() => setIndexing(true), PHASE_SWITCH_MS);

    return () => window.clearTimeout(timer);
  }, [pending]);

  // Report the outcome once per state object. 与 `StructuredSettingForm` 同一个理由：
  // 一个 ref 记住上次处理过的那个对象，重渲染就不会为同一个结果再弹一次。
  const handled = React.useRef<SearchIndexFormState>(null);

  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (!state) return;

    if (state.ok) {
      toast.success(
        "索引已重建",
        `收录 ${state.data.documents} 项，耗时 ${formatMs(state.data.ms)}。`,
      );
    } else {
      toast.error("重建失败", state.message);
    }
  }, [state, toast]);

  /*
    上一次重建的结果。它只在本页停留期间有效 —— 刷新之后归零，那时改由服务端传下来的
    「收录条数」说话。两者说的是同一件事，只是这份多一个「刚刚发生」的语境。
  */
  const lastRun = state?.ok ? state.data : null;

  const error = state && !state.ok ? state.message : undefined;

  return (
    <Card>
      <CardContent className="space-y-5">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">收录内容</dt>
            <dd className="mt-0.5 tabular-nums">
              {documents === 0 ? "尚无内容" : `${documents} 项`}
            </dd>
          </div>

          <div>
            <dt className="text-xs text-muted-foreground">上次重建</dt>
            <dd className="mt-0.5">
              {builtAtLabel ?? "本次启动后尚未重建"}
            </dd>
          </div>

          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">收录类型</dt>
            <dd className="mt-0.5">
              {kinds.length === 0
                ? "无"
                : kinds.map(labelOfKind).join(" · ")}
            </dd>
          </div>
        </dl>

        <p className="text-xs leading-relaxed text-muted-foreground">
          索引在内容变更后自动更新，通常无需手动操作。若刚发布的内容无法检索，
          或需确认索引状态，可在本页立即重建。
        </p>

        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        {/*
          表单里**没有字段**。Action 收到的 formData 是空的 —— 整个动作就是「以编辑
          权限执行一次重建」，没有参数可传。

          走表单而不是在 onClick 里调 Action：这样才拿得到 `pending`，而它是上面那个
          阶段进度的唯一依据。
        */}
        <form
          action={formAction}
          /*
            每次提交都把阶段退回第一段。放在这里而不是 effect 里：这是用户动作触发的
            一次状态变更，写在事件处理器里是它的本来归属。
          */
          onSubmit={() => setIndexing(false)}
          className="flex flex-wrap items-center gap-3"
        >
          <Button type="submit" disabled={pending} variant="outline">
            <RotateCw
              className={
                pending ? "animate-spin motion-reduce:animate-none" : undefined
              }
              aria-hidden="true"
            />
            {pending
              ? indexing
                ? "正在建立索引…"
                : "正在读取内容…"
              : "重建索引"}
          </Button>

          {/*
            结果留在屏幕上，不只靠 toast —— toast 四秒后就没了，而「刚才那次重建收了
            多少条」正是站主按这个按钮想知道的事。
          */}
          {lastRun && !pending ? (
            <p className="text-xs text-muted-foreground">
              已重建：收录 {lastRun.documents} 项，耗时 {formatMs(lastRun.ms)}。
            </p>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}

/** 把毫秒说成一句人话。重建通常在一秒上下，所以整秒以上就不再显示小数。 */
function formatMs(ms: number): string {
  if (ms < 1000) return `${ms} 毫秒`;
  return `${(ms / 1000).toFixed(1)} 秒`;
}
