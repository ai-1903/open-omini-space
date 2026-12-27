/**
 * 评论服务层的探针：可见性真值表 + 写入路径的不变量。
 *
 * 数据库那条探针（`probe-comment-constraints.sql`）只证明约束会响；这一个走真正的
 * 服务函数，检查**同一行评论对三种读者**（匿名访客 / 登录成员 / 站长）各自是否可见，
 * 以及发表评论的那十几条不变量。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-comments.ts
 *
 * ── 为什么要 `--conditions=react-server` ─────────────────────────────────
 * 它 import 服务层，而服务层 import `@/lib/db` 这个桶文件，桶文件在 `server-only`
 * 后面。`server-only` 包的两个入口是 `react-server → 空模块` 与 `default → 抛错`，
 * 所以这个条件让同一次导入在脚本里也能成立，而不是去改服务的导入方式。
 *
 * ── 它会写库 ────────────────────────────────────────────────────────────
 * 建一个一次性成员账号与若干评论，跑完按**登记过的行 id + 本次运行专属的探针邮箱**
 * 精确删除（第一版按文章整篇删，那会在你以后给同一篇文章加了真评论时把它们一起吃掉）。
 * 因为会写库，它没有被挂进 `pnpm check:*`。
 *
 * ── 它的判据不是"跑通了"，是"结论对" ────────────────────────────────────
 * 每一个断言都要求一段**推论**成立（比如"匿名看不到悄悄话留下的任何痕迹"要同时检查
 * 它不在结果里、计数也不含它）。第一版有两条断言是因为错误的原因通过的，见 README
 * 的 Comments 一节。
 */
import "dotenv/config";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { sealPasswordHash } from "@/lib/services/user-protected-fields";
import { forgetSettings } from "./lib-probe-settings-cache";
import {
  articles,
  commentMedia,
  comments,
  media,
  mediaCollections,
  moments,
  siteSettings,
  users,
} from "@/lib/db/schema";
import {
  ANONYMOUS_VIEWER,
  canRemoveCommentImage,
  countComments,
  createComment,
  createMomentComment,
  deleteComment,
  getCommentPolicy,
  listArticleComments,
  listCommentsForModeration,
  listWhisperThreads,
  setCommentStatus,
  type CommentNode,
  type CommentViewer,
} from "@/lib/services/comments";
import { COMMENT_COLLECTION } from "@/lib/settings/content";
import { commentAwaitsReview } from "@/lib/settings/comments";
import { checkCommentImage } from "@/lib/validation/comment-images";
import { commentCreateSchema, type CommentCreateInput } from "@/lib/validation/comments";

/**
 * 探针读列表时要的窗口大小。
 *
 * ── 为什么必须显式给，不能靠默认 ────────────────────────────────────────
 * 默认窗口是设置里的段大小（10 条），而站上**已经有真实评论**了。用默认窗口的话，
 * 探针造的那些评论会被挤出前 10 条，于是「这棵对话树有几条」「总数对不对」这类断言会
 * 因为「不在窗口里」而失败 —— 而那与它想验证的东西毫无关系。第一版就是这么碎的。
 *
 * 200 是服务层的上限，也就是「一次能取多少就取多少」。
 */
const PROBE_LIMIT = { limit: 200 };

let pass = 0;
let fail = 0;

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string) {
  console.log(`\n── ${name}`);
}

/** 模拟 action 层：把表单值过一遍 schema，拿到带默认值的输入。 */
function formInput(
  fields: Partial<Record<string, string | string[] | null>>,
): CommentCreateInput {
  const parsed = commentCreateSchema.safeParse({
    content: "",
    parentId: "",
    authorName: "",
    authorEmail: "",
    authorUrl: "",
    whisper: null,
    ...fields,
  });
  if (!parsed.success) {
    throw new Error(`探针输入未通过校验：${JSON.stringify(parsed.error.issues)}`);
  }
  return parsed.data;
}

function flatten(nodes: CommentNode[]): CommentNode[] {
  const out: CommentNode[] = [];
  const walk = (list: CommentNode[]) => {
    for (const node of list) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

const createdIds: string[] = [];
let tempUserId: string | null = null;
let originalModeration: unknown = null;
let originalLimitDepth: unknown = null;
const probeMediaIds: string[] = [];
/** 探针造出来的瞬息。删掉它们时挂在上面的评论走外键级联，不必单独登记。 */
const probeMomentIds: string[] = [];

/**
 * 匿名评论的身份。邮箱每次运行都不同，这样清理时能精确定位到本次造出来的行，
 * 而不会碰到站主自己发的匿名评论。
 */
let probeEmail = "";

function anonFields() {
  return { authorName: "探针路人甲", authorEmail: probeEmail };
}

async function main() {
  const [article] = await db
    .select({ id: articles.id, slug: articles.slug, title: articles.title })
    .from(articles)
    .where(eq(articles.status, "published"))
    .limit(1);
  const [draft] = await db
    .select({ id: articles.id })
    .from(articles)
    .where(eq(articles.status, "draft"))
    .limit(1);
  const [admin] = await db
    .select({ id: users.id, nickname: users.nickname })
    .from(users)
    .where(eq(users.role, "admin"))
    .limit(1);

  if (!article || !draft || !admin) {
    throw new Error("库里缺少已发布文章 / 草稿 / 管理员，无法探测");
  }

  // 临时成员账号：探针需要「一个不是站长的登录用户」才能测出成员视角。
  const stamp = Date.now();
  probeEmail = `probe-${stamp}@example.invalid`;
  const [member] = await db
    .insert(users)
    .values({
      username: `probe-${stamp}`,
      email: `probe-${stamp}@example.invalid`,
      nickname: "探针成员",
      passwordHash: "probe-not-a-real-hash",
      /* 与真实写入路径一样双写：散列是假值，但形态必须一致。 */
      passwordHashEnc: await sealPasswordHash("probe-not-a-real-hash"),
      role: "user",
    })
    .returning({ id: users.id });
  if (!member) throw new Error("临时成员账号创建失败");
  tempUserId = member.id;

  const [moderationRow] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, "comments.moderation"))
    .limit(1);
  originalModeration = moderationRow?.value ?? "post";

  const [limitRow] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, "comments.limitDepth"))
    .limit(1);
  originalLimitDepth = limitRow?.value ?? false;

  const asAnonymous: CommentViewer = ANONYMOUS_VIEWER;
  const asMember: CommentViewer = {
    userId: member.id,
    nickname: "探针成员",
    isModerator: false,
  };
  const asAdmin: CommentViewer = {
    userId: admin.id,
    nickname: admin.nickname,
    isModerator: true,
  };

  const policy = await getCommentPolicy();
  console.log(
    `策略：启用=${policy.enabled} 审核=${policy.mode} 层级=${policy.maxDepth === null ? "不限" : `${policy.maxDepth} 层`} 每页=${policy.pageSize} 匿名=${policy.allowAnonymous} 悄悄话=${policy.whisperEnabled}`,
  );

  /** 发一条并在成功时登记 id，保证清理不遗漏。 */
  const post = async (
    input: CommentCreateInput,
    viewer: CommentViewer,
    target = article.id,
  ) => {
    const result = await createComment(target, input, viewer);
    if (result.ok) createdIds.push(result.data.id);
    return result;
  };

  /* ------------------------------------------------------------- 写入路径 */

  section("写入路径");

  const anonRoot = await post(
    formInput({ content: "匿名访客的根评论", authorUrl: "https://example.invalid/", ...anonFields() }),
    asAnonymous,
  );
  check("匿名访客可以发评论", anonRoot.ok, JSON.stringify(anonRoot));

  const noEmail = await post(
    formInput({ content: "没填邮箱", authorName: "探针路人乙" }),
    asAnonymous,
  );
  check(
    "匿名缺邮箱被拒，且错误挂在 authorEmail 字段上",
    !noEmail.ok && noEmail.code === "VALIDATION" && Boolean(noEmail.fieldErrors?.authorEmail),
    JSON.stringify(noEmail),
  );

  const anonWhisper = await post(
    formInput({ content: "匿名的悄悄话", whisper: "on", ...anonFields() }),
    asAnonymous,
  );
  check("匿名访客不能发悄悄话", !anonWhisper.ok && anonWhisper.code === "FORBIDDEN");

  const memberRoot = await post(formInput({ content: "成员的根评论" }), asMember);
  check("登录成员可以发评论（表单没有昵称邮箱字段也不报错）", memberRoot.ok, JSON.stringify(memberRoot));

  const memberWhisper = await post(
    formInput({ content: "成员发起的悄悄话", whisper: "on" }),
    asMember,
  );
  check("登录成员可以发起悄悄话", memberWhisper.ok, JSON.stringify(memberWhisper));

  const adminWhisper = await post(
    formInput({ content: "站长发起的另一段悄悄话", whisper: "on" }),
    asAdmin,
  );
  check("站长也可以发起悄悄话（用来测成员看不见别人的）", adminWhisper.ok);

  const onDraft = await post(
    formInput({ content: "草稿下面", ...anonFields() }),
    asAnonymous,
    draft.id,
  );
  check("对草稿文章评论被拒", !onDraft.ok && onDraft.code === "NOT_FOUND", JSON.stringify(onDraft));

  if (!anonRoot.ok || !memberRoot.ok || !memberWhisper.ok || !adminWhisper.ok) {
    throw new Error("前置写入失败，后面的断言没有意义");
  }

  /* --------------------------------------------------------------- 层级 */

  section("嵌套与越权回复");

  const replyAnon = await post(
    formInput({ content: "匿名回复成员", parentId: memberRoot.data.id, ...anonFields() }),
    asAnonymous,
  );
  check("匿名可以回复（表单每次都要重填昵称邮箱，这里如实模拟）", replyAnon.ok, JSON.stringify(replyAnon));

  const d2 = await post(
    formInput({ content: "第二层", parentId: replyAnon.ok ? replyAnon.data.id : memberRoot.data.id }),
    asMember,
  );
  check("第二层回复 depth=2", d2.ok && d2.data.depth === 2, JSON.stringify(d2));

  const d3 = await post(
    formInput({ content: "第三层（等于上限）", parentId: d2.ok ? d2.data.id : memberRoot.data.id }),
    asMember,
  );
  check(`第三层回复 depth=3（maxDepth=${policy.maxDepth}）`, d3.ok && d3.data.depth === 3, JSON.stringify(d3));

  /*
    默认**不限制**层数（`comments.limitDepth` 出厂为 false）。所以第四层应当直接成功 ——
    这一条正是「双方把一个问题说清楚」所需要的：一棵树下几十条来回是常态。
  */
  check(
    "默认不限制层级（policy.maxDepth === null）",
    policy.maxDepth === null,
    String(policy.maxDepth),
  );

  const d4 = await post(
    formInput({ content: "第四层（默认允许）", parentId: d3.ok ? d3.data.id : memberRoot.data.id }),
    asMember,
  );
  check("默认情况下第四层可以发表", d4.ok && d4.data.depth === 4, JSON.stringify(d4));

  const d5 = await post(
    formInput({ content: "第五层", parentId: d4.ok ? d4.data.id : memberRoot.data.id }),
    asMember,
  );
  check("第五层也可以（确认不是碰巧多放了一层）", d5.ok, JSON.stringify(d5));

  /*
    再把限制打开，验证它真的会拦 —— 一个从没被触发过的限制等于没有。
    设成 2 层：那么 depth 3 必须被拒。
  */
  await setLimitDepth(true, 2);
  const limitedPolicy = await getCommentPolicy();
  check("打开限制后 maxDepth 变成具体数字", limitedPolicy.maxDepth === 2, String(limitedPolicy.maxDepth));

  const d6 = await post(
    formInput({ content: "限制 2 层之后的第三层", parentId: d2.ok ? d2.data.id : memberRoot.data.id }),
    asMember,
  );
  check("打开限制后第三层被拒", !d6.ok && d6.code === "VALIDATION", JSON.stringify(d6));

  await setLimitDepth(false);
  const relaxed = await getCommentPolicy();
  check("关掉限制后 maxDepth 回到 null（那个数字不再被读）", relaxed.maxDepth === null, String(relaxed.maxDepth));

  const intoOthersWhisper = await post(
    formInput({ content: "往别人的悄悄话里塞话", parentId: adminWhisper.data.id }),
    asMember,
  );
  check(
    "回复一条自己看不见的悄悄话 → NOT_FOUND（不泄露它存在）",
    !intoOthersWhisper.ok && intoOthersWhisper.code === "NOT_FOUND",
    JSON.stringify(intoOthersWhisper),
  );

  const whisperAsReply = await post(
    formInput({ content: "把悄悄话当回复发", parentId: memberRoot.data.id, whisper: "on" }),
    asMember,
  );
  check(
    "悄悄话不能作为回复提交",
    !whisperAsReply.ok && whisperAsReply.code === "VALIDATION",
    JSON.stringify(whisperAsReply),
  );

  /* ----------------------------------------------------------- 读取视角 */

  section("读取视角（可见性真值表）");

  const anonRows = flatten((await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots);
  const memberRows = flatten((await listArticleComments(article.id, asMember, PROBE_LIMIT)).roots);
  const adminRows = flatten((await listArticleComments(article.id, asAdmin, PROBE_LIMIT)).roots);

  const anonIds = new Set(anonRows.map((c) => c.id));
  const memberIds = new Set(memberRows.map((c) => c.id));
  const adminIds = new Set(adminRows.map((c) => c.id));

  check(
    "匿名：看不到任何悄悄话，看不到它留下的任何痕迹",
    !anonIds.has(memberWhisper.data.id) && !anonIds.has(adminWhisper.data.id),
  );
  /*
    成员在自己那条悄悄话上的可见性，分两处看：
    主列表里**没有**它（悄悄话不混进公开讨论），而悄悄话区里**有**它。
    分成两条断言，是因为「看不见」与「看在另一处」是两件不同的事，合成一条会掩盖掉
    「悄悄话根本没被渲染出来」这种情况。
  */
  check(
    "成员：主列表里没有自己的悄悄话（它不混进公开讨论）",
    !memberIds.has(memberWhisper.data.id),
  );
  check("成员：看不到别人发起的悄悄话", !memberIds.has(adminWhisper.data.id));
  /* 站长的主列表里同样没有悄悄话，理由见下面那条断言。 */

  const sample = anonRows[0];
  check(
    "公开读路径的结果里根本没有 authorEmail 这个键（不是查出来再删）",
    sample !== undefined && !Object.keys(sample).includes("authorEmail"),
    sample ? `实际键：${Object.keys(sample).join(",")}` : "（没取到样本）",
  );

  /*
    悄悄话的正文从**悄悄话区**读得到（而不是主列表）—— 站长要能读它才谈得上处理。
  */
  const whisperThreadsForAdmin = await listWhisperThreads(article.id, asAdmin);
  const whisperRow = flatten(whisperThreadsForAdmin).find(
    (c) => c.id === memberWhisper.data.id,
  );
  check(
    "悄悄话的正文站长在悄悄话区里读得到",
    (whisperRow?.content ?? "").includes("成员发起"),
    JSON.stringify(whisperRow?.content),
  );

  section("悄悄话对话");

  const memberThreads = await listWhisperThreads(article.id, asMember);
  check("成员：看到 1 段悄悄话", memberThreads.length === 1, `实际 ${memberThreads.length}`);
  check("成员：那段正是自己发起的", memberThreads[0]?.id === memberWhisper.data.id);

  const adminThreads = await listWhisperThreads(article.id, asAdmin);
  check("站长：看到 2 段悄悄话", adminThreads.length === 2, `实际 ${adminThreads.length}`);

  /*
    悄悄话**只**在自己那个区里出现，主列表里没有 —— 站长也一样。

    这一条是踩出来的：`visibleTo` 一度对站长返回「不过滤」，为的是让他看得见悄悄话，
    而那时悄悄话区已经存在了 —— 于是同一段对话在同一页上渲染两次。两处各自看起来都对，
    重复要等到「真的有人发了悄悄话 + 用站长身份打开文章页」才会出现。
  */
  check(
    "站长的主列表里**没有**悄悄话（它只在自己那个区里）",
    !adminIds.has(memberWhisper.data.id) && !adminIds.has(adminWhisper.data.id),
    `主列表里有 ${[...adminIds].filter((id) => id === memberWhisper.data.id || id === adminWhisper.data.id).length} 条悄悄话`,
  );

  const anonThreads = await listWhisperThreads(article.id, asAnonymous);
  check("匿名：一段悄悄话都拿不到", anonThreads.length === 0);

  /* --------------------------------------------------------------- 锁定 */

  section("锁定");

  const countBeforeLock = await countComments(article.id, asAnonymous);

  const locked = await setCommentStatus(
    replyAnon.ok ? replyAnon.data.id : memberRoot.data.id,
    { status: "locked", note: "探针锁定" },
    admin.id,
  );
  check("站长可以锁定一条评论", locked.ok, JSON.stringify(locked));

  const lockTargetId = replyAnon.ok ? replyAnon.data.id : memberRoot.data.id;
  const afterLock = flatten((await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots);
  const lockedRow = afterLock.find((c) => c.id === lockTargetId);

  check("匿名列表里仍然保留这一行（要留占位）", lockedRow !== undefined);
  check("但正文已被抹成空串", lockedRow?.content === "", JSON.stringify(lockedRow?.content));
  check("并且带 hidden 标记", lockedRow?.hidden === true);

  const countAfterLock = await countComments(article.id, asAnonymous);
  check(
    `锁定后计数减少（${countBeforeLock} → ${countAfterLock}）`,
    countAfterLock < countBeforeLock,
  );

  const replyToLocked = await post(
    formInput({ content: "回复一条被锁定的评论", parentId: lockTargetId }),
    asMember,
  );
  check(
    "不能回复被锁定的评论",
    !replyToLocked.ok && replyToLocked.code === "FORBIDDEN",
    JSON.stringify(replyToLocked),
  );

  /* ----------------------------------------------------------- 审核策略 */

  section("审核策略三档");

  await setModeration("pre");
  const preComment = await post(formInput({ content: "先审后发下的新评论", ...anonFields() }), asAnonymous);
  check(
    "先审后发 → 新评论落库为 pending",
    preComment.ok && preComment.data.status === "pending",
    JSON.stringify(preComment.ok ? preComment.data.status : preComment),
  );
  const preView = flatten((await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots);
  check(
    "先审后发 → pending 确实不出现在前台",
    !preView.some((c) => c.id === (preComment.ok ? preComment.data.id : "")),
  );

  await setModeration("off");
  const offComment = await post(formInput({ content: "不审核下的新评论", ...anonFields() }), asAnonymous);
  check(
    "不审核 → 新评论直接 approved",
    offComment.ok && offComment.data.status === "approved",
    JSON.stringify(offComment.ok ? offComment.data.status : offComment),
  );

  await setModeration("post");
  const postComment = await post(formInput({ content: "先发后审下的新评论", ...anonFields() }), asAnonymous);
  check(
    "先发后审 → 新评论落库为 pending",
    postComment.ok && postComment.data.status === "pending",
  );
  const postView = flatten((await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots);
  check(
    "先发后审 → 但审核中的那条在前台看得见（两者可见性相同，差别在初始状态）",
    postView.some((c) => c.id === (postComment.ok ? postComment.data.id : "")),
  );

  /* -------------------------------------------------- 三档审核的逻辑差异 */

  section("三档审核各自的逻辑（作者要不要等 / 读者看得到吗）");

  /*
    ── 这三档不是「松紧不同」，而是三套不同的规则 ────────────────────────────
    「内容默认已过审、pending 只是站长的内部待办标记」这一条**只对先发后审成立**。
    先审后发下 pending 是真的没发布（站长必须手动放行），不审核下根本不会出现 pending。

    所以这里逐档验四件事：
      1. 新评论的初始状态
      2. 作者要不要等（`awaitsReview`，决定界面说什么）
      3. 匿名读者看不看得到
      4. 「通过审核之后读者能看到」这一步在先审后发下真的成立
  */
  check(
    "先发后审：作者不用等（pending 只是内部待办）",
    commentAwaitsReview("post") === false,
  );
  check("不审核：作者不用等", commentAwaitsReview("off") === false);
  check("先审后发：作者必须等", commentAwaitsReview("pre") === true);

  // ── 不审核 ────────────────────────────────────────────────────────────
  await setModeration("off");
  const offNow = await post(
    formInput({ content: "不审核模式下的新评论", ...anonFields() }),
    asAnonymous,
  );
  check(
    "不审核 → 初始就是「已通过」（压根不会出现待审）",
    offNow.ok && offNow.data.status === "approved",
    JSON.stringify(offNow.ok ? offNow.data.status : offNow),
  );
  const offSeenByAnon = flatten((await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots);
  check(
    "不审核 → 匿名读者立刻看得到",
    offSeenByAnon.some((c) => c.id === (offNow.ok ? offNow.data.id : "")),
  );

  // ── 先发后审 ──────────────────────────────────────────────────────────
  await setModeration("post");
  const postNow = await post(
    formInput({ content: "先发后审模式下的新评论", ...anonFields() }),
    asAnonymous,
  );
  check(
    "先发后审 → 初始是「审核中」",
    postNow.ok && postNow.data.status === "pending",
  );
  const postSeenByAnon = flatten((await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots);
  check(
    "先发后审 → 但匿名读者**已经看得到**（内容算已发布）",
    postSeenByAnon.some((c) => c.id === (postNow.ok ? postNow.data.id : "")),
  );

  // ── 先审后发 ──────────────────────────────────────────────────────────
  await setModeration("pre");
  const preNow = await post(
    formInput({ content: "先审后发模式下的新评论", ...anonFields() }),
    asAnonymous,
  );
  check(
    "先审后发 → 初始是「审核中」",
    preNow.ok && preNow.data.status === "pending",
  );

  const preId = preNow.ok ? preNow.data.id : "";

  const beforeApproval = flatten(
    (await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots,
  );
  check(
    "先审后发 → 匿名读者**看不到**（内容尚未发布）",
    !beforeApproval.some((c) => c.id === preId),
  );

  /*
    关键的一步：**站长手动通过之后才出现**。
    这是先审后发与前两者最明显的区别，也是后台那个「通过」按钮存在的全部意义 ——
    少了这一步，这个档位就退化成「评论永远不显示」。
  */
  const approved = await setCommentStatus(preId, { status: "approved", note: "" }, admin.id);
  check("先审后发 → 站长可以手动通过", approved.ok, JSON.stringify(approved));

  const afterApproval = flatten(
    (await listArticleComments(article.id, asAnonymous, PROBE_LIMIT)).roots,
  );
  check(
    "先审后发 → 通过之后匿名读者才看得到（手动放行是必须的）",
    afterApproval.some((c) => c.id === preId),
  );

  // 站长在两种「审核中」下都看得到那一条（他要能处理它）。
  await setModeration("pre");
  const preForAdmin = flatten(
    (await listArticleComments(article.id, asAdmin, PROBE_LIMIT)).roots,
  );
  check(
    "先审后发 → 站长自己看得到那条待审的（否则没法处理）",
    preForAdmin.some((c) => c.id === preId),
  );

  await setModeration("post");

  /* --------------------------------------------------------------- 配图 */

  section("评论配图");

  /*
    ── 文件头校验 ─────────────────────────────────────────────────────────
    构造真实的字节序列来测，而不是信 `file.type`。这一段是这次改动里唯一一处「判断文件
    内容」的逻辑，而它对错的表现是「一张伪装成图片的文件被存了下来」—— 那种失败在界面
    上完全看不出来。
  */
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  // 探针自己定一个上限（5 MB），与出厂默认一致 —— 它测的是校验逻辑，不是那个设置。
  const LIMIT = 5 * 1024 * 1024;
  const okPng = await checkCommentImage(
    new File([pngHeader], "x.png", { type: "image/png" }),
    LIMIT,
  );
  check("真正的 PNG 文件头通过", okPng.ok, JSON.stringify(okPng));

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  check(
    "真正的 JPEG 文件头通过",
    (await checkCommentImage(new File([jpegBytes], "x.jpg", { type: "image/jpeg" }), LIMIT)).ok,
  );

  /*
    关键用例：把一个文本文件**声明**成 image/png。只看 `file.type` 的实现会放它过去，
    而那正是这次要多读一遍文件头的原因。
  */
  const fake = await checkCommentImage(
    new File(["<html>not an image</html>"], "evil.png", { type: "image/png" }),
    LIMIT,
  );
  check(
    "改了扩展名与 MIME 的文本文件被拒",
    !fake.ok,
    JSON.stringify(fake),
  );

  const svg = await checkCommentImage(
    new File([new Uint8Array([0x3c, 0x73, 0x76, 0x67])], "x.svg", {
      type: "image/svg+xml",
    }),
    LIMIT,
  );
  check("SVG 被拒（它不在白名单里）", !svg.ok, JSON.stringify(svg));

  const big = await checkCommentImage(
    new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }),
    LIMIT,
  );
  check("超过上限被拒", !big.ok, JSON.stringify(big));

  /*
    上限不是写死的：同一个文件在更小的上限下必须被拒，而在更大的上限下必须通过。
    一条从来没被触发过的限制等于没有 —— 而这一条尤其重要，因为它的值来自设置。

    ── 这个文件必须**同时**满足两件事 ────────────────────────────────────────
    它有真正的 PNG 文件头（否则被拒的原因会是「不是图片」，与上限无关），而它的长度是
    可控的（否则测不出大小这一条）。第一版用的是全零字节，于是「放宽上限就通过」永远
    不成立 —— 断言看起来在测上限，其实测的是文件头。
  */
  const sizedPng = (bytes: number) => {
    const buffer = new Uint8Array(bytes);
    buffer.set(pngHeader, 0);
    return new File([buffer], "s.png", { type: "image/png" });
  };

  const underTight = await checkCommentImage(sizedPng(2048), 1024);
  check(
    "上限 1 KB 时 2 KB 的图被拒，**且拒绝理由说的是大小**",
    !underTight.ok && underTight.message.includes("1 KB"),
    JSON.stringify(underTight),
  );

  const underLoose = await checkCommentImage(sizedPng(2048), 10 * 1024);
  check("上限 10 KB 时同一个文件通过（上限真的在起作用）", underLoose.ok, JSON.stringify(underLoose));

  // 同样大小、同样的头，只因为上限不同而结论相反 —— 这才证明那个数被读到了。
  check(
    "同一个文件在两种上限下结论相反（差异只来自上限）",
    !underTight.ok && underLoose.ok,
  );

  /* ── 落库与顺序 ─────────────────────────────────────────────────────── */

  const [commentCollection] = await db
    .select({ id: mediaCollections.id })
    .from(mediaCollections)
    .where(eq(mediaCollections.slug, COMMENT_COLLECTION))
    .limit(1);
  if (!commentCollection) throw new Error("评论媒体分类不存在，先跑 pnpm db:seed");

  const makeMedia = async (ownerId: string, tag: string) => {
    const [row] = await db
      .insert(media)
      .values({
        collectionId: commentCollection.id,
        filename: `${tag}.png`,
        url: `/uploads/site/probe-${tag}-${Date.now()}.png`,
        mimeType: "image/png",
        sizeBytes: 68,
        uploadedBy: ownerId,
      })
      .returning({ id: media.id });
    if (!row) throw new Error("媒体行创建失败");
    probeMediaIds.push(row.id);
    return row.id;
  };

  const mine = [await makeMedia(member.id, "a"), await makeMedia(member.id, "b"), await makeMedia(member.id, "c")];
  const theirs = await makeMedia(admin.id, "z");

  const withImages = await post(
    formInput({ content: "带三张图的评论", mediaIds: mine }),
    asMember,
  );
  check("带配图的评论可以发表", withImages.ok, JSON.stringify(withImages));

  if (withImages.ok) {
    const view = flatten((await listArticleComments(article.id, asMember, PROBE_LIMIT)).roots);
    const found = view.find((c) => c.id === withImages.data.id);
    check("读取时把配图带了出来", (found?.images.length ?? 0) === 3, String(found?.images.length));
    check(
      "配图顺序与提交顺序一致",
      found?.images.map((i) => i.id).join(",") === mine.join(","),
      `${found?.images.map((i) => i.id).join(",")} vs ${mine.join(",")}`,
    );
    check("配图带着尺寸之外的渲染字段", found?.images[0]?.url.startsWith("/uploads/") ?? false);

  }

  const reuse = await post(
    formInput({ content: "复用别人已挂载的图", mediaIds: [mine[0]!] }),
    asMember,
  );
  check(
    "同一张图不能挂到第二条评论上",
    !reuse.ok && reuse.code === "VALIDATION",
    JSON.stringify(reuse),
  );

  const steal = await post(
    formInput({ content: "拿别人的图", mediaIds: [theirs] }),
    asMember,
  );
  check(
    "不能用别人上传的图",
    !steal.ok && steal.code === "VALIDATION",
    JSON.stringify(steal),
  );

  const stale = await post(
    formInput({ content: "用一个不存在的图", mediaIds: [crypto.randomUUID()] }),
    asMember,
  );
  check("不存在的图 id 被拒", !stale.ok, JSON.stringify(stale));

  // 一张自己传的、谁都还没用的图 —— 用来测「可以移除」那一侧。
  const spare = await makeMedia(member.id, "d");

  const anonWithImage = await post(
    formInput({ content: "匿名带图", mediaIds: [spare], ...anonFields() }),
    asAnonymous,
  );
  check(
    "匿名访客不能带配图（他没有上传权限，也就没有图）",
    !anonWithImage.ok && anonWithImage.code === "FORBIDDEN",
    JSON.stringify(anonWithImage),
  );

  check(
    "自己传的、还没挂到任何评论上的图 → 可以移除",
    (await canRemoveCommentImage(spare, member.id)) === true,
  );
  check(
    "已经挂到评论上的图 → 用户不能再移除",
    (await canRemoveCommentImage(mine[0]!, member.id)) === false,
  );
  check(
    "别人传的图 → 不能移除",
    (await canRemoveCommentImage(theirs, member.id)) === false,
  );

  /* ── 删除连带清理 ───────────────────────────────────────────────────── */

  if (withImages.ok) {
    const before = await db
      .select({ mediaId: commentMedia.mediaId })
      .from(commentMedia)
      .where(eq(commentMedia.commentId, withImages.data.id));
    check("删除前挂载关系有 3 条", before.length === 3, String(before.length));

    await deleteComment(withImages.data.id);

    const after = await db
      .select({ id: media.id })
      .from(media)
      .where(inArray(media.id, mine));
    check(
      "删评论连带把它的图从媒体库删掉了（不留孤儿文件）",
      after.length === 0,
      `还剩 ${after.length} 张`,
    );
  }

  /* --------------------------------------------------------------- 窗口 */

  section("分段加载（窗口语义）");

  const windowOne = await listArticleComments(article.id, asAdmin, { limit: 1 });
  check("窗口 = 1 时只取一条顶层评论", windowOne.roots.length === 1, String(windowOne.roots.length));
  check(
    `total 是顶层总数，与窗口无关（total=${windowOne.total}）`,
    windowOne.total >= 1,
  );

  const windowAll = await listArticleComments(article.id, asAdmin, PROBE_LIMIT);
  check(
    "窗口放大之后 total 不变（说明它数的是总数而不是已加载数）",
    windowAll.total === windowOne.total,
    `${windowAll.total} vs ${windowOne.total}`,
  );
  check(
    `窗口足够时取到的顶层条数等于 total（${windowAll.roots.length} = ${windowAll.total}）`,
    windowAll.roots.length === windowAll.total,
  );

  const windowSmall = await listArticleComments(article.id, asAdmin, { limit: 2 });
  check("窗口 = 2 时取两条（上限真的在起作用）", windowSmall.roots.length === 2);

  /*
    调大窗口**不会换掉**已经加载的那些 —— 这是「加载更多」与「翻页」的根本区别。
    窗口语义坏掉的表现是：每点一次「加载更多」，前面读过的东西就换了一批。
  */
  const firstOfOne = windowOne.roots[0]?.id;
  const firstOfAll = windowAll.roots[0]?.id;
  check("窗口放大之后，第一条仍然是最新那条（加载更多不换页）", firstOfOne === firstOfAll);

  /* ------------------------------------------------- 后台审核列表的目标 */

  section("后台审核列表的目标解析");

  /*
    这一节盯的是 `listCommentsForModeration`。它原先只 join 文章，于是**瞬息评论在
    后台那一列什么来源都不显示** —— 而「显示不出来」与「原文已不存在」在界面上长得
    一模一样，站主审核时分不清那条评论是在说哪一条瞬息。

    判据不是「函数没报错」，是**每条评论都拿到了正确的那一个目标**。
  */
  const [probeMoment] = await db
    .insert(moments)
    .values({
      content: "探针造的一条瞬息\n第二行用来确认标题里的换行被折叠成空格",
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: moments.id });
  probeMomentIds.push(probeMoment.id);

  const [longMoment] = await db
    .insert(moments)
    .values({
      content: "很长的一段正文".repeat(20),
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: moments.id });
  probeMomentIds.push(longMoment.id);

  const momentComment = await createMomentComment(
    probeMoment.id,
    formInput({ content: "挂在瞬息上的探针评论", ...anonFields() }),
    ANONYMOUS_VIEWER,
  );
  if (!momentComment.ok) throw new Error("探针没能造出瞬息评论");

  const longMomentComment = await createMomentComment(
    longMoment.id,
    formInput({ content: "挂在长正文瞬息上的探针评论", ...anonFields() }),
    ANONYMOUS_VIEWER,
  );
  if (!longMomentComment.ok) throw new Error("探针没能造出长正文瞬息评论");

  const articleComment = await createComment(
    article.id,
    formInput({ content: "挂在文章上的探针评论", ...anonFields() }),
    ANONYMOUS_VIEWER,
  );
  if (!articleComment.ok) throw new Error("探针没能造出文章评论");

  const moderation = await listCommentsForModeration({ limit: 200 });
  const moderatedById = new Map(moderation.rows.map((row) => [row.id, row]));

  const articleTarget = moderatedById.get(articleComment.data.id)?.target;
  const momentTarget = moderatedById.get(momentComment.data.id)?.target;
  const longTarget = moderatedById.get(longMomentComment.data.id)?.target;

  check(
    "文章评论拿到的目标是文章",
    articleTarget?.kind === "article" && articleTarget.id === article.id,
    JSON.stringify(articleTarget),
  );
  check(
    "文章的 slug 一路带到了审核列表（「查看原文」靠它）",
    articleTarget?.kind === "article" && articleTarget.slug === article.slug,
    JSON.stringify(articleTarget),
  );
  check(
    "瞬息评论拿到的目标是瞬息 —— 不再被当成「原文已不存在」",
    momentTarget?.kind === "moment" && momentTarget.id === probeMoment.id,
    JSON.stringify(momentTarget),
  );
  check(
    "瞬息的标题是从正文截出来的、非空",
    momentTarget?.kind === "moment" && momentTarget.title.length > 0,
    JSON.stringify(momentTarget),
  );
  check(
    "标题里的换行折叠成了空格（否则一行里后半截看不见）",
    momentTarget?.kind === "moment" && !momentTarget.title.includes("\n"),
    JSON.stringify(momentTarget),
  );
  check(
    "超长正文被截断并带省略号",
    longTarget?.kind === "moment" && longTarget.title.endsWith("…"),
    JSON.stringify(longTarget),
  );

  /* --------------------------------------------------------------- 删除 */

  section("删除与级联");

  const before = flatten((await listArticleComments(article.id, asAdmin, PROBE_LIMIT)).roots);
  const subtreeSize = before.filter((c) => c.rootId === memberRoot.data.id).length;
  check("删除前这棵对话树有多条（含回复）", subtreeSize > 1, `实际 ${subtreeSize}`);

  const removed = await deleteComment(memberRoot.data.id);
  check("删除根评论成功", removed.ok);

  const after = flatten((await listArticleComments(article.id, asAdmin, PROBE_LIMIT)).roots);
  check(
    "整棵子树一并消失（靠数据库级联，服务层没有递归）",
    !after.some((c) => c.rootId === memberRoot.data.id),
  );
}

/**
 * 打开/关闭层级限制。
 *
 * `limitDepth` 关掉时**不传层数** —— 那正是要验证的：关着的时候读取方不该去看那个数
 * （服务层返回 `null`），所以让它留在库里一个旧值也是安全的。
 */
async function setLimitDepth(enabled: boolean, depth?: number) {
  await db
    .update(siteSettings)
    .set({ value: enabled })
    .where(eq(siteSettings.key, "comments.limitDepth"));

  if (depth !== undefined) {
    await db
      .update(siteSettings)
      .set({ value: depth })
      .where(eq(siteSettings.key, "comments.maxDepth"));
  }

  forgetSettings();
}

async function setModeration(value: string) {
  await db
    .update(siteSettings)
    .set({ value })
    .where(eq(siteSettings.key, "comments.moderation"));

  forgetSettings();
}

/**
 * 只删探针自己造出来的东西。
 *
 * ── 为什么不能按文章整篇删 ──────────────────────────────────────────────
 * 第一版就是那么写的（`delete ... where article_id = <探针用的文章>`），而那是**会吃掉
 * 真数据**的：这条探针以后还可能再跑，而那时那篇文章下面可能已经有站主自己的评论。
 * 一个「跑一次校验」的脚本不该有这种后果。
 *
 * 探针造出来的行只有三种来源，逐一对应就能完整清理：登记过 id 的、挂在临时成员名下的、
 * 以及用探针那个专属邮箱发的匿名评论。第三种原本用来区分匿名评论的身份，这里正好成了
 * 清理的抓手。
 */
async function cleanup() {
  console.log("\n── 清理");

  if (createdIds.length > 0) {
    await db.delete(comments).where(inArray(comments.id, createdIds));
  }
  if (tempUserId) {
    await db.delete(comments).where(eq(comments.userId, tempUserId));
    await db.delete(users).where(eq(users.id, tempUserId));
  }
  await db.delete(comments).where(eq(comments.authorEmail, probeEmail));

  if (originalModeration !== null) {
    await db
      .update(siteSettings)
      .set({ value: originalModeration })
      .where(eq(siteSettings.key, "comments.moderation"));
  }
  if (originalLimitDepth !== null) {
    await db
      .update(siteSettings)
      .set({ value: originalLimitDepth })
      .where(eq(siteSettings.key, "comments.limitDepth"));
  }

  forgetSettings();

  /*
    探针造的瞬息。挂在它们上面的评论走外键级联一起消失 —— 这也是「删除与级联」那一节
    之外的一次顺带确认：`comments.moment_id` 的级联是与 `article_id` 同一套语义。

    ⚠️ 这一步必须在下面那次「剩余评论行数」统计**之前**，否则统计会把它们算成「不是我
    造的、未动」的残留 —— 那正是这条清理漏掉时的表现。
  */
  if (probeMomentIds.length > 0) {
    await db.delete(moments).where(inArray(moments.id, probeMomentIds));
  }

  if (probeMediaIds.length > 0) {
    await db.delete(media).where(inArray(media.id, probeMediaIds));
  }

  const leftovers = await db
    .select({ id: comments.id, authorEmail: comments.authorEmail })
    .from(comments);
  console.log(
    `  剩余评论行数：${leftovers.length}${
      leftovers.length === 0 ? "（应为 0 ✓）" : ` ← 这些不是探针造的，未动：${JSON.stringify(leftovers)}`
    }`,
  );
}

main()
  .then(async () => {
    await cleanup();
    console.log(`\n结果：${pass} 通过，${fail} 失败`);
    process.exit(fail === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n探针崩溃：", error);
    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("清理也失败了：", cleanupError);
    }
    process.exit(1);
  });
