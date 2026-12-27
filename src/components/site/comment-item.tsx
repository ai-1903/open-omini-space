import { BadgeCheckIcon, LockIcon, ShieldCheckIcon } from "lucide-react";

import { CommentAvatar } from "@/components/site/comment-avatar";
import { CommentBody } from "@/components/site/comment-body";
import { CommentImages } from "@/components/site/comment-images";
import { CommentReplies } from "@/components/site/comment-replies";
import { CommentReply } from "@/components/site/comment-reply";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import type { CommentFormContext } from "@/components/site/comment-form";
import { Badge } from "@/components/ui/badge";
import type { CommentNode } from "@/lib/services/comments";
import { MAX_COMMENT_VISUAL_DEPTH } from "@/lib/settings/comments";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/validation/comments";

/**
 * 一条评论，连同它下面的整棵对话。
 *
 * 递归的：它渲染自己，然后在缩进层里再渲染一遍子节点。深度由数据决定，组件不设上限 ——
 * 层数上限是**设置**（`comments.limitDepth`），默认不限制，见 `settings/comments.ts`。
 *
 * ── 缩进用的是「渲染到第几层」，不是数据库里的 `depth` ────────────────────
 * 两者通常相等，但有一个例外：父评论对当前读者不可见时（比如它在「先审后发」下仍是
 * 审核中），服务层会把那条回复**提到顶层**而不是丢掉（见 `buildCommentTrees`）。那条
 * 回复的 `depth` 仍然是 3，但它在页面上位于最外层 —— 按 `depth` 缩进的话，它会凭空
 * 右边缩进三层，读者会以为它下面少了什么。
 *
 * 所以缩进读的是 `visualDepth`（递归时每层加一），而 `depth` 只用于「已缩进到上限之后
 * 不再往右推」这个视觉判断。
 */
export function CommentItem({
  node,
  context,
  visualDepth = 0,
}: {
  node: CommentNode;
  context: CommentFormContext;
  visualDepth?: number;
}) {
  /*
    ⚠️ `createdAt` 现在是 **ISO 字符串**（契约的 `timestamp` 约定），不是 `Date`
    —— 见 `lib/data/collections.ts` 的 `CommentContract`。`formatRelativeTime`
    要的是 `Date`，所以在这一处转一次。下面那个 `<time dateTime=…>` 反而更简单了：
    它本来就该拿字符串。
  */
  const time = formatRelativeTime(new Date(node.createdAt));
  const href = node.authorUrl ? safeExternalHref(node.authorUrl) : null;
  const isWhisper = node.status === "whisper";

  /*
    缩进到上限之后不再往右推。

    这是**视觉**上的收敛，不是层数限制：超过 `MAX_COMMENT_VISUAL_DEPTH` 的评论仍然老老实实
    嵌在父节点里，只是不再缩进 —— 否则第 20 层的正文会被挤成几十像素宽，那不是「很深」，
    那是不可读。
  */
  const indentChildren = visualDepth < MAX_COMMENT_VISUAL_DEPTH;

  return (
    <li className="list-none">
      <article
        className={cn(
          "flex gap-2.5",
          isWhisper && "rounded-xl border border-dashed border-border/70 p-2.5",
        )}
      >
        <CommentAvatar
          name={node.authorName}
          avatarUrl={node.authorAvatarUrl}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {href ? (
              /*
                ⚠️ 评论者自己填的主页地址，是**外链**（`safeExternalHref` 保证的）。
                它原先自己写 `rel`，现在归 `OutboundAnchor` —— 与评论正文里那些链接
                走同一条规则，否则同一个人的主页在昵称上与正文里会是两种待遇。

                `ugc` 传 `true`：这也是访客提供的内容。
              */
              <OutboundAnchor
                href={href}
                ugc
                className="truncate text-sm font-medium hover:underline"
              >
                {node.authorName}
              </OutboundAnchor>
            ) : (
              <span className="truncate text-sm font-medium">
                {node.authorName}
              </span>
            )}

            {/*
              时间用 `<time>`：它带机器可读的 `dateTime`，而读者看到的是「3 天前」。
              相对时间对评论是对的 —— 对话关心的是「刚才还是很久以前」。
            */}
            <time
              dateTime={node.createdAt}
              className="text-xs text-muted-foreground"
            >
              {time}
            </time>

            {isWhisper ? (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                <LockIcon className="size-2.5" aria-hidden />
                悄悄话
              </Badge>
            ) : null}

            {/*
              「审核中」只给两种人看：站长，以及这条评论的作者本人。

              ── 为什么不对所有人显示 ────────────────────────────────────────────
              先发后审下这条评论**已经公开可见**，挂一个「审核中」会让其他读者以为自己的
              话有问题、或者以为站点在暗示这条内容可疑 —— 而它其实只是「站长还没亲自看
              一遍」的内部待办。

              ── 为什么作者本人要看到 ────────────────────────────────────────────
              先审后发下这条评论**别人还看不到**。作者如果连自己那条都看不见，会以为发丢
              了、于是再发一遍 —— 而重复提交正是最该被避免的行为。给他看到 + 一个徽标，
              他才知道「东西在，只是还没过审」。
            */}
            {node.status === "pending" &&
            (context.viewerIsModerator ||
              node.userId === context.viewerUserId) ? (
              <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                <ShieldCheckIcon className="size-2.5" aria-hidden />
                审核中
              </Badge>
            ) : null}

            {/*
              站长的评论挂一枚绿色「Verified」。

              它说的是「这条署名是站长本人写的」，与平台那种「认证过」不同 —— 这里没有
              第三方，只有站点自己的所有权。所以它不是审核状态的替代品：一条评论可以同时
              是「已通过」与「站长写的」（那正是常态），而徽标只回答后一个问题。
            */}
            {node.authorIsModerator ? (
              <Badge
                variant="outline"
                className="h-4 gap-0.5 border-success/50 px-1.5 text-[10px] text-success"
              >
                <BadgeCheckIcon className="size-2.5" aria-hidden />
                Verified
              </Badge>
            ) : null}
          </div>

          {node.hidden ? (
            /*
              锁定留占位，而不是整条消失。

              它下面的回复仍然要挂在一个位置上 —— 整条藏掉的话，那些回复会看起来像是回给
              上面另一个人的，读者看到的是对话结构错乱，而不是「这里少了一条」。
            */
            <p className="mt-1 rounded-lg border border-dashed border-border/70 px-2.5 py-1.5 text-xs text-muted-foreground italic">
              此评论已隐藏。
            </p>
          ) : (
            <CommentBody content={node.content} className="mt-1" />
          )}

          {/*
            配图排在正文**下面**，按作者上传的顺序 —— 与推文的评论一个形态。
            九宫格 + 点击看全屏灯箱，见 `comment-images.tsx`。
          */}
          {node.images.length > 0 ? (
            <CommentImages images={node.images} authorName={node.authorName} />
          ) : null}

          <CommentReply
            context={context}
            parentId={node.id}
            // 锁定与隐藏的评论不给回复入口：服务端也会拒绝。
            disabled={node.hidden}
          />
        </div>
      </article>

      {node.children.length > 0 ? (
        <div
          className={cn(
            // 引导线：把一棵对话在视觉上框成一段。缩进到上限之后就去掉它，
            // 否则线会一直往右漂，最后贴着右边缘。
            indentChildren && "ml-2 border-l border-border/50 pl-3 sm:ml-4",
          )}
        >
          {/*
            回复先只露前三条，其余点「展开」再看 —— 一次展开五条。

            缩进与引导线留在这一层，而不进 `CommentReplies`：那是**这棵树怎么显示**
            的问题（与 `visualDepth` 有关），而那个组件只管「露出几条」。
          */}
          <CommentReplies>
            {node.children.map((child) => (
              <CommentItem
                key={child.id}
                node={child}
                context={context}
                visualDepth={visualDepth + 1}
              />
            ))}
          </CommentReplies>
        </div>
      ) : null}
    </li>
  );
}
