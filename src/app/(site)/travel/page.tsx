import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";

import { TravelIndex } from "@/components/site/travel-index";
import {
  buildTravelBoard,
  buildTravelTickets,
  readTravelDisplaySettings,
  resolveTravelHero,
  type TravelYearProgress,
} from "@/components/site/travel-ticket-model";
import { list } from "@/lib/data";
import { TRAVEL_RECORD } from "@/lib/data/collections";
import { getTravelDisplayConfig, getTravelHeroConfig } from "@/lib/services/travel";
import { getTimeContext } from "@/lib/site-settings";
import { resolveAppPublicPath } from "@/lib/services/public-paths";
import { serverTimeZone } from "@/lib/time";

export const metadata: Metadata = { title: "旅闻纪行" };

/** 按站点时区取「今年的第几天」与剩余天数。 */
function yearProgress(now: Date): TravelYearProgress {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: serverTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const value = (type: string) =>
    Number.parseInt(parts.find((part) => part.type === type)?.value ?? "0", 10);

  const year = value("year");
  const month = value("month");
  const day = value("day");
  const start = Date.UTC(year, 0, 1);
  const current = Date.UTC(year, month - 1, day);
  const daysPassed = Math.floor((current - start) / 86_400_000) + 1;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const total = leap ? 366 : 365;
  const daysLeft = total - daysPassed;

  return {
    year,
    daysPassed,
    daysLeft,
    percentage: Math.round((daysPassed / total) * 1000) / 10,
  };
}

/**
 * 旅闻纪行的公开列表。
 *
 * 列表即车票列表：一个旅迹一张票。展开详情发生在同一页内、不跳转路由，所以正文与
 * 「按设置绑定的文章与随笔」必须在首屏一起准备好 —— 页面直接读详情集合的列表
 * （服务层已按 `published` 过滤，并在取数层补齐绑定内容）。旅迹量级是个位到几十，
 * 有界的小 N+1 可以接受；扩量前先改服务层，不要在页面里并发拉取更多集合。
 *
 * 顶部文案来自 hero 设置；列表标题与右侧自定义区来自展示设置。
 */
export async function TravelIndexContent() {
  const [page, heroConfig, displayConfig, time, publicPath] = await Promise.all([
    list(TRAVEL_RECORD, { limit: 100 }),
    getTravelHeroConfig(),
    getTravelDisplayConfig(),
    getTimeContext(),
    resolveAppPublicPath("travel"),
  ]);

  const progress = yearProgress(new Date());
  /* 列表里的车票链接跟随公开根地址：自定义根由 [...path] 渲染，票面地址不能写死。 */
  const tickets = buildTravelTickets(page.items, time, publicPath);

  return (
    <TravelIndex
      hero={resolveTravelHero(heroConfig, progress)}
      board={buildTravelBoard(tickets, progress)}
      tickets={tickets}
      display={readTravelDisplaySettings(displayConfig)}
    />
  );
}

export default async function TravelIndexPage() {
  const publicPath = await resolveAppPublicPath("travel");

  /* 旧规范根仍被静态路由命中时 308 到当前根；自定义根由 [...path] 兜底渲染。 */
  if (publicPath !== "/travel") {
    permanentRedirect(publicPath);
  }

  return <TravelIndexContent />;
}
