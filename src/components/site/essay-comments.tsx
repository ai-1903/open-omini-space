import { Lazy } from "@/components/perf/lazy";
import { CommentSkeleton } from "@/components/site/comment-skeleton";
import { CommentsSection } from "@/components/site/comments-section";
import { currentViewer } from "@/components/site/comment-viewer";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";
import {
  countEssayComments,
  getCommentCopy,
  getCommentPolicy,
  listEssayComments,
  listEssayWhisperThreads,
} from "@/lib/services/comments";

/**
 * 随笔详情页的评论区。
 *
 * 与文章页是同一个界面，只有三处不同：
 *
 *   读哪几条   listEssayComments / listEssayWhisperThreads / countEssayComments
 *              —— 同一套可见性判据，换了目标列，见服务层的说明
 *   验证入口   resolveClientChallenge("comment.create")，与文章共用同一个入口。
 *              随笔没有自己的受保护入口（见 lib/security/features.ts），写侧走的也是
 *              同一条 screenAction，前台自然跟着走同一条
 *   加载更多   /essays/<slug>?comments=N
 *
 * 界面本体在 comments-section.tsx，三处共用一份 —— 各写一遍的话，第一次改版式就会
 * 走散，而走散的表现像「有一个页面没人管」。
 *
 * 包一层 Lazy：随笔是长文，评论区落在正文与页脚之后，读者滚到之前不必挂载与水合。
 * 省下的是渲染与水合，不是取数 —— 取数在上面已经做完了。与文章页写的是同一件事。
 */
export async function EssayComments({
  essayId,
  slug,
  limit,
}: {
  essayId: string;
  /** 随笔地址里的一段。「加载更多」的链接据此拼地址。 */
  slug: string;
  /** 窗口大小，不是页码。语义与 ArticleComments 的同名入参完全一样。 */
  limit?: number;
}) {
  const viewer = await currentViewer();

  const [policy, copy, data, whispers, visibleCount, challenge, security] = await Promise.all([
    getCommentPolicy(),
    getCommentCopy(),
    listEssayComments(essayId, viewer, { limit }),
    listEssayWhisperThreads(essayId, viewer),
    countEssayComments(essayId, viewer),
    resolveClientChallenge("comment.create"),
    /*
      人机验证总开关。与上方挑战解析读的是同一份已缓存策略，不多一次查询；
      仅用于决定「本次不摆控件时该格显示什么」：关闭为空白，开启为安全状态条。
    */
    getSecurityPolicy(),
  ]);

  const context = {
    target: { kind: "essay", id: essayId },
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

  /*
    递增量取 data.roots.length 而不是地址栏里的数：地址栏可以被手改（服务层会兜底），
    而已经显示出来的条数才是「再往前一步」的真实起点。
  */
  const nextLimit = data.roots.length + policy.pageSize;

  /* 关闭评论时仍然显示标题与已有评论 —— 已经写下的东西不该跟着开关一起消失。 */
  const canPost = policy.enabled && (viewer.userId !== null || policy.allowAnonymous);

  /*
    锚点放在外层容器上，不在 CommentsSection 里面 —— 理由与文章页相同：Lazy 让评论区
    在滚到之前不存在于 DOM，而二级导航的评论入口靠 getElementById("comments") 找落点。
  */
  return (
    <div id="comments">
      <Lazy fallback={<CommentSkeleton />}>
        <CommentsSection
          context={context}
          copy={copy}
          enabled={policy.enabled}
          canPost={canPost}
          whispers={whispers}
          page={data}
          visibleCount={visibleCount}
          moreHref={`/essays/${slug}?comments=${nextLimit}`}
        />
      </Lazy>
    </div>
  );
}
