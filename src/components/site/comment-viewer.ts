import { hasWriteRole } from "@/lib/auth/guard";
import { getCurrentUser } from "@/lib/auth/session";
import { ANONYMOUS_VIEWER, type CommentViewer } from "@/lib/services/comments";

/**
 * 当前访问者的评论视角。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三个调用方，一个判据
 * ══════════════════════════════════════════════════════════════════════════
 * 文章页（`article-comments.tsx`）、单条瞬息页（`moment-comments.tsx`），以及
 * `actions/comments.ts` 里那个同名的写侧函数。
 *
 * 前两个是**同一个问题**（渲染列表时「我是谁」），所以它们共用这一份。写侧那个刻意各写
 * 一遍：一个在读的渲染周期里跑、一个在写的提交里跑，共用的话就要把「读会话」这件事塞进
 * 服务层，而服务层刻意不接触请求上下文。
 *
 * 判定依据本身仍然只有一份 —— 角色名单来自 `hasWriteRole()`。
 *
 * ── 它住在这里，而不是某一个页面组件里 ──────────────────────────────────
 * 从文章页抽出来的。原先它是 `article-comments.tsx` 的私有函数，加上瞬息之后，
 * 「用哪一份文件当那个可以 import 的地方」比「抄一份」要便宜 —— 抄的那一份会在某一天
 * 忘了 `isModerator` 的判定，而那颗评论的审核徽标就对站长不显示了。
 */
export async function currentViewer(): Promise<CommentViewer> {
  const user = await getCurrentUser("site");

  if (!user) return ANONYMOUS_VIEWER;

  return {
    userId: user.id,
    nickname: user.nickname,
    isModerator: hasWriteRole(user.role),
  };
}
