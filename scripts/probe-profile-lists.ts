/**
 * 主页那两块取数的探针：某个人的公开评论、他赞过什么，以及那两个开关。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-profile-lists.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是几件「错了不会报错，只会给出错的数据」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**悄悄话绝不能出现在公开主页上。** 这是这一份数据最坏的一种失败：它不是
 *     「少了几条」，而是把一段「只有发起者与站长可见」的对话摆到公开页面上，
 *     而它混在一堆正常评论里，看起来只像「多了一条」。同一族的还有：被站长锁定
 *     的、作者自己藏起来的。
 *
 * 二、**匿名评论不能被挂到真人名下。** 认人只认 `comments.user_id`，不认昵称 ——
 *     昵称是评论那一刻的**快照**，与某个注册用户的昵称重名是常事。按昵称认人的
 *     后果是有人的主页上凭空多出一批他从没写过的话，而他无从辩解。
 *
 * 三、**点赞列表的三条**：同一篇出现两次要去重、草稿要跳过、私密随笔要跳过。
 *     它们各自都能悄悄地把不该出现的东西摆上去。
 *
 * 四、**那两个开关默认是开的**。默认关的话，一个什么都没设过的新用户主页上那两块
 *     是空的 —— 而那看起来像页面坏了，不像「他选择不公开」。
 *
 * ⚠️ 夹具用**固定前缀**（`probe-profile-lists`），跑完按前缀精确自清并打印残留数。
 * ⚠️ 开发库（5433）是多个协作者共用的：只碰自己建的那些行。
 * ⚠️ 先清残留、再建夹具 —— 反过来的话清理会把刚建的东西删掉（点赞那条探针踩过）。
 */

import "dotenv/config";

import { randomUUID } from "node:crypto";

import { like as sqlLike, eq, sql } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import {
  articles,
  comments,
  essays,
  likes,
  moments,
  users,
} from "../src/lib/db/schema";
import {
  listPublicCommentsByUser,
  setCommentHiddenByAuthor,
} from "../src/lib/services/comments";
import { listLikedByUser } from "../src/lib/services/likes";
import {
  getProfileVisibilityByUid,
  setProfileVisibility,
} from "../src/lib/services/users";

/** ⚠️ 固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-profile-lists";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

async function createUser(suffix: string): Promise<{ id: string; uid: number }> {
  const [row] = await db
    .insert(users)
    .values({
      username: `${PREFIX}-${suffix}`,
      email: `${PREFIX}-${suffix}@example.test`,
      nickname: `${PREFIX} 昵称 ${suffix}`,
    })
    .returning({ id: users.id, uid: users.uid });

  return row;
}

async function createArticle(input: {
  tag: string;
  status: "published" | "draft";
}): Promise<string> {
  const [row] = await db
    .insert(articles)
    .values({
      title: `${PREFIX} 文章 ${input.tag}`,
      slug: `${PREFIX}-${input.tag}`,
      content: "正文",
      contentFormat: "markdown",
      status: input.status,
      publishedAt: input.status === "published" ? new Date() : null,
    })
    .returning({ id: articles.id });

  return row.id;
}

async function createEssay(input: {
  tag: string;
  isPrivate?: boolean;
}): Promise<string> {
  const [row] = await db
    .insert(essays)
    .values({
      title: `${PREFIX} 随笔 ${input.tag}`,
      slug: `${PREFIX}-${input.tag}`,
      content: "正文",
      contentFormat: "markdown",
      status: "published",
      publishedAt: new Date(),
      isPrivate: input.isPrivate ?? false,
      ...(input.isPrivate ? { privatePasswordHash: "probe" } : {}),
    })
    .returning({ id: essays.id });

  return row.id;
}

async function createMoment(tag: string): Promise<string> {
  const [row] = await db
    .insert(moments)
    .values({
      content: `${PREFIX} 瞬息 ${tag}`,
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: moments.id });

  return row.id;
}

async function createComment(input: {
  userId: string | null;
  articleId: string;
  tag: string;
  status: "approved" | "pending" | "locked" | "whisper";
  /** 匿名评论的署名。**刻意写成与某个注册用户同名** —— 见第二节。 */
  authorName: string;
}): Promise<string> {
  const id = randomUUID();

  await db.insert(comments).values({
    id,
    rootId: id,
    articleId: input.articleId,
    userId: input.userId,
    authorName: input.authorName,
    /*
      ⚠️ 匿名的那一条**必须带邮箱**：数据库有一条 CHECK
      （`comments_anonymous_has_email`）要求「没有 user_id 的行要么有邮箱、要么是
      已注销的作者」—— 那是为了堵住「匿名评论既认不出人、也联系不到人」。
      夹具撞上它一次，正好说明那条约束在起作用。
    */
    ...(input.userId === null
      ? { authorEmail: `${PREFIX}-anonymous@example.test` }
      : {}),
    content: `${PREFIX}-${input.tag}`,
    status: input.status,
  });

  return id;
}

async function createLike(input: {
  userId: string;
  target:
    | { kind: "article"; id: string }
    | { kind: "essay"; id: string }
    | { kind: "moment"; id: string };
}): Promise<void> {
  await db.insert(likes).values({
    userId: input.userId,
    ...(input.target.kind === "article" ? { articleId: input.target.id } : {}),
    ...(input.target.kind === "moment" ? { momentId: input.target.id } : {}),
    ...(input.target.kind === "essay" ? { essayId: input.target.id } : {}),
  });
}

async function cleanup(): Promise<void> {
  /*
    ⚠️ 点赞**先删**，而且按「夹具用户」删。

    它随目标 cascade，但那条依赖意味着「清理成功」取决于外键有没有配错 —— 而我们
    正在验的东西里就有「草稿与私密内容的行不该出现」。自己显式清一遍，
    这一条就不必靠外键。
  */
  const fixtureUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(sqlLike(users.username, `${PREFIX}%`));

  for (const row of fixtureUsers) {
    await db.delete(likes).where(eq(likes.userId, row.id));
  }

  await db.delete(comments).where(sqlLike(comments.content, `${PREFIX}%`));
  await db.delete(articles).where(sqlLike(articles.slug, `${PREFIX}%`));
  await db.delete(essays).where(sqlLike(essays.slug, `${PREFIX}%`));
  await db.delete(moments).where(sqlLike(moments.content, `${PREFIX}%`));
  await db.delete(users).where(sqlLike(users.username, `${PREFIX}%`));
}

async function residue(): Promise<number> {
  const rows = await Promise.all([
    db.select({ id: comments.id }).from(comments).where(sqlLike(comments.content, `${PREFIX}%`)),
    db.select({ id: articles.id }).from(articles).where(sqlLike(articles.slug, `${PREFIX}%`)),
    db.select({ id: essays.id }).from(essays).where(sqlLike(essays.slug, `${PREFIX}%`)),
    db.select({ id: moments.id }).from(moments).where(sqlLike(moments.content, `${PREFIX}%`)),
    db.select({ id: users.id }).from(users).where(sqlLike(users.username, `${PREFIX}%`)),
  ]);

  return rows.reduce((total, page) => total + page.length, 0);
}

/* -------------------------------------------------------------------------- */
/* 探测                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  const owner = await createUser("owner");
  const other = await createUser("other");

  const published = await createArticle({ tag: "published", status: "published" });
  const draft = await createArticle({ tag: "draft", status: "draft" });
  const essay = await createEssay({ tag: "essay" });
  const privateEssay = await createEssay({ tag: "sealed", isPrivate: true });
  const moment = await createMoment("moment");

  const tags = {
    approved: `${PREFIX}-approved`,
    pending: `${PREFIX}-pending`,
    locked: `${PREFIX}-locked`,
    whisper: `${PREFIX}-whisper`,
    hidden: `${PREFIX}-hidden`,
    anonymous: `${PREFIX}-anonymous`,
    otherUser: `${PREFIX}-other-user`,
    draftTarget: `${PREFIX}-draft-target`,
  };

  await createComment({
    userId: owner.id,
    articleId: published,
    tag: "approved",
    status: "approved",
    authorName: "署名",
  });
  await createComment({
    userId: owner.id,
    articleId: published,
    tag: "pending",
    status: "pending",
    authorName: "署名",
  });
  await createComment({
    userId: owner.id,
    articleId: published,
    tag: "locked",
    status: "locked",
    authorName: "署名",
  });
  await createComment({
    userId: owner.id,
    articleId: published,
    tag: "whisper",
    status: "whisper",
    authorName: "署名",
  });
  await createComment({
    userId: owner.id,
    // ⚠️ 挂在**草稿**上，不是上面那篇已发布的 —— 这一条验的就是「出处不给地址」。
    articleId: draft,
    tag: "draft-target",
    status: "approved",
    authorName: "署名",
  });

  /*
    ⚠️ 匿名的这一条**刻意署上与他一样的名字**。
    认人若走昵称，这条就会出现在他的主页上 —— 而它其实是一个陌生访客写的。
  */
  await createComment({
    userId: null,
    articleId: published,
    tag: "anonymous",
    status: "approved",
    authorName: `${PREFIX} 昵称 owner`,
  });

  await createComment({
    userId: other.id,
    articleId: published,
    tag: "other-user",
    status: "approved",
    authorName: `${PREFIX} 昵称 other`,
  });

  const hidden = await createComment({
    userId: owner.id,
    articleId: published,
    tag: "hidden",
    status: "approved",
    authorName: "署名",
  });

  await setCommentHiddenByAuthor({
    commentId: hidden,
    userId: owner.id,
    hidden: true,
  });

  /* ------------------------------ 评论那一块 ------------------------------ */

  section("① 按用户列公开评论");

  const page = await listPublicCommentsByUser({ uid: owner.uid, limit: 50 });
  const bodies = page.rows.map((row) => String((row as { content?: unknown }).content ?? ""));

  const has = (tag: string) => bodies.some((body) => body.includes(tag));

  ok("公开的那一条在", has(tags.approved), bodies.join(" / "));
  ok(
    "锁定的一条不在（它在文章页上只是一个「此评论已隐藏」的占位）",
    !has(tags.locked),
  );
  ok("作者自己藏起来的不在", !has(tags.hidden));
  ok(
    "**悄悄话不在**（它只对发起者与站长可见，出现在公开主页上是最坏的泄漏）",
    !has(tags.whisper),
    bodies.join(" / "),
  );
  ok(
    "**匿名评论不挂在同名的人名下**（认的是 user_id，不是昵称）",
    !has(tags.anonymous),
    bodies.join(" / "),
  );
  ok("别人的评论不在", !has(tags.otherUser));

  const draftRow = page.rows.find((row) =>
    String((row as { content?: unknown }).content ?? "").includes(tags.draftTarget),
  ) as { targetUrl?: string | null; targetTitle?: string | null } | undefined;

  ok("挂在草稿上的评论仍然出现（那是他说过的话）", draftRow !== undefined);
  ok(
    "但它**不给地址**（给了会泄露「有一篇没发布的文章，slug 是这个」）",
    draftRow !== undefined && draftRow.targetUrl === null,
    String(draftRow?.targetUrl),
  );

  const publishedRow = page.rows.find((row) =>
    String((row as { content?: unknown }).content ?? "").includes(tags.approved),
  ) as { targetUrl?: string | null } | undefined;

  ok("挂在已发布文章上的给出地址", publishedRow?.targetUrl === `/posts/${PREFIX}-published`, String(publishedRow?.targetUrl));

  /* ------------------------------ 分页 ------------------------------ */

  section("② 分页：翻页不重不漏");

  const first = await listPublicCommentsByUser({ uid: owner.uid, limit: 2 });
  ok("第一页给两条", first.rows.length === 2, String(first.rows.length));
  ok("还有更多", first.hasMore);

  const second = await listPublicCommentsByUser({
    uid: owner.uid,
    limit: 2,
    after: first.tail,
  });

  const idsOf = (r: { rows: object[] }) => r.rows.map((row) => (row as { id: string }).id);
  const overlap = idsOf(first).filter((id) => idsOf(second).includes(id));

  ok("第二页与第一页不重叠", overlap.length === 0, overlap.join(","));

  /* ------------------------------ 点赞那一块 ------------------------------ */

  section("③ 按用户列点赞");

  await createLike({ userId: owner.id, target: { kind: "article", id: published } });
  // 同一篇再赞一次 —— 点赞不去重，列表要去重。
  await createLike({ userId: owner.id, target: { kind: "article", id: published } });
  await createLike({ userId: owner.id, target: { kind: "moment", id: moment } });
  await createLike({ userId: owner.id, target: { kind: "essay", id: essay } });
  await createLike({ userId: owner.id, target: { kind: "article", id: draft } });
  await createLike({ userId: owner.id, target: { kind: "essay", id: privateEssay } });

  const liked = await listLikedByUser({ uid: owner.uid, limit: 50 });
  const urls = liked.items.map((item) => item.url);

  ok("赞过的已发布文章在", urls.includes(`/posts/${PREFIX}-published`), urls.join(" / "));
  ok("赞过的瞬意在", liked.items.some((item) => item.kind === "moment"), urls.join(" / "));
  ok("赞过的随笔在", urls.includes(`/essays/${PREFIX}-essay`), urls.join(" / "));

  ok(
    "**同一篇赞两次，列表里只出现一次**（计数不去重，列表去重）",
    urls.filter((url) => url === `/posts/${PREFIX}-published`).length === 1,
    urls.join(" / "),
  );
  ok(
    "**赞过的草稿整行跳过**（不是「他赞过某一篇你看不到的」，那读不出意思）",
    !urls.includes(`/posts/${PREFIX}-draft`),
    urls.join(" / "),
  );
  ok(
    "**赞过的私密随笔跳过**（在公开列表上给出它的标题，与搜索里给正文是同一条错）",
    !urls.includes(`/essays/${PREFIX}-sealed`),
    urls.join(" / "),
  );

  ok(
    "最近的在前",
    liked.items.length >= 2 &&
      new Date(liked.items[0]!.likedAt).getTime() >=
        new Date(liked.items[1]!.likedAt).getTime(),
    liked.items.map((item) => item.likedAt).join(" / "),
  );

  ok("没有内容的行不带进来（总数对得上）", liked.items.length === 3, String(liked.items.length));

  /*
    ⚠️ 把这个人所有的点赞压到**同一时刻**，专验游标的第二个字段。

    排序是 `liked_at desc, target_id desc`。游标若只比 `liked_at`，同一时刻里排在
    后面的那些永远取不到 —— 页面上看起来只是「少了一条」，不报任何错。
    同一毫秒不罕见：连着点两下、或者一次批量操作都会撞上。
  */
  /*
    ⚠️ 用 `now()` 而不是 `new Date()`。

    `new Date()` 经驱动绑下去只剩毫秒，微秒是 000 —— 那样就验不到「游标走一圈 JS
    会把微秒截掉」这件事，而它正是这一条要钉的。postgres 的 `now()` 带微秒。
  */
  await db.execute(sql`update likes set created_at = now() where user_id = ${owner.id}`);

  const walked: string[] = [];
  let cursor: { likedAt: string; id: string } | null = null;

  for (let page = 0; page < 6; page += 1) {
    const one = await listLikedByUser({ uid: owner.uid, limit: 1, after: cursor });
    if (one.items.length === 0) break;
    walked.push(...one.items.map((item) => item.url));
    cursor = one.tail;
    if (!one.hasMore) break;
  }

  ok(
    "同一时刻的多条也能一页一页取完（游标比的是「时间 + 目标」这一对）",
    walked.length === 3 && new Set(walked).size === 3,
    walked.join(" / "),
  );

  /* ------------------------ 评论那边的同一件事 ------------------------ */

  /*
    ⚠️ 评论这一支与点赞那一支是同一条判据，所以这里也要钉一遍 —— 两处各写各的
    游标，将来只改一处的话，坏掉的那一处不会有人发现。
  */
  await db.execute(
    sql`update comments set created_at = now() where user_id = ${owner.id}`,
  );

  const allAtOnce = await listPublicCommentsByUser({ uid: owner.uid, limit: 50 });
  const walkedComments: string[] = [];
  let commentCursor: { createdAt: string; id: string } | null = null;

  for (let page = 0; page < 20; page += 1) {
    const one = await listPublicCommentsByUser({
      uid: owner.uid,
      limit: 2,
      after: commentCursor,
    });
    if (one.rows.length === 0) break;
    walkedComments.push(...one.rows.map((row) => (row as unknown as { id: string }).id));
    commentCursor = one.tail;
    if (!one.hasMore) break;
  }

  ok(
    "同一时刻的多条评论也能一页一页取完（游标保留微秒，两页之间不重不漏）",
    walkedComments.length === allAtOnce.rows.length &&
      new Set(walkedComments).size === walkedComments.length,
    `翻页取到 ${walkedComments.length} 条，一次取到 ${allAtOnce.rows.length} 条`,
  );

  /* ------------------------------ 开关 ------------------------------ */

  section("④ 那两个开关：默认开，能读能写");

  const initial = await getProfileVisibilityByUid(owner.uid);
  ok("默认都公开", initial?.comments === true && initial?.likes === true, JSON.stringify(initial));

  await setProfileVisibility(owner.id, { comments: false });
  const afterFirst = await getProfileVisibilityByUid(owner.uid);
  ok("关掉评论之后读回来是关的", afterFirst?.comments === false, JSON.stringify(afterFirst));
  ok(
    "**只写传进来的那个键** —— 点赞那一项不该被顺手重置",
    afterFirst?.likes === true,
    JSON.stringify(afterFirst),
  );

  await setProfileVisibility(owner.id, { likes: false });
  const afterSecond = await getProfileVisibilityByUid(owner.uid);
  ok("再关点赞", afterSecond?.likes === false && afterSecond?.comments === false, JSON.stringify(afterSecond));

  /*
    ⚠️ 这一条是**这一份数据最重要的性质**：那两个开关只影响主页上要不要列出来，
    不该影响取数本身。关掉之后评论仍然取得到 —— 因为它们在文章页上照样是公开的。
  */
  const stillThere = await listPublicCommentsByUser({ uid: owner.uid, limit: 50 });
  ok(
    "**关掉开关之后评论仍然取得到**（它是一条显示偏好，不是访问控制）",
    stillThere.rows.some((row) =>
      String((row as { content?: unknown }).content ?? "").includes(tags.approved),
    ),
  );

  await setProfileVisibility(owner.id, { comments: true, likes: true });

  ok("找不到的人返回空页而不是抛", (await listPublicCommentsByUser({ uid: 999999999 })).rows.length === 0);
  ok("找不到的人点赞列表也是空", (await listLikedByUser({ uid: 999999999 })).items.length === 0);
}

/* -------------------------------------------------------------------------- */

void main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await cleanup();
      const left = await residue();
      // ⚠️ 残留数要打印出来：清理自己出问题时，不能让它看起来像「跑干净了」。
      console.log(left === 0 ? "\n夹具已清干净。" : `\n⚠️ 还留着 ${left} 行。`);
    } catch (error) {
      console.error("⚠️ 兜底清理没跑成，开发库上可能留了痕迹：", error);
    }

    await closeDb();
  });

/* -------------------------------------------------------------------------- */

/**
 * ⚠️ 退出守卫。
 *
 * 异步探针如果因为某个不 settle 的 promise 提前退出，表现是退出码 0、摘要不打印、
 * 后面一条断言都没跑 —— 看起来是通过。这个钩子把那种情况判成失败。
 */
let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

process.on("beforeExit", () => {
  if (reported) return;

  reported = true;
  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
});
