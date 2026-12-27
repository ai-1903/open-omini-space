import { CommentsSection } from "@/components/site/comments-section";
import { currentViewer } from "@/components/site/comment-viewer";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";
import {
  countMomentComments,
  getCommentCopy,
  getCommentPolicy,
  listMomentComments,
  listMomentWhisperThreads,
} from "@/lib/services/comments";

/**
 * 单条瞬息页的评论区。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  与文章页那一份是**同一个界面**，只有三处不同
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   读哪几条     `listMomentComments` / `listMomentWhisperThreads` /
 *                `countMomentComments`（同一套判据、换了目标列，见服务层那段说明）
 *   验证入口     `resolveClientChallenge("moment.comment")` —— 与评论那个是**两个**
 *                入口。站主可以在后台分别开关、分别配阈值，所以「文章下面要验证、
 *                瞬息下面不要」这种组合是配得出来的
 *   加载更多     `/trice/<id>?comments=N`（文章那条是 `/posts/<slug>?comments=N`）
 *
 * 界面本体在 `comments-section.tsx`，与文章页共用一份 —— 两处各写一遍的话，第一次改
 * 版式就会走散，而那种走散看起来像「有一个页面没人管」。
 */
export async function MomentComments({
  momentId,
  limit,
}: {
  momentId: string;
  /** 窗口大小，不是页码。语义与 `ArticleComments` 的那个完全一样。 */
  limit?: number;
}) {
  const viewer = await currentViewer();

  const [policy, copy, data, whispers, visibleCount, challenge, security] = await Promise.all([
    getCommentPolicy(),
    getCommentCopy(),
    listMomentComments(momentId, viewer, { limit }),
    listMomentWhisperThreads(momentId, viewer),
    countMomentComments(momentId, viewer),
    resolveClientChallenge("moment.comment"),
    /*
      人机验证总开关。与上方挑战解析读的是同一份已缓存策略，不多一次查询；
      仅用于决定「本次不摆控件时该格显示什么」：关闭为空白，开启为安全状态条。
    */
    getSecurityPolicy(),
  ]);

  const context = {
    target: { kind: "moment", id: momentId },
    viewerNickname: viewer.userId === null ? null : viewer.nickname,
    viewerUserId: viewer.userId,
    allowAnonymous: policy.allowAnonymous,
    whisperEnabled: policy.whisperEnabled,
    imageMaxLabel: policy.imageMaxLabel,
    viewerIsModerator: viewer.isModerator,
    challenge,
    captchaEnabled: security.captchaEnabled,
    copy: {
      commentPlaceholder: copy.commentPlaceholder,
      replyPlaceholder: copy.replyPlaceholder,
      anonymousNotice: copy.anonymousNotice,
      pendingNotice: copy.pendingNotice,
    },
  } as const;

  const nextLimit = data.roots.length + policy.pageSize;

  /* 关掉评论时仍然显示已有评论 —— 已经写下的东西不该跟着开关一起消失。 */
  const canPost = policy.enabled && (viewer.userId !== null || policy.allowAnonymous);

  /* 锚点放在外层容器上，不在 CommentsSection 里面 —— 三个调用方同一个形状。 */
  return (
    <div id="comments">
      <CommentsSection
        context={context}
        copy={copy}
        enabled={policy.enabled}
        canPost={canPost}
        whispers={whispers}
        page={data}
        visibleCount={visibleCount}
        moreHref={`/trice/${momentId}?comments=${nextLimit}`}
      />
    </div>
  );
}
