"use client";

import { Loader2Icon, SendIcon } from "lucide-react";
import * as React from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { CommentEmojiPicker } from "@/components/site/comment-emoji-picker";
import {
  CommentImageField,
  type CommentImageItem,
} from "@/components/site/comment-image-field";
import { CaptchaField } from "@/components/security/captcha-field";
import { useChallenge } from "@/components/security/use-challenge";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createCommentAction,
  type CommentFormState,
} from "@/lib/actions/comments";
import { useCommentDraft } from "@/hooks/use-comment-draft";
import type { ClientChallenge } from "@/lib/security/challenge";
import { MAX_COMMENT_LENGTH } from "@/lib/settings/comments";
import {
  COMMENT_TARGET_ID_FIELD,
  COMMENT_TARGET_KIND_FIELD,
  type CommentTargetRef,
} from "@/lib/validation/comments";
import { cn } from "@/lib/utils";

/**
 * 发表评论 / 发表回复。
 *
 * 同一个组件承担两种形态，因为它们的**行为完全一样**（同一份 schema、同一个 action、
 * 同一套草稿），差别只有布局与哪几个字段出现：
 *
 *   `top`    顶层评论：完整表单，登录用户还能勾悄悄话
 *   `reply`  回复：紧凑、只有正文，且**不提供悄悄话**
 *
 * 悄悄话不在回复里出现，是因为它是一条**独立的对话**而不是某条评论的回复 —— 这一点
 * 数据库也有约束（`comments_whisper_is_root`）。把它做成回复框里的一个勾选项，会让人
 * 以为可以在别人的话题下私聊，而那样的评论要么被拒绝、要么会把私密内容插进公开讨论。
 *
 * ── 草稿只写不读的服务端影响 ────────────────────────────────────────────
 * 草稿在浏览器本地（见 `lib/comment-draft.ts`），服务端不知道它的存在。所以这个组件
 * 的首屏渲染**必须是空的** —— 草稿只在挂载之后填进去。首屏带上草稿会让服务端渲染的
 * HTML 与客户端第一次渲染不一致，而那是水合不匹配。
 */

export type CommentFormCopy = {
  commentPlaceholder: string;
  replyPlaceholder: string;
  anonymousNotice: string;
  pendingNotice: string;
};

/**
 * 表单需要的全部上下文。
 *
 * 打包成一个对象传递，而不是列成六个 props：回复框（`comment-reply.tsx`）只是薄薄一层
 * 「点开就显示表单」，它不该知道表单内部需要哪些东西 —— 列成 props 的话，将来表单多要
 * 一项（比如「允许匿名」拆成两档），改的就不只是表单，还有那个转发层的签名，而漏改动
 * 的那一处不会报错，只会少传一个值。
 */
export type CommentFormContext = {
  /**
   * 这条评论挂在什么上。文章页给 `{ kind: "article", id }`，单条瞬息页给
   * `{ kind: "moment", id }`，随笔详情页给 `{ kind: "essay", id }`。
   *
   * 它曾经叫 `articleId`，因为那时只有文章一种目标。加上瞬息之后，同一个字段要装两种
   * 东西了 —— 于是要么在这里改名字，要么在下面那个隐藏字段里接着叫 `articleId` 而值
   * 可能是瞬息 id。后者会在动作层变成一句「这个 articleId 其实可能是 momentId」的
   * 辨认逻辑，而那种话迟早会被下一个读代码的人当真。
   */
  target: CommentTargetRef;
  /** 登录用户的昵称。`null` 表示未登录。 */
  viewerNickname: string | null;
  /**
   * 登录用户的 id。`null` 表示未登录。
   *
   * 只有一个用途：判断一条「审核中」的评论**是不是当前读者自己写的**。是的话要给他看，
   * 并且挂上徽标 —— 先审后发下他刚发出去的东西否则会消失，而他会以为发丢了。
   */
  viewerUserId: string | null;
  allowAnonymous: boolean;
  whisperEnabled: boolean;
  /** 配图上限的人话写法（「5 MB」）。服务端算好传下来，见 `getCommentPolicy`。 */
  imageMaxLabel: string;
  /**
   * 当前读者是不是站长。
   *
   * 目前只有一个用途：**「审核中」的徽标只给他看**。那个状态是站长的内部待办清单，
   * 不是给读者看的内容标记 —— 一条已经公开显示出来的评论旁边挂一个「审核中」，读者会
   * 以为自己的评论有问题，或者以为站点在暗示这条内容可疑。
   */
  viewerIsModerator: boolean;
  /**
   * 这一格此刻该摆哪一家的验证控件。`null` 表示**这次不摆**。
   *
   * 由服务端在渲染评论区时算好（`resolveClientChallenge`），客户端只管渲染 ——
   * 它**不判**该不该要验证，也不判该用哪一家。理由见 `lib/security/challenge.ts`：
   * 换家这件事一旦让客户端做主，攻击者只要反复提交失败的验证就能把系统逼到他最好破的
   * 那一家上去。
   *
   * ⚠️ 它是**首屏的**判断，不是最终判决。分数偏低的人在这里拿到的是 `null`（服务端
   * 渲染时不算风险分数 —— 那要查库，而这是每次渲染评论表单都会走的路），提交之后才被
   * 告知要验证，多一次往返。那条路本来就要走。
   */
  challenge: ClientChallenge | null;
  /**
   * 人机验证的总开关（`security.captcha.enabled`）。
   *
   * 与 `challenge` 分开：`challenge` 表示「本次摆哪一家」，其 `null` 可能源于总开关
   * 关闭、该入口未开、或未配置任何提供方。本项只负责区分「总开关开启」：开启而
   * 本次无需验证时，该格显示一句安全状态条；关闭时不留内容（见 `CaptchaField`
   * 的 `enabled`）。
   *
   * 由服务端渲染评论区时读好传入（`ArticleComments` 等三个封装），客户端不重复
   * 读设置。本组件为客户端组件，读不到设置，也不应决定安全状态如何显示。
   */
  captchaEnabled: boolean;
  copy: CommentFormCopy;
};

export function CommentForm({
  context,
  parentId = null,
  variant = "top",
  onCancel,
  onDone,
}: {
  context: CommentFormContext;
  parentId?: string | null;
  variant?: "top" | "reply";
  onCancel?: () => void;
  onDone?: () => void;
}) {
  const {
    target,
    viewerNickname,
    allowAnonymous,
    whisperEnabled,
    imageMaxLabel,
    captchaEnabled,
    copy,
  } = context;
  const toast = useToast();
  const [state, formAction] = useActionState<CommentFormState, FormData>(
    createCommentAction,
    null,
  );

  /*
    这一格该摆什么。

    首屏是服务端给的那一家（`context.challenge`）；提交之后服务端可能回一条指令
    （换一家 / 原地重试 / 全都不可用），由 `useChallenge` 收拢。**客户端只执行、
    从不决策** —— 它不知道也不该知道「为什么」。
  */
  const challengeState = useChallenge(
    context.challenge,
    state && !state.ok ? state.challenge : undefined,
  );

  const signedIn = viewerNickname !== null;
  // 未登录且站点关掉了匿名评论时，这个表单根本不该出现 —— 服务端也会拒绝，这里只是
  // 不摆出一个必然失败的入口。
  const showAnonymousFields = !signedIn && allowAnonymous;

  /*
    草稿的键就是目标的 id。

    文章与瞬息的 id 都是 uuid，不会撞；而且**文章那边的键一个字节都没变** —— 读者手上
    还没发出去的草稿不会因为这次改动丢掉。
  */
  const { draft, save } = useCommentDraft(target.id, parentId);

  /*
    只记「用户改过的字段」，没改过的从草稿里取。

    ── 为什么不直接把草稿灌进 state ────────────────────────────────────────
    因为草稿是在**水合之后**才可读的（服务端没有 localStorage），所以字段的初值必须是
    空的 —— 否则首屏 HTML 与客户端第一次渲染对不上，那是水合不匹配。而一旦用户开始打字，
    他的输入就必须压过草稿，不能反过来被草稿覆盖。

    「有改过的值就用它，否则用草稿」这一条同时解决了这两件事，而且它不需要任何 effect：
    `edits.content` 是 `undefined`（没改过，用草稿）还是 `""`（改过，清空了）分得很清楚，
    这正是 `??` 与 `||` 的区别 —— 后者会把「用户清空了输入」当成「没改过」，于是草稿
    又会自己长回来。
  */
  const [edits, setEdits] = React.useState<{
    content?: string;
    authorName?: string;
    authorUrl?: string;
  }>({});

  // 邮箱不进草稿，所以它没有「草稿值」，就是一个普通 state。理由见 `lib/comment-draft.ts`。
  const [authorEmail, setAuthorEmail] = React.useState("");
  const [whisper, setWhisper] = React.useState(false);
  /*
    配图也**不进草稿**。

    草稿存的是「一段文本」，而配图是媒体库里的真实文件 —— 把它记进 localStorage 只会
    记下一串 id，而那串 id 对应的文件很可能已经在别处被删掉了。重新打开时按一串失效
    地址渲染几张破图，比「图片没了、请重新上传」更糟。
  */
  const [images, setImages] = React.useState<CommentImageItem[]>([]);

  const content = edits.content ?? draft?.content ?? "";
  const authorName = edits.authorName ?? draft?.authorName ?? "";
  const authorUrl = edits.authorUrl ?? draft?.authorUrl ?? "";

  const setContent = (value: string) =>
    setEdits((current) => ({ ...current, content: value }));
  const setAuthorName = (value: string) =>
    setEdits((current) => ({ ...current, authorName: value }));
  const setAuthorUrl = (value: string) =>
    setEdits((current) => ({ ...current, authorUrl: value }));

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  /** 插入表情之后光标该落在哪。`null` 表示「没有待处理的光标」。 */
  const pendingCaret = React.useRef<number | null>(null);

  /*
    把一段文本插到**光标处**，而不是追加到末尾。

    这是「插入表情」与「在末尾加表情」的区别：一个人把光标放在一句话中间再点表情，
    期望的是插在那里；追加到末尾会让内容跑到完全不相干的位置，而他得自己再剪回来。

    插入之后光标要跟在插入内容后面，否则连点两个表情会把第二个插到第一个**前面**。
  */
  const insertAtCursor = (text: string) => {
    const element = textareaRef.current;

    if (!element) {
      // 拿不到 DOM 引用（还没挂载）时退回追加：位置不完美，但内容不会丢。
      setContent(content + text);
      return;
    }

    const start = element.selectionStart ?? content.length;
    const end = element.selectionEnd ?? start;

    setContent(content.slice(0, start) + text + content.slice(end));
    pendingCaret.current = start + text.length;
  };

  /*
    把光标放到插入内容之后。

    必须有这个 effect，而不是在 `insertAtCursor` 里直接 `setSelectionRange`：那一刻
    React 还没把新值写进 DOM，改光标会被随后的渲染覆盖掉。

    它没有任何依赖数组，所以每次提交后都跑一遍 —— 成本是一次 `ref` 判空，而收益是
    「光标位置」这件事不需要去猜 React 什么时候提交。这个 effect **不 setState**，
    只动 DOM，所以它不触发任何级联渲染。
  */
  React.useEffect(() => {
    if (pendingCaret.current === null) return;

    const element = textareaRef.current;
    const caret = pendingCaret.current;
    pendingCaret.current = null;

    if (!element) return;

    element.focus();
    element.setSelectionRange(caret, caret);
  });

  /*
    停止输入 400ms 之后再写。

    每次按键都写 localStorage 是同步 I/O，在慢设备上打字会顿。400ms 是「手停下来的间隔」
    与「来不及在跳转前保存」之间的折中：链接点击到页面卸载通常还有更长时间，而 400ms
    足够淹掉连续按键。

    这个 effect **不 setState**，它同步的是 React 之外的东西（localStorage）—— 那正是
    effect 该做的事。
  */
  React.useEffect(() => {
    const handle = window.setTimeout(() => {
      save({ content, authorName, authorUrl });
    }, 400);

    return () => window.clearTimeout(handle);
  }, [save, content, authorName, authorUrl]);

  /*
    提交成功之后收尾：清草稿、清空字段、报一条 toast、让回复框收起。

    `handled` 这个 ref 是**幂等保护**，不是缓存：effect 的依赖里有 `toast` 与 `onDone`，
    它们的引用可能在父组件重渲染时变化，于是 effect 会再跑一遍。没有这道保护的话，同一
    次成功会弹两次 toast，而「回复框收起」也会被重复触发。
  */
  const handled = React.useRef<CommentFormState>(null);

  React.useEffect(() => {
    if (!state?.ok || handled.current === state) return;
    handled.current = state;

    /*
      清掉**正文**，但把昵称与网址留着。

      发表之后正文再留着是没有意义的（那是我刚提交的内容），但昵称与网址是「我是谁」——
      一个匿名访客在同一篇文章下回几条是很正常的，每回一条都重填一次昵称与邮箱纯属折磨。
      所以这里只清正文，剩下的交给下面那次 save 落盘成一个「只有昵称与网址」的草稿。

      `setEdits` 整个替换而不是合并：合并进来的是上一次的 `content` 覆盖值，而它正是要
      清掉的那个东西。
    */
    setEdits({ content: "" });
    setAuthorEmail("");
    setWhisper(false);
    // 图片已经挂到那条评论上了，留着缩略图会让人以为还能再发一次。
    setImages([]);

    // 立刻落盘，不等那 400ms：用户很可能提交完就跳走了，而 cleanup 会取消那个定时器，
    // 于是旧的正文会留在草稿里，下次回来又出现自己已经发表过的话。
    save({ content: "", authorName, authorUrl });

    /*
      只有**真的需要等**的时候才解释一句。

      判据是服务端算出来的 `awaitsReview`，不是 `status === "pending"` —— 先发后审下
      新评论也是 pending，但那只是站长还没看过的内部标记，内容已经公开了。那一刻告诉
      作者「通过审核后会显示」是一句错话：他会以为自己还没发出去，于是再发一遍。
    */
    toast.success(
      parentId ? "回复已发表" : "评论已发表",
      state.data.awaitsReview ? copy.pendingNotice : undefined,
    );

    onDone?.();
  }, [
    state,
    parentId,
    copy.pendingNotice,
    toast,
    onDone,
    save,
    authorName,
    authorUrl,
  ]);

  const fieldErrors = state && !state.ok ? state.fieldErrors : undefined;

  return (
    /*
      表单本体做成一张卡片：输入区与各个控件各自有底色，不再与页面底色融在
      一起。card、border、shadow 都是现有语义令牌，深色主题下由主题值接管。
    */
    <form
      action={formAction}
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-card text-card-foreground shadow-sm",
        variant === "reply" ? "p-3" : "p-4 sm:p-5",
      )}
    >
      {/*
        目标走**两个**隐藏字段：种类与 id。服务端据此分派到文章那条路或瞬息那条路，
        并且两条路各自都会重新校验目标存在、已发布、父评论属于同一个目标 ——
        所以客户端谎报这两个值，最远只能到达「被拒绝」。
      */}
      <input type="hidden" name={COMMENT_TARGET_KIND_FIELD} value={target.kind} />
      <input type="hidden" name={COMMENT_TARGET_ID_FIELD} value={target.id} />
      {parentId ? <input type="hidden" name="parentId" value={parentId} /> : null}

      {/*
        正文。`aria-invalid` 让边框变红 —— 那是 `Textarea` 里已经写好的 `aria-invalid:`
        样式，不需要在这里再叠一个类。
      */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`comment-content-${parentId ?? "root"}`} className="sr-only">
          {variant === "reply" ? "回复内容" : "评论内容"}
        </Label>
        <Textarea
          ref={textareaRef}
          id={`comment-content-${parentId ?? "root"}`}
          name="content"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          placeholder={
            variant === "reply" ? copy.replyPlaceholder : copy.commentPlaceholder
          }
          maxLength={MAX_COMMENT_LENGTH}
          aria-invalid={fieldErrors?.content ? true : undefined}
          aria-describedby={fieldErrors?.content ? `comment-content-${parentId ?? "root"}-error` : undefined}
          /*
            行数与最小高度都写死在这里，而不是靠 `field-sizing-content` 让浏览器自己长。

            `Textarea` 自带 `field-sizing-content`（内容多高它就多高），那是给设置页那几个
            一行小字段用的。评论是从空白开始写的，没有内容可量 —— 不给定高度它就只有一行，
            而「我要写一段话」面前摆着一个单行输入框，读起来像是这里只能写一句话。
          */
          rows={variant === "reply" ? 5 : 7}
          className={cn(
            /*
              评论框需要可见底色：白卡片上的透明输入区会与卡片融在一起。底色取
              muted，柔影与边框一起给出可以写字的边界；聚焦态由 Textarea 自带的
              ring 表达。
            */
            "bg-muted/60 shadow-sm transition-colors duration-(--duration-base) ease-standard motion-reduce:transition-none",
            variant === "reply" ? "min-h-28" : "min-h-40",
          )}
        />
        {fieldErrors?.content ? (
          <p id={`comment-content-${parentId ?? "root"}-error`} className="text-xs text-destructive" role="alert">{fieldErrors.content[0]}</p>
        ) : null}
      </div>

      {/*
        「支持 Markdown」与两个选择面板同一行。

        说清楚支持什么是必要的：一个纯文本框会让人以为只能写纯文本，于是把代码贴成截图、
        把重点全大写。而这几样恰好是这个评论区真正用得到的 —— 粗体、行内代码、链接、列表。
        没列标题与图片，因为它们**不在**白名单里（见 `components/markdown.tsx` 的
        `COMMENT_ALLOWED_TAGS`），列出来就是承诺一个做不到的东西。
      */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="rounded-lg border border-border/60 bg-muted/40 px-2 py-1 text-xs text-muted-foreground">
          支持 Markdown：
          <code className="mx-0.5 rounded bg-muted px-1">**粗体**</code>
          <code className="mx-0.5 rounded bg-muted px-1">*斜体*</code>
          <code className="mx-0.5 rounded bg-muted px-1">`代码`</code>
          <code className="mx-0.5 rounded bg-muted px-1">[链接](地址)</code>
          、列表
        </p>
        {/*
          工具栏里的可点区域各给一层浅底，避免在卡片上读成裸文本。
        */}
        <span className="inline-flex items-center rounded-full border border-border/60 bg-muted/40 px-1 py-0.5 transition-colors duration-(--duration-base) ease-standard hover:bg-muted/60 motion-reduce:transition-none">
          <CommentEmojiPicker onPick={insertAtCursor} />
        </span>
      </div>

      {/*
        配图。未登录时这个组件只渲染「已经有的图」而没有任何上传入口 —— 登录后才出现，
        因为上传接口要求登录（见 `uploadCommentImageAction`）。所以这里不需要额外的
        判空分支：匿名的评论者永远不会有图。
      */}
      <div className="rounded-lg border border-border/60 bg-muted/40 px-2 py-1.5 transition-colors duration-(--duration-base) ease-standard hover:bg-muted/60 motion-reduce:transition-none">
        <CommentImageField
          value={images}
          onChange={setImages}
          canUpload={signedIn}
          maxLabel={imageMaxLabel}
        />
      </div>

      {showAnonymousFields ? (
        <div className="space-y-3">
          <FormField
            id={`comment-name-${parentId ?? "root"}`}
            label="昵称"
            width="compact"
            error={fieldErrors?.authorName?.[0]}
          >
            <Input
              id={`comment-name-${parentId ?? "root"}`}
              name="authorName"
              value={authorName}
              onChange={(event) => setAuthorName(event.target.value)}
              maxLength={50}
              autoComplete="nickname"
              className="bg-muted/60 shadow-sm"
              aria-invalid={fieldErrors?.authorName ? true : undefined}
              aria-describedby={fieldErrors?.authorName ? `comment-name-${parentId ?? "root"}-error` : undefined}
            />
          </FormField>

          <FormField
            id={`comment-email-${parentId ?? "root"}`}
            label="邮箱"
            error={fieldErrors?.authorEmail?.[0]}
          >
            <Input
              id={`comment-email-${parentId ?? "root"}`}
              name="authorEmail"
              type="email"
              value={authorEmail}
              onChange={(event) => setAuthorEmail(event.target.value)}
              autoComplete="email"
              className="bg-muted/60 shadow-sm"
              aria-invalid={fieldErrors?.authorEmail ? true : undefined}
              aria-describedby={fieldErrors?.authorEmail ? `comment-email-${parentId ?? "root"}-error` : undefined}
            />
          </FormField>

          <FormField
            id={`comment-url-${parentId ?? "root"}`}
            label="你的网站（选填）"
            description={copy.anonymousNotice}
            error={fieldErrors?.authorUrl?.[0]}
          >
            <Input
              id={`comment-url-${parentId ?? "root"}`}
              name="authorUrl"
              value={authorUrl}
              onChange={(event) => setAuthorUrl(event.target.value)}
              placeholder="https://"
              inputMode="url"
              className="bg-muted/60 shadow-sm"
              aria-invalid={fieldErrors?.authorUrl ? true : undefined}
              aria-describedby={
                [
                  `comment-url-${parentId ?? "root"}-description`,
                  fieldErrors?.authorUrl ? `comment-url-${parentId ?? "root"}-error` : null,
                ]
                  .filter(Boolean)
                  .join(" ")
              }
            />
          </FormField>
        </div>
      ) : null}

      {/*
        悄悄话改成开关：二值状态用开关表达，可访问名称与提交字段都不变。
        开关仍带 name，选中提交 true，未选中提交 false，服务端判据照旧。
      */}
      {variant === "top" && signedIn && whisperEnabled ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 transition-colors duration-(--duration-base) ease-standard hover:bg-muted/60 motion-reduce:transition-none">
          <div className="min-w-0">
            <Label htmlFor="comment-whisper-root" className="text-sm">
              作为悄悄话
            </Label>
            <p
              id="comment-whisper-hint-root"
              className="mt-0.5 text-xs text-muted-foreground"
            >
              只有你与站长能看到。
            </p>
          </div>
          <Switch
            id="comment-whisper-root"
            name="whisper"
            checked={whisper}
            onCheckedChange={(checked) => setWhisper(checked)}
            value="true"
            uncheckedValue="false"
            aria-describedby="comment-whisper-hint-root"
            className="mt-0.5"
          />
        </div>
      ) : null}

      {/*
        人机验证摆在这里 —— **紧挨提交按钮的上方**。

        不摆在表单最上面：它是「提交之前要做的一件事」，离按钮近才读得懂；摆在昵称邮箱
        之前会让人以为要先验证才能填表。

        服务端本次未要求验证时：总开关关闭则本格空白；总开关开启则显示一句紧凑的
        安全状态条（开启表示系统仍在按策略防护，仅该格本次无需摆放控件）。两种情形
        均不给表单留空行：该格无外层包裹，不渲染即不占位。该状态不等于「服务端未
        判定」——提交时服务端仍按当刻策略判定一次（见 `guardProtected`）。
      */}
      <CaptchaField state={challengeState} enabled={captchaEnabled} />

      {/* 整份表单级别的错误：字段错误已经在各自下面显示了。 */}
      {state && !state.ok && !fieldErrors ? (
        <p className="text-sm text-destructive">{state.message}</p>
      ) : null}

      <div className="flex items-center gap-2">
        <SubmitButton
          label={variant === "reply" ? "发表回复" : "发表评论"}
        />
        {onCancel ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            取消
          </Button>
        ) : null}
        {/* 已输入多少字。接近上限时才显示，平时它是一个没用的数字。 */}
        {content.length > MAX_COMMENT_LENGTH * 0.8 ? (
          <span className="ml-auto text-xs text-muted-foreground">
            {content.length} / {MAX_COMMENT_LENGTH}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/**
 * 提交按钮。
 *
 * 单独一个组件，因为 `useFormStatus` 读的是**最近的祖先表单**，只能在表单内部调用。
 *
 * ── 未登录时按钮不写「以访客身份发表」 ──────────────────────────────────
 * 它一度是那样写的，而它紧挨着下面那句匿名提示（「以访客身份发表，邮箱不会公开。」）——
 * 两句话说的是同一件事，读起来像同一个意思被说了两遍。身份由提示说一次就够了，
 * 按钮说它要做什么。
 */
function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" size="sm" disabled={pending}>
      {/*
        提交中要转圈，不只是换文案。全站另外二十多处异步操作都带 loader，只有这里是
        纯文字 —— 于是它看起来像「点了没反应」，而那是这一处唯一让人不安的地方。
      */}
      {pending ? (
        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <SendIcon className="size-3.5" aria-hidden />
      )}
      {pending ? "提交中…" : label}
    </Button>
  );
}
