import { Reveal } from "@/components/reveal";
import { LiveTextGrid } from "@/components/site/live-text-grid";
import { listPublishedLiveTexts } from "@/lib/live-text/service";
import { newHueSeed } from "@/lib/site-tint";
import { getCommittedSettingValue } from "@/lib/services/settings";

/**
 * 一言的列表页。
 *
 * 与友链那两页一样，这是一个**组件**而不是 `page.tsx` —— 地址由站主配置
 * （槽位 `liveText.path.index`，默认 `/says`），路由那一层是共享的动态路由。
 * 所以本文件不 import 任何路由相关的东西，`src/app/` 下一个字都不碰。
 *
 * ── 首屏这一页由服务端渲染 ──────────────────────────────────────────────
 * 之后的每一页由客户端调 Action 追加（见 `lib/actions/live-text-view.ts` 里
 * 「为什么这一条可以在客户端追加」那段）。首屏走服务端是为了**没有 JS 时也能读到
 * 第一屏** —— 这是所有列表页的共同底线。
 *
 * 📌 不判可见性。`listPublishedLiveTexts()` 只返回**已发布**的，草稿根本不进结果
 * —— 契约第二节写明这是取数层的判据，在这里再判一次只会多一层会漂移的真相。
 */
export async function LiveTextPage() {
  const [openDetail, page] = await Promise.all([
    /*
      `apps.liveText.openDetail`：关掉时卡片**不可点**。

      ⚠️ 是「不出现」而不是「藏起来」—— 卡片不会变成按钮再被禁用，它就只是一个
      显示块，连 hover 反馈都没有。一个看着能点、点下去什么都不发生的东西，比一个
      明显不可点的更让人困惑。
    */
    getCommittedSettingValue<boolean>("apps.liveText.openDetail", true),
    listPublishedLiveTexts({ limit: 12 }),
  ]);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-16">
      <header className="mb-10 sm:mb-14">
        <Reveal>
          <h1 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            一言
          </h1>
          <p className="mt-3 text-sm text-muted-foreground sm:text-base">
            随手记下的一些句子。
          </p>
        </Reveal>
      </header>

      {page.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 px-6 py-16 text-center">
          <p className="text-sm text-muted-foreground">这里还没有内容。</p>
        </div>
      ) : (
        /*
          瀑布流不使用 `Reveal` 入场。
          深浅色切换走视图过渡；滚动驱动的入场动画在过渡快照与树重算时会被重新播放，
          观感是全部卡片再次上浮。列表无需块级入场动画，移除之后主题切换只做一次
          干净的交叉淡化。
        */
        <LiveTextGrid
          initialItems={page.items}
          initialCursor={page.nextCursor}
          openDetail={openDetail}
          /*
            每次请求带一个种子，刷新一次整页光影换一套。传下去而非在客户端现取
            随机：服务端与客户端得到同一串，水合不打架。
          */
          hueSeed={newHueSeed()}
        />
      )}
    </main>
  );
}
