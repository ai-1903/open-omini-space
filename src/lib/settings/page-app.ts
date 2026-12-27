/**
 * 旧「应用」模板的三档取值（兼容层）。
 *
 * 模板已改由注册表管理：系统三档对应 `system.default` / `system.full-width` /
 * `system.blank`，App 模板按 `<appId>.*` 登记。页面表用 `template_id` 真列表达，
 * 渲染由页面渲染器按模板 id 解析。
 *
 * 本文件只保留旧枚举取值：数据库枚举 `page_app` 与 `meta.app` 兼容值仍引用该组
 * 标识（迁移 0081 按 `meta.app` 回填 `template_id`）。新代码不应再按该组取值分派
 * 渲染器。
 */

export const PAGE_APP_IDS = ["default", "full-width", "blank"] as const;

export type PageAppValue = (typeof PAGE_APP_IDS)[number];
