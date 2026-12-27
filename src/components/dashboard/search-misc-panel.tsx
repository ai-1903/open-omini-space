import { Module } from "@/components/dashboard/module";
import { SearchIndexPanel } from "@/components/dashboard/search-index-panel";
import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import type { SiteSetting } from "@/lib/db/schema";
import { getIndexStatus } from "@/lib/search/index";
import { descriptorsForSection } from "@/lib/settings/registry";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTimeSafe, serverTimeZone } from "@/lib/time";

/**
 * 「搜索 → 其他搜索设置」这一页。
 *
 * 三项设置（排序方式、匹配范围、每页条数）本身走通用表单 —— 它们都是标量，注册表
 * 描述得完。这个面板存在的唯一理由是补一样通用表单给不出的东西：**索引面板**。
 *
 * 那不是一个设置项。它是动作与状态（看看索引在不在、重建一次），既没有可以保存的
 * 值，也不属于任何一个键 —— 画成字段的话，表单里会多出一个没有输入框、只有一个按钮
 * 的「字段」，而它的保存栏与它毫无关系。
 *
 * 与 `posts-article-panel.tsx` 同一个形状：通用表单照旧，额外的东西套在它旁边。
 *
 * ── 为什么索引面板排在设置**之下** ──────────────────────────────────────
 * 这一页日常要改的是上面那三项；索引面板是排查用的 —— 搜不到东西时才来看它。先给
 * 常用的，再给救急的。
 *
 * ⚠️ 打开这一页会触发一次索引构建（`getIndexStatus` 在索引尚未构建或已过期时顺手
 * 建一次）。那是有意的：站主来这里多半正是想看看索引在不在，此时返回一个「未知」
 * 会让这一页看起来坏了。
 */
export async function SearchMiscPanel({
  settings,
}: {
  settings: readonly SiteSetting[];
}) {
  const [index, time] = await Promise.all([getIndexStatus(), getTimeContext()]);

  return (
    <div className="space-y-8">
      <SettingsSectionForm
        descriptors={descriptorsForSection("search", "search-misc")}
        settings={settings}
        /*
          这一页没有时区字段，但仍然照传 —— 与文章那一页同一条理由：做成可选，哪天
          这里加了一个时区字段时它会悄悄拿到浏览器的时区，一个不报错的错值。
        */
        serverZone={serverTimeZone()}
      />

      <Module title="索引">
        <SearchIndexPanel
          documents={index.documents}
          builtAtLabel={
            index.builtAt === null
              ? null
              : formatDateTimeSafe(new Date(index.builtAt), time)
          }
          kinds={index.kinds}
        />
      </Module>
    </div>
  );
}
