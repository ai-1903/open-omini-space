import "server-only";

import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { articles, essays, likes, moments } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { getUserByUid } from "@/lib/services/users";

/**
 * 点赞。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两张面孔，都要说清
 * ══════════════════════════════════════════════════════════════════════════
 * **它是一个匿名写入口。** 全项目此前只有一处（`lib/actions/views.ts` 的记录观看），
 * 这是第二处。所以下面那条目标校验不是防御性写法，是这个入口存在的条件 ——
 * 少了它，任何人都能对一条**草稿**的 id 点赞，而计数与行会留下来。
 *
 * **它不做去重。** 同一个人点两次就是两个赞，这是产品决定，理由写在 `likes` 表上。
 * 因此「取消」删的是**该来源对该目标的全部行** —— 界面上那个心是亮与不亮的二态，
 * 只删最近一行会让「点两次再取消一次」之后仍然亮着。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  来源有两种，它们的差别只有一处
 * ══════════════════════════════════════════════════════════════════════════
 * 登录用户按 `users.id`，访客按那枚设备 Cookie 的值。两者的行为**完全一样**，
 * 唯一的差别是访客清掉 Cookie 之后就认不出自己了（于是取消不了旧的那些，但仍能
 * 再点）。所以这里没有「登录才能点」的判断 —— 那是产品口径，不是实现限制。
 */

export type LikeTarget =
  | { kind: "article"; id: string }
  | { kind: "moment"; id: string }
  | { kind: "essay"; id: string };

export type LikeActor =
  | { kind: "user"; id: string }
  | { kind: "device"; id: string };

/** 事务句柄。计数与行必须写在同一个事务里，所以下面几个都收它。 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/* -------------------------------------------------------------------------- */
/* 列与值的映射                                                                */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 下面这一组 switch 是排他弧的代价，与 `comments` 那边是同一个代价：
  加一种可点赞的对象 = 加一列 + 在这里多一个分支。漏掉一个分支时**编译会报错**
  （switch 覆盖了联合类型的全部成员），所以它是安全的 —— 真正的风险在
  `likes` 表的 CHECK 上，那一列忘加到列表里不会报错。
*/

function targetCondition(target: LikeTarget) {
  switch (target.kind) {
    case "article":
      return eq(likes.articleId, target.id);
    case "moment":
      return eq(likes.momentId, target.id);
    case "essay":
      return eq(likes.essayId, target.id);
  }
}

function actorCondition(actor: LikeActor) {
  return actor.kind === "user"
    ? eq(likes.userId, actor.id)
    : eq(likes.deviceId, actor.id);
}

function targetValues(target: LikeTarget) {
  return {
    articleId: target.kind === "article" ? target.id : null,
    momentId: target.kind === "moment" ? target.id : null,
    essayId: target.kind === "essay" ? target.id : null,
  };
}

function actorValues(actor: LikeActor) {
  return {
    userId: actor.kind === "user" ? actor.id : null,
    deviceId: actor.kind === "device" ? actor.id : null,
  };
}

/* -------------------------------------------------------------------------- */
/* 计数                                                                        */
/* -------------------------------------------------------------------------- */

/*
  计数是内容表上的一列，不是这张行表的聚合。两个理由：

    列表页每张卡片都要显示它 —— 聚合会把代价放在最热的那条路径上
    `view_count` 已经走过这条路，形状一致

  ⚠️ 它**不是**行表的投影，与行数之间也**没有**不变量：站主可以在后台直接改那两个数
  （`services/content-counts.ts`），改完它们必然对不上。这里此前挂过一条对账断言钉着
  「计数等于行数」，允许人工改之后它站不住，已经撤掉 —— 一个**必然误报**的断言比没有
  断言更糟，它会训练人忽略红灯，而红灯的用处恰恰是「平时不亮、亮了就有事」。

  计数与行在**没有人工干预**时的一致性，改由探针里那几条「点一次计数加一、取消回到
  原值」间接守着：它们只覆盖探针自己操作过的内容，但足以发现「事务没生效」这一类
  bug，而且不会对人工调整误报。
*/

async function bumpLikeCount(
  tx: Tx,
  target: LikeTarget,
  delta: number,
): Promise<number> {
  switch (target.kind) {
    case "article": {
      const [row] = await tx
        .update(articles)
        .set({ likeCount: sql`${articles.likeCount} + ${delta}` })
        .where(eq(articles.id, target.id))
        .returning({ count: articles.likeCount });
      return row?.count ?? 0;
    }
    case "moment": {
      const [row] = await tx
        .update(moments)
        .set({ likeCount: sql`${moments.likeCount} + ${delta}` })
        .where(eq(moments.id, target.id))
        .returning({ count: moments.likeCount });
      return row?.count ?? 0;
    }
    case "essay": {
      const [row] = await tx
        .update(essays)
        .set({ likeCount: sql`${essays.likeCount} + ${delta}` })
        .where(eq(essays.id, target.id))
        .returning({ count: essays.likeCount });
      return row?.count ?? 0;
    }
  }
}

/** 目标必须**存在、已发布、且有发布时间** —— 与评论那条写入路径同一个口径。 */
async function targetIsPublished(target: LikeTarget): Promise<boolean> {
  switch (target.kind) {
    case "article": {
      const [row] = await db
        .select({ id: articles.id })
        .from(articles)
        .where(
          and(
            eq(articles.id, target.id),
            eq(articles.status, "published"),
            isNotNull(articles.publishedAt),
          ),
        )
        .limit(1);
      return row !== undefined;
    }
    case "moment": {
      const [row] = await db
        .select({ id: moments.id })
        .from(moments)
        .where(
          and(
            eq(moments.id, target.id),
            eq(moments.status, "published"),
            isNotNull(moments.publishedAt),
          ),
        )
        .limit(1);
      return row !== undefined;
    }
    case "essay": {
      /*
        ⚠️ 这里**不**排除私密随笔（`is_private`）。

        私密那一档管的是「正文给不给人看」，而点赞不泄漏正文的任何一个字；
        而解锁之后的访客赞一下是合理的。前台的锁定态本来就不会画那个按钮，
        而这是一个匿名入口 —— 挡的是「能伪造的入口」，不是「用户不该做的事」。
      */
      const [row] = await db
        .select({ id: essays.id })
        .from(essays)
        .where(
          and(
            eq(essays.id, target.id),
            eq(essays.status, "published"),
            isNotNull(essays.publishedAt),
          ),
        )
        .limit(1);
      return row !== undefined;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 读写                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 点一个赞。**每次都插一行，不查有没有赞过** —— 去重这一条被明确否掉了。
 */
export async function like(
  target: LikeTarget,
  actor: LikeActor,
): Promise<ActionResult<{ count: number }>> {
  if (!(await targetIsPublished(target))) {
    return fail("NOT_FOUND", "这条内容不存在。");
  }

  return db.transaction(async (tx) => {
    await tx.insert(likes).values({
      ...targetValues(target),
      ...actorValues(actor),
    });

    return ok({ count: await bumpLikeCount(tx, target, 1) });
  });
}

/**
 * 取消。删掉**该来源对该目标的全部行**，一次点过几个就减几个。
 *
 * 没赞过时**不报错**、也不动计数 —— 它是幂等的：重发、连点两下都回同一个结果。
 */
export async function unlike(
  target: LikeTarget,
  actor: LikeActor,
): Promise<ActionResult<{ count: number }>> {
  return db.transaction(async (tx) => {
    const removed = await tx
      .delete(likes)
      .where(and(targetCondition(target), actorCondition(actor)))
      .returning({ id: likes.id });

    /*
      一行都没删掉：他本来就没赞过。**仍然要回当前计数** —— 调用方拿它更新界面，
      回 0 会让一个显示着 12 个赞的卡片忽然变成 0。
    */
    if (removed.length === 0) {
      return ok({ count: await bumpLikeCount(tx, target, 0) });
    }

    return ok({ count: await bumpLikeCount(tx, target, -removed.length) });
  });
}

/**
 * 这个人赞过这一条没有。前台那个心形亮不亮就是它。
 *
 * ⚠️ 它**只回答「有没有」**，不回答「他还能不能取消」—— 后者对访客来说取决于他那枚
 * Cookie 还在不在，而那件事没有服务端判据（认不出来就是认不出来）。
 */
export async function hasLiked(
  target: LikeTarget,
  actor: LikeActor,
): Promise<boolean> {
  const [row] = await db
    .select({ id: likes.id })
    .from(likes)
    .where(and(targetCondition(target), actorCondition(actor)))
    .limit(1);

  return row !== undefined;
}

/* -------------------------------------------------------------------------- */
/* 某个用户赞过什么（主页那块）                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 主页上的一行「他赞过这个」。
 *
 * ⚠️ 它是**拼好的投影**，不是三份内容契约。三种可点赞的对象形状差别很大（文章有
 * slug 与摘要、瞬息没有标题、随笔有自己的字段），把它们各自的契约都交给前台再合并
 * 是一件不划算的事 —— 主页那一行要的只有「哪一篇、叫什么、在哪、什么时候」。
 * 所以合并发生在这一层，出去的是一个已经能渲染成一行东西。
 */
export type LikedItem = {
  kind: LikeTarget["kind"];
  title: string;
  /** 站内地址。 */
  url: string;
  /** 他**最近一次**赞这一条的时间（ISO）。见下面关于去重的那一段。 */
  likedAt: string;
};

/**
 * 翻页游标。
 *
 * ⚠️ **`likedAt` 是数据库给我的原文**（形如 `2026-09-18 15:49:27.803934+00`），
 * 不是 ISO 字符串，**调用方不要解析它、更不要重新格式化** —— 原样回传。
 *
 * 缘由是精度：数据库的时间戳是**微秒**，而 `new Date(x).toISOString()` 只到毫秒，
 * 且是**向下**截断。截断后的边界比真实值小，于是 `liked_at < 边界` 把同一毫秒里
 * 排在后面的行全部排除 —— 症状是「翻页少了几条」，不报任何错。
 *
 * ⚠️ 同一毫秒比你想象的常见：一次批量操作、种子数据、连着点两下都会撞上。
 * 探针里专门有一条把全部点赞压到同一时刻来钉这件事。
 */
export type LikedCursor = { likedAt: string; id: string };

/** 一页最多几条。与主页上的评论那一块同一个量级。 */
export const MAX_LIKED_LIMIT = 50;

/**
 * 某个用户赞过的东西，最近的在前。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三处要定死的，逐条的理由
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**去重：同一篇最多出现一次**，取他最近一次赞的时间。
 *
 *     点赞本身**不去重**（同一个人点两次就是两行，那是产品决定，写在 `likes` 表上）。
 *     但那是「计数的语义」，不是「列表的语义」 —— 主页上连着两行一模一样的标题，
 *     读起来像页面坏了，而不像「他赞了两次」。所以这两个语义在这里**故意不同**，
 *     而这个差别只在这一个函数里体现，计数那条路一行不改。
 *
 * 二、**赞过的东西现在看不见了，整行跳过**（而不是占一个「已删除」）。
 *
 *     三种内容被删掉时 `likes` 会 cascade 删掉（见表定义），所以「被删了」这一种
 *     在这里根本不会出现 —— 真正会撞上的是**转回草稿**：行还在，而那一篇对外
 *     不存在了。
 *
 *     跳过而不是占位，判据是**点赞没有自己的内容**。一条评论即使出处没了，它自己
 *     那段话仍然值得读；而「他赞过某一篇你看不到的」读不出任何意思，占一个「已删除」
 *     只是噪声。反过来，把它连标题一起显示出来会泄露「有一篇还没发布的文章，
 *     标题是这个」—— 与评论那边同一条判据（那边是给地址前先看 `status`）。
 *
 * 三、**自己看与别人看是同一份。** 不做第二个视角：点赞本来就是公开动作，而
 *     主页上那一块「我自己看自己」与「别人看我」不该是两个列表 ——
 *     那两个迟早会分叉，而分叉的那一份没人会发现。
 *
 * ── 它**不看** `show_likes_on_profile` ──────────────────────────────────
 * 与评论那边同一条：那是一条显示偏好，不是访问控制。要不要渲染那一块由页面判。
 */
export async function listLikedByUser(input: {
  uid: number;
  limit?: number;
  after?: LikedCursor | null;
}): Promise<{ items: LikedItem[]; hasMore: boolean; tail: LikedCursor | null }> {
  const limit = Math.min(
    Math.max(Math.floor(input.limit ?? 20), 1),
    MAX_LIKED_LIMIT,
  );

  const user = await getUserByUid(input.uid);
  if (!user) return { items: [], hasMore: false, tail: null };

  /*
    ⚠️ 分页的游标是**点赞行**上的，而列表是按「目标」去重之后再给出的。

    两者不同会让分页出现一种安静的错：一页取 20 行点赞，去重之后可能只剩 12 条，
    而下一页从第 21 行接着取 —— 中间那 8 条被去重吃掉的**不是重复**，是它们的目标
    已经在别处出现过了，而那一处可能落在上一页。表现是「翻页时某些内容不见了」。

    所以这里**按目标聚合之后再分页**：先取出这个人全部的点赞（他有几百条也只是一张
    小表上的一个索引扫描），在 SQL 里 group by 目标取 max(created_at)，然后才切页。
    这样每一条目标恰好占一个位置，游标落在目标上而不是点赞行上。
  */
  /*
    ⚠️ `liked_at` 是 **string**，不是 Date。

    `db.execute` 是裸路径：驱动不做类型解析，timestamptz 出来就是原文
    （`select now()` 在它下面返回的也是字符串）。写成 `Date` 不会报错，
    但等着一个 Date 用的时候才会发现 —— 而且那时错误看起来在别处。

    这里正好要用它的原文：游标原样交给 SQL 再转回 timestamptz，微秒不丢。
  */
  /*
    ⚠️ **可见性必须在 SQL 里判，不能取回来再在 JS 里滤。**

    这是这一份数据最要紧的一处判据。分页是 SQL 做的（limit），而被赞的那一篇
    自己的性质决定它可不可见 —— 两者分开的后果是：一页取 20 行，滤掉草稿与私密
    之后只剩 12 条，而 hasMore 仍按 20 行算。那条路不会报错，只会让主页上那一块
    静静地少几条、并且提前显示「没有更多了」。

    上面关于去重的那一段（按目标聚合之后再分页）解决的是同一个坑的另一半。
    两半一起，limit 数的才是「真的要显示的行」。

    ⚠️ 下面这段 SQL 里的注释一律用 `--`，不要写块注释：整段是 JS 的模板字符串，
    注释里只要出现一个反引号，字符串就提前截断了；而报错会落在几十行之外 ——
    第一次写这段时绊了两回，一次是反引号，一次是注释的结束符自己。
  */
  const grouped = await db.execute<{
    kind: string;
    target_id: string;
    liked_at: string;
  }>(sql`
    with grouped as (
      select
        case
          when ${likes.articleId} is not null then 'article'
          when ${likes.momentId} is not null then 'moment'
          else 'essay'
        end as kind,
        coalesce(${likes.articleId}, ${likes.momentId}, ${likes.essayId}) as target_id,
        max(${likes.createdAt}) as liked_at
      from ${likes}
      where ${likes.userId} = ${user.id}
      group by 1, 2
    )
    select kind, target_id, liked_at
    from grouped g
    where (
      (g.kind = 'article' and exists (
        select 1 from ${articles}
        where ${articles.id} = g.target_id and ${articles.status} = 'published'
      ))
      or (g.kind = 'moment' and exists (
        select 1 from ${moments}
        where ${moments.id} = g.target_id and ${moments.status} = 'published'
      ))
      or (g.kind = 'essay' and exists (
        select 1 from ${essays}
        where ${essays.id} = g.target_id
          and ${essays.status} = 'published'
          and not ${essays.isPrivate}
      ))
    )
    ${
      input.after
        ? /*
            ⚠️ 三处一起看：

            一、绑的是字符串再显式转 timestamptz，不是 Date。postgres-js 只认字符串
                与 Buffer 作参数，一个 Date 会在 Buffer.byteLength 上抛
                ERR_INVALID_ARG_TYPE。第一页正常、第二页 500，看起来像分页坏了。

            二、两个字段一起比（行值比较），不能只比 liked_at。排序是
                liked_at desc, target_id desc，游标的判据也必须是这一对；只比时间的话，
                同一时刻里排在后面的那些永远取不到。

            三、input.after.likedAt 是数据库原文，不是 ISO 字符串。见 LikedCursor
                上那一段：走一圈 new Date().toISOString() 会把微秒向下截掉，
                截断后的边界比真实值小，同一毫秒里后面的行就全被排除。
          */
          sql`and (g.liked_at, g.target_id) < (${input.after.likedAt}::timestamptz, ${input.after.id}::uuid)`
        : sql``
    }
    order by g.liked_at desc, g.target_id desc
    limit ${limit + 1}
  `);

  const page = grouped.slice(0, limit);

  return {
    items: await hydrateLikedItems(page),
    hasMore: grouped.length > limit,
    tail: page.at(-1)
      ? {
          /*
            ⚠️ **原样**，不走 `new Date().toISOString()`。见 `LikedCursor` 上那一段：
            那一圈往返会把微秒截掉，而截掉之后翻页会静静地少几条。
          */
          likedAt: page.at(-1)!.liked_at,
          id: String(page.at(-1)!.target_id),
        }
      : null,
  };
}

/**
 * 把「目标的 id」补成「能渲染成一行」的东西。
 *
 * 三种内容各查一次，只取标题与地址需要的列 —— 加起来最多三次小查询，而它们各自
 * 走主键索引。一次 join 三种表做不到（排他弧，同一行只有一个目标）。
 */
async function hydrateLikedItems(
  rows: readonly { kind: string; target_id: string; liked_at: string }[],
): Promise<LikedItem[]> {
  const idsOf = (kind: string) =>
    rows.filter((row) => row.kind === kind).map((row) => String(row.target_id));

  const articleIds = idsOf("article");
  const momentIds = idsOf("moment");
  const essayIds = idsOf("essay");

  const [articleRows, momentRows, essayRows] = await Promise.all([
    articleIds.length === 0
      ? []
      : db
          .select({
            id: articles.id,
            slug: articles.slug,
            title: articles.title,
            status: articles.status,
          })
          .from(articles)
          .where(inArray(articles.id, articleIds)),
    momentIds.length === 0
      ? []
      : db
          .select({
            id: moments.id,
            content: moments.content,
            status: moments.status,
          })
          .from(moments)
          .where(inArray(moments.id, momentIds)),
    essayIds.length === 0
      ? []
      : db
          .select({
            id: essays.id,
            slug: essays.slug,
            title: essays.title,
            status: essays.status,
            isPrivate: essays.isPrivate,
          })
          .from(essays)
          .where(inArray(essays.id, essayIds)),
  ]);

  const articleById = new Map(
    articleRows.filter((row) => row.status === "published").map((r) => [r.id, r]),
  );
  const momentById = new Map(
    momentRows.filter((row) => row.status === "published").map((r) => [r.id, r]),
  );
  /*
    ⚠️ 私密随笔也跳过。它不是「还没发布」，而是「只有本人（或拿到密码的人）看得见」
    —— 在一份**公开**的主页列表上给出它的标题，与在搜索里给出正文是同一条错。
  */
  const essayById = new Map(
    essayRows
      .filter((row) => row.status === "published" && !row.isPrivate)
      .map((r) => [r.id, r]),
  );

  const items: LikedItem[] = [];

  for (const row of rows) {
    const id = String(row.target_id);
    const likedAt = new Date(row.liked_at).toISOString();

    if (row.kind === "article") {
      const target = articleById.get(id);
      if (!target) continue;

      items.push({
        kind: "article",
        title: target.title,
        url: `/posts/${target.slug}`,
        likedAt,
      });
      continue;
    }

    if (row.kind === "moment") {
      const target = momentById.get(id);
      if (!target) continue;

      items.push({
        kind: "moment",
        title: deriveMomentTitle(target.content),
        url: `/trice/${target.id}`,
        likedAt,
      });
      continue;
    }

    const target = essayById.get(id);
    if (!target) continue;

    items.push({
      kind: "essay",
      title: target.title,
      url: `/essays/${target.slug}`,
      likedAt,
    });
  }

  return items;
}

/**
 * 瞬息没有标题 —— 从正文里压一行出来。
 *
 * 与 `search/document.ts` 的 `deriveTitle` 是同一件事，但**刻意不共用**：那个的长度
 * 是为搜索结果那一行定的，而这一行在主页上比它窄（旁边还有类型与时间）。硬凑到一起
 * 会让「改搜索结果的标题长度」意外改掉主页上显示的东西。
 */
const LIKED_MOMENT_TITLE_LENGTH = 40;

function deriveMomentTitle(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();

  return flat.length > LIKED_MOMENT_TITLE_LENGTH
    ? `${flat.slice(0, LIKED_MOMENT_TITLE_LENGTH)}…`
    : flat;
}
