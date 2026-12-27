import {
  FileTextIcon,
  LockKeyholeIcon,
  PackageIcon,
  ScrollTextIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import {
  LEGAL_DOCUMENT_IDS,
  type LegalDocumentId,
} from "@/lib/legal/documents";

/**
 * 「法律与监管」自己的子菜单。
 *
 * 几份文稿都很长（开放源代码许可说明动辄上百条）。早先版本把文稿依次铺在同一页，
 * 想单看其中一份要从另外几份里翻过去 —— 站主 2026-09-18 要求分开。
 *
 * 分开之后需要回答「当前读的是哪一份、还能去哪一份」，子菜单提供答案。做成横向
 * 一条而不是侧边第二列：本片只有四项，而侧边栏已经在显示设置系统的分组与分节，
 * 再嵌一列会让人分不清列与列的层级。
 *
 * 用共享的分段选择器（链接形态）：每段是一条真实地址，不预取未打开的文稿，切换
 * 按需加载；读过的地址由路由缓存保留。与行为日志、推流优化的视图切换同形。
 */
const LABELS: Record<LegalDocumentId, string> = {
  license: "许可证",
  privacy: "隐私政策",
  nda: "内测许可协议",
  oss: "开放源代码许可说明",
};

const ICONS: Record<LegalDocumentId, ReactNode> = {
  license: <FileTextIcon />,
  privacy: <LockKeyholeIcon />,
  nda: <ScrollTextIcon />,
  oss: <PackageIcon />,
};

/** 这一片的根。子菜单与路由都要用它，别各写一份。 */
export const LEGAL_BASE = "/dashboard/settings/general/legal";

export function legalHref(document: LegalDocumentId): string {
  return `${LEGAL_BASE}/${document}`;
}

export function LegalNav({ current }: { current: LegalDocumentId }) {
  return (
    <SegmentedLinkTabs
      ariaLabel="法律与监管"
      fullWidth
      items={LEGAL_DOCUMENT_IDS.map((id) => ({
        href: legalHref(id),
        label: LABELS[id],
        icon: ICONS[id],
        active: id === current,
      }))}
    />
  );
}

/** 这个段落值对应哪一份。认不出返回 `null`（调用方据此 `notFound()`）。 */
export function legalDocumentFromSegment(
  segment: string,
): LegalDocumentId | null {
  return (LEGAL_DOCUMENT_IDS as readonly string[]).includes(segment)
    ? (segment as LegalDocumentId)
    : null;
}
