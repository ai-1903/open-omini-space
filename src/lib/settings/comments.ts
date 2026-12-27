/**
 * 评论：状态、审核策略与各项限值。
 *
 * 纯数据，零依赖 —— 与 `covers.ts`、`hero.ts` 同一条约定。四个地方要引用同一份，
 * 而且必须一致：
 *
 *   - 数据库的 pgEnum（`lib/db/schema.ts` 直接拿 `commentStatusIds` 建枚举）
 *   - Zod 校验（`lib/validation/comments.ts`）
 *   - 服务层的可见性判断（`lib/services/comments.ts`）
 *   - 前台与后台两套界面
 *
 * 抄四遍就会出现「后台能选、数据库拒收」或者「前台少显示一档」这类只在某个取值上
 * 才发作的偏差 —— 所以取值只在这里写一次。本模块不能 import zod、React 或任何组件。
 */

/* -------------------------------------------------------------------------- */
/* 状态                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 评论的四种状态。
 *
 * ── 为什么没有「草稿」 ──────────────────────────────────────────────────
 * 「写到一半」不进数据库，它由浏览器本地保存（未提交时输入暂存，回到页面再恢复）。
 * 一旦它成为数据库状态，就要回答「谁的草稿、登录才算、多久清理、匿名访客的草稿挂在
 * 谁名下」这一串问题，而它要解决的只是「跳转回来还在」。所以后台看不到草稿，
 * 也不该被理解成「漏了一个筛选」。
 *
 * ── `tone` 只管后台的徽标颜色 ───────────────────────────────────────────
 * 它映射到「外观 → 色彩」里的语义色（同 `AGE_RATINGS.tone`），因此站点换配色时
 * 徽标跟着变。前台不按状态着色 —— 读者不需要知道一条评论在后台是什么颜色。
 */
export const COMMENT_STATUSES = [
  {
    id: "pending",
    label: "审核中",
    tone: "warning",
    description: "等待站长处理。是否在前台显示取决于审核策略。",
  },
  {
    id: "approved",
    label: "已通过",
    tone: "success",
    description: "公开可见。",
  },
  {
    id: "whisper",
    label: "悄悄话",
    tone: "info",
    description:
      "仅对话发起者与站长可见。对其他访客不呈现任何提示。",
  },
  {
    id: "locked",
    label: "已锁定",
    tone: "neutral",
    description:
      "等同垃圾评论，对所有人隐藏；前台会在原位留一个「此评论已隐藏」的占位。",
  },
] as const;

export type CommentStatus = (typeof COMMENT_STATUSES)[number]["id"];

/**
 * 供 pgEnum 使用的取值元组。
 *
 * `as [CommentStatus, ...CommentStatus[]]` 与 `ageRatingIds` 同一套写法：pgEnum 要的
 * 是一个非空元组，而不是 `CommentStatus[]`。
 *
 * **顺序有意义**：Postgres 的枚举比较按声明顺序，改动这里的顺序等于改掉 `ORDER BY
 * status` 的结果。加新值一律追加在末尾。
 */
export const commentStatusIds = COMMENT_STATUSES.map(
  (status) => status.id,
) as [CommentStatus, ...CommentStatus[]];

/**
 * 新评论的出厂状态。
 *
 * `pending` 而不是 `approved`：万一审核策略这个设置读不到（库里没有那一行、或者值被
 * 改坏了），兜底应当是「先扣住」而不是「先放出去」。一条没被任何人看过的评论晚几小时
 * 出现，代价远小于一条垃圾评论直接出现在文章下面。
 */
export const DEFAULT_COMMENT_STATUS: CommentStatus = "pending";

/**
 * 一个认不出的状态值收敛到哪里。
 *
 * 与 `coverPlaceholderModeValue` 同一条理由：库里可能存着旧版本写的、或者被人手工
 * 改坏的值。这里兜到 `locked` 而不是兜到 `approved` —— 同样是「宁可扣住」。
 */
export function commentStatusValue(raw: unknown): CommentStatus {
  return (commentStatusIds as readonly string[]).includes(raw as string)
    ? (raw as CommentStatus)
    : "locked";
}

/* -------------------------------------------------------------------------- */
/* 审核策略                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 三档审核策略。
 *
 * ── 「先发后审」与「不审核」的区别在哪 ────────────────────────────────────
 * 两者的**可见性规则完全相同**（`已通过` 与 `审核中` 都显示），差别只在**新评论落库
 * 时的初始状态**：不审核直接写成 `已通过`，先发后审写成 `审核中`。
 *
 * 这不是重复设置，因为它决定后台的审核队列里会不会堆东西：
 *
 *   - 先发后审：读者立刻看到自己的评论，站长事后在队列里处理。
 *   - 不审核：队列始终是空的，除非站长手动改某一条的状态。
 *
 * 一个「默认直接通过」的档位如果连初始状态都不变，那就等于把「先发后审」这个名字
 * 换了种说法，却没有第二种行为。
 */
export const COMMENT_MODERATION_MODES = [
  {
    id: "post",
    label: "先发后审",
    description:
      "提交后立刻显示，站长事后再处理。前台同时显示「已通过」与「审核中」的评论。",
  },
  {
    id: "pre",
    label: "先审后发",
    description: "提交后处于审核中。仅「已通过」的评论在前台显示。",
  },
  {
    id: "off",
    label: "不审核",
    description: "提交即为「已通过」，后台的审核队列不会堆积。",
  },
] as const;

export type CommentModerationMode =
  (typeof COMMENT_MODERATION_MODES)[number]["id"];

export const commentModerationModeIds = COMMENT_MODERATION_MODES.map(
  (mode) => mode.id,
) as [CommentModerationMode, ...CommentModerationMode[]];

export const DEFAULT_COMMENT_MODERATION_MODE: CommentModerationMode = "post";

/**
 * 一个认不出的审核策略值收敛到哪里。
 *
 * 兜到 `post` 而不是 `off`。`off` 看着像「更宽松所以更安全」，其实相反：它意味着
 * 新评论**直接公开**。库里那个值被改坏时，应当发生的是「评论要等一等」，而不是
 * 「一批没被任何人看过的东西直接上线」。默认值本身也说明这一点 —— 它不是一个中性的
 * 选择，而是一个站在「先扣住」那一边的选择。
 */
export function commentModerationModeValue(
  raw: unknown,
): CommentModerationMode {
  return (commentModerationModeIds as readonly string[]).includes(
    raw as string,
  )
    ? (raw as CommentModerationMode)
    : DEFAULT_COMMENT_MODERATION_MODE;
}

/**
 * 新评论落库时的初始状态。
 *
 * 见上面那张三档对照表 —— 这是唯一读 `mode` 来决定写入的地方。
 */
export function initialCommentStatus(
  mode: CommentModerationMode,
): CommentStatus {
  return mode === "off" ? "approved" : "pending";
}

/**
 * 一档策略下，**公开可见**的状态有哪些。
 *
 * `whisper` 与 `locked` 永远不在这个清单里，因为它们的可见性不是策略决定的：前者
 * 只对对话参与者可见，后者对所有人不可见。审核策略管的是 `pending` 出不出得来。
 *
 * ── 为什么 `off` 也放 `pending` 出来 ─────────────────────────────────────
 * 因为 `off` 的语义是「不审核」。站长从「先发后审」切到「不审核」之后，库里会留着一批
 * 当时积下的 `pending` —— 那批评论此时唯一的处理方式就是显示出来。把它们继续扣着，
 * 会让「不审核」这个档位在切换的那一刻表现得像「先审后发」。
 *
 * ── 为什么这个函数返回的是清单而不是一个布尔 ─────────────────────────────
 * 因为它唯一的用途是拼一条 `WHERE ... IN (...)`。返回布尔的话，每个调用点都要自己
 * 写一遍「哪几档算可见」，而那正是这一份要收敛的东西。
 */
export function publiclyVisibleStatuses(
  mode: CommentModerationMode,
): CommentStatus[] {
  return mode === "pre" ? ["approved"] : ["approved", "pending"];
}

/**
 * 新评论在通过审核之前，**除了站长之外没人能看到**吗？
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这条是「先发后审」与「先审后发」真正的分界
 * ══════════════════════════════════════════════════════════════════════════
 * 两者都会把新评论落库成 `pending`，但**那个状态的含义不同**：
 *
 *   先发后审：内容已经发布了，`pending` 只是「站长还没亲自看过」的**内部待办标记**。
 *             所以前台照常显示、作者看到的是「发表成功」，「审核中」的徽标只有站长看得到。
 *   先审后发：内容**尚未发布**，没人看得到，作者必须被告知「通过审核后才会显示」。
 *
 * 把它写成函数而不是在三个地方各判一次 `mode === "pre"`：这三处的判据一旦漂移，症状是
 * 「作者被告知要等，但评论其实已经公开了」（或反过来），而两者都是很难从界面上看出来的。
 */
export function commentAwaitsReview(mode: CommentModerationMode): boolean {
  return mode === "pre";
}

/* -------------------------------------------------------------------------- */
/* 限值                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 正文长度上限。
 *
 * 防御性的，不是产品规则 —— 一条评论会渲染在公开页面上，而无上限的 TEXT 列意味着一次
 * 请求就能塞进几 MB。三千字符足够写一段带代码的回应，也短到不构成拒绝服务。
 *
 * 这个值是**字符**数（按 Unicode 码点），不是字节数。
 */
export const MAX_COMMENT_LENGTH = 3000;

/**
 * 一条评论最多几张配图。
 *
 * 九张的取法：正文下面那一行网格摆得下三行三列而不显得是「一堵图墙」，而它比推文的
 * 四张宽 —— 评论里贴几张截图说明问题是常见的。
 *
 * 它是**服务端**的上限（提交时校验），不是界面上的建议值。
 */
export const MAX_COMMENT_IMAGES = 9;

export const MAX_AUTHOR_NAME_LENGTH = 50;

/**
 * 昵称、网址与正文的上限在这里；**邮箱的上限不在这里**。
 *
 * 它已经是 `validation/auth.ts` 的 `MAX_EMAIL_LENGTH`（注册与登录用的那一个），评论的
 * 邮箱校验直接复用那个 schema。同一个约束写成两个常量，迟早会出现「注册不允许、评论
 * 允许」这种只在长邮箱上发作的偏差 —— 而两处的值看起来都对。
 */
export const MAX_AUTHOR_URL_LENGTH = 500;

/**
 * 嵌套层数：**默认不设上限**。
 *
 * ── 为什么默认不限 ──────────────────────────────────────────────────────
 * 评论树的实际用途是「两个人把一个问题说清楚」，而那种对话经常在一棵树下积累几十条
 * 来回。给一个 3～5 层的上限，恰好会在对话最需要继续的时候把它掐断 —— 而被掐断的
 * 表现是「回复按钮报错」，不是「界面自动变平」，读者只会以为站点坏了。
 *
 * 所以默认是「不限制」，并由 `comments.limitDepth` 显式打开限制。这两个设置是分开的
 * 两个键，而不是用一个大整数冒充「无限」：`maxDepth: 999` 这种写法要求读的人自己知道
 * 「999 其实等于不限」，而那不是数据能表达的意思。
 *
 * ── 打开限制之后 ────────────────────────────────────────────────────────
 * `0` 仍然是一个合法且有意义的值 —— 它表示「不嵌套」，所有回复平铺一层。
 */
export const DEFAULT_COMMENT_LIMIT_DEPTH = false;

export const MIN_COMMENT_DEPTH = 0;
/** 限制打开时的上限。给得宽，因为它本来就只是个刹车。 */
export const MAX_COMMENT_DEPTH = 20;
export const DEFAULT_MAX_COMMENT_DEPTH = 10;

/**
 * 视觉上最多缩进几层。
 *
 * ── 与「嵌套层数」是两件不同的事 ────────────────────────────────────────
 * 这一条**不是**对回复层数的限制，而是对**缩进**的限制。层数不限时，第 30 层若照旧每层
 * 缩进 24px，正文只剩几十像素宽 —— 那是不可读，不是「很深」。
 *
 * 所以超过这个深度之后，评论**仍然嵌套、仍然有层级关系**（数据结构上没有任何变化），
 * 只是不再往右推，改为在同样的缩进下继续往下排。视觉上它读起来是「这段对话继续」，
 * 而不是「这里开始变窄」。
 *
 * 放在这里而不是组件里，是因为它和上面那几个数属于同一件事（这棵树怎么显示），
 * 而组件那边的常量很容易在重构时被顺手改掉。
 */
export const MAX_COMMENT_VISUAL_DEPTH = 6;

/**
 * **一段**加载多少条顶层评论。
 *
 * 数的是顶层，不是全部：一段里每棵对话树连同它的回复一起取出，否则会出现一条没有上下文
 * 的回复。所以这个数字比文章列表的每页条数小是正常的。
 *
 * ── 「一段」与「一页」的区别 ────────────────────────────────────────────
 * 它曾经是分页的每页条数，现在是**加载更多**的一次步长：读者点一下「加载更多」，列表
 * 在原来的基础上**再长出这么多条**，而不是换掉当前这一页。所以这里的值决定的是「一次
 * 点多少」，不是「一屏显示多少」。
 *
 * 10 是一个手势的量：再少会让「加载更多」变成一个要连点很多次的按钮，再多会让一次点击
 * 带来的内容超出屏幕上能看到的范围，于是读者不知道刚才发生了什么。
 */
export const MIN_COMMENT_PAGE_SIZE = 5;
export const MAX_COMMENT_PAGE_SIZE = 100;
export const DEFAULT_COMMENT_PAGE_SIZE = 10;

/* -------------------------------------------------------------------------- */
/* 文案默认值                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 出厂文案。
 *
 * 与其它模块的 `DEFAULT_*` 同样的角色：注册表拿它当默认值，服务与界面拿它当读不到
 * 设置时的兜底。写成常量而不是散在注册表里，是为了让「读不到时显示什么」也能被测试。
 */
export const DEFAULT_COMMENT_COPY = {
  title: "评论",
  emptyText: "还没有人评论。",
  closedText: "评论已关闭。",
  pendingNotice: "你的评论已提交，通过审核后会显示出来。",
  anonymousNotice: "以访客身份发表，邮箱不会公开。",
  replyPlaceholder: "写下你的回复…",
  commentPlaceholder: "写下你的想法…",
} as const;
