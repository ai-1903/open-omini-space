"use server";

import { fail, type ActionResult } from "@/lib/errors";
import { currentLikeActor } from "@/lib/like-actor";
import { like, unlike, type LikeTarget } from "@/lib/services/likes";

/**
 * 点赞的写入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  第二处匿名写入口
 * ══════════════════════════════════════════════════════════════════════════
 * 全项目此前只有 `lib/actions/views.ts` 一处（记录观看）。这一处的豁免理由与那条
 * 不同，所以分开说：
 *
 *   · **它不能写任意值**。计数的增减由服务层在事务里做，调用方只能指认「赞哪个」。
 *   · **它只命中已发布的内容**（`targetIsPublished()`），草稿点赞不上 —— 所以
 *     它不能被用来探测草稿是否存在（不存在的目标回同一个错误）。
 *   · **它保护的只是一个展示用的计数**，不是权限、不是内容、不是用户数据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它不做去重，也不做防刷
 * ══════════════════════════════════════════════════════════════════════════
 * 去重是**产品决定**：同一个人点两次就是两个赞（管理员 2026-09-18 定的），理由写在
 * `likes` 表上。所以这里没有「已经赞过了」的判断 —— 那正是被否掉的那件事。
 *
 * 防刷**目前没有**，与记录观看那条同一条口径：谁都能在控制台里反复调它，数字只反映
 * 「被点过多少次」。要加的位置在**这个文件与服务层之间**（按身份限流），而不是写进
 * 服务层 —— 服务层应当保持「把这几行写对」这一件事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  不 `revalidatePath`
 * ══════════════════════════════════════════════════════════════════════════
 * 数字由调用方就地更新（服务层把新计数回给前端）。让整页重新渲染一次只为换一个数字，
 * 是记录观看那条注释里已经写过的同一个判断 —— 那会把每次点赞变成一次 RSC 往返。
 */

export async function likeAction(
  target: LikeTarget,
): Promise<ActionResult<{ count: number }>> {
  const actor = await currentLikeActor();

  if (!actor) return fail("FORBIDDEN", "无法识别这次请求的来源。");

  return like(target, actor);
}

export async function unlikeAction(
  target: LikeTarget,
): Promise<ActionResult<{ count: number }>> {
  const actor = await currentLikeActor();

  if (!actor) return fail("FORBIDDEN", "无法识别这次请求的来源。");

  return unlike(target, actor);
}
