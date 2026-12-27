import { z } from "zod";

/**
 * 「设置 → 文件 → 媒体管理」那个 JSON 的形状校验。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它只管**形状**，不管「这个 MIME 认不认识」「上限越没越界」
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `lib/settings/schema.ts` 里那些校验同一条分法（见那边的 `stringListSchema`）：
 * 真正把这些值**收敛**成可用的东西是 `parsePolicySettings()`（`lib/settings/files.ts`）
 * —— 它认识每个通道、认识每一种格式、也知道上限的范围。
 *
 * 这一层要拦的是「提交了一个完全不是这个形状的对象」（手写的请求、旧版本的载荷）。
 * 把「合法选项」的判断也搬进来，会得到两处独立演化的规则，而它们只在某个边界值上
 * 才看得出差别 —— 那种差别很难被发现，因为两边各自看都是对的。
 *
 * ⚠️ **通道名不做枚举校验**：少一个通道不该让整份配置被拒（那样站长会丢掉所有改动）。
 * `parsePolicySettings()` 会给缺的通道补上出厂值。
 */

const channelSchema = z.object({
  imageMaxMb: z.number(),
  imageAllow: z.array(z.string()),
  imageBlock: z.array(z.string()),
  videoEnabled: z.boolean(),
  videoMaxMb: z.number(),
  videoAllow: z.array(z.string()),
  videoBlock: z.array(z.string()),
});

export const mediaPolicySchema = z.object({
  applyAlbumToAll: z.boolean(),
  allowSvgInAdmin: z.boolean(),
  channels: z.record(z.string(), channelSchema),
});

export type MediaPolicyInput = z.infer<typeof mediaPolicySchema>;
