/**
 * 点赞的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-likes.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是三件「错了也不会报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **计数与行数一起动。** 点赞是两个事实（`likes` 里一行、内容表上一列），
 *    只在事务里同时改才不会漂。漂了的表现是「卡片上写着 5 个赞，点开只有 3 条」——
 *    而没有任何地方会报错。最后那条对账断言就是拿来盯它的。
 * 2. **取消是幂等的。** 重发、连点两下都会再走一次删；多减一次计数就是负数。
 * 3. **目标必须是已发布的。** 这是一个匿名写入口：没有这条校验，任何人都能对一条
 *    草稿的 id 点赞，而那条草稿的计数从此带着一个来源不明的数字。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它借用真实内容的计数，所以结束时必须**原样写回**
 * ══════════════════════════════════════════════════════════════════════════
 * 夹具不新建内容（那要造齐一篇文章的全部必填列与约束），而是挑三条**已发布**的
 * 真实内容，记下它们此刻的 `like_count`，跑完写回原值。自己插的那些点赞行按前缀清掉。
 *
 * 于是这一条与其余的探针略有不同：**它在共享的开发库上真的会短暂改动真实数据**。
 * 所以 `finally` 里那一次还原是必须的，不是锦上添花 —— 中途崩掉而不还原的话，
 * 开发库上就永久多出几个赞。
 *
 * ⚠️ 前缀固定（`probe-likes`），跑完按前缀精确自清并打印残留数。
 */

import "dotenv/config";

import { like as sqlLike, sql } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { essays, likes, users } from "../src/lib/db/schema";
import {
  hasLiked,
  like,
  unlike,
  type LikeTarget,
} from "../src/lib/services/likes";

/** ⚠️ 固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-likes";
const DEVICE = `${PREFIX}-device`;

type TableName = "articles" | "moments" | "essays";

type Fixture = {
  table: TableName;
  id: string;
  /** 动手之前的计数，结束时要写回。 */
  original: number;
  /**
   * 这一条是探针**自己造的**（随笔走这条），结束时删掉即可，不必写回计数。
   *
   * ⚠️ 为什么随笔不一样：开发库上可能一条已发布随笔都没有（2026-09-18 实测如此），
   * 而「点赞实装到随笔」是清单里点名的一条 —— 借不到真实内容就让那一条路径**测不到**，
   * 而「没测到」与「测过且通过」在输出上必须长得不一样。所以那一条改为自造。
   */
  owned: boolean;
};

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

/** 挑一条已发布的真实内容，记下它此刻的计数。 */
async function pickFixture(table: TableName): Promise<Fixture | null> {
  const rows = await db.execute<{ id: string; like_count: number }>(
    sql`select id, like_count from ${sql.identifier(table)}
         where status = 'published' and published_at is not null
         limit 1`,
  );

  const row = rows[0];

  return row
    ? { table, id: row.id, original: row.like_count, owned: false }
    : null;
}

/** 造一篇自己的随笔当夹具 —— 用不到真实内容，也不必写回任何计数。 */
async function createEssayFixture(): Promise<Fixture> {
  const [row] = await db
    .insert(essays)
    .values({
      title: `${PREFIX} 的随笔`,
      slug: `${PREFIX}-essay`,
      content: `${PREFIX} 的内容`,
      contentFormat: "markdown",
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: essays.id, likeCount: essays.likeCount });

  return {
    table: "essays",
    id: row.id,
    original: row.likeCount,
    owned: true,
  };
}

/** 把计数写回原来的值。⚠️ 自造的那些不还原 —— 它们会被整个删掉。 */
async function restoreCount(fixture: Fixture): Promise<void> {
  if (fixture.owned) return;

  await db.execute(
    sql`update ${sql.identifier(fixture.table)}
           set like_count = ${fixture.original}
         where id = ${fixture.id}`,
  );
}

async function cleanup(counted: Fixture[]): Promise<void> {
  await db.delete(likes).where(sqlLike(likes.deviceId, `${PREFIX}%`));
  await db.delete(users).where(sqlLike(users.username, `${PREFIX}%`));
  /* 自造的随笔连同它身上的点赞一起走 —— 外键是级联。 */
  await db.delete(essays).where(sqlLike(essays.slug, `${PREFIX}%`));

  for (const fixture of counted) {
    await restoreCount(fixture);
  }
}

async function residue(counted: Fixture[]): Promise<number> {
  const deviceRows = await db
    .select({ id: likes.id })
    .from(likes)
    .where(sqlLike(likes.deviceId, `${PREFIX}%`));

  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(sqlLike(users.username, `${PREFIX}%`));

  const essayRows = await db
    .select({ id: essays.id })
    .from(essays)
    .where(sqlLike(essays.slug, `${PREFIX}%`));

  let drifted = 0;

  for (const fixture of counted) {
    const rows = await db.execute<{ like_count: number }>(
      sql`select like_count from ${sql.identifier(fixture.table)}
           where id = ${fixture.id}`,
    );
    if (rows[0] && rows[0].like_count !== fixture.original) drifted += 1;
  }

  return deviceRows.length + userRows.length + essayRows.length + drifted;
}

async function createFixtureUser(): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      username: `${PREFIX}-user`,
      email: `${PREFIX}-user@example.test`,
      nickname: "探测用户",
    })
    .returning({ id: users.id });

  return row.id;
}

/* -------------------------------------------------------------------------- */
/* 探测                                                                        */
/* -------------------------------------------------------------------------- */

const visitor = { kind: "device", id: DEVICE } as const;

/**
 * 挑中的夹具。**模块级**而不是 `main` 里的局部变量 —— 下面 `finally` 那个兜底
 * 要用它把计数写回去，而那时 `main` 的作用域已经不在了。
 */
let fixtures: Fixture[] = [];

async function main(): Promise<void> {
  /*
    ⚠️ **先清残留，再挑夹具。** 反过来的话，`cleanup()` 里那条「删掉所有带前缀的
    随笔」会把下一步刚造出来的那条夹具一并删掉 —— 而症状是随笔那三条断言全部报
    「这条内容不存在」，看起来像服务层的目标校验坏了。

    📌 这个顺序问题就是这条探针第一次跑时抓到的，不是设想。
  */
  await cleanup([]);

  fixtures = [
    await pickFixture("articles"),
    await pickFixture("moments"),
    /* 随笔一律自造 —— 开发库上常常一条已发布的都没有，而那正是清单点名要测的一条。 */
    await createEssayFixture(),
  ].filter((f): f is Fixture => f !== null);

  section("一、三个目标各点一次");

  const targets: { name: string; target: LikeTarget; fixture: Fixture }[] = [];

  for (const fixture of fixtures) {
    const kind =
      fixture.table === "articles"
        ? "article"
        : fixture.table === "moments"
          ? "moment"
          : "essay";

    targets.push({
      name: kind,
      target: { kind, id: fixture.id } as LikeTarget,
      fixture,
    });
  }

  if (targets.length === 0) {
    /*
      ⚠️ 开发库上一条已发布内容都没有时，这一整块测不了。
      **不把它算成通过** —— 打印原因，让读的人知道哪一部分没被验证过。
    */
    console.log("  · 跳过：开发库里没有任何已发布内容，造不出夹具。");
  } else {
    console.log(
      `  · 夹具：${fixtures.map((f) => f.table).join(" / ")}（各自记下当前计数，结束写回）`,
    );
  }

  for (const { name, target, fixture } of targets) {
    const before = fixture.original;

    const first = await like(target, visitor);
    ok(
      `${name}：点一次计数加一`,
      first.ok && first.data.count === before + 1,
      first.ok ? `${first.data.count}` : JSON.stringify(first),
    );

    const second = await like(target, visitor);
    ok(
      `${name}：再点一次再加一（不去重，这是产品决定）`,
      second.ok && second.data.count === before + 2,
    );

    ok(`${name}：hasLiked 认得出来`, await hasLiked(target, visitor));

    const undone = await unlike(target, visitor);
    ok(
      `${name}：取消之后回到原值（两次一起删掉）`,
      undone.ok && undone.data.count === before,
    );

    ok(`${name}：hasLiked 变假`, !(await hasLiked(target, visitor)));

    const again = await unlike(target, visitor);
    ok(
      `${name}：没赞过时取消是幂等的，计数不动`,
      again.ok && again.data.count === before,
    );
  }

  section("二、草稿与不存在的目标");

  {
    const ghost: LikeTarget = {
      kind: "article",
      id: "00000000-0000-0000-0000-000000000000",
    };

    const missing = await like(ghost, visitor);
    ok("不存在的目标：拒绝", !missing.ok);

    /*
      草稿那一半要真有一条草稿才测得准。有的库上一条草稿都没有，那就跳过并说明 ——
      「没测到」与「测过且通过」在输出上必须长得不一样。
    */
    const drafts = await db.execute<{ id: string }>(
      sql`select id from articles where status = 'draft' limit 1`,
    );

    if (drafts[0]) {
      const draft = await like({ kind: "article", id: drafts[0].id }, visitor);
      ok("草稿：拒绝（这是匿名入口存在的条件）", !draft.ok);
    } else {
      console.log("  · 跳过草稿那一条：库里没有草稿文章。");
    }
  }

  section("三、两种来源互不干扰");

  if (targets.length > 0) {
    const { target, fixture } = targets[0];
    const userId = await createFixtureUser();

    await like(target, visitor);
    await like(target, { kind: "user", id: userId });

    const both = await like(target, visitor);
    ok(
      "访客与登录用户各点各的，计数一起涨",
      both.ok && both.data.count === fixture.original + 3,
    );

    const cancelled = await unlike(target, visitor);
    ok(
      "取消只删自己那两份，不动别人的",
      cancelled.ok && cancelled.data.count === fixture.original + 1,
    );

    ok(
      "登录用户那一份还在",
      await hasLiked(target, { kind: "user", id: userId }),
    );
  }

  section("四、残留");

  {
    await cleanup(fixtures);

    const left = await residue(fixtures);
    ok("残留为 0（含计数写回原值）", left === 0, `${left} 处`);
  }
}

main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    fail += 1;
    process.exitCode = 1;
  })
  .finally(async () => {
    /*
      ⚠️ 这一层是**保险**，不是装饰。

      上面 `main` 里每一节结束都清过一次，但中途抛错时那些清理不会执行 —— 而这一条
      探针真的会改到共享库上真实内容的计数。这里再兜一次，把行删掉、把计数写回去。
    */
    try {
      await cleanup(fixtures);
    } catch (error) {
      // 兜底本身失败不能盖掉真正的错误，但要说出来 —— 它意味着开发库上留了痕迹。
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

  /*
    结束回调不得把已经非零的退出码改回零：异常与收尾失败可能发生在任何断言之前，
    此时 fail 计数仍是 0。只有两者都为零才置零。
  */
  if (fail > 0 || (process.exitCode ?? 0) !== 0) process.exitCode = 1;
});
