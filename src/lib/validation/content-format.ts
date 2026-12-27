import { z } from "zod";

import { contentMatchesFormat } from "@/lib/lexical/project";

/**
 * 正文的存储格式。
 *
 * ⚠️ **它必须是调用方显式给的，不能有默认值。**
 *
 * 先前这个值是在服务层写死的 `"lexical"`，于是任何非编辑器的调用方（探针、
 * 迁移脚本、将来的插件）传一段 Markdown 进去，会被当成 Lexical state 存库；
 * 取数层见 `lexical` 就去做投影，而那段文字不是合法 JSON —— `lexicalToMarkdown`
 * 的 catch 返回空串。**正文静默变成空串，不报任何错。**
 *
 * 必填是为了让编译器把每一个调用点都逼出来。有默认值就有「忘了写」这条路，
 * 而那次 bug 的本质正是「忘了写」的另一种形态：一处假设替所有人做了决定。
 */
export const contentFormatSchema = z.enum(["markdown", "lexical"]);

/**
 * 给一个「带正文与格式」的对象加上**相符性校验**。
 *
 * 这是修那个 bug 的**关键一步**：只让调用方声明格式是不够的 —— 将来还会有下一个
 * 调用方声明错。有了这一层，声明错就是一次可见的失败，而不是一次静默的数据损坏。
 *
 * 判据在 `contentMatchesFormat()`：声明 `lexical` 就先确认它真的解析得出文档。
 * Markdown 那一支没有可校验的形状，一律放行。
 *
 * ⚠️ 它加在 `.superRefine()` 上而不是某个字段的 `.refine()` 上，因为要同时看
 * 两个字段 —— 挂在字段上的话拿不到另一个。
 */
export function withContentFormatCheck<
  T extends z.ZodObject<{ [key: string]: z.ZodTypeAny }>,
>(
  schema: T,
  /** 正文那个字段的名字。文章与随笔是 `content`，专题是 `introduce`。 */
  contentKey: string,
  /** 格式那个字段的名字。文章与随笔是 `contentFormat`，专题是 `introduceFormat`。 */
  formatKey: string,
): T {
  return schema.superRefine((value, ctx) => {
    const content = value[contentKey];
    const format = value[formatKey];

    // 两个字段都由各自的 schema 保证类型；这里只处理「内容可以没有」的情况。
    if (typeof content !== "string" || typeof format !== "string") return;

    if (contentMatchesFormat(content, format)) return;

    ctx.addIssue({
      code: "custom",
      path: [contentKey],
      message:
        `正文声明为 ${format}，但它的内容解析不出对应的格式。` +
        `声明 lexical 时，内容必须是一份能解析的 Lexical state。`,
    });
  }) as unknown as T;
}
