import { z } from "zod";

/**
 * 「设置 → 文件 → 媒体扩展」那个 JSON 的形状校验。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它只管**形状**，不管「这一条是不是一个合法的扩展名」
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `lib/validation/media-policy.ts` 同一条分法，理由也一样：
 *
 *   这一层   拦「提交了一个完全不是这个形状的对象」（手写的请求、旧版本的载荷）
 *   收敛层   把值**变成可用的**（`parseExtensionSettings()`，`lib/settings/extensions.ts`）
 *
 * 把「合法的扩展名长什么样」的判断搬进来，会得到两处独立演化的规则，而它们只在
 * 某个边界值上才看得出差别 —— 那种差别很难被发现，因为两边各自看都是对的。
 *
 * ⚠️ **两侧不做枚举校验**：`backend` 与 `frontend` 缺一个不该让整份配置被拒 ——
 * 那样站主会丢掉所有改动。`parseExtensionSettings()` 会给缺的那一侧补上出厂值。
 *
 * 📌 数组里的每一项只校验**是字符串**。规范化（去点、转小写、去重、限长）在收敛层，
 * 那里才是「这一条到底算不算一个扩展名」的答案所在。
 */

const listSchema = z.object({
  allow: z.array(z.string()),
  deny: z.array(z.string()),
});

export const mediaExtensionsSchema = z.object({
  backend: listSchema,
  frontend: listSchema,
  // 两侧共用一个数，见 `lib/settings/extensions.ts` 里那一项的说明。
  attachmentMaxMb: z.number(),
});

export type MediaExtensionsInput = z.infer<typeof mediaExtensionsSchema>;
