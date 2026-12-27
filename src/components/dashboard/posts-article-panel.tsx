import { AutoExpireBackfillCard } from "@/components/dashboard/auto-expire-backfill";
import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import type { SiteSetting } from "@/lib/db/schema";
import { getCategoryTree } from "@/lib/services/categories";
import { descriptorsForSection } from "@/lib/settings/registry";
import { serverTimeZone } from "@/lib/time";

/**
 * 「文章和作品 → 文章」这一页。
 *
 * 六项设置本身走通用表单 —— 它们都是标量，注册表描述得完。这个面板存在的唯一理由是
 * 补两样通用表单给不出的东西：
 *
 *   1. **选项来自数据库的那一项。**「按分类自动设置有效期」的可选项是站点里真实存在的
 *      分类，注册表不可能知道；取好之后作为 `dynamicOptions` 喂进去。
 *   2. **回填按钮。**它不是一个设置项，是一次批量写库的操作，所以不能画成一个字段。
 *
 * 两者都交给 `SettingsSectionForm` 周围，而不是把它替换掉。
 *
 * 这一层是服务端组件：取分类树是异步的，而回填卡片自己是一个客户端组件。面板本身没有
 * 任何交互状态，不必跟着下水。
 */

/** 按 key 取一行设置的原始值。 */
function valueOf(settings: readonly SiteSetting[], key: string): unknown {
  return settings.find((setting) => setting.key === key)?.value;
}

export async function PostsArticlePanel({
  settings,
}: {
  settings: readonly SiteSetting[];
}) {
  const categories = await getCategoryTree();

  /*
    回填按钮的可用状态来自**已保存**的值，不是表单草稿。理由见回填卡片自己的注释：
    那个动作真的会去读数据库里的规则。保存之后页面会重新验证并重渲染，这里跟着更新。
  */
  const chosen = valueOf(settings, "posts.autoExpireCategories");
  const hasPolicy =
    valueOf(settings, "posts.autoExpireEnabled") === true ||
    (Array.isArray(chosen) && chosen.length > 0);

  return (
    <div className="space-y-8">
      <AutoExpireBackfillCard hasPolicy={hasPolicy} />
      <SettingsSectionForm
        descriptors={descriptorsForSection("posts", "article-page")}
        settings={settings}
        /*
          这一页没有时区字段，但仍然照传。

          做成可选并给个默认值会更省事，代价是「哪天这里加了一个时区字段」时它会悄悄
          拿到浏览器的时区 —— 一个不报错的错值。必填让那件事在编译期就被拦下。
        */
        serverZone={serverTimeZone()}
        dynamicOptions={{
          "posts.autoExpireCategories": categories.map((node) => ({
            value: node.id,
            label: node.name,
            depth: node.depth,
          })),
        }}
      />
    </div>
  );
}
