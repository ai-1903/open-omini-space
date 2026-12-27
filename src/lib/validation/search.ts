import { z } from "zod";

import {
  SEARCH_DISPLAYS,
  SEARCH_PLACEHOLDER_MAX,
  type SearchDisplay,
} from "@/lib/settings/search";

/**
 * 搜索那几项的校验。
 *
 * 形状与默认值在 `@/lib/settings/search`（纯数据，注册表要加载它）；这里只加校验。
 *
 * ⚠️ 这几个 schema 的用途与 `heroSchema` 那一类**不同**：后者是「整个对象一次性
 * 校验」（结构化设置项走 `saveStructuredSettingAction`），而这几个是**一个键一个值**，
 * 由注册表的 `control` 决定用哪个 —— 通用设置表单在保存时按它们校验，注册表的
 * `check:settings` 也按它们检查默认值能不能往返。
 */

/*
  `z.enum` 要一个非空元组，而 `SEARCH_DISPLAYS` 是 `as const` 数组。断言成元组类型
  而不是在这里重抄一遍 id —— 重抄的话，加一种形态时那份字面量不会跟着变，症状是
  「后台选得出来、保存时报值非法」，而报错的地方离真正的原因隔着一个文件。
*/
const displayIds = SEARCH_DISPLAYS.map((display) => display.id) as [
  SearchDisplay,
  ...SearchDisplay[],
];

export const searchDisplaySchema = z.enum(displayIds);

export const searchPlaceholderSchema = z
  .string()
  .trim()
  .max(SEARCH_PLACEHOLDER_MAX);
