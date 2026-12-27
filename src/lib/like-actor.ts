import "server-only";

import { readVisitorIdentity } from "@/lib/security/context";
import type { LikeActor } from "@/lib/services/likes";

/**
 * 这次请求是谁 —— 点赞要的那个 `LikeActor`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么单独一个文件，而不是留在 `actions/likes.ts` 里
 * ══════════════════════════════════════════════════════════════════════════
 * 它原先就是那个文件里的一个私有函数。搬出来是因为**读的那一侧也要用它**：文章详情页
 * 要在首屏就知道「这个访客赞过没有」，而那是服务端组件的活，不是 action 的活。
 *
 * `actions/likes.ts` 带着 `"use server"` —— 那个文件里每一个导出都会变成**客户端能直接
 * 调用的一个 RPC 端点**。所以不能把解析身份的这一步从那里导出去：那等于开一个
 * 「告诉我你会把哪个人认成谁」的接口。搬到一个普通模块里，两处各自 import。
 *
 * ⚠️ 认不出来的处理**不在这里**，两处不一样：
 *
 *   · 写侧（`likeAction`）要拒绝 —— 认不出就 `fail("FORBIDDEN")`，不能编一个身份出来，
 *     否则认不出的来源会全混进同一个格子，而那些赞谁也取消不掉。
 *   · 读侧（`likedByViewer`）要答「没赞过」—— 他确实赞不了，所以那是事实，而整页不该
 *     因为一个读不到的 cookie 变成 500。
 *
 * 判据分居两处，而「谁是这个人」只有这一个地方算 —— 那才是会分叉的那一半。
 */

/**
 * 登录用户优先：他换了设备仍然是同一个人。
 *
 * 没有会话就落到那枚设备 Cookie 上 —— 它是中间件种的，正常情况下一定在。
 * 两个都没有时返回 `null`，由调用方决定怎么办（见上面那段）。
 */
export async function currentLikeActor(): Promise<LikeActor | null> {
  const identity = await readVisitorIdentity("site");

  if (identity.userId) return { kind: "user", id: identity.userId };
  if (identity.deviceId) return { kind: "device", id: identity.deviceId };

  return null;
}
