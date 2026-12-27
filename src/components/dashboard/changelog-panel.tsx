import { ChangelogView } from "@/components/dashboard/changelog-view";
import { changelogForDisplay } from "@/lib/changelog";

/**
 * 「通用 / 更新日志」的取数。
 *
 * 数据来自 `changelogForDisplay()`：进程启动时从激活服务器取到过就用远端内容，否则
 * 用 `lib/changelog.ts` 里的内置常量。取舍只有「远端是否带内容」，不做版本比较 ——
 * 过滤已经在服务端完成，本组件收到的每一条都是该给的。
 *
 * 远端取自激活服务器的 `POST /api/v1/site/changelog`（契约见 2026-09-25 的更新日志
 * 规格），一个进程只取一次，存活期间不再问第二次。
 *
 * 因此内置常量不是废数据，而是回退面：离线、未登记、请求失败的进程在全部存活期都
 * 显示内置内容。内置常量必须跟着发布更新，否则回落之后显示的是过期的版本。
 *
 * 画的部分在 `changelog-view.tsx`。分开放是因为接上远端之后本文件会带上网络调用，
 * 而探针只需要画的一半 —— `probe-changelog-toc` 直接渲染 `ChangelogView`，不必
 * 连网、也不必起服务端运行时。
 */
export function ChangelogPanel() {
  return <ChangelogView releases={changelogForDisplay()} />;
}
