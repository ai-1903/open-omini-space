/**
 * Rosetta 与页面服务之间的一层适配。
 *
 * 迁移要「按记录建一个已发布页面」，而页面记录的字段与校验归页面领域管。本模块做
 * 三件事：查 slug 是否已存在、把迁移声明的字段翻译成页面草稿、把页面服务的失败结果
 * 转成迁移可分类处理的异常。
 *
 * 查重单独一个函数的理由：「该地址已有页面」在迁移里是一种正常结果：站点可能已经
 * 手工建过同名页面，也可能上一次迁移建完页面、写台账前中断。两种情况处置相同 ——
 * 跳过该步继续，最后写 done，因此不该按页面创建失败处理。
 *
 * 跨分支依赖：@/lib/services/pages 由 pt/pages 分支扩展 PageDraft（subtitle、
 * templateId、formData，并移除旧字段 app）。本分支合入 pt/pages 之前，类型检查会在
 * 本模块报「对象字面量只能指定已知属性」。该失败是预期的跨分支失败，集成验证时消失。
 */

import "server-only";

import { createPage, getPageForAdmin } from "@/lib/services/pages";

export type RosettaPageInput = {
  /** 页面地址，pages.slug 的形状：不带前导斜杠，可含斜杠分多段。 */
  slug: string;
  title: string;
  subtitle: string | null;
  templateId: string;
};

/** created 表示本次写入；exists 表示该地址已有页面，本次未写入。 */
export type RosettaPageCreateResult = "created" | "exists";

/** 该地址是否已有页面（草稿也算占用）。 */
export async function rosettaPageExists(slug: string): Promise<boolean> {
  const page = await getPageForAdmin({ by: { slug } });
  return page !== null;
}

/**
 * 建一个已发布页面，正文为空、表单值为空。
 *
 * 唯一约束是「同一地址只有一页」的最终保证：并发启动的两个进程可能同时通过上面的
 * 查重，后写入的进程会拿到 DUPLICATE_SLUG。该结果说明另一个进程已经建好页面，
 * 对迁移来说与「已存在」等价，不按失败处理。
 */
export async function createMigratedPage(
  input: RosettaPageInput,
): Promise<RosettaPageCreateResult> {
  const result = await createPage({
    title: input.title,
    slug: input.slug,
    subtitle: input.subtitle,
    templateId: input.templateId,
    status: "published",
    formData: {},
  });

  if (result.ok) return "created";

  if (result.code === "DUPLICATE_SLUG") return "exists";

  throw new Error(
    `创建页面「${input.slug}」失败（${result.code}）：${result.message}`,
  );
}
