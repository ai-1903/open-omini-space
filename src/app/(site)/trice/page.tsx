import type { Metadata } from "next";
import { connection } from "next/server";

import { Reveal } from "@/components/reveal";
import { SkeletonVeil } from "@/components/perf/skeleton-shapes";
import { LoadMoreLink } from "@/components/site/load-more-link";
import { MomentCard } from "@/components/site/moment-card";
import { Card, CardContent } from "@/components/ui/card";
import { listPublishedMomentsPage } from "@/lib/services/moments";
import { getProfile, getSiteConfig, getTimeContext } from "@/lib/site-settings";

/**
 * 瞬息的时间流。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页**不在导航里**，而且这是有意的
 * ══════════════════════════════════════════════════════════════════════════
 * 站主定的做法：新页面**不自动挂到导航栏**，由他在「外观 → 导航」里自己添一条
 * （那是一个可配置的链接清单，键是 `appearance.nav`）。所以这里看不到任何往
 * `BASE_NAV` 或站点导航里塞东西的代码 —— 页面只要存在、地址稳定、能被链接到，
 * 就足够了。
 *
 * 这么做的好处，是它把两件事分开了：**页面存在**与**页面出现在导航上**。导航栏是
 * 一个很窄的版面，每一格都有代价（它同时挤着站点名、头像与其它链接），而页面可以
 * 有很多。以后加页面时先让它能用，等真的需要常驻导航了再添 —— 而不是每加一个页面就
 * 自动往那条栏上堆一格，直到它需要重新设计。
 *
 * 具体的做法与理由写在 README 的「页面与导航」一节。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  页头页脚不在这里
 * ══════════════════════════════════════════════════════════════════════════
 * 它们由 `(site)/layout.tsx` 提供 —— 这也是这个路由组存在的理由，见那个文件的注释。
 */
export async function generateMetadata(): Promise<Metadata> {
  const config = await getSiteConfig();

  return {
    title: config.triceTitle,
    description: `${config.title} 的瞬息。`,
  };
}

export default async function TricePage(props: PageProps<"/trice">) {
  /*
    这一页的内容来自数据库。

    没有这句的话，构建时会把当时库里的那些行**烤进一个静态页面**，此后无论发多少条
    新的都不会变 —— 而这个页面看起来一切正常。`/posts` 与文章页都有同一句，理由写在
    它们旁边。
  */
  await connection();

  /*
    站长名片与设置并行读。

    名片里是每一条卡片顶部的头像、名字与 `@handle` —— 与首页那张卡是**同一份数据**
    （`getProfile`），所以改了名字两处一起变。`getProfile` 是 `cache` 过的，一次请求里
    读一次。
  */
  const [config, time, profile] = await Promise.all([
    getSiteConfig(),
    getTimeContext(),
    getProfile(),
  ]);

  /*
    「继续加载」撑到多大了。

    窗口大小躺在地址栏里（`?limit=N`），任何人都能改，所以非法值一律当作「没给」退回
    设置里那个数 —— 一个被改坏的值只该让页面回到默认，不该给一个 400。
  */
  const query = await props.searchParams;
  const rawLimit = query.limit;
  const shown =
    typeof rawLimit === "string" && /^\d+$/.test(rawLimit)
      ? Math.min(Math.max(Number(rawLimit), config.tricePerPage), 500)
      : config.tricePerPage;

  const { items: moments, total } = await listPublishedMomentsPage(0, shown);

  /*
    一次请求取一个「现在」。

    每一行各调一次 `new Date()` 的话，两条恰好卡在三日阈值两侧的瞬息会显示成一种
    自相矛盾的样子（一条「2 天前」、一条日期，而它们只差几毫秒）。与 `/posts` 同一条。
  */
  const now = new Date();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 sm:px-6">
      <section className="pt-14 pb-10 sm:pt-20">
        <Reveal>
          {/* 眉标留空时不渲染那个元素，而不是渲染一个空的 <p> 占着它那份外边距。 */}
          {config.triceEyebrow ? (
            <p className="text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
              {config.triceEyebrow}
            </p>
          ) : null}

          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            {config.triceTitle}
          </h1>

          {config.triceDescription ? (
            <p className="mt-3 max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground">
              {config.triceDescription}
            </p>
          ) : null}
        </Reveal>
      </section>

      {moments.length === 0 ? (
        <Reveal>
          <Card className="border-dashed bg-transparent">
            <CardContent className="py-12 text-center">
              <p className="text-sm text-muted-foreground">
                {config.triceEmptyText}
              </p>
            </CardContent>
          </Card>
        </Reveal>
      ) : (
        /*
          用 `divide-y` 画分隔线，而不是给每条加 `border-b`。

          两者看起来一样，但后者会在最后一条下面也留一条线 —— 那一截悬在页面底部的
          短线读起来像一个没画完的表格。`divide-y` 只在**相邻**两项之间画。
        */
        /*
          遮罩盖在这一段上，至少 100 毫秒之后再淡出（见 `SkeletonVeil`）。
          行数取「实际有几条」而不是写死 —— 一条瞬息却压着一屏骨架块，淡出时那一下
          空白的落差比一闪而过更明显。
        */
        <SkeletonVeil rows={Math.min(Math.max(moments.length, 1), 6)} withAvatar>
          <ul className="animate-in fade-in divide-y divide-border/60 border-t border-border/60 duration-(--duration-slow)">
            {moments.map((moment) => (
              <li key={moment.id} className="py-7">
                <MomentCard moment={moment} profile={profile} time={time} now={now} />
              </li>
            ))}
          </ul>
        </SkeletonVeil>
      )}

      {/*
        下一段的窗口在**当前这一段**的基础上再长一段，而不是翻到「第 2 页」——
        读者要的是接着往下读，不是换一批。
      */}
      <LoadMoreLink
        href={`/trice?limit=${shown + config.tricePerPage}`}
        remaining={total - moments.length}
        label="条瞬息"
      />
    </main>
  );
}
