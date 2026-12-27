import { Lazy } from "@/components/perf/lazy";
import { CommentSkeleton } from "@/components/site/comment-skeleton";
import { CommentsSection } from "@/components/site/comments-section";
import { currentViewer } from "@/components/site/comment-viewer";
import { resolveClientChallenge } from "@/lib/security/challenge-runner";
import { getSecurityPolicy } from "@/lib/security/policy";
import {
  countComments,
  getCommentCopy,
  getCommentPolicy,
  listArticleComments,
  listWhisperThreads,
} from "@/lib/services/comments";

/**
 * 文章页的评论区。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个文件从「占位插槽」长成了真正的评论区，后来又只剩下「取数」一件事
 * ══════════════════════════════════════════════════════════════════════════
 * 它当初的职责是给评论区一个固定锚点：位置（版权声明之后、正文底部留白之前）与
 * `id="comments"` 在评论功能还不存在时就定下来了。所以现在这一整块界面**只改在
 * `comments-section.tsx` 一个文件里**，文章页那段排好的结构一行都不用动 ——
 * 那是当时把它留出来的全部理由。
 *
 * 加上单条瞬息页的评论区之后，这个文件缩成了「按文章取数、拼出 props」：界面（标题、
 * 悄悄话、表单、空状态、分段加载）与瞬息那边**是同一份**。两个页面的差别只有三处 ——
 * 读哪几条评论、用哪个验证入口、「加载更多」指向哪里 —— 全部落在下面这个函数体里。
 *
 * ── 它还有一个历史职责：让 `countComments` 有一个真实的读取方 ────────────
 * 这个项目吃过一次亏 —— `devMode.enabled` 那个只写不读的设置，因为没有任何地方读它，
 * 「说开着而实际已关」永远不会被发现。一条没有调用方的链路就是同一个东西。
 */
export async function ArticleComments({
  articleId,
  slug,
  limit,
}: {
  articleId: string;
  /** 文章地址里的那一段。「加载更多」的链接要用它拼绝对地址。 */
  slug: string;
  /**
   * 当前要加载多少条顶层评论。省略时用设置里的段大小。
   *
   * 它是一个**窗口大小**而不是页码：点一次「加载更多」，窗口在原来的基础上再长一段，
   * 前面已经显示的那些不会消失。
   */
  limit?: number;
}) {
  const viewer = await currentViewer();

  const [policy, copy, data, whispers, visibleCount, challenge, security] = await Promise.all([
    getCommentPolicy(),
    getCommentCopy(),
    listArticleComments(articleId, viewer, { limit }),
    listWhisperThreads(articleId, viewer),
    /*
      标题上那个数字。它是**这个读者真的能看到多少条**（含回复），所以随视角变 ——
      与标题下面列出来的东西必须对得上。见 `countComments` 的说明。
    */
    countComments(articleId, viewer),
    /*
      这一格要不要摆人机验证、摆哪一家。

      **与上面几句一起并发**，不是排在后面 `await` —— 它自己去读安全策略与那一家公钥
      （两次查库），串行会让评论区的首屏多等一轮往返，而它与上面那几件事毫无依赖。

      它在**服务端页面**上算，而不是让客户端去问「我该显示什么」：客户端能自己决定
      显示哪一家的话，攻击者屏蔽掉某家的脚本就能把验证逼到他最好破的那一家上去。
      完整论证见 `lib/security/challenge.ts`。
    */
    resolveClientChallenge("comment.create"),
    /*
      人机验证总开关。与上方挑战解析读的是同一份已缓存策略，不多一次查询；
      仅用于决定「本次不摆控件时该格显示什么」：关闭为空白，开启为安全状态条。
    */
    getSecurityPolicy(),
  ]);

  const context = {
    target: { kind: "article", id: articleId },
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
    「加载更多」的下一个窗口。

    递增量取 `data.roots.length` 而不是地址栏里那个数：地址栏可以被手改
    （`?comments=3` 也能用，服务层会兜底），而**已经显示出来的条数**才是「再往前一步」
    的真实起点。
  */
  const nextLimit = data.roots.length + policy.pageSize;

  /* 关掉评论时仍然显示标题与已有评论 —— 已经写下的东西不该跟着开关一起消失。 */
  const canPost = policy.enabled && (viewer.userId !== null || policy.allowAnonymous);

  return (
    /*
      ⚠️ 这里包一层 `Lazy`，进视口之前连组件都不挂载。

      ⚠️ **但它省的只是渲染与水合，不是那次查询。** 评论是在上面那个
      `listArticleComments` 里取好的，包不包这一层它都跑。要真把查询也推到
      「滚到了才发」，得让这一块自己去客户端取数（一个服务端 action），
      那是另一件事，不是加一层包裹能顺带做完的 —— 这里不假装做了。

      套这一层的实际收益仍然成立：正文底部那一大块评论的挂载与水合，
      在读者滚到之前都不发生。
    */
    /*
      锚点放在外层容器上，不在 CommentsSection 里面。

      Lazy 是「进入视口之前孩子根本不挂载」，所以评论区在读者滚到之前并不存在于 DOM。
      二级导航的评论入口用 getElementById("comments") 找落点 —— 锚点若长在 Lazy 里面，
      该调用在滚到之前拿到的是 null，点了没有任何反应。放在外面，锚点从首屏起就存在。

      三个调用方都是同一个形状（文章、随笔、瞬息），改一处要三处一起看。
    */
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
          moreHref={`/posts/${slug}?comments=${nextLimit}`}
        />
      </Lazy>
    </div>
  );
}
