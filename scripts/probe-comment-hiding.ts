/**
 * 评论「作者自助隐藏」的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-comment-hiding.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是三件「错了也不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **隐藏对他人等同删除。** 过滤加在公开可见那条判据上，所以列表与计数应当一起
 *    变。只改一处的话，表现是「那条评论不见了、但标题还写着 5 条」—— 读者会去数。
 * 2. **只能改自己的。** 行级校验写在 `WHERE` 里，别人的评论根本匹配不上。
 *    漏了它的表现是：任何人都能隐藏任何人的评论，而且**没有任何地方会报错**。
 * 3. **作者自己仍然看得见。** 那正是「隐藏」与「删除」的差别 —— 藏起来又找不回来
 *    的东西，用户下次只会直接删掉。
 *
 * ⚠️ 夹具用**固定前缀**（`probe-comment-hiding`），跑完按前缀精确自清并打印残留数。
 * ⚠️ 这是开发库（5433），是多个协作者共用的：只碰自己建的那些行。
 */

import "dotenv/config";

import { randomUUID } from "node:crypto";

import { like as sqlLike } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { articles, comments, users } from "../src/lib/db/schema";
import {
  ANONYMOUS_VIEWER,
  countComments,
  listArticleComments,
  listMyComments,
  setCommentHiddenByAuthor,
  type CommentViewer,
} from "../src/lib/services/comments";

/** ⚠️ 固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-comment-hiding";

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

async function createFixtureUser(suffix: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      username: `${PREFIX}-${suffix}`,
      email: `${PREFIX}-${suffix}@example.test`,
      nickname: `探测用户 ${suffix}`,
    })
    .returning({ id: users.id });

  return row.id;
}

async function createFixtureComment(input: {
  userId: string;
  articleId: string;
  tag: string;
  status: "approved" | "locked";
}): Promise<string> {
  const id = randomUUID();

  await db.insert(comments).values({
    id,
    rootId: id,
    articleId: input.articleId,
    userId: input.userId,
    authorName: `探测用户`,
    content: `${PREFIX}-${input.tag} 的内容`,
    status: input.status,
  });

  return id;
}

/** 前台读评论时用的视角。 */
function viewerFor(userId: string | null, isModerator = false): CommentViewer {
  return { userId, nickname: userId ? "探测用户" : "", isModerator };
}

const MODERATOR = viewerFor(null, true);

async function cleanup(): Promise<void> {
  await db.delete(comments).where(sqlLike(comments.content, `${PREFIX}%`));
  await db.delete(users).where(sqlLike(users.username, `${PREFIX}%`));
}

async function residue(): Promise<number> {
  const commentRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(sqlLike(comments.content, `${PREFIX}%`));

  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(sqlLike(users.username, `${PREFIX}%`));

  return commentRows.length + userRows.length;
}

/* -------------------------------------------------------------------------- */
/* 探测                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  /* ⚠️ 先清残留，再建夹具 —— 反过来的话清理会把刚建的东西删掉（点赞那条探针踩过）。 */
  await cleanup();

  const [article] = await db.select({ id: articles.id }).from(articles).limit(1);

  if (!article) {
    console.log("开发库里没有任何文章，造不出评论夹具 —— 这一轮什么都没验。");
    process.exitCode = 1;
    return;
  }

  const author = await createFixtureUser("author");
  const other = await createFixtureUser("other");

  const commentId = await createFixtureComment({
    userId: author,
    articleId: article.id,
    tag: "main",
    status: "approved",
  });

  const authorViewer = viewerFor(author);

  const pageHas = async (viewer: CommentViewer) => {
    const page = await listArticleComments(article.id, viewer, { limit: 200 });
    return page.roots.some((root) => root.id === commentId);
  };

  section("一、隐藏对他人等同删除");

  ok("匿名访客看得到它", await pageHas(ANONYMOUS_VIEWER));

  const countBefore = await countComments(article.id, ANONYMOUS_VIEWER);

  const hidden = await setCommentHiddenByAuthor({
    commentId,
    userId: author,
    hidden: true,
  });
  ok("作者隐藏成功", hidden.ok && hidden.data.hidden === true);

  ok("匿名访客看不到了（等同删除）", !(await pageHas(ANONYMOUS_VIEWER)));

  const countAfter = await countComments(article.id, ANONYMOUS_VIEWER);
  ok(
    "计数跟着减一（列表与计数不会分叉）",
    countAfter === countBefore - 1,
    `${countBefore} -> ${countAfter}`,
  );

  ok("另一个登录用户也看不到", !(await pageHas(viewerFor(other))));

  section("二、作者自己仍然看得见");

  {
    const mine = await listMyComments(author);
    const row = mine.find((item) => item.id === commentId);

    ok("它在「我的评论」里", row !== undefined);
    ok("而且标着已隐藏", row?.hiddenByAuthor === true);
    ok("正文还在（没有毁数据）", row?.content === `${PREFIX}-main 的内容`);
    ok("目标指向那篇文章", row?.target?.kind === "article");

    /*
      ⚠️ 作者在**公开**评论区也看不到自己藏起来的那条 —— 这是刻意的，不是漏了。

      理由：「隐藏」在他人眼里就是删除，而作者管理它们的地方是「我的评论」那一页。
      公开评论区若对他自己网开一面，他会在那里看见一条别人看不见的评论 ——
      于是「我藏起来了吗」这个问题会有两个答案，取决于他在哪一页问。
    */
    ok(
      "作者本人在公开评论区也看不到（要放回去得去「我的评论」）",
      !(await pageHas(authorViewer)),
    );
  }

  section("三、站长不受影响");

  ok("站长仍然看得到它（他是审核者）", await pageHas(MODERATOR));

  section("四、改不动别人的");

  {
    const stolen = await setCommentHiddenByAuthor({
      commentId,
      userId: other,
      hidden: false,
    });

    ok("别人来放开它：回 NOT_FOUND", !stolen.ok);

    const mine = await listMyComments(author);
    const row = mine.find((item) => item.id === commentId);
    ok("它仍然是隐藏的（那一改没有生效）", row?.hiddenByAuthor === true);
  }

  section("五、恢复与幂等");

  {
    const same = await setCommentHiddenByAuthor({
      commentId,
      userId: author,
      hidden: true,
    });
    ok("重复隐藏：幂等", same.ok && same.data.hidden === true);

    const restored = await setCommentHiddenByAuthor({
      commentId,
      userId: author,
      hidden: false,
    });
    ok("恢复成功", restored.ok && restored.data.hidden === false);

    ok("匿名访客又看得到", await pageHas(ANONYMOUS_VIEWER));

    const countBack = await countComments(article.id, ANONYMOUS_VIEWER);
    ok("计数回到原来的值", countBack === countBefore, `${countBack}`);
  }

  section("六、被锁定的那条不把正文带出来");

  {
    const lockedId = await createFixtureComment({
      userId: author,
      articleId: article.id,
      tag: "locked",
      status: "locked",
    });

    const mine = await listMyComments(author);
    const row = mine.find((item) => item.id === lockedId);

    ok("锁定那条在「我的评论」里看得到", row !== undefined);
    ok(
      "但正文是空串（站长治理过的内容不该在别处照旧铺着）",
      row?.content === "",
      `实际 ${JSON.stringify(row?.content)}`,
    );
  }

  section("七、残留");

  {
    await cleanup();

    const left = await residue();
    ok("残留为 0", left === 0, `${left} 处`);
  }
}

main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (error) {
      console.error("⚠️ 兜底清理没跑成，开发库上可能留了痕迹：", error);
    }

    await closeDb();
  });

/* -------------------------------------------------------------------------- */

/**
 * ⚠️ 退出守卫。
 *
 * 异步探针如果因为某个不 settle 的 promise 提前退出，表现是**退出码 0、摘要不打印、
 * 后面一条断言都没跑** —— 看起来是通过。这个钩子把那种情况判成失败。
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
