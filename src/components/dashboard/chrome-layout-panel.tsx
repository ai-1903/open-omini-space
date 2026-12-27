import { FooterEditor } from "@/components/dashboard/footer-editor";
import { Module } from "@/components/dashboard/module";
import { NavEditor } from "@/components/dashboard/nav-editor";
import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import { AppearancePageForm } from "@/components/settings/appearance-page-form";
import type { SiteSetting } from "@/lib/db/schema";
import { SETTINGS } from "@/lib/settings/registry";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";
import { instantToZonedParts } from "@/lib/time";
import { parseSocial } from "@/lib/validation/social";

/**
 * 二级导航栏总闸，交给通用的字段渲染器。
 *
 * 字段取自注册表，不在本文件另写一份控件：开关的标签、说明与默认值都归注册表管，
 * 手写一遍就等于给同一个设置留了第二个描述处。`filter` 在模块顶层算一次，免得每次渲染
 * 都生成一个新数组 —— 该数组是客户端组件的 prop，身份一变就得多走一趟渲染。
 */
const SUB_NAV_FIELD = SETTINGS.filter(
  (descriptor) => descriptor.key === "appearance.subNav",
);

/** 菜单栏、二级导航与页脚共用本页的保存入口。 */
export async function ChromeLayoutPanel({
  settings,
}: {
  settings: readonly SiteSetting[];
}) {
  const [config, time] = await Promise.all([
    getSiteConfig(),
    getTimeContext(),
  ]);

  const raw = (key: string) =>
    settings.find((setting) => setting.key === key)?.value;

  /*
   * 解析一次，喂给菜单栏编辑器 —— 它要用这份清单列出顶栏那个下拉的选项。
   * 页脚不用它：页脚消费的是前台读取器的结果，那边有自己的一套降级。
   */
  const social = parseSocial(raw("appearance.social"));

  /*
   * 年份在服务端算好再传下去。
   *
   * 让客户端组件自己取 `new Date().getFullYear()` 会在跨年的那一秒产生服务端与
   * 客户端不一致的渲染结果 —— 那个瞬间的 hydration 错误极难复现，而代价只是这里
   * 多传一个数字。
   *
   * 按**站点**时区取而不是运行环境的时区：跨年那一刻，两者可能不是同一个年份，
   * 而页脚上写的是站点的年份。
   */
  const year = instantToZonedParts(new Date(), time.zone).year;

  return (
    <AppearancePageForm page="layout">
      <Module title="菜单栏布局">
        <NavEditor value={raw("appearance.nav")} social={social} />

        <SettingsSectionForm
          descriptors={SUB_NAV_FIELD}
          settings={settings}
          serverZone={time.zone}
        />
      </Module>

      <Module title="页脚布局">
        <FooterEditor
          value={raw("appearance.footer")}
          siteName={config.title}
          year={year}
        />
      </Module>
    </AppearancePageForm>
  );
}
