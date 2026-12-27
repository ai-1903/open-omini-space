import { currentLikeActor } from "@/lib/like-actor";
import { hasLiked, type LikeTarget } from "@/lib/services/likes";

/**
 * 这个访客赞过这一条没有。前台那个心亮不亮就是它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要一个包装，而不是直接调 `hasLiked`
 * ══════════════════════════════════════════════════════════════════════════
 * `hasLiked(target, actor)` 要一个 `actor`，而那个东西由**请求上下文**来 —— 登录会话
 * 或那枚设备 Cookie。服务层刻意不碰请求上下文（它要能在探针与脚本里跑），所以
 * 「我是谁」这一跳得有人替它走，那就是这里。
 *
 * 与 `comment-viewer.ts` 的 `currentViewer()` 是同一个形状、同一条理由：读的那一侧
 * 要一个「渲染这一页时我是谁」，而判定本身留在服务层。
 *
 * ⚠️ **认不出访客时返回 `false`，不是抛，也不是 `null`。**
 *
 * 一个没有会话、也没有设备 Cookie 的请求（少见，但不是不可能）确实点不了赞 ——
 * 写侧会拒他。所以「没赞过」是**事实**，不是兜底。而这一条读的失败若做成异常，
 * 会把整篇文章页变成 500，代价远大于它想要保护的那点信息。
 *
 * 📌 它只回答「有没有」，不回答「他还能不能取消」—— 后者取决于那枚 Cookie 还在不在，
 * 而那件事在服务端没有判据（认不出来就是认不出来）。见 `hasLiked` 上那一段。
 */
export async function likedByViewer(target: LikeTarget): Promise<boolean> {
  const actor = await currentLikeActor();
  if (!actor) return false;

  return hasLiked(target, actor);
}
