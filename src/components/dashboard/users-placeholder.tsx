import { HammerIcon } from "lucide-react";

/**
 * 「用户」那一层里两块**还没有做**的页面：消息管理 · 举报和申诉。
 *
 * ⚠️ **这一页上不放「将来要做哪些事」。** 原来那三条路线图是渲染给站主看的，
 * 而其中一条写着「`users.status` 第一次真正被用上」—— 那是代码事实，
 * 站主读了它做不了任何事，只会疑惑一个后台页面为什么要跟他讲数据表。
 *
 * 那些条目没有被丢掉，它们挪到了两个调用页的注释里 —— 那里才是给动手的人看的。
 * 这一页现在只说一句：这一项还在准备中。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它们是一条真实路由，而不是「点了没反应」
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-12 定的是「后两个页面暂时留空」。留空有两种做法：
 *
 *   1. 侧边栏里不放这两个入口 —— 等做的时候再加；
 *   2. **放着入口，点进来是一页说清楚「这块还没做、将来是什么」的说明**。
 *
 * 选 2。理由：站主已经说过它们要做，所以「这个入口存在」本身是**准确**的；
 * 而一个不存在的入口传达的是另一件事 —— 「这个功能没规划过」或者
 * 「我是不是记错了」。前者只要一句话就能纠正，后者会让人回头去翻需求。
 *
 * ── 所以这一页必须写清**将来是什么** ────────────────────────────────────
 * 标题用「暂无此功能」，不用「这一页还没做」—— 后者是**开发过程的口气**，
 * 说的是这一页的状态；前者说的是这个功能的状态，而那才是读的人关心的事。
 * （站主 2026-09-18 定的。）
 *
 * 但**只有标题不够**：只说「暂无此功能」什么都没答。下面 `planned` 那一句是具体的
 * —— 它同时是一份**给将来动手的人的备忘**：到时候要做的就是这个，不多不少。
 *
 * ⚠️ 用户中心那三块里的**第二因素强制校验**（`docs/identity-center/mfa.md`）
 * 与本页无关，别混起来：那一条是「登录时拦不拦」，这里是「后台有没有这一页」。
 */
export function UsersPlaceholderPage({
  title,
  summary,
}: {
  title: string;
  /** 一句话：这一项管什么。 */
  summary: string;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{summary}</p>
      </header>

      <div className="bg-card rounded-xl border border-dashed border-border/70 p-6">
        <div className="flex items-center gap-2 text-sm font-medium">
          <HammerIcon className="size-4 text-muted-foreground" aria-hidden />
          暂无此功能
        </div>
      </div>
    </div>
  );
}
