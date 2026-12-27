import { Fragment } from "react";

import { ChangelogToc } from "@/components/dashboard/changelog-toc";
import {
  CHANGELOG_CATEGORY_LABELS,
  changelogAnchor,
  type ChangelogCategory,
  type ChangelogRelease,
} from "@/lib/changelog";
import { linkifyChangelog } from "@/lib/changelog-links";
import { formatCalendarDate } from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * 「通用 / 更新日志」的正文。
 *
 * 纯展示：拿到一版一版的日志就画出来，不发请求、不读设置。取数在
 * `changelog-panel.tsx` 里 —— 分成两个组件是为了让本文件可以单独渲染，
 * `probe-changelog-toc` 直接画此处，不必连网、也不必起服务端运行时。
 *
 * 左侧一栏：近六十版，从上往下翻着找某一版只能靠滚动，所以左边有一份版本目录
 * （`ChangelogToc`）。窄屏下折成正文上方一条横向的版本条 —— 该栏放不下时会挤掉
 * 正文的宽度，而版本号本身在窄屏上也无「一眼看到全部」的价值。两种排布的切换在
 * 目录组件里。
 *
 * 本页比设置页的其余部分宽一档（`max-w-5xl` 而不是 `max-w-3xl`，见
 * `settings/[group]/[section]/page.tsx`）：两栏要放得下，正文一栏还不能再被压窄。
 * 改栏宽时记得同步该处。
 *
 * 颜色：三类各一个色相，新增蓝、优化靛、修复红。用色相而不是深浅来区分，是因为
 * 深浅在深色主题下会被整体翻转，「更浅的一种」在两套主题里指的不是同一类。颜色只是
 * 辅助 —— 每一组前面都写着中文名，只靠颜色区分的话色觉障碍的读者拿不到任何信息。
 *
 * 日期一栏的解释在 `lib/time.ts` 的 `formatCalendarDate()`，此处不重复。
 */

/** 渲染顺序固定，不跟着对象的键顺序走 —— 键顺序取决于作者怎么写，不该影响界面。 */
const CATEGORY_ORDER: readonly ChangelogCategory[] = [
  "added",
  "improved",
  "fixed",
];

const CATEGORY_STYLE: Record<ChangelogCategory, string> = {
  added: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  improved: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-400",
  fixed: "bg-red-500/10 text-red-700 dark:text-red-400",
};

/**
 * 一行更新日志文字，把 `[文字](地址)` 画成可点击链接。
 *
 * 解析在 `lib/changelog-links.ts`，本组件只负责把切分好的段画出来。外链一律新标签页
 * 打开，并带 noopener noreferrer，与后台其余外链一致。
 */
function ChangelogText({ text }: { text: string }) {
  const segments = linkifyChangelog(text);

  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === "text" ? (
          <Fragment key={index}>{segment.text}</Fragment>
        ) : (
          <a
            key={index}
            href={segment.href}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-4 transition-colors hover:text-foreground"
          >
            {segment.label}
          </a>
        ),
      )}
    </>
  );
}

export function ChangelogView({
  releases,
}: {
  releases: readonly ChangelogRelease[];
}) {
  if (releases.length === 0) {
    return (
      <p className="text-sm leading-relaxed text-muted-foreground">
        尚无更新日志。
      </p>
    );
  }

  return (
    <div className="lg:grid lg:grid-cols-[8rem_minmax(0,1fr)] lg:items-start lg:gap-10">
      <ChangelogToc versions={releases.map((release) => release.version)} />

      <div className="mt-6 space-y-8 lg:mt-0">
        {releases.map((release) => (
          /*
            `id` 与 `scroll-mt-[7.5rem]` 是一对：前者给目录跳转，后者决定跳过去之后
            版本块停在离顶部多远。该数必须与 `changelog-toc.tsx` 的 `READ_LINE`
            （120px）一致 —— 对不上时点目录会停在上一版，而不报错。
          */
          <section
            key={release.version}
            id={changelogAnchor(release.version)}
            className="scroll-mt-[7.5rem] space-y-4"
          >
            <header>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-lg font-semibold tracking-tight">
                  {release.version}
                </h2>
                <time
                  dateTime={release.date}
                  className="text-[11px] tracking-[0.14em] text-muted-foreground uppercase"
                >
                  {formatCalendarDate(release.date)}
                </time>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                <ChangelogText text={release.summary} />
              </p>
            </header>

            <div className="space-y-5">
              {CATEGORY_ORDER.map((category) => {
                const items = release.changes[category];
                // 空的一类不渲染：一个「修复」标题下面空着，比不写更让人困惑。
                if (!items || items.length === 0) return null;

                return (
                  <div key={category}>
                    <span
                      className={cn(
                        "inline-block rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                        CATEGORY_STYLE[category],
                      )}
                    >
                      {CHANGELOG_CATEGORY_LABELS[category]}
                    </span>

                    <ul className="mt-2.5 space-y-1.5">
                      {items.map((item) => (
                        <li
                          key={item}
                          className="flex gap-2.5 text-sm leading-relaxed text-muted-foreground"
                        >
                          {/*
                            一个短横而不是圆点：多数句子不止一行，圆点挂在第一行左侧会
                            显得孤立，而短横在换行后读起来仍像一段被列举的文字。
                          */}
                          <span aria-hidden className="mt-2.5 h-px w-2.5 shrink-0 bg-border" />
                          <span className="min-w-0 flex-1">
                            <ChangelogText text={item} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <p className="border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
          更新日志自 0.2.0 起。
        </p>
      </div>
    </div>
  );
}
