/**
 * 账号注销的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-account-deletion.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是三件「错了也不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **重复申请不把冷静期的起点往后推。** 每一次 `requestAccountDeletion()` 都会
 *    覆盖那一列 —— 少了 `WHERE … IS NULL` 的话，连点两下就是「申请得越频繁、删得
 *    越晚」，而界面上看不出任何区别。
 * 2. **没申请过的账号不会被删。** 删除是不可逆的，判据必须在函数自己身上（不能靠
 *    调用方记得传对 id）。
 * 3. **评论不会跟着人一起消失，而是挂到「账号已注销」下。** 外键是 `set null`，
 *    所以这一条不会由数据库报错提醒任何人 —— 漏了改名的唯一表现是：注销之后，
 *    一批评论署着一个已经不存在的用户名。
 *
 * ⚠️ 夹具用**固定前缀**（`probe-account-deletion`），跑完按前缀精确自清并打印残留数。
 * 前缀必须固定：上一次崩溃留下的行，下一次开头要能顺手清掉。
 *
 * ⚠️ 这是**开发库**（5433），是多个协作者共用的。所以只碰自己建的、带前缀的那些
 * 行，结束前删干净并打印残留；残留不为 0 时退出码是 1。
 */

// ⚠️ 必须在任何读 `process.env` 的模块之前 —— `lib/db/client.ts` 在模块作用域里
// 就把 `DATABASE_URL` 读走了，晚一步的 import 会先撞上「没配」并抛错。
import "dotenv/config";

import { randomUUID } from "node:crypto";

import { eq, like } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { articles, comments, users } from "../src/lib/db/schema";
import {
  DELETED_ACCOUNT_LABEL,
  deleteAccountNow,
  runDueAccountDeletions,
} from "../src/lib/services/account-deletion";
import {
  DELETION_GRACE_DAYS,
  cancelAccountDeletion,
  deletionCutoff,
  deletionDueAt,
  getDeletionState,
  listDueDeletions,
  requestAccountDeletion,
} from "../src/lib/services/users";

/** ⚠️ 固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-account-deletion";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
      nickname: "探测用户",
    })
    .returning({ id: users.id });

  return row.id;
}

async function createFixtureComment(
  userId: string,
  articleId: string,
  tag: string,
): Promise<string> {
  const id = randomUUID();

  await db.insert(comments).values({
    id,
    // 根评论指向自己 —— 与 `createComment` 那条路同一个形状。
    rootId: id,
    articleId,
    userId,
    authorName: "探测用户",
    content: `${PREFIX}-${tag} 的内容`,
    status: "approved",
  });

  return id;
}

async function cleanup(): Promise<void> {
  await db.delete(comments).where(like(comments.content, `${PREFIX}%`));
  await db.delete(users).where(like(users.username, `${PREFIX}%`));
}

async function residue(): Promise<number> {
  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${PREFIX}%`));

  const commentRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(like(comments.content, `${PREFIX}%`));

  return userRows.length + commentRows.length;
}

/* -------------------------------------------------------------------------- */
/* 探测                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  section("一、冷静期的算术");
  {
    const at = new Date("2026-01-01T00:00:00.000Z");

    /*
      该断言有意硬编码，不要改成从常量推。

      该处钉的是产品承诺（管理员拍板 14 天后自动注销），不是实现细节：
      常量被误改成 30 时，从常量推的断言照样全绿，而承诺已经变了。
      改承诺时必须同步此处；断言红了是提醒，不是故障。
    */
    ok(
      "冷静期是 14 天（产品承诺）",
      DELETION_GRACE_DAYS === 14,
      `实际 ${DELETION_GRACE_DAYS}`,
    );
    ok(
      // 该断言测的是算术关系，所以从常量推，不跟着承诺一起改。
      "到期时刻 = 申请时刻 + 冷静期天数",
      deletionDueAt(at).getTime() - at.getTime() === DELETION_GRACE_DAYS * MS_PER_DAY,
    );
    ok(
      "到期线与到期时刻互逆",
      deletionCutoff(deletionDueAt(at)).getTime() === at.getTime(),
    );
  }

  section("二、申请幂等 —— 起点不能往后推");
  {
    const id = await createFixtureUser("a");

    ok("新账号不在冷静期", (await getDeletionState(id)).kind === "none");

    const first = await requestAccountDeletion(id);
    ok("申请成功且进入冷静期", first.ok && first.data.kind === "pending");

    /*
      ⚠️ 两次之间要**真的有时间差**，不然「第二次覆盖了起点」这件事测不出来 ——
      同一个毫秒内覆盖与不覆盖长得一模一样。
    */
    await sleep(60);

    const second = await requestAccountDeletion(id);
    const sameStart =
      first.ok &&
      second.ok &&
      first.data.kind === "pending" &&
      second.data.kind === "pending" &&
      first.data.requestedAt.getTime() === second.data.requestedAt.getTime();

    ok("重复申请不把起点往后推（这是幂等的全部意义）", sameStart);

    const state = await getDeletionState(id);
    ok("读回来的到期时刻跟着申请时刻走", state.kind === "pending" &&
      state.dueAt.getTime() - state.requestedAt.getTime() === DELETION_GRACE_DAYS * MS_PER_DAY);

    const cancelled = await cancelAccountDeletion(id);
    ok("撤销返回「这次真的撤销了」", cancelled.ok && cancelled.data.cancelled);

    const again = await cancelAccountDeletion(id);
    ok(
      "再撤销一次返回 false（幂等，且不会被误当成一次撤销）",
      again.ok && again.data.cancelled === false,
    );

    ok("撤销之后回到未申请", (await getDeletionState(id)).kind === "none");
  }

  section("三、没申请过的账号不会被删");
  {
    const id = await createFixtureUser("b");

    ok(
      "对一个没申请过的账号调删除，返回 false",
      (await deleteAccountNow(id)) === false,
    );

    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, id));

    ok("它还在", rows.length === 1);
  }

  section("四、到期的判定");
  {
    const id = await createFixtureUser("c");
    await requestAccountDeletion(id);

    const justNow = await listDueDeletions();
    ok("刚申请的账号不在到期名单里", !justNow.some((row) => row.id === id));

    // 挪到冷静期之外一天 —— 到期线是「申请时刻早于此刻减 14 天」。
    await db
      .update(users)
      .set({ deletionRequestedAt: new Date(Date.now() - (DELETION_GRACE_DAYS + 1) * MS_PER_DAY) })
      .where(eq(users.id, id));

    const later = await listDueDeletions();
    ok("16 天前的申请出现在到期名单里", later.some((row) => row.id === id));
  }

  section("五、真删：评论挂到「账号已注销」下");
  {
    const [article] = await db
      .select({ id: articles.id })
      .from(articles)
      .limit(1);

    if (!article) {
      /*
        ⚠️ 开发库上一篇文章都没有时，这一节测不了。
        **不把它算成通过** —— 打印原因，让读的人知道哪一部分没被验证过。
      */
      console.log("  · 跳过节五：开发库里没有任何文章，造不出评论夹具。");
    } else {
      const id = await createFixtureUser("d");
      const commentId = await createFixtureComment(id, article.id, "d");
      await requestAccountDeletion(id);
      await db
        .update(users)
        .set({ deletionRequestedAt: new Date(Date.now() - 16 * MS_PER_DAY) })
        .where(eq(users.id, id));

      const removed = await deleteAccountNow(id);
      ok("到期的账号被删掉", removed);

      const left = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, id));
      ok("用户行真的没了", left.length === 0);

      const [comment] = await db
        .select({
          authorName: comments.authorName,
          userId: comments.userId,
        })
        .from(comments)
        .where(eq(comments.id, commentId));

      ok("评论还在（外键是 set null，不是 cascade）", comment !== undefined);
      ok(
        "评论的作者名变成了「账号已注销」",
        comment?.authorName === DELETED_ACCOUNT_LABEL,
        `实际 ${comment?.authorName ?? "(没有这一行)"}`,
      );
      ok("评论的 user_id 被外键置空", comment?.userId === null);
    }
  }

  section("六、一轮跑下来");
  {
    const id = await createFixtureUser("e");
    await requestAccountDeletion(id);
    await db
      .update(users)
      .set({ deletionRequestedAt: new Date(Date.now() - 16 * MS_PER_DAY) })
      .where(eq(users.id, id));

    const run = await runDueAccountDeletions();
    ok("它在这一轮里被删掉", run.deleted.includes(id));
    ok("到期的总数与删掉的数目自洽", run.due >= run.deleted.length);

    const left = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, id));
    ok("跑完之后查不到它了", left.length === 0);
  }

  section("七、残留");
  {
    await cleanup();

    const count = await residue();
    ok("残留为 0", count === 0, `${count} 行还在`);
  }
}

main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    fail += 1;
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await closeDb();
    } catch (error) {
      console.error("✗ 收尾关闭数据库连接失败：", error);
      fail += 1;
      process.exitCode = 1;
    }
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

  /*
    结束回调不得把已经非零的退出码改回零：异常与收尾失败可能发生在任何断言之前，
    此时 fail 计数仍是 0。只有两者都为零才置零。
  */
  if (fail > 0 || (process.exitCode ?? 0) !== 0) process.exitCode = 1;
});
