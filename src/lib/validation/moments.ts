import { z } from "zod";

/**
 * 瞬息的输入校验。
 *
 * 与 `validation/articles.ts` 同一条约定：**跨过边界的一切都要在这里过一遍**，
 * 表单提交的 JSON 按定义就是不可信的，而数据库的 CHECK 是最后一道防线，不是第一道。
 *
 * ── 这里**没有**链接卡片的字段，是刻意的 ────────────────────────────────
 * 卡片不是作者填的内容，而是**正文里一个单独成行的地址**推导出来的东西（见
 * `lib/link-card/`）。所以它不进这张 schema：正文存进去的就是作者写的字，
 * 地址长在那些字里面。
 *
 * 曾经有过一版把它做成字段（先是 `moments.link_card` 一列 JSONB，后来改成
 * `moment_links` 一张表），都撤掉了。撤掉的理由是**站主定的**：抓回来的卡片数据
 * 不必占服务器的存储，渲染交给浏览器那边按需取。这个决定同时消掉了一整类问题
 * ——「卡片缓存过期了要谁去刷」「删了瞬息那些卡片行谁来清」「同一个地址贴两次算不算
 * 两张卡」，它们都只在「卡片是数据」的前提下才存在。
 */

/**
 * 正文字数上限。
 *
 * ── 为什么是 2000 ────────────────────────────────────────────────────────
 * 「短文字」需要一个上限，否则它就不是短文字了。取 2000 而不是 Twitter 那个 280，
 * 是因为**中文一个字携带的信息比一个拉丁字母多**：280 个字符对英文是一小段，对中文
 * 已经接近一条微博的容量。新浪微博的普通用户上限正好也是 2000，与这里的定位一致。
 *
 * 它只写在校验层，不写进数据库 —— 与 `articles` 的长度上限同一种做法。改这个数字
 * 不需要一次迁移，也不该需要：它是一条**产品参数**，不是数据完整性约束。
 */
export const MAX_MOMENT_CONTENT_LENGTH = 2000;

export const momentStatusSchema = z.enum(["draft", "published"]);

export const momentInputSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, "正文不能为空。")
    .max(
      MAX_MOMENT_CONTENT_LENGTH,
      `正文不能超过 ${MAX_MOMENT_CONTENT_LENGTH} 个字符。`,
    )
    /*
      只有空白的正文能通过 min(1)，但会被数据库那条 CHECK 拒掉。在这里先拦一次，
      好给出一句能读的字段错误，而不是让它在写库时变成一个 500。
    */
    .refine((value) => value.trim().length > 0, {
      message: "正文不能只有空白。",
    }),

  status: momentStatusSchema,
});

export type MomentInput = z.infer<typeof momentInputSchema>;
