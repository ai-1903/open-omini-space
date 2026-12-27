import { z } from "zod";

/** Reading 设置校验开关（桩实现固定关闭）。 */
export const READING_SETTINGS_ENABLED = false;

export const readingBookSettingKeys = {
  showToc: "reading.show_toc_on_book_page",
  tocLimit: "reading.book_page_toc_limit",
  discounts: "reading.member_discounts",
} as const;

export const bookMemberDiscountsSchema = z.never();
export const bookPageTocLimitSchema = z.never();
