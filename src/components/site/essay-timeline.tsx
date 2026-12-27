import Link from "next/link";

import { Reveal } from "@/components/reveal";
import { EssayMeta } from "@/components/site/essay-meta";
import type { EssaySummaryContract } from "@/lib/data/collections";
import { groupByYear } from "@/lib/essay-years";
import { formatPostDate, type TimeContext } from "@/lib/time";

/**
 * 随笔列表下半段：按年分组的安静索引。
 *
 * 年份是低对比的小标签加一条 hairline，不再是大号数字或篇数统计；组内每行
 * 「标题在前、元信息在后、日期靠右」，去掉左侧竖脊线与旗标，让阅读顺序与
 * 主列表保持一致。
 */
export function EssayTimeline({
  essays,
  time,
  now,
  showTopic,
  showWeather,
  showMood,
  showBookmark,
}: {
  essays: EssaySummaryContract[];
  time: TimeContext;
  now: Date;
  showTopic?: boolean;
  showWeather?: boolean;
  showMood?: boolean;
  showBookmark?: boolean;
}) {
  const groups = groupByYear(essays, time);

  return (
    <div className="space-y-10">
      {groups.map((group) => (
        <section key={group.year}>
          <Reveal>
            <h2 className="essay-year-head">
              {Number.isNaN(group.year) ? "更早" : group.year}
            </h2>
          </Reveal>

          <ul>
            {group.items.map((essay, index) => (
              <li key={essay.id} className="essay-row">
                <Reveal delay={Math.min(index, 5) * 6}>
                  <div className="essay-row-top">
                    <h3 className="essay-row-title">
                      <Link href={`/essays/${essay.slug}`}>{essay.title}</Link>
                    </h3>

                    {essay.publishedAt ? (
                      <time
                        dateTime={essay.publishedAt}
                        className="essay-row-date"
                      >
                        {formatPostDate(new Date(essay.publishedAt), time, now)}
                      </time>
                    ) : null}
                  </div>

                  <EssayMeta
                    className="mt-1.5"
                    variant="mail"
                    essay={essay}
                    time={time}
                    now={now}
                    showTopic={showTopic}
                    showWeather={showWeather}
                    showMood={showMood}
                    showBookmark={showBookmark}
                  />
                </Reveal>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
