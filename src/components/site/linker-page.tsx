import { ArrowRightIcon, LinkIcon } from "lucide-react";
import Link from "next/link";

import { Reveal } from "@/components/reveal";
import { LinkerCard, type LinkerCardData } from "@/components/site/linker-card";
import { Card, CardContent } from "@/components/ui/card";
import {
  linkerPageHref,
  listVisibleCategories,
  listVisibleLinks,
} from "@/lib/linker/service";

/**
 * 友链展示页。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  组件而非页面文件，`src/app/` 下一个字都不碰
 * ══════════════════════════════════════════════════════════════════════════
 * 0.40 起本页由页面记录承载：地址、标题与副标题在页面里，渲染器负责外壳与页面级
 * 元素。本组件只回答「本页有哪些内容」，因此不渲染 `<main>`，也不渲染页面级
 * `<h1>`，两样由渲染器统一提供。
 *
 * 代价与上一版相同：地址在运行时才确定，因此不能静态预渲染。预渲染由共享路由层
 * 处理，此处看不到 `generateStaticParams` 属正常。
 *
 * 申请入口
 * 申请页是另一条页面记录（模板 `linker.apply`），地址由站主确定，与展示页无
 * 上下级关系。此处按模板查询地址，不用「展示页地址 + /apply」拼接。查不到已发布
 * 申请页时不渲染入口：指向 404 的链接会让访客点开才发现页面尚未建立。
 *
 * 形态：分节堆叠
 * 每个分类一节，从上到下依次排。参考实现即此形态，站主的分类数量也在此形态的
 * 舒适范围内。
 *
 * 分类的标题、说明与顺序全部来自 `listVisibleCategories()`，本文件无任何写死的
 * 分类名。参考实现将分类写死为三个枚举，此处无法照搬，因为分类是一张站主随时
 * 可改真表。
 *
 * 也不写任何可见性判断。`listVisibleLinks()` 的 `where` 已限制 `is_visible` 与
 * `review_status`，未过审链接不进入结果，见该函数注释。此处再判一次只会多一层
 * 会漂移的真相。
 */
export async function LinkerPage() {
  const [categories, links, applyPath] = await Promise.all([
    listVisibleCategories(),
    listVisibleLinks(),
    linkerPageHref("linker.apply"),
  ]);

  /*
    按分类分组。一次遍历建好，而不是每个分类各 filter 一遍 —— 后者在分类多、
    链接多的时候是 O(n×m)，而这件事本来一趟就做得完。

    ⚠️ `null` 那一档单独收着。契约允许 `categoryId` 是 `null`（未分类），
    那些链接不能就这么丢掉。
  */
  const grouped = new Map<string, LinkerCardData[]>();
  const uncategorized: LinkerCardData[] = [];

  for (const link of links) {
    if (link.categoryId === null) {
      uncategorized.push(link);
      continue;
    }

    const bucket = grouped.get(link.categoryId);
    if (bucket) bucket.push(link);
    else grouped.set(link.categoryId, [link]);
  }

  /*
    ⚠️ 分类一节都没有时走**一条平铺的网格**，而不是什么都不渲染。

    站主可以一条分类都不建，那时所有链接的 `categoryId` 都是 `null` —— 页面必须
    仍然能看。这也是「不分节」这个形态唯一需要额外照顾的情形。
  */
  const flat = categories.length === 0;

  return (
    <>
      {/*
        统计看板。

        只放可精确计算的数字。「可访问 N 个」暂不放：连接检测尚未上线，
        `reachability` 当前恒为 `unknown`（见雪梨给的接口说明），此时显示
        「可访问 0」等于陈述一个未经验证的状态，看起来像全站不可达。等探测上线
        后，再作为第三块加入。
      */}
      {links.length > 0 ? (
        <Reveal delay={4}>
          <div className="mb-10 grid grid-cols-2 gap-3 sm:mb-14 sm:max-w-md">
            <StatCard label="收录站点" value={links.length} />
            {!flat ? <StatCard label="分类" value={categories.length} /> : null}
          </div>
        </Reveal>
      ) : null}

      {links.length === 0 ? (
        <EmptyState applyPath={applyPath} />
      ) : flat ? (
        <LinkerGrid links={links} />
      ) : (
        <div className="flex flex-col gap-12 sm:gap-16">
          {categories.map((category) => {
            const items = grouped.get(category.id) ?? [];
            if (items.length === 0) return null;

            return (
              <section key={category.id}>
                <Reveal>
                  <h2 className="font-heading text-xl font-semibold tracking-tight">
                    {category.name}
                  </h2>
                  {category.description ? (
                    <p className="mt-1.5 text-sm text-muted-foreground">
                      {category.description}
                    </p>
                  ) : null}
                </Reveal>

                <LinkerGrid links={items} className="mt-5" />
              </section>
            );
          })}

          {/*
            未分类的那些。

            ⚠️ **不给它一个标题。** 叫「未分类」等于替站主造了第 N+1 个分类，而
            他那张表里并没有这一条。放在最后、不加标题，读起来是「上面是分好类的，
            剩下这些是还没有归类的」—— 那正是数据里的实情。

            📌 这一段的位置与标题形式是可以商量的；要改先来信，别在这一处各写各的。
          */}
          {uncategorized.length > 0 ? (
            <section>
              <LinkerGrid links={uncategorized} />
            </section>
          ) : null}
        </div>
      )}

      {/* 申请入口。地址按模板 `linker.apply` 查已发布页面，查不到就不渲染。 */}
      {links.length > 0 && applyPath !== null ? (
        <Reveal>
          <div className="mt-14 border-t border-border/60 pt-6 text-sm text-muted-foreground sm:mt-20">
            <Link
              href={applyPath}
              className="inline-flex items-center gap-1.5 rounded-md text-foreground underline-offset-4 transition-colors duration-150 ease-standard hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
            >
              想交换链接
              <ArrowRightIcon aria-hidden className="size-4" />
            </Link>
          </div>
        </Reveal>
      ) : null}
    </>
  );
}

/**
 * 统计看板的一块。
 *
 * 走站内成套的 `Card`，不自己拼 div 加散装 CSS —— 这样它跟着站主的圆角、配色与
 * 「关闭半透明模糊」档位一起变，而不是一块自成一体的东西。
 */
function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <Card size="sm" className="bg-card/60 backdrop-blur-xs">
      <CardContent>
        <div className="font-heading text-2xl font-semibold tabular-nums">
          {value}
        </div>
        <div className="mt-1 text-xs text-muted-foreground">{label}</div>
      </CardContent>
    </Card>
  );
}

/**
 * 一组卡片。
 *
 * 用列表承载，不用一串 `div`：「一组条目」对读屏软件有意义，读屏会报出
 * 「列表，共 N 项」，用户因此知道进入了多大的集合。
 *
 * 网格用 `auto-fill`，不用参考实现在 1200px 以上固定三列的做法。固定三列在超宽
 * 屏上会把每张卡拉到 800px 宽，而卡片里只有一行名称与两行描述，看起来是空的。
 */
function LinkerGrid({
  links,
  className,
}: {
  links: LinkerCardData[];
  className?: string;
}) {
  return (
    <ul
      className={[
        "grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4",
        className ?? "",
      ]
        .join(" ")
        .trim()}
    >
      {links.map((link, index) => (
        <li key={link.url}>
          {/*
            逐张错开入场。

            错开量是**滚动范围百分比**而不是毫秒 —— `Reveal` 走的是 CSS 的
            `animation-timeline: view()`，在滚动时间线上毫秒没有意义。上限压到 12，
            免得列表长时最后那几张要等到滚很久才出来。

            ⚠️ 位移与不透明度由 `Reveal` 自己那套在 `prefers-reduced-motion` 下收住，
            这里不需要另写一份。
          */}
          <Reveal delay={Math.min(index * 2, 12)} className="h-full">
            <LinkerCard link={link} />
          </Reveal>
        </li>
      ))}
    </ul>
  );
}

/**
 * 无链接时。
 *
 * `applyPath` 为 `null` 表示站主尚未建立申请页，此时只说明「暂无收录站点」。
 */
function EmptyState({ applyPath }: { applyPath: string | null }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/60 px-6 py-16 text-center">
      <LinkIcon
        aria-hidden
        className="mx-auto size-6 text-muted-foreground/60"
      />
      <p className="mt-4 text-sm text-muted-foreground">
        这里还没有收录站点。
      </p>
      {applyPath === null ? null : (
        <Link
          href={applyPath}
          className="mt-4 inline-flex items-center gap-1.5 rounded-md text-sm text-foreground underline-offset-4 transition-colors duration-150 ease-standard hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
        >
          提交一个站点
          <ArrowRightIcon aria-hidden className="size-4" />
        </Link>
      )}
    </div>
  );
}
