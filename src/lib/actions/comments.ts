"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { hasWriteRole, requireEditor, requireUser } from "@/lib/auth/guard";
import { getCurrentUser } from "@/lib/auth/session";
import type { Comment, CommentStatus } from "@/lib/db/schema";
import {
  fail,
  ok,
  validationFailure,
  type ActionResult,
} from "@/lib/errors";
import { getArticleById } from "@/lib/services/articles";
import { logOperation } from "@/lib/logs/write";
import {
  ANONYMOUS_VIEWER,
  approveAllPending,
  canRemoveCommentImage,
  changeBookReview,
  isBookReviewComment,
  createComment,
  createEssayComment,
  createMomentComment,
  deleteComment,
  getCommentPolicy,
  setCommentHiddenByAuthor,
  setCommentStatus,
  type CommentViewer,
} from "@/lib/services/comments";
import { canReadEssay } from "@/lib/services/essay-gate";
import { getEssayById } from "@/lib/services/essays";
import { deleteMedia } from "@/lib/services/media";
import { saveAndRegister } from "@/lib/services/media-upload";
import { mediaUrlForSite } from "@/lib/media/url.server";
import { screenAction } from "@/lib/security/challenge-runner";
import { COMMENT_COLLECTION } from "@/lib/settings/content";
import { commentAwaitsReview } from "@/lib/settings/comments";
import { checkCommentImage } from "@/lib/validation/comment-images";
import {
  COMMENT_TARGET_ID_FIELD,
  COMMENT_TARGET_KIND_FIELD,
  commentCreateSchema,
  commentModerationSchema,
} from "@/lib/validation/comments";

/**
 * 评论的 Server Action。
 *
 * 与项目里其它 action 同一条分工：鉴权/请求上下文 → 服务层 → 让缓存失效。评论是唯一
 * 一个**不经过 `requireEditor()`** 的写 action（另一个是观看计数），理由写在
 * `services/comments.ts` 的 `createComment` 上，它守的不变量也列在那里。
 *
 * ── 这是前台唯一一个会写库的表单 ────────────────────────────────────────
 * 所以它比别的 action 多两件事：把「谁在提交」拼出来（下面那个 `currentCommentViewer`），
 * 以及一个留给安全校验的接缝（`screenSubmission`）。
 */

export type CommentFormState =
  | ActionResult<{
      status: CommentStatus;
      /**
       * 这条评论在通过审核之前，除站长之外还没人能看到吗。
       *
       * 它**不等于** `status === "pending"`：先发后审下新评论同样是 pending，但那是
       * 内部待办标记，内容其实已经公开了。作者该看到的反馈由这个字段决定 ——
       * 「审核通过后显示」只在真的需要等的时候出现。
       */
      awaitsReview: boolean;
    }>
  | null;

/**
 * 当前访问者的评论视角。
 *
 * ── 读的是**前台**会话 ──────────────────────────────────────────────────
 * `getCurrentUser("site")` 而不是 `requireEditor()`。站内前台与后台是两枚独立的 Cookie
 * （见 `session.ts` 里 `scope` 的说明），站主很可能只在前台登录着；用后台那套去问会
 * 把他当成匿名访客，于是他在自己站上发的评论署名成了匿名、也看不到自己参与的悄悄话。
 *
 * ── 审核权限由角色决定，而不是「有没有后台会话」 ────────────────────────
 * `isModerator` 读的是角色名单，与 `requireEditor` 共用 `hasWriteRole()` —— 名单只有
 * 一份，否则会出现「某个角色在前台是访客、在后台是站长」这种两处都看着对的偏差。
 */
async function currentCommentViewer(): Promise<CommentViewer> {
  const user = await getCurrentUser("site");

  if (!user) return ANONYMOUS_VIEWER;

  return {
    userId: user.id,
    nickname: user.nickname,
    isModerator: hasWriteRole(user.role),
  };
}

/*
  提交前的人机验证与风险拦截，现在是 `screenAction` 的一行调用。

  ── 这里原来有一个私有的 `screenSubmission` ──────────────────────────────
  它和认证那边的 `screenAuth` 是同一件事（读身份 → 过校验 → 分叉）抄了两遍，而加瞬息
  评论时它会变成三遍。2026-09-11 收敛成 `lib/security/challenge-runner.ts` 里导出的
  `screenAction` —— 抄三遍的东西，改动时只会改到两处。

  位置没变，仍然是 **Zod 校验之后、取读者与业务之前**：
    - 在校验之后：一个连字段都不合法的提交不值得消耗一次验证请求。
    - 在业务之前：验证没过就不该去读会话、更不该落库。

  「该不该受理这一次提交」要看 IP、cookie、会话，还要发一次外部网络请求 —— 那些都属于
  **请求**，而服务层刻意不接触请求上下文（`createComment` 因此能被脚本直接调用、被探针
  直接验证）。所以这一步必须在 action 层。
*/

/**
 * 发表一条评论，或回复一条评论。
 *
 * 目标与父评论都走**隐藏字段**，而不是绑定的参数。服务层会重新校验三件事：目标存在
 * 且已发布、父评论属于**同一个目标**、父评论对这个提交者可见。所以客户端谎报这两个值
 * 最远只能到达「被拒绝」，而它本来就可以对任何一条已发布的内容发表评论。
 *
 * ── 目标是**两个**字段：种类与 id ───────────────────────────────────────
 * 文章、瞬息与随笔的评论在库里是同一条排他弧上的三列，所以「位于何处」本来就是一对
 * （种类, id）。种类只在此处用来选路，该值不被信任：三条路各自都会再去库里核一遍
 * 目标是否真的存在、是否真的已发布。
 */
export async function createCommentAction(
  _previous: CommentFormState,
  formData: FormData,
): Promise<CommentFormState> {
  const targetKind = formData.get(COMMENT_TARGET_KIND_FIELD);
  const targetId = formData.get(COMMENT_TARGET_ID_FIELD);

  if (
    (targetKind !== "article" &&
      targetKind !== "moment" &&
      targetKind !== "essay") ||
    typeof targetId !== "string" ||
    !z.uuid().safeParse(targetId).success
  ) {
    return fail("VALIDATION", "参数无效。");
  }

  const parsed = commentCreateSchema.safeParse({
    content: formData.get("content") ?? "",
    parentId: formData.get("parentId") ?? "",
    authorName: formData.get("authorName") ?? "",
    authorEmail: formData.get("authorEmail") ?? "",
    authorUrl: formData.get("authorUrl") ?? "",
    // 未勾选时这个键根本不存在，`get` 返回 null —— schema 接受这种缺席。
    whisper: formData.get("whisper"),
    /*
      配图用 `getAll` 而不是 `get`：一对多的字段在这里是一串**同名隐藏输入**，而
      `getAll` 的输出顺序就是它们在 DOM 里的顺序 —— 也就是用户看到的缩略图顺序。
      换成 `get` 只会拿到第一张。

      `filter` 那一步不是多余的：`getAll` 的返回类型是 `(string | File)[]`（同一个
      FormData 里也可能有文件字段），而 schema 要的是纯字符串。一个被改过的表单可以
      在 `mediaIds` 里塞进文件，那会让 `z.uuid()` 抛出一个不像校验错误的错误。
    */
    mediaIds: formData
      .getAll("mediaIds")
      .filter((value): value is string => typeof value === "string"),
  });

  if (!parsed.success) return validationFailure(parsed.error);

  const gate = await screenAction("comment.create", formData);
  if (!gate.ok) return gate.failure;

  const viewer = await currentCommentViewer();
  const policy = await getCommentPolicy();

  /*
    随笔多一道门：读得到才写得下。

    私密随笔的详情页有 unauthorized() 挡着，但门在另一处。本 action 只认一个 id，
    拿得到 id 就能往一篇还没解锁的随笔下面写字。而随笔的 id 是公开的：
    带密码的随笔会带着标题出现在 /essays 列表里。

    判据是门的一条，不是在此处另写：调用 canReadEssay，与详情页同一个函数。
    写两份时，两边分开漂移的方式是静默的，读不到的人能写字没有任何地方会报错。

    为什么在本层而不是服务层：该判据要看 cookie、网段与设备标识，属于请求的事实。
    而服务层刻意不接触请求上下文（createComment 因此能被脚本直接调用、被探针直接验证）。
    同一条理由写在上文 screenAction 一段里：限流也在此位置，不是因为方便，
    是因为所问的是同一类问题，即本请求该不该被受理。

    非私密的随笔一次库查询都不多发：isPrivate 为假时不进该分支。
    绝大多数随笔走的是该路径。
  */
  let essay: Awaited<ReturnType<typeof getEssayById>> = null;
  if (targetKind === "essay") {
    essay = await getEssayById(targetId);
    if (essay?.isPrivate && !(await canReadEssay(essay))) {
      return fail(
        "FORBIDDEN",
        "这是一篇私密随笔，先在它的页面上解锁之后才能评论。",
      );
    }
  }

  /*
    三岔写成 if / else if / else 而不是嵌套三元：加第三种目标时，三元写法编译得过去，
    随笔会静默落进 else 被当成文章处理，症状是评论提交成功但位于别处。

    此处只能如此写：三条路返回的是同一种 ActionResult<Comment>，类型上看不出分岔，
    所以编译器不会替我们守住。
  */
  let result: ActionResult<Comment>;
  if (targetKind === "moment") {
    result = await createMomentComment(targetId, parsed.data, viewer);
  } else if (targetKind === "essay") {
    result = await createEssayComment(targetId, parsed.data, viewer);
  } else {
    result = await createComment(targetId, parsed.data, viewer);
  }

  if (!result.ok) return result;

  /*
    让发表者**立刻看到自己刚写的那条**。

    只失效这一条评论会出现的那一页（加上瞬息那边的时间流，理由见下）。
  */
  if (targetKind === "moment") {
    /*
      ⚠️ **两条路径要成对改。**

      `/trice` 是时间流、`/trice/<id>` 是单条页，而卡片上那个**评论数**是从时间流上
      读到的。只失效单条页的话，读者发完评论返回列表，看到的还是旧数字 —— 而那种差
      会被当成「有延迟」，不会有人往「少失效了一页」上想。与 `actions/moments.ts` 的
      `invalidateMoments` 是同一条规矩。
    */
    revalidatePath("/trice");
    revalidatePath(`/trice/${targetId}`);
  } else if (targetKind === "essay") {
    /*
      随笔一条只失效详情页，不失效列表：列表上不显示评论数（二级导航栏两个数只长在
      详情页上），所以列表没有需要重画的内容。与文章一支同一条判断。
    */
    if (essay) revalidatePath(`/essays/${essay.slug}`);
  } else {
    /*
      路径的 slug 服务端自己查，而不是从表单里拿一个客户端给的地址去 revalidatePath ——
      后者能被用来让任意公开路径的缓存反复失效，而那是白白花掉的渲染成本。多出来的这一次
      查询发生在写入路径上，代价可以忽略。
    */
    const article = await getArticleById(targetId);
    if (article) revalidatePath(`/posts/${article.slug}`);
  }

  /*
    只回这两件事，不回整条评论：客户端需要知道的仅仅是「它是什么状态」与「作者要不要等」。
  */
  return ok({
    status: result.data.status,
    awaitsReview: commentAwaitsReview(policy.mode),
  });
}

/* -------------------------------------------------------------------------- */
/* 后台的审核操作                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 让评论会出现的那些地方重新渲染。
 *
 * 两处：后台的审核列表，以及本条评论所属的内容。后者容易漏：通过一条评论之后，
 * 如果只失效了后台列表，内容页上该评论仍然是旧的（在先审后发下就是还是看不见），
 * 而站主会以为审核没生效，再点一次。
 *
 * slug 由服务端从 id 查，不接受调用方给地址：见 createCommentAction 里同一条说明。
 *
 * 收的是两列，不是判别联合：服务层把目标两列原样带回来（deleteComment 与
 * setCommentStatus 的返回值），两列的排他弧保证至多一个非空。收成一个带种类标签的
 * 形状也做得到（CommentTarget 类型已经存在），但要多写一次分岔才能拼出，
 * 而此处本来就要分两次做不同的事，多一层包装只是把分岔挪个位置。
 */
async function revalidateCommentSurfaces(target: {
  articleId: string | null;
  essayId: string | null;
}) {
  revalidatePath("/dashboard/comments");

  if (target.articleId) {
    const article = await getArticleById(target.articleId);
    if (article) revalidatePath(`/posts/${article.slug}`);
  }

  if (target.essayId) {
    const essay = await getEssayById(target.essayId);
    if (essay) revalidatePath(`/essays/${essay.slug}`);
  }
}

/**
 * 把一条评论改成某个状态。后台的审核动作，走 `requireEditor()`（后台会话）。
 *
 * `note` 是写给**下一个看这条评论的人**的（很可能是几个月后的站主自己），它不参与任何
 * 判定 —— 所以它是选填的，而且不做任何基于它的逻辑。
 */
export async function moderateCommentAction(
  id: string,
  status: CommentStatus,
  note = "",
  revision?: number,
): Promise<ActionResult<undefined>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const parsed = commentModerationSchema.safeParse({ status, note });
  if (!parsed.success) return validationFailure(parsed.error);

  if (!z.uuid().safeParse(id).success) return fail("VALIDATION", "评论标识无效。");
  if (await isBookReviewComment(id)) {
    const version = z.number().int().positive().max(2_147_483_647).safeParse(revision);
    if (!version.success || status === "whisper") return fail("VALIDATION", "书评审核状态或版本无效。");
    const result = await changeBookReview(id, auth.data.id, version.data, { kind: "moderate", status, note: parsed.data.note }, true);
    if (!result.ok) return result;
    revalidatePath(`/reading/books/${result.data.slug}`);
    revalidatePath("/dashboard/comments");
    return ok();
  }
  const result = await setCommentStatus(id, parsed.data, auth.data.id);
  if (!result.ok) return result;

  /*
    审核是后台最常见也最需要追责的动作：一条评论从「待审」变成「公开」或「隐藏」，
     事后只有此处能回答「是谁、何时改的」。detail 只放标识符与目标状态。
  */
  await logOperation(auth.data.id, {
    level: "success",
    event: "comment.moderated",
    message: "改了评论的审核状态。",
    detail: { id, status: parsed.data.status },
  });

  // setCommentStatus 返回整行，两列目标都在其中，原样交给该函数。
  await revalidateCommentSurfaces(result.data);

  return ok();
}

/** 删除一条评论（连同它的整棵子树与全部配图）。不可撤销，所以界面上要确认。 */
export async function deleteCommentAction(
  id: string,
  revision?: number,
): Promise<ActionResult<undefined>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (!z.uuid().safeParse(id).success) return fail("VALIDATION", "评论标识无效。");
  if (await isBookReviewComment(id)) {
    const version = z.number().int().positive().max(2_147_483_647).safeParse(revision);
    if (!version.success) return fail("VALIDATION", "书评版本无效。");
    const result = await changeBookReview(id, auth.data.id, version.data, { kind: "delete" }, true);
    if (!result.ok) return result;
    revalidatePath(`/reading/books/${result.data.slug}`);
    revalidatePath("/dashboard/comments");
    return ok();
  }
  const result = await deleteComment(id);
  if (!result.ok) return result;

  await logOperation(auth.data.id, {
    level: "warning",
    event: "comment.deletedByAdmin",
    message: "删除了一条评论（连同整棵子树与配图）。",
    detail: { id },
  });

  await revalidateCommentSurfaces(result.data);

  return ok();
}

/**
 * 一键通过全部待审评论。
 *
 * 该动作是批量的，所以缓存失效也要按批量来做：逐条去查所属内容会让三十条待审
 * 变成三十次查询，而影响面本来就只有所有内容页，所以直接按 /posts 与 /essays
 * 两棵子树各失效一次。
 *
 * 两棵子树都要。此前只有 /posts，该做法在评论只位于文章之下时是对的，随笔可评论之后
 * 就成了一个静默的漏：一键通过之后随笔页上一批评论仍是旧的，而站主看到的现象是
 * 「通过了好几条，随笔一侧一条都没动」。
 */
export async function approveAllPendingCommentsAction(): Promise<
  ActionResult<{ count: number }>
> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await approveAllPending();
  if (!result.ok) return result;

  await logOperation(auth.data.id, {
    level: "success",
    event: "comment.approvedAllPending",
    message: "一键通过了全部待审评论。",
    detail: { count: result.data.count },
  });

  revalidatePath("/dashboard/comments");
  revalidatePath("/posts", "layout");
  revalidatePath("/essays", "layout");
  revalidatePath("/reading", "layout");

  return ok({ count: result.data.count });
}

/* -------------------------------------------------------------------------- */
/* 评论配图                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 上传一张评论配图。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这是站内第一个「登录即可写」的接口
 * ══════════════════════════════════════════════════════════════════════════
 * 它走 `requireUser()` 而不是 `requireEditor()`：任何一个注册用户都能传，而他们不是
 * 编辑。这是有意放宽的一档，所以它比站主自己用的那条上传路径多守几样东西：
 *
 *   1. **kind 写死成 `image`**，不接受调用方指定。既有的上传动作会按 `file.type` 在
 *      image / icon / video 里挑，而那条路是给后台用的 —— 一个普通用户不该能往磁盘上
 *      放一段 50 MB 的视频。
 *   2. **上限由设置决定**（「评论 → 媒体上传」里的数与单位），出厂是 5 MB。它不是写死
 *      的一个数：不同站点的取舍差得很远，而这是一条站主自己就该能调的线。
 *   3. **读文件头**，而不只看客户端报的 MIME。见 `validation/comment-images.ts` 里为什么
 *      受众一变这条判断就得跟着变。
 *   4. 单独一个「评论」分类，站主要处理滥用时可以一次清空。
 *
 * ── 它为什么不在 `screenSubmission` 后面 ────────────────────────────────
 * 那个接缝是给**匿名**提交准备的。这一条已经要求登录了，而登录本身就是一个可追责的
 * 身份 —— 人机验证要解决的是「不知道对面是谁」，这里不存在那个问题。等安全校验功能
 * 落地时，它管的是评论与其它匿名入口，这个上传接口该加的是配额而不是验证码。
 */
export async function uploadCommentImageAction(
  formData: FormData,
): Promise<ActionResult<{ id: string; url: string }>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return fail("VALIDATION", "请先选择一张图片。");
  }

  /*
    上限来自设置，而不是写死一个数 —— 站主可以在「评论 → 媒体上传」里改它，也能把它
    调到 KB 那一档。每次上传都读一次设置：它是一对普通设置项，而上传是低频动作。
  */
  const policy = await getCommentPolicy();

  const check = await checkCommentImage(file, policy.imageMaxBytes);
  if (!check.ok) return fail("VALIDATION", check.message);

  const saved = await saveAndRegister({
    kind: "image",
    collectionSlug: COMMENT_COLLECTION,
    file,
    uploadedBy: auth.data.id,
    mimeTypeOverride: check.mime,
    /*
      ⚠️ 这里原来传 `maxBytesOverride: policy.imageMaxBytes`（2026-09-12 去掉）。

      现在上限由 `media-upload.ts` 按**用途**自己取 —— `collectionSlug` 是
      `comment` 这一件事，已经足够让它认出该用哪一档（见那里的 `purposeFor()`）。

      留着那个参数的话，「评论配图能多大」会有两个来源：调用方传进来的、与设置里
      那一项。它们平时相同（上面那个 `policy` 就是同一个函数算的），但**改了设置
      之后不一定** —— 而两条路各读各的，谁也发现不了。
    */
  });

  if (!saved.ok) return fail("VALIDATION", saved.message);

  // 文件页要能看到刚传上来的这一张。
  revalidatePath("/dashboard/files", "layout");

  return ok({
    id: saved.media.id,
    url: await mediaUrlForSite(saved.media.url),
  });
}

/**
 * 从评论框里移除一张已经上传、但还没发出去的配图。
 *
 * **这是真删**：媒体行与磁盘上的文件一起去掉，不是「先标记、以后再清理」。理由是这个
 * 动作的语义就是「我不要这张了」—— 留一个待清理的中间态，等于让「移除」与「没移除」
 * 在一段时间内看起来一样，而站主在文件页里看到的会是一批他自己没印象的图。
 *
 * 前置条件由 `canRemoveCommentImage` 判定：自己传的 + 还没挂到评论上。
 */
export async function removeCommentImageAction(
  mediaId: string,
): Promise<ActionResult<undefined>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  if (!z.uuid().safeParse(mediaId).success) {
    return fail("VALIDATION", "参数无效。");
  }

  if (!(await canRemoveCommentImage(mediaId, auth.data.id))) {
    // 一句话覆盖「不存在」「不是你的」「已经用在评论里了」三种情况：区分它们等于给出
    // 一条探测接口（拿一串 uuid 去试，能回不同错误的就是存在的图）。
    return fail("FORBIDDEN", "这张图片不存在，或已经不能移除了。");
  }

  const removed = await deleteMedia(mediaId);
  if (!removed.ok) return fail("NOT_FOUND", removed.message);

  revalidatePath("/dashboard/files", "layout");

  return ok();
}

/* -------------------------------------------------------------------------- */
/* 作者自助隐藏                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 把一条自己的评论藏起来、或者放回去 —— 用户中心「评论管理」那一页用的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与后台那条（`setCommentStatus`）是两件事
 * ══════════════════════════════════════════════════════════════════════════
 * 那条是**站长**改审核状态，走 `requireEditor`；这条是**作者**改自己那条的可见性，
 * 走 `requireUser`。两个动作改的也不是同一列：那条改 `status`，这条改
 * `hidden_by_author`。混成一个的代价是作者能给自己「通过审核」——
 * 而那正是审核策略要挡的事。
 *
 * ⚠️ **只能改自己的**：`user_id` 取自会话，由服务层写进 `WHERE`。这条入口不接受
 * 「改谁的」这个参数 —— 一个能传别人 id 的隐藏入口，迟早会有人从别处调它。
 *
 * 📌 它幂等：设成它已经是的值也回成功。界面上的开关会被连点，而重发与并发都是常态。
 */
export async function setCommentHiddenAction(input: {
  commentId: string;
  hidden: boolean;
  revision?: number;
}): Promise<ActionResult<{ hidden: boolean }>> {
  const auth = await requireUser();
  if (!auth.ok) return auth;

  const parsed = z.strictObject({
    commentId: z.uuid(), hidden: z.boolean(), revision: z.number().int().positive().max(2_147_483_647).optional(),
  }).safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  if (parsed.data.revision !== undefined) {
    const result = await changeBookReview(parsed.data.commentId, auth.data.id, parsed.data.revision,
      { kind: "hide", hidden: parsed.data.hidden });
    if (!result.ok) return result;
    revalidatePath(`/reading/books/${result.data.slug}`);
    revalidatePath("/account", "layout");
    return ok({ hidden: parsed.data.hidden });
  }
  const result = await setCommentHiddenByAuthor({
    commentId: input.commentId,
    userId: auth.data.id,
    hidden: input.hidden,
  });

  if (!result.ok) return result;

  /*
    ⚠️ 全站重画，而不是只重画评论所在的那一页。

    隐藏会让那条评论从**他人的**视野里消失，而它可能出现在好几处：文章页的评论区、
    瞬息页、账户主页那份自己的评论列表、以及「我的评论」这一页本身。这里拿不到
    「它挂在哪」的全部去处 —— 服务层回的是隐藏结果，不是目标。

    取样点的代价与设置那一侧同一条口径（`invalidateSettings()` 也是全站），而这条
    动作是低频的人工操作，不是热路径。
  */
  revalidatePath("/", "layout");

  return result;
}
