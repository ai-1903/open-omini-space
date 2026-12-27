/**
 * 推流统计「排除本站自身来源」的只读探针。
 *
 *   npx tsx scripts/probe-traffic-self-source.ts
 *
 * 两部分：纯函数（本站主机名候选）与真实聚合（最近 30 天，只读）。真实聚合的判据是
 * 口径一致性：来源榜单不出现本站主机名、直接访问不超过入站总量、时间序列的入站之和
 * 与总览一致。不写库、不联网。
 */
import { closeDb } from "../src/lib/db/client";
import { getCommittedSettingValue } from "../src/lib/services/settings";
import {
  getTopPages,
  getTopReferrers,
  getTrafficOverview,
  getTrafficTimeseries,
  selfReferrerHostCandidates,
} from "../src/lib/services/traffic";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

function daysAgo(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);

  return date.toISOString().slice(0, 10);
}

async function main(): Promise<void> {
  section("本站主机名候选（纯函数）");
  const apex = selfReferrerHostCandidates("https://space.icerya.com");
  ok("包含站点主机名", apex.includes("space.icerya.com"));
  ok("包含 www 变体", apex.includes("www.space.icerya.com"));
  ok("包含 localhost", apex.includes("localhost"));

  const www = selfReferrerHostCandidates("https://www.example.com");
  ok("www 配置同时覆盖裸域", www.includes("example.com"));

  const empty = selfReferrerHostCandidates("");
  ok("未配置时只保留本地开发主机名", empty.length === 2, empty.join(","));

  section("聚合口径（最近 30 天，只读）");
  const range = { from: daysAgo(29), to: daysAgo(0) };
  const overview = await getTrafficOverview(range);
  ok("入站量为非负整数", Number.isInteger(overview.inboundVisits) && overview.inboundVisits >= 0);
  ok("直接访问不超过入站总量", overview.directVisits <= overview.inboundVisits);

  const series = await getTrafficTimeseries(range, "day");
  const inboundSum = series.reduce((sum, point) => sum + point.inboundVisits, 0);
  const readSum = series.reduce((sum, point) => sum + point.reads, 0);
  ok("时间序列入站之和与总览一致", inboundSum === overview.inboundVisits, `${inboundSum} vs ${overview.inboundVisits}`);
  ok("时间序列阅读之和与总览一致", readSum === overview.reads, `${readSum} vs ${overview.reads}`);

  const referrers = await getTopReferrers(range, 100);
  const configuredSiteUrl = await getCommittedSettingValue<string>("site.url", "");
  const siteHosts = new Set(selfReferrerHostCandidates(configuredSiteUrl));
  ok(
    "来源榜单不含本站主机名",
    referrers.every((row) => !siteHosts.has(row.key)),
    referrers.filter((row) => siteHosts.has(row.key)).map((row) => row.key).join(", "),
  );

  const pages = await getTopPages(range, 100);
  ok(
    "热门页面不出现后台或接口路径",
    pages.every(
      (row) =>
        !row.key.startsWith("/dashboard") &&
        !row.key.startsWith("/api") &&
        !row.key.startsWith("/login"),
    ),
  );

  console.log(`\n${pass} 通过，${fail} 失败。`);
  await closeDb();
  process.exitCode = fail === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
