import "server-only";

import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { db } from "@/lib/db";
import { type CommentTarget } from "@/lib/comment-target";
import {
  articles,
  books,
  bookReviewMeta,
  commentMedia,
  comments,
  essays,
  media,
  mediaCollections,
  moments,
  users,
  type Comment,
  type CommentStatus,
} from "@/lib/db/schema";
import { hasWriteRole } from "@/lib/auth/roles";
import {
  COMMENT,
  type CommentContract,
  type CommentImageContract,
} from "@/lib/data/collections";
import { project } from "@/lib/data/project";
import { COMMENT_COLLECTION } from "@/lib/settings/content";
import { deleteMedia } from "@/lib/services/media";
import { getUserByUid } from "@/lib/services/users";
import {
  DEFAULT_COMMENT_COPY,
  DEFAULT_COMMENT_LIMIT_DEPTH,
  DEFAULT_COMMENT_MODERATION_MODE,
  DEFAULT_COMMENT_PAGE_SIZE,
  DEFAULT_MAX_COMMENT_DEPTH,
  commentModerationModeValue,
  initialCommentStatus,
  publiclyVisibleStatuses,
  type CommentModerationMode,
} from "@/lib/settings/comments";
import { resolveMediaPolicy } from "@/lib/services/media-policy";
import { getCommittedSettingValue } from "@/lib/services/settings";
import {
  missingAnonymousFields,
  type CommentCreateInput,
  type CommentModerationInput,
} from "@/lib/validation/comments";
import { fail, ok, violatedConstraint, type ActionResult } from "@/lib/errors";

/**
 * 评论的数据访问。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里原来是一个恒返回 0 的占位，现在换成了真实现
 * ══════════════════════════════════════════════════════════════════════════
 * 占位时期留下的一条约定仍然成立：**签名不变**。`countComments(articleId)` 的调用方
 * （文章页的 `ArticleComments` 插槽）不需要改动，所以那条「插槽 → 服务层 → 表」的链路
 * 从第一天起就是通的，而不是等到功能成形才接上。
 *
 * 那个占位当时为什么是对的：因为评论的产品形态没定 —— 要不要审核、支不支持匿名、
 * 能不能回复、作者的回复算不算一条评论。没有这些答案的表结构只能靠猜，而猜出来的列
 * 正是将来要拆掉重建的东西。这些问题现在都有答案了，所以表建起来了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  公开读路径**不 select 敏感列**
 * ══════════════════════════════════════════════════════════════════════════
 * 匿名访客的邮箱是个人信息，审核备注是站长的内部记录。两者都**不在**下面那份
 * `PUBLIC_COMMENT_COLUMNS` 里 —— 于是它们不会进入查询结果，而不是「查出来再在 JS 里
 * 删掉」。后者的失败方式是静默的：某天有人把整个行对象传给了组件，邮箱就跟着上了
 * 浏览器，而没有任何地方会拦。
 *
 * 需要邮箱的是后台的审核界面，它走 `listCommentsForModeration` —— 另一个函数、
 * 另一组装列，而且只在 `requireEditor` 之后被调用。
 */

/* -------------------------------------------------------------------------- */
/* 类型                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 读评论的人。
 *
 * 前台由会话构造，服务层只认这三个字段，不自己去读会话 —— 否则每个读路径都会多一次
 * 会话查询，而这一层也就没法脱离请求上下文测试。
 */
export type CommentViewer = {
  /** 登录用户的 id。匿名访客为 `null`。 */
  userId: string | null;
  /** 登录用户的昵称，写入时作为署名快照。匿名为空串。 */
  nickname: string;
  /** 是否具备审核权限（后台会话的 admin / editor）。 */
  isModerator: boolean;
};

/** 未登录、也没有审核权限的读评论者。 */
export const ANONYMOUS_VIEWER: CommentViewer = {
  userId: null,
  nickname: "",
  isModerator: false,
};

/**
 * 能安全送到浏览器的评论字段。
 *
 * ⚠️ **形状已经搬进契约了**（`lib/data/collections.ts` 的 `CommentContract`）——
 * 与 `PublicUser` → `UserContract` 同一个做法。这里是**别名**，不是第二份定义：
 * 名字留着是因为已有调用点（三个组件）都按它 import，改名字只会制造一次无谓的
 * 大范围改动，而形状只有一个来源。
 *
 * 搬家的理由与 `PublicUser` 那次一模一样：写在服务层的形状，只有服务层的人在维护；
 * 写进契约之后，`project()` 会按它裁剪，而 `pnpm check:data` 会替它对账。
 *
 * ⚠️ **`createdAt` 的类型随之从 `Date` 变成了 ISO 字符串** —— 契约的 `timestamp`
 * 约定就是字符串（见 `contract.ts` 的 `FieldSpec`）。原先用 `Date` 时，同一个字段
 * 跨 RSC 边界前后是不同类型，而这件事被藏起来了。
 */
export type PublicComment = CommentContract;

/**
 * 一条评论配图。只带渲染需要的字段。
 *
 * ⚠️ 形状同样已经搬进契约（`CommentImageContract`）—— 这里是别名。
 * 与 `PublicComment` 同上，见那一段。
 */
export type CommentImage = CommentImageContract;

/** 一棵对话树。`children` 已经按时间排好。 */
export type CommentNode = PublicComment & { children: CommentNode[] };

/** 一页评论：顶层评论树，加上顶层评论的总数（用于分页）。 */
export type CommentPage = {
  roots: CommentNode[];
  /** 顶层评论总数，不是全部评论数 —— 分页按顶层算。 */
  total: number;
};

/**
 * 一次最多能加载多少条顶层评论。
 *
 * 防御性的上限：窗口大小来自地址栏（`?comments=<数字>`），一个被手改过的地址不该让服务端
 * 去取一个几万条的列表。它同时是「加载更多」能走到的最远处 —— 到了这里就不再显示按钮。
 */
export const MAX_COMMENT_LOAD_LIMIT = 200;

/**
 * 公开读路径的选列清单。**那个安全保证唯一被写下来的地方。**
 *
 * `author_email`、`moderator_note`、`moderated_at`、`moderated_by` 都不在这里。
 *
 * 最后那一项来自 `users`，所以用到这份清单的查询都要带上 `leftJoin(users, AVATAR_ON)`。
 */
const PUBLIC_COMMENT_COLUMNS = {
  id: comments.id,
  articleId: comments.articleId,
  parentId: comments.parentId,
  rootId: comments.rootId,
  depth: comments.depth,
  status: comments.status,
  userId: comments.userId,
  authorName: comments.authorName,
  authorUrl: comments.authorUrl,
  authorAvatarUrl: users.avatarUrl,
  authorRole: users.role,
  content: comments.content,
  createdAt: comments.createdAt,
  /*
    ⚠️ 同一个时间戳的**数据库原文**，只给翻页游标用。

    为什么要多带一列：数据库的 timestamptz 是**微秒**精度，而驱动把它转成 JS 的
    `Date` 时只剩毫秒，且是**向下**截断。游标若拿 `createdAt.toISOString()` 出去，
    边界会比真实值小，于是 `lt(createdAt, 边界)` 把**同一毫秒里排在后面的行全部
    排除** —— 症状是「翻页少了几条」，不报任何错。

    同一毫秒不罕见：批量导入、种子数据、一次事务里连着插几条都会撞上。

    ⚠️ 不要把这个字段塞进契约或界面文案里，它只走 `CommentRowCursor`。
  */
  createdAtText: sql<string>`${comments.createdAt}::text`.as("created_at_text"),
} as const;

/**
 * 连接 `users` 取头像时的条件。用到 `PUBLIC_COMMENT_COLUMNS` 的查询都要带上它。
 *
 * ── 必须是 LEFT JOIN，不能是 INNER ──────────────────────────────────────
 * 匿名评论的 `user_id` 为 NULL，内连接会把它们整批排除掉 —— 而匿名评论恰恰是评论区
 * 的大多数。写成 `INNER` 的症状是「登录用户发的评论都在，匿名的全没了」，而它很容易
 * 被误以为是谁删了东西，不会有人先怀疑一个 join。
 */
const AVATAR_ON = eq(comments.userId, users.id);

type PublicCommentRow = {
  id: string;
  articleId: string | null;
  parentId: string | null;
  rootId: string;
  depth: number;
  status: CommentStatus;
  userId: string | null;
  authorName: string;
  authorUrl: string | null;
  authorAvatarUrl: string | null;
  authorRole: string | null;
  content: string;
  createdAt: Date;
  /** 见 `PUBLIC_COMMENT_COLUMNS` 上那一段：翻页游标用的是它，不是 `createdAt`。 */
  createdAtText: string;
};

/**
 * 把一行查询结果收敛成公开形状。
 *
 * 锁定行的正文在这里被抹掉 —— 抹的地方只有这一处，所以「锁定了却还看得到内容」这种
 * 情况不需要在每个渲染分支里各自提防。
 */
/**
 * 行 → **契约形状的对象，但值还是「派生之前」的**。
 *
 * ⚠️ 它**不裁剪、也不执行那条锁定规则** —— 两件事都归 `project(COMMENT, …)`。
 * 它只负责一件事：**值的形状**（`authorRole` 算成布尔、`Date` 转成 ISO 字符串）。
 * 那正是 `project.ts` 说的分工：「值怎么变」归取数，「哪些键能出去」归它。
 *
 * 拆出这一半是为了让数据契约的取数（`listCommentRowsForData` /
 * `getCommentRowForData`）能复用它 —— 否则同一套字段映射会写两遍，
 * 而两遍迟早会漂移，症状是「后台看到的评论少了一个字段，前台却有」。
 */
function toCommentShape(row: PublicCommentRow): PublicComment {
  return {
    id: row.id,
    articleId: row.articleId,
    parentId: row.parentId,
    rootId: row.rootId,
    depth: row.depth,
    status: row.status,
    userId: row.userId,
    authorName: row.authorName,
    authorUrl: row.authorUrl,
    authorAvatarUrl: row.authorAvatarUrl,
    authorIsModerator: row.authorRole !== null && hasWriteRole(row.authorRole),
    content: row.content,
    hidden: false,
    // 图片由调用方批量查出来再填进去 —— 每条评论各查一次会变成 N+1。
    images: [],
    /*
      ⚠️ 契约的 `timestamp` 是 **ISO 字符串**，不是 `Date` —— 见 `contract.ts`
      的 `FieldSpec`。原先这里给的是 `Date`，而它跨 RSC 边界之后在两边是不同类型，
      那件事被藏起来了。改字符串之后两边一模一样。
    */
    createdAt: row.createdAt.toISOString(),
  };
}

function toPublicComment(row: PublicCommentRow): PublicComment {
  /*
    ⚠️ **`content` 与 `hidden` 不在这里派生** —— 它们由契约的 `redact` 决定
    （`lib/data/collections.ts` 的 `COMMENT`）。`toCommentShape()` 给的是
    **派生之前**的值，随后 `project()` 会按那一条规则覆盖掉。
    真正的规则只有一份，在契约里。

    从前这两行是这样的：
        const hidden = row.status === "locked";
        content: hidden ? "" : row.content,
    它能用，但那条规则**只活在**这个函数里 —— 谁绕过 `toPublicComment()` 直接拿行，
    谁就绕过了它。改到契约上之后，规则由 `project()` 无条件执行，
    而那是这一层唯一的裁剪点。
  */
  return project(COMMENT, toCommentShape(row));
}

/* -------------------------------------------------------------------------- */
/* 数据契约的取数                                                              */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **这一段是给 `lib/data/adapters.ts` 用的，不是给页面用的。**

  为什么取数留在这里、而不是写进 `adapters.ts`：评论区那几条读路径都带
  `leftJoin(users, AVATAR_ON)`（要现读头像与角色），而 `users` 表的 SQL 只许出现在
  `lib/services/users.ts` 与 `lib/auth/` —— 由 `pnpm check:identity` 强制。
  所以 `adapters.ts` 里那一条**一行 SQL 都没有**，只 `import` 这两个函数转手，
  与身份中心那几个集合同一个形状。

  ⚠️ **它们是「通用读者」，不是评论读路径的替代品。** 评论区真正用的
  `listArticleComments` / `listMomentComments` / `listWhisperThreads` 是**策略驱动**的
  （可见性取决于 `getCommentPolicy()` 的模式，还分悄悄话，最后要拼成一棵树），
  那些留在这一层 —— 只是它们现在**返回契约类型**，而裁剪与「锁定时抹掉正文」
  都由 `project(COMMENT, …)` 统一执行。
*/

/** 键集分页的游标内容。⚠️ 不透明地交给 `adapters.ts` 编码，调用方别解析它。 */
/**
 * 翻页游标。
 *
 * ⚠️ **`createdAt` 是数据库给我的原文**（形如 `2026-09-18 15:49:27.803934+00`），
 * 不是 ISO 字符串，**不要解析、不要重新格式化** —— 原样回传。
 *
 * 缘由是精度：走一圈 `new Date().toISOString()` 会把微秒向下截掉，截断后的边界
 * 比真实值小，同一毫秒里排在后面的行就全被排除。详见 `PUBLIC_COMMENT_COLUMNS`
 * 里 `createdAtText` 那一段。
 *
 * 📌 旧的游标（ISO 字符串）仍然有效：postgres 两种格式都认。所以换掉它不需要
 * 让谁作废手上的游标。
 */
export type CommentRowCursor = { createdAt: string; id: string };

/**
 * 一页评论，`createdAt` 倒序。
 *
 * ⚠️ **键集分页**（游标记住「上一页最后一行排在哪」），不是 `offset` ——
 * 理由见 `contract.ts` 的 `Query.cursor`：offset 在数据变动时会跳行或重复。
 */
export async function listCommentRowsForData(input: {
  limit: number;
  after: CommentRowCursor | null;
  /**
   * 后台读者看得到未审核的；公开读者只看得见**已通过**与**已锁定**的。
   *
   * ⚠️ 锁定的要放进来 —— 它在界面上是一条「此评论已隐藏」的占位，
   * 而不是一个空洞。把它滤掉会让它下面的回复凭空挂在别人的回复上。
   */
  includeUnapproved: boolean;
}): Promise<{ rows: PublicComment[]; hasMore: boolean; tail: CommentRowCursor | null }> {
  const conditions: Array<ReturnType<typeof and>> = [isNull(comments.bookId)];

  if (!input.includeUnapproved) {
    conditions.push(inArray(comments.status, ["approved", "locked"]));
  }

  if (input.after) {
    /*
      ⚠️ **不要把游标里的时间转成 `Date`，也不要写成裸的 `sql` 模板里绑一个 Date。**

      两件事各是一个坑，凑在一起是同一个症状：翻页静静地少几行。

      一、`new Date(...)` 只到毫秒，而数据库的时间戳是微秒，转换是**向下**截断的。
          截断后的边界比真实值小，`created_at < 边界` 于是把同一毫秒里排在后面的行
          全部排除。同一毫秒不罕见：批量导入、种子数据、一次事务里连着插几条。
          所以这里直接把游标里的**原文**交给 postgres 转，不让它经过 JS。

      二、postgres-js 的参数只认字符串与 Buffer，一个 `Date` 会在 `Buffer.byteLength`
          上抛 `ERR_INVALID_ARG_TYPE`。第一页正常、第二页 500，看起来像分页逻辑坏了。
          用 `::timestamptz` 显式转换，两种问题一起避开。

      三、仍然用 `lt()` / `eq()` 而不是把整个条件塞进一个 `sql` 模板 —— 值映射与列名
          的引号由 drizzle 负责，不容易写错列名。
    */
    const boundary = sql`${input.after.createdAt}::timestamptz`;

    /*
      严格小于 —— 用 `lte` 的话，同一毫秒上的第二行会被反复取到，
      症状是「翻页翻不动，同一批一直出现」。
      多取一行（`limit + 1`）只为了回答「还有没有下一页」，回来之后丢掉。
    */
    conditions.push(
      or(
        lt(comments.createdAt, boundary),
        and(eq(comments.createdAt, boundary), lt(comments.id, input.after.id)),
      ),
    );
  }

  const rows = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(comments.createdAt), desc(comments.id))
    .limit(input.limit + 1);

  const page = rows.slice(0, input.limit);
  const last = page.at(-1);

  return {
    /*
      ⚠️ 出去的是 `toCommentShape()` 的产物 —— **派生之前**的对象。
      裁剪与「锁定时抹掉正文」由 `project(COMMENT, …)` 做，不在这里做。
    */
    rows: page.map(toCommentShape),
    hasMore: rows.length > input.limit,
    tail: last
      ? {
          /*
            ⚠️ 用原文那一列，**不是** `last.createdAt.toISOString()`。
            后者会把微秒截掉，同一毫秒的后续行在下一页取不到，且不报错。
          */
          createdAt: last.createdAtText,
          id: last.id,
        }
      : null,
  };
}

/** 一条评论（含作者头像与角色的 join）。找不到返回 `null`。 */
export async function getCommentRowForData(
  id: string,
  includeUnapproved: boolean,
): Promise<PublicComment | null> {
  const conditions = [eq(comments.id, id), isNull(comments.bookId)];

  if (!includeUnapproved) {
    conditions.push(inArray(comments.status, ["approved", "locked"]));
  }

  const [row] = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(and(...conditions))
    .limit(1);

  return row ? toCommentShape(row) : null;
}

/**
 * 一批评论的配图，按评论 id 归组。
 *
 * 一次查完这一页所有评论的图，而不是每条评论查一次：一页二十条评论就是二十次往返，
 * 而那些查询彼此毫无依赖。
 */
async function loadCommentImages(
  commentIds: string[],
): Promise<Map<string, CommentImage[]>> {
  const grouped = new Map<string, CommentImage[]>();
  if (commentIds.length === 0) return grouped;

  const rows = await db
    .select({
      commentId: commentMedia.commentId,
      id: media.id,
      url: media.url,
      width: media.width,
      height: media.height,
      alt: media.alt,
      ageRating: media.ageRating,
    })
    .from(commentMedia)
    .innerJoin(media, eq(commentMedia.mediaId, media.id))
    .where(inArray(commentMedia.commentId, commentIds))
    // 顺序就是作者上传的顺序。这里排一次，渲染时不必再排。
    .orderBy(asc(commentMedia.sortOrder));

  for (const row of rows) {
    const list = grouped.get(row.commentId) ?? [];
    list.push({
      id: row.id,
      url: row.url,
      width: row.width,
      height: row.height,
      alt: row.alt,
      ageRating: row.ageRating,
    });
    grouped.set(row.commentId, list);
  }

  return grouped;
}

/* -------------------------------------------------------------------------- */
/* 设置                                                                        */
/* -------------------------------------------------------------------------- */

export type CommentPolicy = {
  enabled: boolean;
  mode: CommentModerationMode;
  /**
   * 回复层数上限。**`null` 表示不限** —— 而不是一个大整数。
   *
   * 用 `null` 而不是 `999`：调用方要判断的正是「有没有上限」这件事，而一个假装成
   * 无限的整数会让每个调用点都得自己知道「这个数其实不用看」。`null` 让「不限制」
   * 成为一个必须显式处理的分支。见 `comments.limitDepth`。
   */
  maxDepth: number | null;
  pageSize: number;
  allowAnonymous: boolean;
  whisperEnabled: boolean;
  /** 评论配图的大小上限（字节），由「评论 → 媒体上传」里的两项换算而来。 */
  imageMaxBytes: number;
  /** 同一件事的人话写法，给界面用。服务端算好，免得客户端各拼一遍。 */
  imageMaxLabel: string;
};

/**
 * 读评论的全部策略设置。
 *
 * ── 为什么用 `getCommittedSettingValue` 而不是 `getSettingValue` ────────
 * 这些值决定的是**访客看到什么**，而开发模式开着时站主手里有一份尚未发布的草稿。
 * 用工作副本的话，站主在开发模式里把审核策略拨到「不审核」，访客的评论会跟着立刻直接
 * 可见 —— 那不是站主按下「发布」的意思。凡「对外是什么行为」一律读已发布版本。
 *
 * 一次读六项而不是按需读：调用方基本都是要连着判断好几件事（能不能评、能不能匿名、
 * 初始状态是什么），分六次读只会在同一个请求里重复开六次查询。这里也顺手把每个值都
 * 收敛一遍 —— 库里的值可能是旧版本写的，也可能被人手工改坏。
 */
export async function getCommentPolicy(): Promise<CommentPolicy> {
  const [
    enabled,
    modeRaw,
    limitDepth,
    maxDepthRaw,
    pageSizeRaw,
    allowAnonymous,
    whisperEnabled,
  ] = await Promise.all([
    getCommittedSettingValue("comments.enabled", true),
    getCommittedSettingValue(
      "comments.moderation",
      DEFAULT_COMMENT_MODERATION_MODE,
    ),
    getCommittedSettingValue(
      "comments.limitDepth",
      DEFAULT_COMMENT_LIMIT_DEPTH,
    ),
    getCommittedSettingValue("comments.maxDepth", DEFAULT_MAX_COMMENT_DEPTH),
    getCommittedSettingValue("comments.pageSize", DEFAULT_COMMENT_PAGE_SIZE),
    getCommittedSettingValue("comments.allowAnonymous", true),
    getCommittedSettingValue("comments.whisperEnabled", true),
  ]);

  /*
    配图上限来自「设置 → 文件 → 媒体管理」（2026-09-12 迁过去的）。

    ⚠️ 它从前是这一页自己算的：读 `comments.imageMaxSize` 与 `comments.imageMaxSizeUnit`
    两个键，再用 `commentImageMaxBytes()` 换算成字节，还要单独算一遍给界面看的人话写法。
    现在由 `resolveMediaPolicy()` 统一回答 —— 与相册、头像、站点资源**同一个函数**。

    留着本地那套换算的话，「评论配图能多大」会有两个答案，而它们会在某次改动之后
    分叉（改了设置页那一项，评论这边还按旧键走），且**不会有任何报错**。
  */
  const mediaPolicy = await resolveMediaPolicy("commentImage", "image");

  return {
    // 与每一条的设置项同一种判法：只有**明确为 false** 才算关。库里的值被改成
    // 字符串或数字时不至于让整个评论区消失。
    enabled: enabled !== false,
    mode: commentModerationModeValue(modeRaw),
    /*
      `limitDepth` 关着时返回 `null`，而且**不去读**那个数。

      读出来再忽略也行，但那样一来「限制关着」和「限制是 10 层」产生的是同一个
      `maxDepth: 10`，调用方从返回值上分不出这两种状态 —— 而界面上要显示的话
      （「最多 10 层」还是「不限层数」），它必须分得出。所以这里如实返回 `null`。
    */
    maxDepth:
      limitDepth === false
        ? null
        : Number.isInteger(maxDepthRaw) && maxDepthRaw >= 0
          ? maxDepthRaw
          : DEFAULT_MAX_COMMENT_DEPTH,
    pageSize:
      Number.isInteger(pageSizeRaw) && pageSizeRaw > 0
        ? pageSizeRaw
        : DEFAULT_COMMENT_PAGE_SIZE,
    allowAnonymous: allowAnonymous !== false,
    whisperEnabled: whisperEnabled !== false,
    imageMaxBytes: mediaPolicy.maxBytes,
    imageMaxLabel: mediaPolicy.maxLabel,
  };
}

/** 前台文案。与策略分开读：文案只在渲染时用，判定路径不需要它。 */
export type CommentCopy = typeof DEFAULT_COMMENT_COPY;

export async function getCommentCopy(): Promise<CommentCopy> {
  const [title, emptyText, closedText, pendingNotice, anonymousNotice] =
    await Promise.all([
      getCommittedSettingValue("comments.title", DEFAULT_COMMENT_COPY.title),
      getCommittedSettingValue(
        "comments.emptyText",
        DEFAULT_COMMENT_COPY.emptyText,
      ),
      getCommittedSettingValue(
        "comments.closedText",
        DEFAULT_COMMENT_COPY.closedText,
      ),
      getCommittedSettingValue(
        "comments.pendingNotice",
        DEFAULT_COMMENT_COPY.pendingNotice,
      ),
      getCommittedSettingValue(
        "comments.anonymousNotice",
        DEFAULT_COMMENT_COPY.anonymousNotice,
      ),
    ]);

  return {
    ...DEFAULT_COMMENT_COPY,
    title,
    emptyText,
    closedText,
    pendingNotice,
    anonymousNotice,
  };
}

/* -------------------------------------------------------------------------- */
/* 可见性                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 审核策略 → 「公开可见」的 SQL 条件。
 *
 * 做成函数只因为下面两处都要用它，而它本身很短 —— 短的规则最容易在两处写得不一样。
 */
function publicity(mode: CommentModerationMode) {
  return inArray(comments.status, publiclyVisibleStatuses(mode));
}

/**
 * 公开可读 —— 在「按策略公开可见」之上，再排掉**作者自己藏起来的**那些。
 *
 * ⚠️ 这一条是「隐藏等同删除」的落点。主列表与计数都从这里走，所以两处不会分叉 ——
 * 而分叉出来的差别会正好出现在「标题写着 5 条、下面列着 4 条」这种地方。
 *
 * ⚠️ 站长那两条路（下面两个函数里的 `isModerator` 分支）**刻意不走它**：他是审核者，
 * 看不到被作者藏起来的东西就没法处理投诉。作者那边也一样 —— 他在「我的评论」里看得到
 * 自己的全部，那条取数不过滤这一列。
 *
 * 📌 为什么加在这一层而不是各个查询里：「可见性规则只写在一处」是这个文件的既有原则，
 * 而「作者隐藏」是一种可见性，不是某个查询的偏好。
 */
function publiclyReadable(mode: CommentModerationMode) {
  return and(eq(comments.hiddenByAuthor, false), publicity(mode));
}

/**
 * 主列表里能看到哪些评论。**可见性规则只写在这一处。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  悄悄话**不在主列表里**，哪怕是对站长
 * ══════════════════════════════════════════════════════════════════════════
 * 它有自己的一个区（`listWhisperThreads` → 页面上的「悄悄话」块）。放进主列表的话，
 * 站长会在同一页上看到同一段对话**两次** —— 一次在悄悄话区、一次夹在公开讨论里。
 *
 * 这一条是踩过才写下来的：`visibleTo` 一度对站长返回「不过滤」（为了让他看得见悄悄话），
 * 而那时悄悄话区已经存在了。两处各自看起来都对，重复渲染却要等到有人真的发了一段悄悄话
 * 又用站长身份打开文章页才会出现。
 *
 * 三种情况：
 *
 *   1. 状态在「公开可见」清单里（由审核策略决定）
 *   2. 已锁定 —— **仍然取出来**，因为它要在原位留一个「此评论已隐藏」的占位。正文由
 *      `toPublicComment` 抹掉，所以取出来不等于泄露。
 *   3. 自己那条还没过审的评论 —— 先审后发下作者要看得见（否则他会以为发丢了）。
 *      **不加模式判断**：其余档位下待审本来就公开可见，这一条只是个恒等的补充。
 *
 * 站长看到的是「除悄悄话之外的全部」，而不是「什么都不过滤」：他要能处理待审与已锁定
 * 的那些，所以连 `pending` 也不能挡（先审后发下 `publicity` 里没有它）。
 */
function mainListVisibility(viewer: CommentViewer, mode: CommentModerationMode) {
  if (viewer.isModerator) return ne(comments.status, "whisper");

  const viewerId = viewer.userId;

  return or(
    publiclyReadable(mode),
    eq(comments.status, "locked"),
    ...ownPending(viewerId),
  );
}

/**
 * 「这条评论有内容可读」—— 标题上那个数字数的是这些。
 *
 * 它比 `mainListVisibility` 少两样：
 *
 *   - **已锁定**：它在主列表里只是一个「此评论已隐藏」的占位，没有内容。把它算进
 *     「N 条评论」会让那个数字比读者能读到的条数大 —— 而读者会去数，然后怀疑数字坏了。
 *   - **悄悄话**：它在自己那个区里，不属于「评论」这个数。
 *
 * 这两条是同一个探针失败抓出来的（「锁定后计数减少（7 → 7）」）：那时计数直接复用了
 * 主列表的可见性，于是锁定一条评论之后数字纹丝不动。
 */
function readableVisibility(viewer: CommentViewer, mode: CommentModerationMode) {
  if (viewer.isModerator) {
    return and(ne(comments.status, "whisper"), ne(comments.status, "locked"));
  }

  return or(publiclyReadable(mode), ...ownPending(viewer.userId));
}

/** 「自己那条还没过审的评论」。匿名访客没有这一项。 */
function ownPending(viewerId: string | null) {
  if (viewerId === null) return [];

  return [and(eq(comments.status, "pending"), eq(comments.userId, viewerId))!];
}

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一篇文章的评论数，**按读者算**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它必须收一个视角，而不是只数「公开可见」的那些
 * ══════════════════════════════════════════════════════════════════════════
 * 评论区标题上那个数字必须与标题下面**真的列出来的**东西对得上。而「列出几条」是随读者
 * 变的：站长看得到全部（含悄悄话与被锁定的），先审后发下作者看得到自己那条待审的，匿名
 * 访客两者都看不到。
 *
 * 只数「公开可见」的话，先审后发的作者会看到「评论 3」而下面是 4 条 —— 一个对不上的
 * 数字会让人怀疑整块区域是不是坏了。所以这里复用读列表那一条 `visibleTo`：
 * **同一个判据，两处调用。**
 *
 * 数的是**全部层级**的评论（含回复），不是顶层 —— 标题说的是「N 条评论」，读者对它的
 * 理解就是总数。而分页那个 `total` 数的顶层，两者不是一回事，各自的注释都写明了。
 *
 * ── 它一度没有被调用的那段时间 ──────────────────────────────────────────
 * 这个函数曾经是「给插槽一个真实读取方」的占位（恒返回 0），后来真实现了，却在那之后
 * 一度只剩探针在调它 —— 那正是它当初要防的那个处境（只写不读的东西迟早骗过所有人）。
 * 现在它的调用方是文章页的标题：那是它本该在的位置。
 */
export async function countComments(
  articleId: string,
  viewer: CommentViewer,
): Promise<number> {
  if (!articleId) return 0;

  const policy = await getCommentPolicy();

  const [row] = await db
    .select({ value: count() })
    .from(comments)
    .where(
      and(
        eq(comments.articleId, articleId),
        readableVisibility(viewer, policy.mode),
      ),
    );

  return row?.value ?? 0;
}

/**
 * 一篇文章的评论，按顶层评论分页。
 *
 * ── 两次查询而不是一次 ──────────────────────────────────────────────────
 * 先取这一页的**顶层**评论 id，再取这些对话树里的全部评论。分页按顶层算的理由是：
 * 一条回复脱离它的父评论没有意义，所以「每页 N 条」数的必须是对话，不是行。
 *
 * 只查一次的话，要么对全部评论 LIMIT（于是分页会把一棵树从中间切开），要么上窗口函数
 * 按 root 分组排名（能写，但在这一层读起来是一道谜题，而它换来的是一次索引命中的查询）。
 *
 * ── 一个已知的边界（写在这里，因为它是有意留下的） ──────────────────────
 * 一页的成本是 `pageSize` 棵对话树 + **它们的全部回复**。也就是说一条有几千条回复的
 * 评论，会随它所在的那一页整个取出来。个人站点上这不是现实场景，而按对话树内部再分页
 * 会让「回复」这个概念对读者变成「下一页」，代价大于收益。
 *
 * 真要处理它，位置就在这里：加一条按 `root_id` 的条数上限，并且**把截断说出来**
 * （这个项目不静默截断）。现在不加，是因为加了也没有一个正确的展示方式。
 */
export async function listArticleComments(
  articleId: string,
  viewer: CommentViewer,
  options: { limit?: number } = {},
): Promise<CommentPage> {
  const policy = await getCommentPolicy();
  /*
    窗口大小，不是页码。

    「加载更多」要的是**在原来的基础上再多几条**，所以它天然是一个不断长大的 `limit`
    —— 用 `offset` 分页会让每一次点击都换掉当前这一批，读者前面读的东西会消失。
    代价是第一段每次都被重新查一遍，而它本来就是最便宜的那一段。
  */
  const segment = policy.pageSize;
  const limit = Math.min(
    Math.max(Math.floor(options.limit ?? segment), 1),
    MAX_COMMENT_LOAD_LIMIT,
  );

  const rootFilter = and(
    eq(comments.articleId, articleId),
    isNull(comments.parentId),
    mainListVisibility(viewer, policy.mode),
  );

  const [totalRow] = await db
    .select({ value: count() })
    .from(comments)
    .where(rootFilter);

  const total = totalRow?.value ?? 0;

  const rootRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(rootFilter)
    .orderBy(desc(comments.createdAt))
    .limit(limit);

  if (rootRows.length === 0) return { roots: [], total };

  const rows = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(
      and(
        inArray(
          comments.rootId,
          rootRows.map((row) => row.id),
        ),
        mainListVisibility(viewer, policy.mode),
      ),
    )
    .orderBy(asc(comments.createdAt));

  const images = await loadCommentImages(rows.map((row) => row.id));

  return {
    roots: buildCommentTrees(
      rows.map((row) => ({ ...toPublicComment(row), images: images.get(row.id) ?? [] })),
      rootRows.map((row) => row.id),
    ),
    total,
  };
}

/**
 * 某个人的公开评论 —— 主页上那一块。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三条判据，逐条的理由
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**只出「公开可读」的那些。** 走 `publiclyReadable(mode)` —— 与文章页主列表
 *     同一个函数，所以两边不会分叉。
 *
 *     ⚠️ **悄悄话绝不能漏**（`status = 'whisper'`）。它是「只有对话发起者与站长
 *     可见」的东西，出现在公开主页上是最坏的一种泄漏 —— 而它看起来只是「多了一条
 *     评论」。`publiclyVisibleStatuses` 只给 `approved`（先审后发）或
 *     `approved, pending`（先发后审），`whisper` 与 `locked` 都不在其中，所以这一条
 *     由那个函数保证；**不要**在这里另写一份状态清单。
 *
 *     📌 「被作者自己藏起来的」（`hidden_by_author`）也一并排掉：那是本人对外的
 *     意思表示，主页上没有理由把它翻出来。
 *
 * 二、**只认 `user_id`，不认昵称。** `comments.user_id` 可空（匿名评论是 NULL），
 *     而匿名那条的 `author_name` 是一个**快照** —— 它可能与某个注册用户的昵称重名。
 *     拿昵称去认人，会把一堆陌生人写的匿名评论挂到一个真人名下，而那个人无从辩解。
 *
 * 三、**顶层与回复一视同仁，按时间倒序。** 这里不是「一棵树」而是一条流水 ——
 *     主页回答的是「他说过什么」，不是「那篇文章下面长什么样」。所以不做
 *     `buildCommentTrees`，一条回复也照样单独出现（它会带上自己那一篇的标题，
 *     见下面 `context`）。
 *
 * ── 它给的是**行**，不是契约对象 ────────────────────────────────────────
 * 与 `listCommentRowsForData` 一致：出去的是 `toCommentShape()` 的产物。
 * 裁剪归 `project(COMMENT, …)`，不在这里做。
 *
 * 📌 它**不看那两个隐私开关**。`show_comments_on_profile` 是一条显示偏好，
 * 不是访问控制 —— 关掉之后这些评论仍然在各自的文章页上公开可读，变的只是主页上
 * 要不要把它们列出来。所以「要不要渲染那一块」由页面判，而这里给的一律是
 * 「本来就能公开读到的那些」。见 `schema.ts` 那一列的注释。
 */
export type UserCommentCursor = { createdAt: string; id: string };

/**
 * 一行评论多带的那一点上下文。
 *
 * 主页上每一条都要说清「这是在哪一篇下面的」—— 否则一串没有出处的句子读不出意思。
 * 它**只给标题与地址**，不给那一篇的其它东西：主页不是文章页的缩略版。
 */
export type UserCommentContext = {
  /** 被评论的那一篇现在的地址。文章被删过就取不到（见下）。 */
  targetUrl: string | null;
  targetTitle: string | null;
};

export const MAX_USER_COMMENT_LIMIT = 50;

export async function listPublicCommentsByUser(input: {
  uid: number;
  limit?: number;
  after?: UserCommentCursor | null;
}): Promise<{
  rows: Array<PublicComment & UserCommentContext>;
  hasMore: boolean;
  tail: UserCommentCursor | null;
}> {
  const limit = Math.min(
    Math.max(Math.floor(input.limit ?? 20), 1),
    MAX_USER_COMMENT_LIMIT,
  );

  /*
    uid → 内部 id 这一步**必须走 `getUserByUid`**。

    `check:identity` 那条边界是「`users` 表的直接查询只允许出现在
    `lib/services/users.ts` 与 `lib/auth/`」—— 而它允许的那一处 `leftJoin(users)`
    是为了**头像**（那一列在 users 上，只能 join）。这里要的是主键，走服务函数，
    不另开一条直接查询。

    找不到人时返回空页，而不是抛 —— 主页那一层已经 404 过了，这里再撞上只可能是
    两次读之间那行被删了。
  */
  const user = await getUserByUid(input.uid);
  if (!user) return { rows: [], hasMore: false, tail: null };

  const policy = await getCommentPolicy();

  const conditions = [
    eq(comments.userId, user.id),
    publiclyReadable(policy.mode),
  ];

  if (input.after) {
    /*
      ⚠️ 与 `listCommentRowsForData` 完全同一条判据，理由见那边那一段：

      一、游标里的时间**不转 Date**（微秒会被向下截掉，同一毫秒里后面的行就取不到），
          显式 `::timestamptz` 交给 postgres 转 —— 顺带避开 postgres-js 不接受
          Date 作参数那个坑。
      二、两个字段一起比，与 `order by created_at desc, id desc` 对齐；
          只比时间的话同一时刻里排在后面的行永远取不到。

      严格小于 —— 用 `lte` 的话同一毫秒上的第二行会被反复取到，症状是翻页翻不动。
    */
    const boundary = sql`${input.after.createdAt}::timestamptz`;

    conditions.push(
      or(
        lt(comments.createdAt, boundary),
        and(eq(comments.createdAt, boundary), lt(comments.id, input.after.id)),
      )!,
    );
  }

  const rows = await db
    .select({
      ...PUBLIC_COMMENT_COLUMNS,
      /*
        两列要单独补，不在 PUBLIC_COMMENT_COLUMNS 里。

        清单是从「评论只位于文章之下」的年代长出来的，所以只有 articleId。
        下文出处解析要按目标种类分岔，缺了该两列就只能拿到「不属于文章的条目」，
        表现正是本页此前的样子：瞬息评论一行没有出处。

        只在此处加，不加进该清单：两个字段属于本条读路径的需要，不是
        「评论可以安全公开的字段」多出了两项。清单的说明（安全保证唯一被写下来的地方）
        不应因为某个调用方想多看一列而变长。
      */
      momentId: comments.momentId,
      essayId: comments.essayId,
    })
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(and(...conditions))
    .orderBy(desc(comments.createdAt), desc(comments.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);

  /*
    出处按目标分头查一次，而不是给主查询加三个 leftJoin。

    一页里同一篇文章常常出现多次（一个人在一篇下面说了好几轮），join 会把该篇的标题
    按行数复制很多份。按 id 去重之后一次查回来，既少扫一遍，也让「取不到」有一个明确
    的位置：目标被删过时 targetUrl 是 null。

    取不到的并不是「评论没了」：评论还在（当初确实存在），只是指向的内容没了。
    所以该行照常出现在主页上，只是没有出处可点。此种行看起来应当像
    「在此处说的话，出处已经没了」，不是一个坏掉的链接。

    三种目标，此前只认得了第一种：2026-09-19 加随笔时才发现，本段原来只查 articleId，
    于是瞬息评论在本页上一直是一行没有出处的引用（两个字段都是 null）。该表现看起来像
    「出处被删了」，而真相是此处从来没查过。既然要为随笔写第二支，就把三种一起补齐：
    一支只认一种目标的解析器，会把「少了一种」表达得和「目标没有出处」一模一样。
  */
  const articleIds = [
    ...new Set(
      page
        .map((row) => row.articleId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const essayIds = [
    ...new Set(
      page.map((row) => row.essayId).filter((id): id is string => id !== null),
    ),
  ];
  const momentIds = [
    ...new Set(
      page.map((row) => row.momentId).filter((id): id is string => id !== null),
    ),
  ];

  const [articleRows, essayRows, momentRows] = await Promise.all([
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
    essayIds.length === 0
      ? []
      : db
          .select({
            id: essays.id,
            slug: essays.slug,
            title: essays.title,
            status: essays.status,
          })
          .from(essays)
          .where(inArray(essays.id, essayIds)),
    momentIds.length === 0
      ? []
      : db
          .select({
            id: moments.id,
            content: moments.content,
            status: moments.status,
            publishedAt: moments.publishedAt,
          })
          .from(moments)
          .where(inArray(moments.id, momentIds)),
  ]);

  const articleById = new Map(articleRows.map((row) => [row.id, row]));
  const essayById = new Map(essayRows.map((row) => [row.id, row]));
  const momentById = new Map(momentRows.map((row) => [row.id, row]));

  /**
   * 一条评论的出处。取不到（目标已被删）时是 null。
   *
   * 未发布的地址一律不给，三种目标同一条规则。
   *
   * 评论可以位于一篇还没发布（或者已经转回草稿）的内容之下，而主页是公开的。给出
   * /posts/<slug> 会让一个访客拿到一个 404，更糟的是透露了「有一篇还没发布的文章，
   * slug 是此值」。所以该行照常显示，只是没有出处。
   *
   * 私密随笔是另一回事，地址照给：该篇是已发布的（会带着标题出现在随笔列表里），
   * 地址后面站着的是一道要密码的门，不是一个 404。把两者按同一条规则处理
   * （把私密当作未发布）会让收件人在主页上看不到自己写的信的出处。
   */
  const targetOf = (
    row: (typeof page)[number],
  ): { url: string | null; title: string } | null => {
    if (row.articleId !== null) {
      const article = articleById.get(row.articleId);
      if (!article) return null;
      return {
        url:
          article.status === "published" ? `/posts/${article.slug}` : null,
        title: article.title,
      };
    }

    if (row.essayId !== null) {
      const essay = essayById.get(row.essayId);
      if (!essay) return null;
      return {
        url: essay.status === "published" ? `/essays/${essay.slug}` : null,
        title: essay.title,
      };
    }

    if (row.momentId !== null) {
      const moment = momentById.get(row.momentId);
      if (!moment) return null;
      return {
        url:
          moment.status === "published" && moment.publishedAt !== null
            ? `/trice/${moment.id}`
            : null,
        title: summariseMoment(moment.content),
      };
    }

    return null;
  };

  return {
    rows: page.map((row) => {
      const target = targetOf(row);

      return {
        ...toCommentShape(row),
        targetUrl: target?.url ?? null,
        targetTitle: target?.title ?? null,
      };
    }),
    hasMore: rows.length > limit,
    tail: last
      ? {
          /*
            ⚠️ 用原文那一列，**不是** `last.createdAt.toISOString()`。
            后者把微秒向下截掉，同一毫秒里排在后面的行在下一页取不到，且不报错。
            详见 `PUBLIC_COMMENT_COLUMNS` 上 `createdAtText` 那一段。
          */
          createdAt: last.createdAtText,
          id: last.id,
        }
      : null,
  };
}

/**
 * 一个读者参与的悄悄话对话。
 *
 * ── 参与者只有两类，所以这条规则很简单 ──────────────────────────────────
 * 悄悄话只能由登录用户在**顶层**发起（数据库那条 `comments_whisper_is_root` 挡着），
 * 而想回复它必须先看得见它 —— 看得见的人只有发起者与站长。于是「一棵悄悄话对话的
 * 参与者」恒等于「它的发起者 + 站长」，而发起者就是根评论的 `user_id`。
 *
 * 所以这里不需要「查有没有我的回复」那种递归：按根的 `user_id` 过滤就够了。这条推理
 * 依赖上面那两个前提，改动它们之前先回到这里。
 */
export async function listWhisperThreads(
  articleId: string,
  viewer: CommentViewer,
): Promise<CommentNode[]> {
  const viewerId = viewer.userId;

  if (!viewer.isModerator && viewerId === null) return [];

  const rootFilter = and(
    eq(comments.articleId, articleId),
    isNull(comments.parentId),
    eq(comments.status, "whisper"),
    // 站长看全部悄悄话；其他人只看自己发起的那几段。
    ...(viewer.isModerator || viewerId === null
      ? []
      : [eq(comments.userId, viewerId)]),
  );

  const rootRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(rootFilter)
    .orderBy(desc(comments.createdAt));

  if (rootRows.length === 0) return [];

  const rows = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(
      inArray(
        comments.rootId,
        rootRows.map((row) => row.id),
      ),
    )
    .orderBy(asc(comments.createdAt));

  const images = await loadCommentImages(rows.map((row) => row.id));

  return buildCommentTrees(
    rows.map((row) => ({ ...toPublicComment(row), images: images.get(row.id) ?? [] })),
    rootRows.map((row) => row.id),
  );
}

/* -------------------------------------------------------------------------- */
/* 瞬息的评论                                                                  */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
   为什么是**并排的一组**，而不是把上面那几个改成「二选一」
  ══════════════════════════════════════════════════════════════════════════
  `comments` 表用排他弧把两种评论分成两列（`comments_exactly_one_target`）。读路径这里
  照抄一组：把现有那几个改成接受一个「目标」，会让文章那条路（全站最老的一条读路径）
  跟着承担这次改动的回归风险，而它换来的只是少写几个函数。

  ── 共用的东西一点没少 ──────────────────────────────────────────────────
  可见性（`mainListVisibility` / `readableVisibility`）、组装（`toPublicComment` /
  `buildCommentTrees` / `loadCommentImages`）、列清单（`PUBLIC_COMMENT_COLUMNS` /
  `AVATAR_ON`）全部是上面那些私有件，两套读的是**同一份**。真正不同的只有一句：
  `eq(comments.articleId, …)` 换成 `eq(comments.momentId, …)`。

  所以两套之间不存在第二份「哪些评论算可见」的规则 —— 那才是真正会走散、而且走散了
  看不出来的那种东西。

  ⚠️ 与 `services/moments.ts` 的 `commentCountsByMoment` 不是一件事：那个数**不随
  读者变**（它给卡片上的计数用，共用的是 `publiclyVisibleStatuses`），而这里的
  `countMomentComments` 是**随视角变**的（要跟下面列出来的东西对得上）。两者都有
  存在的理由，改其中一个之前先看清是哪一个。
*/

/** 一条瞬息下，**这个读者**能看到的评论条数（含回复）。与 `countComments` 同一条口径。 */
export async function countMomentComments(
  momentId: string,
  viewer: CommentViewer,
): Promise<number> {
  if (!momentId) return 0;

  const policy = await getCommentPolicy();

  const [row] = await db
    .select({ value: count() })
    .from(comments)
    .where(
      and(
        eq(comments.momentId, momentId),
        readableVisibility(viewer, policy.mode),
      ),
    );

  return row?.value ?? 0;
}

/** 一条瞬息的评论，按顶层分页。与 `listArticleComments` 是同一套，只是换了目标列。 */
export async function listMomentComments(
  momentId: string,
  viewer: CommentViewer,
  options: { limit?: number } = {},
): Promise<CommentPage> {
  const policy = await getCommentPolicy();

  const segment = policy.pageSize;
  const limit = Math.min(
    Math.max(Math.floor(options.limit ?? segment), 1),
    MAX_COMMENT_LOAD_LIMIT,
  );

  const rootFilter = and(
    eq(comments.momentId, momentId),
    isNull(comments.parentId),
    mainListVisibility(viewer, policy.mode),
  );

  const [totalRow] = await db
    .select({ value: count() })
    .from(comments)
    .where(rootFilter);

  const total = totalRow?.value ?? 0;

  const rootRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(rootFilter)
    .orderBy(desc(comments.createdAt))
    .limit(limit);

  if (rootRows.length === 0) return { roots: [], total };

  const rows = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(
      and(
        inArray(
          comments.rootId,
          rootRows.map((row) => row.id),
        ),
        mainListVisibility(viewer, policy.mode),
      ),
    )
    .orderBy(asc(comments.createdAt));

  const images = await loadCommentImages(rows.map((row) => row.id));

  return {
    roots: buildCommentTrees(
      rows.map((row) => ({ ...toPublicComment(row), images: images.get(row.id) ?? [] })),
      rootRows.map((row) => row.id),
    ),
    total,
  };
}

/** 一个读者参与的悄悄话对话。与 `listWhisperThreads` 同一套，只是换了目标列。 */
export async function listMomentWhisperThreads(
  momentId: string,
  viewer: CommentViewer,
): Promise<CommentNode[]> {
  const viewerId = viewer.userId;

  if (!viewer.isModerator && viewerId === null) return [];

  const rootFilter = and(
    eq(comments.momentId, momentId),
    isNull(comments.parentId),
    eq(comments.status, "whisper"),
    ...(viewer.isModerator || viewerId === null
      ? []
      : [eq(comments.userId, viewerId)]),
  );

  const rootRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(rootFilter)
    .orderBy(desc(comments.createdAt));

  if (rootRows.length === 0) return [];

  const rows = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(
      inArray(
        comments.rootId,
        rootRows.map((row) => row.id),
      ),
    )
    .orderBy(asc(comments.createdAt));

  const images = await loadCommentImages(rows.map((row) => row.id));

  return buildCommentTrees(
    rows.map((row) => ({ ...toPublicComment(row), images: images.get(row.id) ?? [] })),
    rootRows.map((row) => row.id),
  );
}

/*
  本段是同一套读路径的第三份。

  上文的「真正不同的只有一句」在本次仍然成立：eq(comments.articleId, ...) 换成
  eq(comments.essayId, ...)，其余一字不差。

  照抄而不是收成一份，沿用同一文件里已经写下的决定（见文章与瞬息两段的分组注释，
  以及 createMomentComment 为什么不与 createComment 合并）：共用的是「哪些评论算可见」，
  该规则只有一份，三份读路径全部走同一批私有件
  （publiclyReadable / mainListVisibility / readableVisibility / isVisibleTo /
  buildCommentTrees / loadCommentImages / PUBLIC_COMMENT_COLUMNS / AVATAR_ON）。
  真正会走散、而且走散了看不出来的是该处，不是六十行查询骨架。

  三份并存不是没有代价。真要收成一份，应是单独一次只做此事的改动，并且要把
  probe-comments / probe-comments-hiding / probe-moments 三套一起跑过；
  不应混在「增加一种目标」的同一次里，否则真出问题时说不清是哪一半引起的。
*/

/** 一篇随笔下，该读者能看到的评论条数（含回复）。与 countComments 同一条口径。 */
export async function countEssayComments(
  essayId: string,
  viewer: CommentViewer,
): Promise<number> {
  if (!essayId) return 0;

  const policy = await getCommentPolicy();

  const [row] = await db
    .select({ value: count() })
    .from(comments)
    .where(
      and(
        eq(comments.essayId, essayId),
        readableVisibility(viewer, policy.mode),
      ),
    );

  return row?.value ?? 0;
}

/** 一篇随笔的评论，按顶层分页。与 `listArticleComments` 是同一套，只是换了目标列。 */
export async function listEssayComments(
  essayId: string,
  viewer: CommentViewer,
  options: { limit?: number } = {},
): Promise<CommentPage> {
  const policy = await getCommentPolicy();

  const segment = policy.pageSize;
  const limit = Math.min(
    Math.max(Math.floor(options.limit ?? segment), 1),
    MAX_COMMENT_LOAD_LIMIT,
  );

  const rootFilter = and(
    eq(comments.essayId, essayId),
    isNull(comments.parentId),
    mainListVisibility(viewer, policy.mode),
  );

  const [totalRow] = await db
    .select({ value: count() })
    .from(comments)
    .where(rootFilter);

  const total = totalRow?.value ?? 0;

  const rootRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(rootFilter)
    .orderBy(desc(comments.createdAt))
    .limit(limit);

  if (rootRows.length === 0) return { roots: [], total };

  const rows = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(
      and(
        inArray(
          comments.rootId,
          rootRows.map((row) => row.id),
        ),
        mainListVisibility(viewer, policy.mode),
      ),
    )
    .orderBy(asc(comments.createdAt));

  const images = await loadCommentImages(rows.map((row) => row.id));

  return {
    roots: buildCommentTrees(
      rows.map((row) => ({ ...toPublicComment(row), images: images.get(row.id) ?? [] })),
      rootRows.map((row) => row.id),
    ),
    total,
  };
}

/** 一个读者参与的悄悄话对话。与 `listWhisperThreads` 同一套，只是换了目标列。 */
export async function listEssayWhisperThreads(
  essayId: string,
  viewer: CommentViewer,
): Promise<CommentNode[]> {
  const viewerId = viewer.userId;

  if (!viewer.isModerator && viewerId === null) return [];

  const rootFilter = and(
    eq(comments.essayId, essayId),
    isNull(comments.parentId),
    eq(comments.status, "whisper"),
    ...(viewer.isModerator || viewerId === null
      ? []
      : [eq(comments.userId, viewerId)]),
  );

  const rootRows = await db
    .select({ id: comments.id })
    .from(comments)
    .where(rootFilter)
    .orderBy(desc(comments.createdAt));

  if (rootRows.length === 0) return [];

  const rows = await db
    .select(PUBLIC_COMMENT_COLUMNS)
    .from(comments)
    .leftJoin(users, AVATAR_ON)
    .where(
      inArray(
        comments.rootId,
        rootRows.map((row) => row.id),
      ),
    )
    .orderBy(asc(comments.createdAt));

  const images = await loadCommentImages(rows.map((row) => row.id));

  return buildCommentTrees(
    rows.map((row) => ({ ...toPublicComment(row), images: images.get(row.id) ?? [] })),
    rootRows.map((row) => row.id),
  );
}

/**
 * 把一排评论拼成树。
 *
 * ── 父评论不在这批结果里时，把这条回复**提到顶层**，而不是丢掉 ────────────
 * 丢掉的失败是静默的：一条已通过的回复，会因为父评论（比如在「先审后发」下仍是审核中）
 * 不在结果里就整个消失，而没有任何地方会报错。提到顶层是看得见的、能修的，代价只是
 * 它的缩进少了一层。
 *
 * 排好序之后再拼：调用方的 `ORDER BY created_at` 保证 `children` 也是按时间升序的，
 * 递归渲染时不必再排一遍。
 */
function buildCommentTrees(
  rows: PublicComment[],
  rootOrder: string[],
): CommentNode[] {
  const nodes = new Map<string, CommentNode>();
  for (const row of rows) nodes.set(row.id, { ...row, children: [] });

  const promoted: CommentNode[] = [];

  for (const node of nodes.values()) {
    if (node.parentId === null) continue;

    const parent = nodes.get(node.parentId);
    if (parent) parent.children.push(node);
    else promoted.push(node);
  }

  const byId = new Map<string, CommentNode>();
  for (const node of nodes.values()) {
    if (node.parentId === null) byId.set(node.id, node);
  }

  const ordered: CommentNode[] = [];
  for (const id of rootOrder) {
    const root = byId.get(id);
    if (root) ordered.push(root);
  }

  return [...ordered, ...promoted];
}

/* -------------------------------------------------------------------------- */
/* 写入                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 发表一条评论。
 *
 * ── 这个函数是站内**第二个**允许匿名写入的地方 ──────────────────────────
 * 第一个是 `actions/views.ts`（记录观看），它为什么可以豁免写在那个文件里。评论
 * **不能沿用那四条理由**：观看只能 +1 而评论能写入任意内容；观看只碰一个展示计数而
 * 评论是公开的用户内容；观看不返回任何行而评论要回写并广播。两处豁免不通用 ——
 * `guard.ts` 的注释与本段都写明了这一点，免得下一个人照着 views 再抄一遍。
 *
 * 所以这里守着的不变量比观看多得多，全部列在下面：
 *
 *   1. 站点开关关着 → 拒绝（`comments.enabled`）
 *   2. 匿名被关掉而提交者未登录 → 拒绝
 *   3. 匿名者必须填昵称与邮箱（服务层判定，因为 zod 看不到会话）
 *   4. 悄悄话必须由登录用户发起，且必须是顶层（第二条数据库也有约束兜着）
 *   5. 回复的对象必须**对这个提交者可见** —— 否则任何人猜到一条悄悄话的 id 就能往里塞
 *   6. 嵌套深度不超过设置里那一档
 *   7. 状态由服务端算，提交方指定的状态一律忽略
 *   8. 目标文章必须存在且已发布（草稿下面不该有写入路径）
 *
 * 限流不在这里。它属于「这个请求该不该被受理」，位置在这个函数**之前**（action 层），
 * 因为它依赖 IP 与时间窗这类请求上下文，而这一层刻意不接触请求。见 `actions/comments.ts`。
 */
export async function createComment(
  articleId: string,
  input: CommentCreateInput,
  viewer: CommentViewer,
): Promise<ActionResult<Comment>> {
  const policy = await getCommentPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", DEFAULT_COMMENT_COPY.closedText);
  }

  if (viewer.userId === null && !policy.allowAnonymous) {
    return fail("FORBIDDEN", "本站已关闭匿名评论，请先登录。");
  }

  if (viewer.userId === null) {
    const fieldErrors = missingAnonymousFields(input);
    if (fieldErrors) {
      return fail("VALIDATION", "请补全标出的字段。", fieldErrors);
    }
  }

  if (input.whisper) {
    if (!policy.whisperEnabled) {
      return fail("FORBIDDEN", "本站未开启悄悄话。");
    }
    if (viewer.userId === null) {
      return fail("FORBIDDEN", "悄悄话仅限登录用户。");
    }
    if (input.parentId !== null) {
      return fail("VALIDATION", "悄悄话是一条独立的对话，不能作为回复。");
    }
  }

  // 目标文章必须是已发布的：草稿下面不该存在一条写入路径。
  const [article] = await db
    .select({ id: articles.id })
    .from(articles)
    .where(and(eq(articles.id, articleId), eq(articles.status, "published")))
    .limit(1);

  if (!article) {
    return fail("NOT_FOUND", "这篇文章不存在。");
  }

  return db.transaction(async (tx) => {
    let parentId: string | null = null;
    let rootId: string | null = null;
    let depth = 0;
    const status: CommentStatus = input.whisper
      ? "whisper"
      : initialCommentStatus(policy.mode);

    if (input.parentId !== null) {
      const [parent] = await tx
        .select({
          id: comments.id,
          articleId: comments.articleId,
          rootId: comments.rootId,
          depth: comments.depth,
          status: comments.status,
          userId: comments.userId,
        })
        .from(comments)
        .where(eq(comments.id, input.parentId))
        .limit(1);

      /*
        两种情况回同一句话：「不存在」与「你看不见」。这不是偷懒 —— 区分它们就等于
        提供了一条探测接口：拿一串 uuid 去试，能回「存在但不可见」的那些就是悄悄话。
      */
      if (!parent || parent.articleId !== articleId) {
        return fail("NOT_FOUND", "要回复的评论不存在。");
      }

      /*
        「已锁定」要排在可见性检查**之前**。

        锁定的评论对所有人都是看得见的（前台留了一个「此评论已隐藏」的占位），所以
        「要回复的评论不存在」对它是一句与事实相反的话 —— 读者正看着它。先答「已锁定，
        无法回复」，回应的内容才和读者看到的东西对得上。

        这条顺序不影响悄悄话：悄悄话对非参与者根本不在列表里，它们仍然落到下面那句
        NOT_FOUND，存在性不会被泄露。
      */
      if (parent.status === "locked") {
        return fail("FORBIDDEN", "这条评论已锁定，无法回复。");
      }

      if (!isVisibleTo(parent, viewer, policy.mode)) {
        return fail("NOT_FOUND", "要回复的评论不存在。");
      }

      depth = parent.depth + 1;
      // `maxDepth` 为 null 时不设上限 —— 默认就是这一档，见 `comments.limitDepth`。
      if (policy.maxDepth !== null && depth > policy.maxDepth) {
        return fail("VALIDATION", `回复层级最多 ${policy.maxDepth} 层。`);
      }

      parentId = parent.id;
      rootId = parent.rootId;

      /*
        悄悄话不能有回复。

        此前该分支把子评论也改成 whisper，而此举必然违反对应的 CHECK 约束
        （status <> 'whisper' OR parent_id IS NULL）：子评论有父，就不能是 whisper。
        后果不是一句错误提示，是 PostgresError 从服务层穿出去，即 500。

        界面入口是存在的：comment-item.tsx 对每一条评论都渲染 CommentReply，只有
        hidden 一类禁掉，而悄悄话区块用的正是同一个组件。所以回复一条悄悄话是页面上
        本来就有的按钮，点下去就是服务器错误。

        此前只挡住了反方向：input.whisper 分支管的是让悄悄话充当回复，没有管回复到
        悄悄话内部。

        改为干净地拒绝，没有放宽该 CHECK 约束：约束看不见父行，放宽会让一条悄悄话
        位于公开评论之下也一并合法，而此举正是该约束存在的理由（会泄露）。真要做
        悄悄话往来是另一种设计，不应在本次一并改动。
      */
      if (parent.status === "whisper") {
        return fail("VALIDATION", "悄悄话是一条独立的对话，不能回复。");
      }
    }

    const id = crypto.randomUUID();

    const [row] = await tx
      .insert(comments)
      .values({
        id,
        articleId,
        parentId,
        // 顶层评论的 root 是自己 —— 数据库那条 `comments_root_is_self_for_roots`
        // 要求这两者一致，所以 id 必须在这里显式生成，不能留给 defaultRandom()。
        rootId: rootId ?? id,
        depth,
        status,
        userId: viewer.userId,
        /*
          登录用户的署名取**会话里的昵称快照**，不读表单。

          表单里那个字段对登录用户根本不会渲染，但服务端不能因此假定它为空 —— action
          收到的任何东西都可能是伪造的。以会话为准，顺带也保证「读者改了自己的昵称」
          不会改写旧评论上的署名。
        */
        authorName: viewer.userId === null ? input.authorName : viewer.nickname,
        // 匿名访客的邮箱；登录用户没有这一项（数据库也不要求）。
        authorEmail: viewer.userId === null ? input.authorEmail : null,
        authorUrl: input.authorUrl === "" ? null : input.authorUrl,
        content: input.content,
      })
      .returning();

    if (!row) return fail("UNKNOWN", "评论保存失败，请重试。");

    if (input.mediaIds.length > 0) {
      const attached = await attachImages(tx, id, input.mediaIds, viewer.userId);
      if (!attached.ok) return attached;
    }

    return ok(row);
  });
}

/**
 * 给一条**瞬息**发表评论。与 `createComment` 是同一套，目标从文章换成瞬息。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  那八条不变量一条都没少，逐条对应
 * ══════════════════════════════════════════════════════════════════════════
 * 上面 `createComment` 的注释列了八条（开关、匿名要求、悄悄话资格、目标已发布、
 * 父评论可见、层级上限、状态由服务端算、配图三道检查）。这里逐条照搬，只有两处换来换去：
 *
 *   目标已发布   文章看 `articles.status`，瞬息看 `moments.status` **加** `publishedAt`
 *                （同一个事实写两遍是刻意的，见 `moments.ts` 里那条说明）
 *   父评论同目标 `parent.articleId !== articleId` 换成 `parent.momentId !== momentId`
 *
 * ── 为什么不把两者收成一个函数 ──────────────────────────────────────────
 * 收的话就要把上面那八条判定整体搬家，而它们长在文章那条路上、跑在每一次文章评论的
 * 提交里。搬家带来的回归风险（以及「两边的行为其实微妙地不同了而没人发现」）比多写这
 * 一份大 —— 这是读路径那边同一套取舍，理由写在上面的分组注释里。
 *
 * 共用的东西仍然只有一份：策略（`getCommentPolicy`）、状态计算（`initialCommentStatus`）、
 * 可见性（`isVisibleTo`）、配图三道检查（`attachImages`）、匿名必填（`missingAnonymousFields`）。
 */
export async function createMomentComment(
  momentId: string,
  input: CommentCreateInput,
  viewer: CommentViewer,
): Promise<ActionResult<Comment>> {
  const policy = await getCommentPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", DEFAULT_COMMENT_COPY.closedText);
  }

  if (viewer.userId === null && !policy.allowAnonymous) {
    return fail("FORBIDDEN", "本站已关闭匿名评论，请先登录。");
  }

  if (viewer.userId === null) {
    const fieldErrors = missingAnonymousFields(input);
    if (fieldErrors) {
      return fail("VALIDATION", "请补全标出的字段。", fieldErrors);
    }
  }

  if (input.whisper) {
    if (!policy.whisperEnabled) {
      return fail("FORBIDDEN", "本站未开启悄悄话。");
    }
    if (viewer.userId === null) {
      return fail("FORBIDDEN", "悄悄话仅限登录用户。");
    }
    if (input.parentId !== null) {
      return fail("VALIDATION", "悄悄话是一条独立的对话，不能作为回复。");
    }
  }

  // 目标瞬息必须是已发布的：草稿下面不该存在一条写入路径。与单条页那条读口径一致
  // （`lib/data/adapters.ts` 的 `momentVisibility` 也是两个条件），所以「点得进去」与
  // 「评论得上」是同一批。
  const [moment] = await db
    .select({ id: moments.id })
    .from(moments)
    .where(
      and(
        eq(moments.id, momentId),
        eq(moments.status, "published"),
        isNotNull(moments.publishedAt),
      ),
    )
    .limit(1);

  if (!moment) {
    return fail("NOT_FOUND", "这条瞬息不存在。");
  }

  return db.transaction(async (tx) => {
    let parentId: string | null = null;
    let rootId: string | null = null;
    let depth = 0;
    const status: CommentStatus = input.whisper
      ? "whisper"
      : initialCommentStatus(policy.mode);

    if (input.parentId !== null) {
      const [parent] = await tx
        .select({
          id: comments.id,
          momentId: comments.momentId,
          rootId: comments.rootId,
          depth: comments.depth,
          status: comments.status,
          userId: comments.userId,
        })
        .from(comments)
        .where(eq(comments.id, input.parentId))
        .limit(1);

      // 「不存在」与「你看不见」回同一句话：区分两种情形等于提供一条探测接口。
      if (!parent || parent.momentId !== momentId) {
        return fail("NOT_FOUND", "要回复的评论不存在。");
      }

      // 与文章同一条顺序：锁定排在可见性之前，回应才和读者看到的内容对得上。
      if (parent.status === "locked") {
        return fail("FORBIDDEN", "这条评论已锁定，无法回复。");
      }

      if (!isVisibleTo(parent, viewer, policy.mode)) {
        return fail("NOT_FOUND", "要回复的评论不存在。");
      }

      depth = parent.depth + 1;
      if (policy.maxDepth !== null && depth > policy.maxDepth) {
        return fail("VALIDATION", `回复层级最多 ${policy.maxDepth} 层。`);
      }

      parentId = parent.id;
      rootId = parent.rootId;

      /*
        悄悄话不能有回复：此前该句是 status = "whisper"，而此举必然违反对应的
        CHECK 约束（有父就不能是 whisper），后果是一个 500。
        改法与不放宽该约束的理由，写在 createComment 的同名分支上。
      */
      if (parent.status === "whisper") {
        return fail("VALIDATION", "悄悄话是一条独立的对话，不能回复。");
      }
    }

    const id = crypto.randomUUID();

    const [row] = await tx
      .insert(comments)
      .values({
        id,
        momentId,
        parentId,
        // 顶层评论的 root 是自己：数据库的 comments_root_is_self_for_roots 要求两者
        // 一致，所以 id 必须在此处显式生成，不能留给 defaultRandom()。
        rootId: rootId ?? id,
        depth,
        status,
        userId: viewer.userId,
        // 登录用户的署名取会话里的昵称快照，不读表单（同 `createComment`）。
        authorName: viewer.userId === null ? input.authorName : viewer.nickname,
        authorEmail: viewer.userId === null ? input.authorEmail : null,
        authorUrl: input.authorUrl === "" ? null : input.authorUrl,
        content: input.content,
      })
      .returning();

    if (!row) return fail("UNKNOWN", "评论保存失败，请重试。");

    if (input.mediaIds.length > 0) {
      const attached = await attachImages(tx, id, input.mediaIds, viewer.userId);
      if (!attached.ok) return attached;
    }

    return ok(row);
  });
}

/**
 * 给一篇随笔发表评论。与 createComment 是同一套，目标从文章换成随笔。
 *
 * 八条不变量一条都没少，逐条对应。createComment 的注释列了八条（开关、匿名要求、
 * 悄悄话资格、目标已发布、父评论同目标且可见、层级上限、状态由服务端算、
 * 配图三道检查），此处逐条照搬，只有两处更换：
 *
 *   目标已发布   文章看 articles.status，随笔看 essays.status 加 publishedAt，
 *                与 adapters.ts 的 getEssay 两个条件同一套，
 *                所以「点得进去」与「评论得上」是同一批
 *   父评论同目标 parent.articleId !== articleId 换成 parent.essayId !== essayId
 *
 * 为什么不把三者收成一个函数：与 createMomentComment 一段同一条理由。搬家要把八条
 * 判定整体挪走，而判定跑在每一次评论提交的热路径上，回归风险比多写一份大。
 * 共用的东西仍然只有一份：策略（getCommentPolicy）、状态计算（initialCommentStatus）、
 * 可见性（isVisibleTo）、配图三道检查（attachImages）、
 * 匿名必填（missingAnonymousFields）。
 *
 * 此处不管私密随笔，该判据在 action 层。一篇设了密码的随笔，读之前要过门
 * （见 services/essay-gate.ts 的 canReadEssay）。「此人能否读取该篇」要看 cookie、
 * 网段与设备标识，属于请求的事实，而本层刻意不接触请求上下文
 * （createComment 因此能被脚本直接调用、被探针直接验证）。
 *
 * 闸门因此放在 createCommentAction 里，与限流同一个位置、同一条理由
 * （见上文的「限流不在此处」）。两处判据必须是同一条：动作层调用的是 canReadEssay，
 * 与详情页一处是同一个函数，不是抄的一份。
 *
 * 推论：直接调用该函数绕过 action，就能往私密随笔里写字。该取舍是知情的，
 * 与限流可被绕过属同一档：调用方只有本项目的 action 与探针，
 * 没有不受信任的路径能到本层。
 */
export async function createEssayComment(
  essayId: string,
  input: CommentCreateInput,
  viewer: CommentViewer,
): Promise<ActionResult<Comment>> {
  const policy = await getCommentPolicy();

  if (!policy.enabled) {
    return fail("FORBIDDEN", DEFAULT_COMMENT_COPY.closedText);
  }

  if (viewer.userId === null && !policy.allowAnonymous) {
    return fail("FORBIDDEN", "本站已关闭匿名评论，请先登录。");
  }

  if (viewer.userId === null) {
    const fieldErrors = missingAnonymousFields(input);
    if (fieldErrors) {
      return fail("VALIDATION", "请补全标出的字段。", fieldErrors);
    }
  }

  if (input.whisper) {
    if (!policy.whisperEnabled) {
      return fail("FORBIDDEN", "本站未开启悄悄话。");
    }
    if (viewer.userId === null) {
      return fail("FORBIDDEN", "悄悄话仅限登录用户。");
    }
    if (input.parentId !== null) {
      return fail("VALIDATION", "悄悄话是一条独立的对话，不能作为回复。");
    }
  }

  // 目标随笔必须是已发布的：草稿下面不应存在写入路径。两个条件都写出来，理由与
  // getEssay 的 where 相同：数据库的 CHECK 保证两者不矛盾，但该判断是对外依赖的
  // 事实，不应靠远处的约束去推。
  const [essay] = await db
    .select({ id: essays.id })
    .from(essays)
    .where(
      and(
        eq(essays.id, essayId),
        eq(essays.status, "published"),
        isNotNull(essays.publishedAt),
      ),
    )
    .limit(1);

  if (!essay) {
    return fail("NOT_FOUND", "这篇随笔不存在。");
  }

  return db.transaction(async (tx) => {
    let parentId: string | null = null;
    let rootId: string | null = null;
    let depth = 0;
    const status: CommentStatus = input.whisper
      ? "whisper"
      : initialCommentStatus(policy.mode);

    if (input.parentId !== null) {
      const [parent] = await tx
        .select({
          id: comments.id,
          essayId: comments.essayId,
          rootId: comments.rootId,
          depth: comments.depth,
          status: comments.status,
          userId: comments.userId,
        })
        .from(comments)
        .where(eq(comments.id, input.parentId))
        .limit(1);

      // 「不存在」与「你看不见」回同一句话：区分两种情形等于提供一条探测接口。
      if (!parent || parent.essayId !== essayId) {
        return fail("NOT_FOUND", "要回复的评论不存在。");
      }

      // 与文章同一条顺序：锁定排在可见性之前，回应才和读者看到的内容对得上。
      if (parent.status === "locked") {
        return fail("FORBIDDEN", "这条评论已锁定，无法回复。");
      }

      if (!isVisibleTo(parent, viewer, policy.mode)) {
        return fail("NOT_FOUND", "要回复的评论不存在。");
      }

      depth = parent.depth + 1;
      if (policy.maxDepth !== null && depth > policy.maxDepth) {
        return fail("VALIDATION", `回复层级最多 ${policy.maxDepth} 层。`);
      }

      parentId = parent.id;
      rootId = parent.rootId;

      /*
        悄悄话不能有回复：此前该句是 status = "whisper"，而此举必然违反对应的
        CHECK 约束（有父就不能是 whisper），后果是一个 500。
        改法与不放宽该约束的理由，写在 createComment 的同名分支上。
      */
      if (parent.status === "whisper") {
        return fail("VALIDATION", "悄悄话是一条独立的对话，不能回复。");
      }
    }

    const id = crypto.randomUUID();

    const [row] = await tx
      .insert(comments)
      .values({
        id,
        essayId,
        parentId,
        // 顶层评论的 root 是自己：数据库的 comments_root_is_self_for_roots 要求两者
        // 一致，所以 id 必须在此处显式生成，不能留给 defaultRandom()。
        rootId: rootId ?? id,
        depth,
        status,
        userId: viewer.userId,
        // 登录用户的署名取会话里的昵称快照，不读表单（同 `createComment`）。
        authorName: viewer.userId === null ? input.authorName : viewer.nickname,
        authorEmail: viewer.userId === null ? input.authorEmail : null,
        authorUrl: input.authorUrl === "" ? null : input.authorUrl,
        content: input.content,
      })
      .returning();

    if (!row) return fail("UNKNOWN", "评论保存失败，请重试。");

    if (input.mediaIds.length > 0) {
      const attached = await attachImages(tx, id, input.mediaIds, viewer.userId);
      if (!attached.ok) return attached;
    }

    return ok(row);
  });
}

/**
 * 把提交上来的配图挂到这条评论上。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三道检查，一道都不能省
 * ══════════════════════════════════════════════════════════════════════════
 * 提交上来的是**一串 uuid**，而客户端可以送任何 uuid：
 *
 *   1. `uploaded_by` 必须是提交者本人 —— 否则任何人都能把别人上传的图挂到自己的评论下，
 *      而图片在媒体库里是公开可访问的，那等于一条「读到别人文件」的路径。
 *   2. 必须还没挂在别的评论上 —— 否则同一张图会被两处引用，删除时谁先谁后都会出问题。
 *   3. 必须属于「评论」这个分类 —— 否则可以把相册里的图、乃至系统资源挂进评论区。
 *
 * ── 有任何一张不合格就整条拒绝，而不是悄悄丢掉它 ────────────────────────
 * 悄悄丢掉的表现是「我贴了三张图，只出来两张」，而它会看起来像图片加载失败。整条拒绝
 * 时提交者至少知道该重来一次 —— 而且表单里的正文还在，重新提交的代价很小。
 *
 * 顺序取 `input.mediaIds` 的顺序，不取查询返回的顺序：那是用户在界面上看到的次序。
 */
async function attachImages(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  commentId: string,
  mediaIds: string[],
  userId: string | null,
): Promise<ActionResult<undefined>> {
  // 匿名访客没有上传权限，所以也不可能有配图。留这句话是为了让「为什么这里能空」
  // 有一个明确的原因，而不是靠调用方记得先判断。
  if (userId === null) {
    return fail("FORBIDDEN", "登录后才能为评论添加图片。");
  }

  const usable = await tx
    .select({ id: media.id })
    .from(media)
    .innerJoin(mediaCollections, eq(media.collectionId, mediaCollections.id))
    .leftJoin(commentMedia, eq(commentMedia.mediaId, media.id))
    .where(
      and(
        inArray(media.id, mediaIds),
        eq(media.uploadedBy, userId),
        eq(mediaCollections.slug, COMMENT_COLLECTION),
        isNull(commentMedia.commentId),
      ),
    );

  const usableIds = new Set(usable.map((row) => row.id));
  const ordered = mediaIds.filter((id) => usableIds.has(id));

  if (ordered.length !== mediaIds.length) {
    return fail("VALIDATION", "有图片已失效或不属于你，请重新上传后再提交。");
  }

  await tx.insert(commentMedia).values(
    ordered.map((mediaId, index) => ({
      commentId,
      mediaId,
      sortOrder: index,
    })),
  );

  return ok();
}

/**
 * 这条评论对这个读者可见吗？
 *
 * 与 SQL 那条 `visibleTo` 是同一张真值表的 JS 版，用在「已经拿到一行、要判断能不能
 * 回复它」的地方 —— 那里没有 SQL 可拼。
 *
 * ── 两份实现的风险，以及为什么还是这么写 ────────────────────────────────
 * 两份实现有漂移的可能，而漂移的方向若是「JS 这版更宽松」，就会变成「看不见却能回复」。
 * 之所以仍然接受：另一条路是把父评论的查询和权限判断合进一条 SQL，但那会把「不存在」
 * 与「不可见」逼成两个不同的错误码 —— 而那恰好是上面刻意不想要的（两者的回应必须
 * 一模一样，否则猜 id 就能探出某条悄悄话存不存在）。
 *
 * 所以取舍是：宁可两处各写一遍这张很短的真值表，也不要一个会泄露存在性的错误码。
 * 改其中一处时，另一处就在同一个文件里，隔几十行。
 */
function isVisibleTo(
  row: { status: CommentStatus; userId: string | null },
  viewer: CommentViewer,
  mode: CommentModerationMode,
): boolean {
  if (viewer.isModerator) return true;

  if (row.status === "whisper") {
    return viewer.userId !== null && row.userId === viewer.userId;
  }

  if (row.status === "locked") return false;

  return publiclyVisibleStatuses(mode).includes(row.status);
}

/* -------------------------------------------------------------------------- */
/* 后台                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 后台的评论列表。
 *
 * ── 这是唯一返回完整行（含访客邮箱）的读路径 ────────────────────────────
 * 它没有脱敏，因为它只该在 `requireEditor()` 之后被调用 —— 后台要处理一条匿名评论时，
 * 看不到邮箱就没法回信，而那是邮箱存在的唯一理由。调用方是 `actions/comments.ts` 与
 * 后台页面，两处都过了 `requireEditor`。
 */
/**
 * 后台列表里的一行：评论本身，加上它挂在**哪篇文章**上。
 *
 * 这个 join 是必须的：审核的人需要知道「这条在说什么」，而一条脱离了文章的评论往往读不
 * 懂（「你这个说法不对」——哪个？）。列表里只显示文章标题，不显示正文。
 */
export type ModeratedComment = Comment & {
  /**
   * 这条评论挂在什么上面。
   *
   * `null` 表示目标已经不存在了。外键是级联删（目标没了评论跟着没），所以现实中不该
   * 出现 —— 留着这个分支是因为「列表少一行」比「整页打不开」糟。
   */
  target: CommentTarget | null;
  review: { title: string; rating: number; revision: number } | null;
};

/** 瞬息的正文没有标题，审核列表从这里截一段当标题。 */
const MOMENT_TITLE_LENGTH = 40;

/**
 * 从一条瞬息的正文里截一段当标题。
 *
 * 换行**必须**先折叠成空格再截：「前 40 个字符」如果原样包含换行，渲染在一行里会让
 * 后半截看不见；而不折叠就先截的话，恰好带缩进的瞬集会截出一串空格。
 */
function summariseMoment(content: string): string {
  const collapsed = content.replace(/\s+/g, " ").trim();

  return collapsed.length <= MOMENT_TITLE_LENGTH
    ? collapsed
    : `${collapsed.slice(0, MOMENT_TITLE_LENGTH)}…`;
}

/**
 * 解析一批评论各自的目标。
 *
 * ── 为什么不是 join ─────────────────────────────────────────────────────
 * 原先这里是 `.leftJoin(articles, …)`。评论可以挂两种目标之后，join 只有两条路：再加
 * 一个 leftJoin，或者按目标分头查再拼。选了后者 —— **主查询的形状与目标种类无关**，
 * 加第三种目标时改的是这个函数里多出来的一次 `inArray`，而取评论那一句一个字不动。
 *
 * 换来的是多两次往返。审核列表是一页 50 条的后台页面，两次按主键的查询可以忽略。
 *
 * 上文的预言应验了：2026-09-19 加随笔（第三种目标）时，本函数以外的调用点一个字都
 * 没动，改动只有此处多出来的一次 inArray 与下面对应的一支。该结果正是当初选按目标分头查
 * 而不是再加一个 leftJoin 换来的：后者在第三次扩列时会变成一串长度随目标种类增长的
 * join 链。
 *
 * ⚠️ `inArray` 传空数组会生成非法的 `IN ()` —— 所以两处都先判长度。
 */
async function resolveCommentTargets(
  rows: Comment[],
): Promise<Map<string, CommentTarget>> {
  const articleIds = [
    ...new Set(
      rows.map((row) => row.articleId).filter((id): id is string => id !== null),
    ),
  ];
  const momentIds = [
    ...new Set(
      rows.map((row) => row.momentId).filter((id): id is string => id !== null),
    ),
  ];
  const essayIds = [
    ...new Set(
      rows.map((row) => row.essayId).filter((id): id is string => id !== null),
    ),
  ];

  const bookIds = rows.flatMap((row) => row.bookId ? [row.bookId] : []);
  const [articleRows, momentRows, essayRows, bookRows] = await Promise.all([
    articleIds.length === 0
      ? []
      : db
          .select({
            id: articles.id,
            title: articles.title,
            slug: articles.slug,
          })
          .from(articles)
          .where(inArray(articles.id, articleIds)),
    momentIds.length === 0
      ? []
      : db
          .select({ id: moments.id, content: moments.content })
          .from(moments)
          .where(inArray(moments.id, momentIds)),
    essayIds.length === 0
      ? []
      : db
          .select({ id: essays.id, title: essays.title, slug: essays.slug })
          .from(essays)
          .where(inArray(essays.id, essayIds)),
    bookIds.length === 0 ? [] : db.select({ id: books.id, title: books.title, slug: books.slug })
      .from(books).where(inArray(books.id, bookIds)),
  ]);

  const articleById = new Map(articleRows.map((row) => [row.id, row]));
  const momentById = new Map(momentRows.map((row) => [row.id, row]));
  const essayById = new Map(essayRows.map((row) => [row.id, row]));

  const bookById = new Map(bookRows.map((row) => [row.id, row]));
  const targets = new Map<string, CommentTarget>();

  for (const row of rows) {
    if (row.bookId !== null) {
      const book = bookById.get(row.bookId);
      if (book) targets.set(row.id, { kind: "book", ...book });
      continue;
    }
    if (row.articleId !== null) {
      const article = articleById.get(row.articleId);
      if (article) {
        targets.set(row.id, {
          kind: "article",
          id: article.id,
          title: article.title,
          slug: article.slug,
        });
      }
      continue;
    }

    if (row.momentId !== null) {
      const moment = momentById.get(row.momentId);
      if (moment) {
        targets.set(row.id, {
          kind: "moment",
          id: moment.id,
          title: summariseMoment(moment.content),
        });
      }
      continue;
    }

    /*
      与前两支同形地判一次 essayId !== null，不靠「排他弧保证只剩该列」。

      省掉该判断能少一行，代价是 essayById.get(null) 要多写一个 ?? "" 才能过类型，
      而该 ?? "" 会把三列全空一类本该暴露的坏数据静默地变成一个查不到的 id。
      多一行的写法在坏数据面前是安全的：什么也不做，该行就没有 target。
    */
    if (row.essayId !== null) {
      const essay = essayById.get(row.essayId);
      if (essay) {
        targets.set(row.id, {
          kind: "essay",
          id: essay.id,
          title: essay.title,
          slug: essay.slug,
        });
      }
    }
  }

  return targets;
}

export async function listCommentsForModeration(
  options: {
    status?: CommentStatus | "all";
    limit?: number;
    offset?: number;
    target?: "book";
  } = {},
): Promise<{ rows: ModeratedComment[]; total: number }> {
  const status = options.status ?? "all";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);

  const filter = and(status === "all" ? undefined : eq(comments.status, status),
    options.target === "book" ? isNotNull(comments.bookId) : undefined);

  const [totalRow] = await db
    .select({ value: count() })
    .from(comments)
    .where(filter);

  const rows = await db
    .select({
      // 这里要**全部**列（含访客邮箱与审核备注）—— 它是后台唯一的读取路径，
      // 而且只在 `requireEditor` 之后被调用。理由见文件头。
      ...getTableColumns(comments),
      review: { title: bookReviewMeta.reviewTitle, rating: bookReviewMeta.rating, revision: bookReviewMeta.revision },
    })
    .from(comments)
    .leftJoin(bookReviewMeta, eq(bookReviewMeta.commentId, comments.id))
    .where(filter)
    .orderBy(desc(comments.createdAt))
    .limit(limit)
    .offset(offset);

  // 目标单独解析一次，理由见 `resolveCommentTargets`。
  const targets = await resolveCommentTargets(rows);

  return {
    rows: rows.map((row) => ({
      ...row,
      target: targets.get(row.id) ?? null,
    })),
    total: totalRow?.value ?? 0,
  };
}

/** 按状态计数，给后台的选项卡显示角标。 */
export async function countCommentsByStatus(): Promise<
  Record<CommentStatus, number>
> {
  const rows = await db
    .select({ status: comments.status, value: count() })
    .from(comments)
    .groupBy(comments.status);

  const totals: Record<CommentStatus, number> = {
    pending: 0,
    approved: 0,
    whisper: 0,
    locked: 0,
  };

  for (const row of rows) totals[row.status] = row.value;

  return totals;
}

/**
 * 改一条评论的状态。
 *
 * `actorId` 记进 `moderated_by`，`note` 记进 `moderator_note` —— 后者是写给**下一个**
 * 看这条评论的人（很可能是几个月后的站主自己），所以它不参与任何判定。
 *
 * 权限检查在 action 层（`requireEditor`），这里只负责写。这与项目其它服务层一致：
 * 检查集中在一处意味着新增一个写接口时不可能忘记加，散在各个服务函数里则一定会漏。
 */
export async function setCommentStatus(
  id: string,
  input: CommentModerationInput,
  actorId: string,
): Promise<ActionResult<Comment>> {
  const [row] = await db
    .update(comments)
    .set({
      status: input.status,
      moderatorNote: input.note === "" ? null : input.note,
      moderatedAt: new Date(),
      moderatedBy: actorId,
    })
    .where(and(eq(comments.id, id), isNull(comments.bookId)))
    .returning();

  if (!row) return fail("NOT_FOUND", "这条评论不存在。");

  return ok(row);
}

/**
 * 删除一条评论。**连同它的整棵子树** —— 由 `parent_id` 与 `root_id` 两条级联外键完成，
 * 这里不递归。
 *
 * 没有软删除，与文章一致。锁定就是评论这一侧的「软删除」，而且它是看得见的（前台留占位）。
 */
export async function deleteComment(
  id: string,
): Promise<ActionResult<{ articleId: string | null; essayId: string | null }>> {
  /*
    先把这个子树里用到的配图收齐，再删评论。

    ── 为什么必须先收 ──────────────────────────────────────────────────────
    评论一删，`comment_media` 的连接行会被外键级联清掉，那时就再也查不到这段子树里曾经
    用过哪些图 —— 它们会变成媒体库里一堆没人认领的文件，而「没人认领」在文件页里是看不
    出来的（一列图，没有作者、没有归属）。

    用递归 CTE 而不是 `root_id = id`：删的可能是**中间**某个节点，那时它的后代与被删的
    节点同根，但「同根」并不等于「在这棵子树里」—— 一个 node 的兄弟也同根。
  */
  const attached = await db.execute<{ mediaId: string }>(sql`
    WITH RECURSIVE subtree AS (
      SELECT id FROM comments WHERE id = ${id}
      UNION ALL
      SELECT c.id FROM comments c JOIN subtree s ON c.parent_id = s.id
    )
    SELECT cm.media_id AS "mediaId"
    FROM comment_media cm
    WHERE cm.comment_id IN (SELECT id FROM subtree)
  `);

  const [row] = await db
    .delete(comments)
    .where(and(eq(comments.id, id), isNull(comments.bookId)))
    /*
      把目标两列一起带回来：调用方要拿该两列去让对应内容的页面缓存失效。

      此处返回的是 articleId 与 essayId 两个可空列，而不是一个带种类标签的形状：
      判断「是哪种」又要在调用方写一遍分岔。而调用方要做的事（失效哪个地址）本来就要
      分两次做，多一个标签只是多一层包装。真要收成一个判别联合时，CommentTarget
      类型已经存在，使用该类型即可。
    */
    .returning({
      id: comments.id,
      articleId: comments.articleId,
      essayId: comments.essayId,
    });

  if (!row) return fail("NOT_FOUND", "这条评论不存在。");

  /*
    行删完再删文件，而且**不放在同一个事务里**。

    磁盘不是事务性的：文件一旦删掉就回不来。这个顺序保证中途失败时留下的是「一个没人
    引用的文件」（占点空间，无害），而不是「一个指向不存在文件的地址」（页面上显示成
    一张破图，而那种失败看起来像图片加载问题，不会有人往删除上想）。
  */
  for (const entry of attached) {
    await deleteMedia(entry.mediaId);
  }

  return ok({ articleId: row.articleId, essayId: row.essayId });
}

/**
 * 把所有「审核中」的评论一次性改成「已通过」。
 *
 * 存在的理由很实际：一个开了先审后发的站点，某天可能积下几十条待审 —— 逐条点三十次
 * 「通过」不是审核，是体力活。这个动作不提供反向（一键锁定），因为那会一次藏掉一批
 * 内容，而那种操作应当逐条看过。
 */
export async function approveAllPending(): Promise<
  ActionResult<{ count: number; articleIds: string[] }>
> {
  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const rows = await tx.update(comments).set({ status: "approved", moderatedAt: now })
      .where(eq(comments.status, "pending")).returning({ id: comments.id, articleId: comments.articleId, bookId: comments.bookId });
    const bookReviewIds = rows.flatMap((row) => row.bookId ? [row.id] : []);
    if (bookReviewIds.length) {
      await tx.update(bookReviewMeta).set({ revision: sql`${bookReviewMeta.revision} + 1`, updatedAt: now })
        .where(inArray(bookReviewMeta.commentId, bookReviewIds));
    }
    return { count: rows.length, articleIds: [...new Set(rows.flatMap((row) => row.articleId ? [row.articleId] : []))] };
  });
  return ok(result);
}

/**
 * 这张图能不能由这个用户从评论框里移除。
 *
 * 两个条件都要满足：**是他自己传的**，且**还没挂到任何评论上**。
 *
 * 后一条是「移除」与「删掉一条已经发表过的评论里的图」的分界：前者发生在提交之前，
 * 图片还只是一个待用的附件；后者会改动一条已经公开的内容，那属于后台的审核操作，不该
 * 由一个用户在评论区里完成。
 */
export async function canRemoveCommentImage(
  mediaId: string,
  userId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: media.id })
    .from(media)
    .leftJoin(commentMedia, eq(commentMedia.mediaId, media.id))
    .where(
      and(
        eq(media.id, mediaId),
        eq(media.uploadedBy, userId),
        isNull(commentMedia.commentId),
      ),
    )
    .limit(1);

  return row !== undefined;
}

/**
 * 一条评论所在对话树的全部评论，供后台展开查看。
 *
 * 不做可见性过滤：调用方是后台，要能看整棵对话（含悄悄话与被锁定的那些）。
 */
export async function getCommentThread(rootId: string): Promise<Comment[]> {
  return db
    .select()
    .from(comments)
    .where(or(eq(comments.id, rootId), eq(comments.rootId, rootId)))
    .orderBy(asc(comments.createdAt));
}

/* -------------------------------------------------------------------------- */
/* 作者自助隐藏                                                                */
/* -------------------------------------------------------------------------- */

/** 「我的评论」里的一行。 */
export type MyCommentRow = {
  id: string;
  /** ⚠️ 已锁定的那些是空串 —— 见 `listMyComments` 里的说明。 */
  content: string;
  status: CommentStatus;
  hiddenByAuthor: boolean;
  createdAt: Date;
  /**
   * 它挂在哪。
   *
   * 文章与随笔都给标题与 slug（前台要拼地址，两者都是 `/…/<slug>`）；瞬息给 id 与
   * 一段摘要（瞬息没有标题，摘要由 summariseMoment() 裁，地址是 /trice/<id>）。
   * 三者都没有时是 null：目标已经被删掉，而评论的外键是级联，
   * 正常情况下不会留下该类行。
   *
   * summary 与 title 不是同一个东西的同义词，不要合成一个字面值相同的字段：
   * 瞬息的「标题」是现裁出来的正文摘要，每次渲染都可能随截断规则变化；
   * 文章与随笔的标题是作者写的、存在库里的。调用方要不要为标题加上书名号，
   * 取决于能否分清该区别，见 lib/comment-target.ts 的三组括号。
   */
  target:
    | { kind: "article"; id: string; title: string; slug: string }
    | { kind: "essay"; id: string; title: string; slug: string }
    | { kind: "moment"; id: string; summary: string }
    | null;
};

/**
 * 这个人自己发的评论，**含被他藏起来的那些**。
 *
 * ⚠️ 它刻意不过滤 `hidden_by_author` —— 那正是「隐藏」与「删除」的差别：作者要能看见
 * 自己藏了什么，并且把它放回去。
 *
 * 📌 它与账户主页那份是**同一份取数**（清单里「账户主页显示自己的评论」用的是同一条）。
 * 一份取数、两处裁剪，不各查一次 —— 各查一次的话可见性规则会分叉，而分叉出来的差别
 * 通常出现在「他自己藏起来的那些在其中一个界面露出来」这种地方。
 *
 * ⚠️ 与 `listCommentsForModeration()` 不是一回事：那条给的是「全站待处理的」，这条给的是
 * 「这个人自己写的」。判据不同，所以是两个函数，而不是一个带开关的函数。
 *
 * ── 一处必须抹掉的东西 ──────────────────────────────────────────────────
 * **已锁定的那几条，正文不带出来。** 锁定是站长的垃圾判定，而那个判定的一部分就是
 * 「这条内容不该再被读到」—— 契约层那条 `redact` 正是这么做的。绕过契约直接查库时
 * 很容易忘了这一条，而漏了它的表现是：后台治理过的内容，在作者自己的页面里照旧铺着。
 */
type MyCommentWithBooks = Omit<MyCommentRow, "target"> & {
  target: MyCommentRow["target"] | Extract<CommentTarget, { kind: "book" }>;
};

export async function listMyComments(userId: string): Promise<MyCommentRow[]> {
  const rows = await listMyCommentsWithBooks(userId, false);
  return rows.map((row) => ({ ...row, target: row.target?.kind === "book" ? null : row.target }));
}

export async function listMyCommentsWithBooks(userId: string, includeBooks = true): Promise<MyCommentWithBooks[]> {
  const rows = await db
    .select({
      id: comments.id,
      content: comments.content,
      status: comments.status,
      hiddenByAuthor: comments.hiddenByAuthor,
      createdAt: comments.createdAt,
      articleId: comments.articleId,
      articleTitle: articles.title,
      articleSlug: articles.slug,
      momentId: comments.momentId,
      momentContent: moments.content,
      essayId: comments.essayId,
      essayTitle: essays.title,
      essaySlug: essays.slug,
      bookId: comments.bookId,
      bookTitle: books.title,
      bookSlug: books.slug,
    })
    .from(comments)
    .leftJoin(articles, eq(articles.id, comments.articleId))
    .leftJoin(moments, eq(moments.id, comments.momentId))
    .leftJoin(essays, eq(essays.id, comments.essayId))
    .leftJoin(books, eq(books.id, comments.bookId))
    .where(and(eq(comments.userId, userId), includeBooks ? undefined : isNull(comments.bookId)))
    .orderBy(desc(comments.createdAt));

  return rows.map((row) => ({
    id: row.id,
    content: row.status === "locked" ? "" : row.content,
    status: row.status,
    hiddenByAuthor: row.hiddenByAuthor,
    createdAt: row.createdAt,
    /*
      三个分支都要判「该列非空，且 join 拿到了行」。

      只判列的话，一篇被删掉的随笔（外键是级联，但 set null 一类不适用此处）会让
      essayTitle 是 null 而 essayId 非空，于是拼出一个标题为 null 的 target，
      界面上是一行没有出处的引用。文章一支从写下时就带着后两个判断，照该写法。
    */
    target:
      row.bookId && row.bookTitle && row.bookSlug
        ? { kind: "book" as const, id: row.bookId, title: row.bookTitle, slug: row.bookSlug }
        : row.articleId !== null &&
      row.articleTitle !== null &&
      row.articleSlug !== null
        ? {
            kind: "article" as const,
            id: row.articleId,
            title: row.articleTitle,
            slug: row.articleSlug,
          }
        : row.essayId !== null &&
            row.essayTitle !== null &&
            row.essaySlug !== null
          ? {
              kind: "essay" as const,
              id: row.essayId,
              title: row.essayTitle,
              slug: row.essaySlug,
            }
          : row.momentId !== null
            ? {
                kind: "moment" as const,
                id: row.momentId,
                summary: summariseMoment(row.momentContent ?? ""),
              }
            : null,
  }));
}

/**
 * 把一条自己的评论藏起来、或者放回去。**幂等** —— 设成它已经是的值也回成功。
 *
 * ⚠️ `WHERE` 里带着 `user_id`：**只能改自己的**。这不是「取回来再判」那种写法 ——
 * 别人的评论在这里根本匹配不上，于是「改到别人的」在结构上做不到，而不是靠调用点
 * 记得检查。
 *
 * 两种失败回同一个错（不存在 / 不是他的）：区分它们等于给「这条评论存在吗」开一个口子。
 */
export async function setCommentHiddenByAuthor(input: {
  commentId: string;
  userId: string;
  hidden: boolean;
}): Promise<ActionResult<{ hidden: boolean }>> {
  const updated = await db
    .update(comments)
    .set({ hiddenByAuthor: input.hidden })
    .where(
      and(
        eq(comments.id, input.commentId),
        eq(comments.userId, input.userId),
        isNull(comments.bookId),
      ),
    )
    .returning({ hiddenByAuthor: comments.hiddenByAuthor });

  if (updated.length === 0) {
    return fail("NOT_FOUND", "这条评论不存在。");
  }

  return ok({ hidden: updated[0].hiddenByAuthor });
}

type ReviewInput = { title: string; content: string; rating: number };

const bookReviewPublicFields = {
  id: comments.id, title: bookReviewMeta.reviewTitle, content: comments.content,
  authorName: comments.authorName, createdAt: comments.createdAt, updatedAt: comments.updatedAt,
};

function publicBookReview(row: {
  id: string; title: string; content: string; authorName: string; createdAt: Date; updatedAt: Date;
}) {
  return {
    id: row.id, title: row.title, content: row.content, authorName: row.authorName,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}

export async function isBookReviewComment(id: string): Promise<boolean> {
  const [row] = await db.select({ id: bookReviewMeta.commentId }).from(bookReviewMeta).where(eq(bookReviewMeta.commentId, id));
  return Boolean(row);
}

export async function readBookReviewHost(bookId: string) {
  const [book] = await db.select({ id: books.id, slug: books.slug }).from(books).where(eq(books.id, bookId));
  return book ?? null;
}

export async function listPublicBookReviews(bookId: string, viewerId: string | null, offset = 0, limit = 20) {
  return db.transaction(async (tx) => {
    const [host] = await tx.select({ id: books.id }).from(books).where(and(eq(books.id, bookId), eq(books.status, "published")));
    if (!host) return null;
    const visible = and(eq(comments.bookId, bookId), eq(comments.status, "approved"), eq(comments.hiddenByAuthor, false));
    const [rows, totals, own] = await Promise.all([
      tx.select(bookReviewPublicFields).from(comments).innerJoin(bookReviewMeta, eq(bookReviewMeta.commentId, comments.id))
        .where(visible).orderBy(desc(comments.createdAt), desc(comments.id)).limit(limit + 1).offset(offset),
      tx.select({ count: count() }).from(comments).where(visible),
      viewerId ? tx.select({ ...bookReviewPublicFields, hidden: comments.hiddenByAuthor, status: comments.status,
        rating: bookReviewMeta.rating, revision: bookReviewMeta.revision })
        .from(comments).innerJoin(bookReviewMeta, eq(bookReviewMeta.commentId, comments.id))
        .where(and(eq(comments.bookId, bookId), eq(comments.userId, viewerId))) : [],
    ]);
    const mine = own[0];
    return {
      items: rows.slice(0, limit).map(publicBookReview), count: totals[0].count,
      nextCursor: rows.length > limit ? String(offset + limit) : null,
      myReview: mine ? { item: publicBookReview({ ...mine, content: mine.status === "locked" ? "" : mine.content }),
        hidden: mine.hidden, status: mine.status, rating: mine.rating, revision: mine.revision } : null,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function insertBookReview(bookId: string, actor: { id: string; nickname: string }, input: ReviewInput) {
  const policy = await getCommentPolicy();
  if (!policy.enabled) return fail("FORBIDDEN", "当前未开放评论。");
  const initialStatus = policy.mode === "pre" ? ("pending" as const) : ("approved" as const);
  try {
    return await db.transaction(async (tx) => {
      const [host] = await tx.select({ id: books.id, slug: books.slug }).from(books)
        .where(and(eq(books.id, bookId), eq(books.status, "published"))).for("share");
      if (!host) return fail("NOT_FOUND", "书籍不存在。");
      const id = crypto.randomUUID();
      const [row] = await tx.insert(comments).values({
        id, rootId: id, bookId, userId: actor.id, authorName: actor.nickname, content: input.content, status: initialStatus,
      }).returning({ id: comments.id, content: comments.content, authorName: comments.authorName,
        createdAt: comments.createdAt, updatedAt: comments.updatedAt });
      if (!row) throw new Error("Book review insert returned no row");
      await tx.insert(bookReviewMeta).values({ commentId: id, reviewTitle: input.title, rating: input.rating });
      return ok({ slug: host.slug, item: publicBookReview({ ...row, title: input.title }),
        rating: input.rating, revision: 1, status: initialStatus, hidden: false });
    });
  } catch (error) {
    if (violatedConstraint(error) === "comments_book_user_unique") return fail("CONFLICT", "每本书限发表一条书评。");
    throw error;
  }
}

export async function changeBookReview(
  id: string,
  userId: string,
  revision: number,
  change: { kind: "update"; review: ReviewInput } | { kind: "delete" } | { kind: "hide"; hidden: boolean }
    | { kind: "moderate"; status: Exclude<CommentStatus, "whisper">; note: string },
  admin = false,
) {
  const updatePolicy = change.kind === "update" ? await getCommentPolicy() : null;
  if (updatePolicy && !updatePolicy.enabled) return fail("FORBIDDEN", "当前未开放评论。");
  const updatedStatus = updatePolicy?.mode === "pre" ? ("pending" as const) : ("approved" as const);
  return db.transaction(async (tx) => {
    const [row] = await tx.select({
      id: comments.id, bookId: comments.bookId, status: comments.status, hidden: comments.hiddenByAuthor,
      content: comments.content, authorName: comments.authorName, createdAt: comments.createdAt,
    }).from(comments).where(and(eq(comments.id, id), admin ? undefined : eq(comments.userId, userId))).for("update");
    if (!row || !row.bookId) return fail("NOT_FOUND", "书评不存在。");
    const [metadata] = await tx.select({ revision: bookReviewMeta.revision }).from(bookReviewMeta)
      .where(eq(bookReviewMeta.commentId, id));
    if (!metadata) throw new Error("Book review metadata missing");
    if (metadata.revision !== revision) return fail("CONFLICT", "书评已更新。");
    const [host] = await tx.select({ slug: books.slug, status: books.status }).from(books).where(eq(books.id, row.bookId));
    if (!host) return fail("NOT_FOUND", "书籍不存在。");
    if (change.kind === "delete") {
      await tx.delete(comments).where(eq(comments.id, id));
      return ok({ slug: host.slug, deleted: true as const });
    }
    const now = new Date();
    const nextRevision = revision + 1;
    if (change.kind === "update") {
      if (row.status === "locked" || host.status !== "published") return fail("FORBIDDEN", "当前书评不可编辑。");
      await tx.update(comments).set({ content: change.review.content, status: updatedStatus, updatedAt: now,
        moderatedAt: null, moderatedBy: null, moderatorNote: null }).where(eq(comments.id, id));
      await tx.update(bookReviewMeta).set({ rating: change.review.rating, reviewTitle: change.review.title,
        revision: nextRevision, updatedAt: now }).where(eq(bookReviewMeta.commentId, id));
      return ok({ slug: host.slug, item: publicBookReview({ ...row, ...change.review, updatedAt: now }),
        rating: change.review.rating, revision: nextRevision, status: updatedStatus, hidden: row.hidden });
    }
    if (change.kind === "hide") {
      await tx.update(comments).set({ hiddenByAuthor: change.hidden }).where(eq(comments.id, id));
    } else {
      await tx.update(comments).set({ status: change.status, moderatorNote: change.note || null,
        moderatedAt: now, moderatedBy: userId }).where(eq(comments.id, id));
    }
    await tx.update(bookReviewMeta).set({ revision: nextRevision, updatedAt: now }).where(eq(bookReviewMeta.commentId, id));
    return ok({ slug: host.slug, hidden: change.kind === "hide" ? change.hidden : row.hidden, revision: nextRevision });
  });
}
