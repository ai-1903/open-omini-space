import { z } from "zod";

import {
  coverPlaceholderModeIds,
  MAX_COVER_PRESETS,
} from "@/lib/settings/covers";
import { imageSrcSchema } from "./links";

/**
 * 无封面那两个设置项的形状。
 *
 * 形状、默认值与收敛函数都在 `@/lib/settings/covers` —— 那边是纯数据，`registry.ts`
 * 与两个编辑器都要加载它。这里只负责加校验：zod 只应该出现在这条链上。
 *
 * ── 这里没有「启用了预设图就不能为空」那条规则 ──────────────────────────
 * 它一度写在同一个 schema 里，因为那时模式与清单是**一个**值，一次 `superRefine` 就能
 * 同时看到两半。拆成两个设置项之后看不到了 —— 每项各自校验，互相不可见。那条规则现在
 * 声明在注册表上（`requiredWhen`），由写入口在收到整份表单时一并判断：同样的地方、
 * 同样的时机，只是搬到了能看见两个字段的那一层。
 */

/** 三档之一。 */
export const coverPlaceholderModeSchema = z.enum(coverPlaceholderModeIds);

/** 预设封面清单。每一项都是一个图片地址。 */
export const coverPresetsSchema = z
  .array(imageSrcSchema)
  .max(MAX_COVER_PRESETS);
