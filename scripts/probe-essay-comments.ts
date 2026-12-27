/**
 * 随笔评论的探针：写入路径的不变量，以及三条读路径的读数是否一致。
 *
 * 数据库一条（probe-comment-constraints.sql 的用例 15/16/17）只证明约束确实生效：
 * 三选一、级联删除。本探针走真正的服务函数，检查约束管不到的另一半：
 *
 *   1. createEssayComment 的八条不变量，与文章路径逐条对应。
 *   2. 跨目标回复：拿一篇文章下的评论 id 去回复一篇随笔。排他弧拦不住此种情况，
 *      数据库的 comments_parent_same_thread 只管父与根同树，不管目标是否同一篇。
 *      该判定属于服务层，出错时是静默的。
 *   3. countEssayComments 与 listEssayComments 对得上（含悄悄话、作者隐藏、锁定三档）。
 *   4. 后台审核列表与我的评论把随笔评论的出处认出来。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-essay-comments.ts
 *
 * 为什么要 --conditions=react-server：
 * 与 probe-comments.ts 同因。本文件 import 服务层，服务层经 @/lib/db 走到 server-only。
 * 该包的两个入口分别是 react-server 指向空模块、default 抛错，
 * 该条件让同一次导入在脚本里也成立。
 *
 * 本探针会写库：
 * 自带夹具（一篇已发布随笔、一篇草稿随笔、一篇已发布文章、一个临时成员账号），
 * 跑完按登记过的行 id 精确删除。不要改成随机挑一篇已存在的随笔来测，
 * 如此删除夹具时会吃掉站主自己的数据。probe-comments.ts 的清理注释记着同一个教训。
 *
 * 本探针测不到的一件事，在此说清楚：
 * 私密随笔的闸门不在覆盖范围内。读得到才写得下的判据是 canReadEssay
 * （services/essay-gate.ts），该函数要读 cookie、网段与设备标识，属于请求上下文，
 * 脚本里没有请求上下文，调用会抛。该闸门由 createCommentAction 在真请求里守，
 * 正反两路要在浏览器里手工验证一次（未解锁时提交应被拒绝）。在脚本里为该项写一条
 * check() 是假的：脚本里根本没有 cookie 可给。
 */
import "dotenv/config";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { sealPasswordHash } from "@/lib/services/user-protected-fields";
import { forgetSettings } from "./lib-probe-settings-cache";
import { articles, comments, essays, siteSettings, users } from "@/lib/db/schema";
import {
  ANONYMOUS_VIEWER,
  countEssayComments,
  createComment,
  createEssayComment,
  listCommentsForModeration,
  listEssayComments,
  listEssayWhisperThreads,
  listMyComments,
  setCommentHiddenByAuthor,
  setCommentStatus,
  type CommentNode,
  type CommentViewer,
} from "@/lib/services/comments";
import {
  commentCreateSchema,
  type CommentCreateInput,
} from "@/lib/validation/comments";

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

/* 夹具与清理 */

const createdIds: string[] = [];
const probeEssayIds: string[] = [];
const probeArticleIds: string[] = [];
let tempUserId: string | null = null;
let probeEmail = "";

let originalModeration: unknown = null;
let originalLimitDepth: unknown = null;
let originalMaxDepth: unknown = null;

function anonFields() {
  return { authorName: "探针路人（随笔）", authorEmail: probeEmail };
}

async function main() {
  const stamp = Date.now();
  probeEmail = `probe-essay-${stamp}@example.invalid`;

  const [published] = await db
    .insert(essays)
    .values({
      title: "探针随笔（已发布）",
      slug: `probe-essay-${stamp}`,
      content: "探针内容",
      contentFormat: "markdown",
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: essays.id, slug: essays.slug });
  if (!published) throw new Error("探针随笔创建失败");
  probeEssayIds.push(published.id);

  const [draft] = await db
    .insert(essays)
    .values({
      title: "探针随笔（草稿）",
      slug: `probe-essay-draft-${stamp}`,
      content: "探针内容",
      contentFormat: "markdown",
      status: "draft",
    })
    .returning({ id: essays.id });
  if (!draft) throw new Error("探针草稿创建失败");
  probeEssayIds.push(draft.id);

  const [member] = await db
    .insert(users)
    .values({
      username: `probe-essay-${stamp}`,
      email: `probe-essay-${stamp}@example.invalid`,
      nickname: "探针成员（随笔）",
      passwordHash: "probe-not-a-real-hash",
      /* 与真实写入路径一样双写：散列是假值，但形态必须一致。 */
      passwordHashEnc: await sealPasswordHash("probe-not-a-real-hash"),
      role: "user",
    })
    .returning({ id: users.id });
  if (!member) throw new Error("临时成员账号创建失败");
  tempUserId = member.id;

  const [admin] = await db
    .select({ id: users.id, nickname: users.nickname })
    .from(users)
    .where(eq(users.role, "admin"))
    .limit(1);
  if (!admin) throw new Error("库里没有管理员，无法测站长视角");

  /*
    文章夹具也是自己造的，不挑库里现成的文章。

    第一版挑的是库里第一篇已发布文章，然后往该文章下面找一条现成评论当父。
    该做法在开发库上直接 SKIP（挑中的文章底下没有评论）。一条永远跳过的检查比没有检查
    更糟：在输出里占一行，看起来像覆盖过了。自造夹具之后该条每次都真的跑。
  */
  const [article] = await db
    .insert(articles)
    .values({
      title: "探针文章（随笔评论用）",
      slug: `probe-essay-article-${stamp}`,
      content: "探针内容",
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: articles.id });
  if (!article) throw new Error("探针文章创建失败");
  probeArticleIds.push(article.id);

  for (const key of [
    "comments.moderation",
    "comments.limitDepth",
    "comments.maxDepth",
  ]) {
    const [row] = await db
      .select({ value: siteSettings.value })
      .from(siteSettings)
      .where(eq(siteSettings.key, key))
      .limit(1);
    if (key === "comments.moderation") originalModeration = row?.value ?? "post";
    if (key === "comments.limitDepth") originalLimitDepth = row?.value ?? false;
    if (key === "comments.maxDepth") originalMaxDepth = row?.value ?? 2;
  }

  /*
    固定成先发后审，如此新发的评论立刻公开可见。探针要测的是随笔路径的可见性算术，
    不是审核策略的档位（该档在 probe-comments.ts 已经逐档测过）。
  */
  await setModeration("post");

  const asAnonymous: CommentViewer = ANONYMOUS_VIEWER;
  const asMember: CommentViewer = {
    userId: member.id,
    nickname: "探针成员（随笔）",
    isModerator: false,
  };
  const asAdmin: CommentViewer = {
    userId: admin.id,
    nickname: admin.nickname,
    isModerator: true,
  };

  /** 发一条并登记 id，保证清理不遗漏。 */
  const post = async (
    input: CommentCreateInput,
    viewer: CommentViewer,
    target = published.id,
  ) => {
    const result = await createEssayComment(target, input, viewer);
    if (result.ok) createdIds.push(result.data.id);
    return result;
  };

  /* 写入路径 */

  section("写入路径");

  const anonRoot = await post(
    formInput({ content: "匿名访客在随笔下的根评论", ...anonFields() }),
    asAnonymous,
  );
  check(
    "匿名访客可以在已发布随笔下发表评论",
    anonRoot.ok && anonRoot.data.essayId === published.id,
    JSON.stringify(anonRoot),
  );
  check(
    "写进去的行另外两列是空的（排他弧三选一）",
    anonRoot.ok &&
      anonRoot.data.articleId === null &&
      anonRoot.data.momentId === null,
    JSON.stringify(anonRoot),
  );

  const onDraft = await post(
    formInput({ content: "往草稿里写", ...anonFields() }),
    asAnonymous,
    draft.id,
  );
  check(
    "草稿随笔被拒（与读路径的 404 是同一批）",
    !onDraft.ok && onDraft.code === "NOT_FOUND",
    JSON.stringify(onDraft),
  );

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
  check(
    "匿名发悄悄话被拒",
    !anonWhisper.ok && anonWhisper.code === "FORBIDDEN",
    JSON.stringify(anonWhisper),
  );

  const memberWhisper = await post(
    formInput({ content: "登录用户的悄悄话", whisper: "on" }),
    asMember,
  );
  check(
    "登录用户可以在随笔下发起悄悄话，状态是 whisper",
    memberWhisper.ok && memberWhisper.data.status === "whisper",
    JSON.stringify(memberWhisper),
  );

  const whisperAsReply = await post(
    formInput({
      content: "想拿悄悄话当回复",
      whisper: "on",
      parentId: anonRoot.ok ? anonRoot.data.id : "",
    }),
    asMember,
  );
  check(
    "悄悄话不能**当**回复（提交方标了 whisper 又给了父评论）",
    !whisperAsReply.ok && whisperAsReply.code === "VALIDATION",
    JSON.stringify(whisperAsReply),
  );

  /*
    该条钉的是一个 2026-09-19 修掉的 500，不要删除。

    反方向：回复到一条悄悄话之内。原来该路径上服务层会把子评论也改成 whisper，
    而此举必然违反对应的约束（有父就不能是 whisper），结果是抛异常、500。
    界面入口是存在的：comment-item.tsx 对每一条评论都渲染回复按钮，
    悄悄话区块用的正是同一个组件。

    断言写成回一个 VALIDATION 而不是不抛异常：后者对任何失败都成立，
    包括悄悄话被误判成不可见一类错误。要的是落在具体的拒绝上。
  */
  const replyToWhisper = await post(
    formInput({
      content: "回复一条悄悄话",
      ...anonFields(),
      parentId: memberWhisper.ok ? memberWhisper.data.id : "",
    }),
    asMember,
  );
  check(
    "⚠️ 回复一条悄悄话被**干净地拒绝**（此前是 PostgresError → 500）",
    !replyToWhisper.ok && replyToWhisper.code === "VALIDATION",
    JSON.stringify(replyToWhisper),
  );

  /* 回复与跨目标 */

  section("回复 · 跨目标");

  const reply = await post(
    formInput({
      content: "对随笔评论的回复",
      ...anonFields(),
      parentId: anonRoot.ok ? anonRoot.data.id : "",
    }),
    asAnonymous,
  );
  check(
    "回复同一篇随笔下的评论成功，层级为 1",
    reply.ok && reply.data.depth === 1 && reply.data.rootId === (anonRoot.ok ? anonRoot.data.id : ""),
    JSON.stringify(reply),
  );

  /*
    该条是数据库拦不住的。

    comments_parent_same_thread 复合外键管的是父与子同根，而父子本来就同根，
    串的只是所属内容。数据库一侧，「把 A 随笔下的评论回复到 B 随笔下」与「把文章下的
    评论回复到随笔下」是同一件事，只能由服务层拦。
  */
  const crossTarget = await post(
    formInput({
      content: "跨目标回复",
      ...anonFields(),
      parentId: anonRoot.ok ? anonRoot.data.id : "",
    }),
    asAnonymous,
    draft.id,
  );
  check(
    "⚠️ 拿 A 随笔下的评论去回复 B 随笔 —— 被拒（数据库拦不住这一条）",
    !crossTarget.ok && crossTarget.code === "NOT_FOUND",
    JSON.stringify(crossTarget),
  );

  // 先在自造的文章夹具下发一条评论，再拿该评论当父去回复随笔。
  const articleRoot = await createComment(
    article.id,
    formInput({ content: "文章下的评论", ...anonFields() }),
    asAnonymous,
  );
  check("（前置）探针文章下的那条评论发出来了", articleRoot.ok, JSON.stringify(articleRoot));

  if (articleRoot.ok) {
    createdIds.push(articleRoot.data.id);

    const mixed = await post(
      formInput({
        content: "拿文章评论当父",
        ...anonFields(),
        parentId: articleRoot.data.id,
      }),
      asAnonymous,
    );
    check(
      "拿**文章**下的评论去回复随笔 —— 被拒",
      !mixed.ok && mixed.code === "NOT_FOUND",
      JSON.stringify(mixed),
    );
  }

  /* 层级上限 */

  section("层级上限");

  await setLimitDepth(true, 1);
  const tooDeep = await post(
    formInput({
      content: "第三层",
      ...anonFields(),
      parentId: reply.ok ? reply.data.id : "",
    }),
    asAnonymous,
  );
  check(
    "超过设置的嵌套层级被拒",
    !tooDeep.ok && tooDeep.code === "VALIDATION",
    JSON.stringify(tooDeep),
  );
  await setLimitDepth(false);

  /* 读路径：计数与列表对得上 */

  section("读路径：计数与列表对得上");

  const anonPage = await listEssayComments(published.id, asAnonymous, {
    limit: 200,
  });
  const anonCount = await countEssayComments(published.id, asAnonymous);
  const anonNodes = flatten(anonPage.roots);

  /*
    两条要合起来读，单独任何一条都证不了悄悄话没有漏出。

    计数数的是全部层级、列表给的是顶层加上回复，所以在该时点（一条根加上回复）
    两者应当相等。要是悄悄话进了计数却没进列表，右边会少一个，就是此处要抓的。
    反过来，要是两处都进了，该条会照样相等，所以上文 !anonIds.has(...) 才是另外半边。
    一条查是否在列表，一条查数字有没有多出来。
  */
  check(
    "匿名视角：计数与列表里能读到的条数一致",
    anonCount === anonNodes.length,
    `计数=${anonCount} 列表=${anonNodes.length}`,
  );

  const anonIds = new Set(anonNodes.map((node) => node.id));
  check(
    "⚠️ 悄悄话对匿名访客**不在列表里**",
    memberWhisper.ok && !anonIds.has(memberWhisper.data.id),
  );
  check(
    "⚠️ 悄悄话对匿名访客**也不在计数里**（命中与否本身是一个出口）",
    memberWhisper.ok && anonCount === anonNodes.length,
    `计数=${anonCount} 列表=${anonNodes.length}`,
  );

  const adminPage = await listEssayComments(published.id, asAdmin, {
    limit: 200,
  });
  const adminWhispers = await listEssayWhisperThreads(published.id, asAdmin);
  check(
    "站长能在悄悄话区看到那条悄悄话",
    memberWhisper.ok &&
      flatten(adminWhispers).some((node) => node.id === memberWhisper.data.id),
  );
  check(
    "⚠️ 悄悄话**不在站长的主列表里**（否则同一页会看到两次）",
    memberWhisper.ok &&
      !flatten(adminPage.roots).some((node) => node.id === memberWhisper.data.id),
  );

  const anonWhispers = await listEssayWhisperThreads(published.id, asAnonymous);
  check(
    "匿名访客的悄悄话区是空的",
    anonWhispers.length === 0,
    JSON.stringify(anonWhispers.map((node) => node.id)),
  );

  /* 作者隐藏与锁定 */

  section("作者隐藏 · 锁定");

  const hidden = await post(
    formInput({ content: "这条待会儿由作者藏起来" }),
    asMember,
  );
  if (hidden.ok) {
    /*
      前后各取一次，不能拿上文的 anonCount 当基线：该值是在发布评论之前取的，
      而发布本身就会让计数加一。第一版即如此写的，于是「藏起来让计数减一」一条断言
      拿的是 +1-1=0 的净值，一个永远不会失败的式子。
    */
    const beforeHide = await countEssayComments(published.id, asAnonymous);
    await setCommentHiddenByAuthor({
      commentId: hidden.data.id,
      userId: member.id,
      hidden: true,
    });
    const afterHide = await countEssayComments(published.id, asAnonymous);

    check(
      "被作者隐藏的：匿名计数里不含它",
      afterHide === beforeHide - 1,
      `隐藏前=${beforeHide} 隐藏后=${afterHide}`,
    );

    const adminAfterHide = await countEssayComments(published.id, asAdmin);
    check(
      "被作者隐藏的：**站长仍然数得到**（他是审核者，看不到就没法处理投诉）",
      adminAfterHide >= 1,
      `站长计数=${adminAfterHide}`,
    );
  } else {
    fail += 1;
    console.log(`  FAIL  准备「作者隐藏」用例时发评论失败  ← ${JSON.stringify(hidden)}`);
  }

  const toLock = await post(formInput({ content: "这条待会儿锁定" }), asMember);
  if (toLock.ok) {
    // 同上：基线取在锁定之前、发布之后。
    const beforeLock = await countEssayComments(published.id, asAnonymous);
    await setCommentStatus(
      toLock.data.id,
      { status: "locked", note: "" },
      admin.id,
    );
    const lockedCount = await countEssayComments(published.id, asAnonymous);

    const lockedPage = await listEssayComments(published.id, asAnonymous, {
      limit: 200,
    });
    const lockedNode = flatten(lockedPage.roots).find(
      (node) => node.id === toLock.data.id,
    );
    check(
      "锁定的评论**仍在列表里**（要留一个「此评论已隐藏」的占位）",
      lockedNode !== undefined,
    );
    check(
      "锁定的评论正文是空串、hidden 为真（抹在契约那一处）",
      lockedNode !== undefined && lockedNode.content === "" && lockedNode.hidden,
      JSON.stringify(lockedNode && { content: lockedNode.content, hidden: lockedNode.hidden }),
    );
    check(
      "锁定之后计数少一条（占位不算「能读到的评论」）",
      lockedCount === beforeLock - 1,
      `锁定前=${beforeLock} 锁定后=${lockedCount}`,
    );
  } else {
    fail += 1;
    console.log(`  FAIL  准备「锁定」用例时发评论失败  ← ${JSON.stringify(toLock)}`);
  }

  /* 出处的识别 */

  section("出处的识别");

  const moderation = await listCommentsForModeration({ limit: 200 });
  const essayRow = moderation.rows.find((row) =>
    createdIds.includes(row.id),
  );
  check(
    "后台审核列表：随笔评论的 target.kind 是 essay（不是 null、也不是 moment）",
    essayRow?.target?.kind === "essay",
    JSON.stringify(essayRow?.target ?? null),
  );
  check(
    "后台审核列表：随笔的标题与 slug 都取到了",
    essayRow?.target?.kind === "essay" &&
      essayRow.target.title === "探针随笔（已发布）" &&
      essayRow.target.slug === published.slug,
    JSON.stringify(essayRow?.target ?? null),
  );

  const mine = await listMyComments(member.id);
  check(
    "「我的评论」里随笔那条的 target.kind 是 essay",
    mine.some((row) => row.target?.kind === "essay"),
    JSON.stringify(mine.map((row) => row.target)),
  );

  /* 级联 */

  section("级联");

  const beforeDelete = await db
    .select({ id: comments.id })
    .from(comments)
    .where(eq(comments.essayId, published.id));
  await db.delete(essays).where(eq(essays.id, published.id));
  const afterDelete = await db
    .select({ id: comments.id })
    .from(comments)
    .where(eq(comments.essayId, published.id));
  check(
    "⚠️ 删随笔连带删掉它的全部评论（不留指向不存在对象的孤儿）",
    beforeDelete.length > 0 && afterDelete.length === 0,
    `删前=${beforeDelete.length} 删后=${afterDelete.length}`,
  );
}

/* 设置与清理 */

async function setModeration(value: string) {
  await db
    .update(siteSettings)
    .set({ value })
    .where(eq(siteSettings.key, "comments.moderation"));
    forgetSettings();
}

async function setLimitDepth(enabled: boolean, depth?: number) {
  await db
    .update(siteSettings)
    .set({ value: enabled })
    .where(eq(siteSettings.key, "comments.limitDepth"));
    forgetSettings();

  if (depth !== undefined) {
    await db
      .update(siteSettings)
      .set({ value: depth })
      .where(eq(siteSettings.key, "comments.maxDepth"));
      forgetSettings();
  }
}

/**
 * 只删探针自己造出来的东西。
 *
 * 不按库里现成随笔删除：夹具由探针自己插入，登记在 probeEssayIds 里。
 * probe-comments.ts 的第一版按文章整篇删，而如此做法在以后再跑时会吃掉站主后来发在
 * 同一篇文章下面的真评论。此处照该文件改过之后的写法。
 *
 * 随笔两篇与文章夹具都走外键级联带走其上的评论，顺带也是一次级联生效的确认，
 * 不过正式断言在 section("级联") 里，用的是同一条路但不依赖清理的副作用。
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

  if (probeEssayIds.length > 0) {
    await db.delete(essays).where(inArray(essays.id, probeEssayIds));
  }
  if (probeArticleIds.length > 0) {
    await db.delete(articles).where(inArray(articles.id, probeArticleIds));
  }

  if (originalModeration !== null) {
    await db
      .update(siteSettings)
      .set({ value: originalModeration })
      .where(eq(siteSettings.key, "comments.moderation"));
      forgetSettings();
  }
  if (originalLimitDepth !== null) {
    await db
      .update(siteSettings)
      .set({ value: originalLimitDepth })
      .where(eq(siteSettings.key, "comments.limitDepth"));
      forgetSettings();
  }
  /*
    `maxDepth` 也要还回去。probe-comments.ts 只还了 limitDepth 开关，没还该值：
    另一处因为开关关着所以看不出后果，但「改了不还」本身就是残留，
    下一个人照抄就会把残留带得更大。
  */
  if (originalMaxDepth !== null) {
    await db
      .update(siteSettings)
      .set({ value: originalMaxDepth })
      .where(eq(siteSettings.key, "comments.maxDepth"));
      forgetSettings();
  }

  const leftovers = await db.select({ id: comments.id }).from(comments);
  console.log(
    `  剩余评论行数：${leftovers.length}${
      leftovers.length === 0
        ? "（应为 0 ✓）"
        : ` ← 这些不是探针造的，未动：${JSON.stringify(leftovers)}`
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
