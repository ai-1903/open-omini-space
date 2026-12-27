import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";

/**
 * Linker 的两视图切换：链接与申请。
 *
 * 两个视图各占一个地址，用同一排分段按钮切换 —— 与后台其它「一个功能、两个视角」
 * 的页面同形（例如评论、文章的状态筛选）。选择只决定当前高亮，导航由链接完成。
 */
export function LinkerTabs({ active }: { active: "links" | "applications" }) {
  return (
    <SegmentedLinkTabs
      ariaLabel="Linker 视图"
      items={[
        {
          href: "/dashboard/linker/links",
          label: "链接",
          active: active === "links",
        },
        {
          href: "/dashboard/linker/applications",
          label: "申请",
          active: active === "applications",
        },
      ]}
    />
  );
}
