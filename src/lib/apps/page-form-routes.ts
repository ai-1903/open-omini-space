/**
 * 模板 YAML 可以引用的表单路由（纯数据）。
 *
 * 为什么单独一个模块：
 * 模板 YAML 的 `forms.<键>.route` 指向一张页面表单的实现，而模板管线（生成脚本、
 * 服务端注册表）在无 React 组件的环境里运行 —— 生成脚本是普通 Node 进程，注册表带
 * `server-only`。把名单放进表单注册表文件（该文件要渲染组件、依赖 React）会让管线
 * 反向依赖展示层，构建期与脚本里都加载不起来。
 *
 * 名单因此住在此处：零依赖、纯数据，客户端组件、Node 脚本与服务端模块都能加载。
 * 表单实现（`src/lib/apps/page-forms.tsx`）引用同一份名单，两处不会各写一份字面量。
 *
 * 新增一条表单 route 要改两个地方：此处追加 id，然后执行 `pnpm gen:templates`。
 * 生成脚本按该名单校验模板 YAML，名单里无对应项会让生成失败 —— 该规则是刻意的：
 * 模板引用了不存在的表单，界面会静默少一块内容，而生成期是唯一能当场发现的机会。
 *
 * 名单只增不改：已发布模板 YAML 里写着旧 id，改名会让旧模板一律不可用。
 * 真要退役一条，先从模板 YAML 里删掉引用，再删名单项。
 */
export const PAGE_FORM_ROUTE_IDS = [
  "linker.form.rules",
  "system.blocks",
] as const;

/** 一条已登记的表单 route id。 */
export type PageFormRouteId = (typeof PAGE_FORM_ROUTE_IDS)[number];

/** 该 route 是否已登记。模板校验与表单注册表共用此判据。 */
export function isPageFormRoute(route: string): route is PageFormRouteId {
  return (PAGE_FORM_ROUTE_IDS as readonly string[]).includes(route);
}
