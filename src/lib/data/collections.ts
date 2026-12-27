/**
 * 集合登记表 —— **纯数据，零依赖。**
 *
 * ⚠️ 这个文件里**没有一行 SQL，也没有一个表名**。那是判据：
 * **谁知道表结构？只有 `adapters.ts`（以及各域自己的取数函数）知道。**
 *
 * 这里放的是**对外契约** —— 「外面看到的概念长什么样」。
 * 表怎么拆、列怎么改名、密文怎么存，都不该在这个文件里留下痕迹。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  加一个集合 = 在这里加一条，别处全派生
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 与 `settings/registry.ts` 的 `SETTINGS`、`security/event-types.ts` 的
 * `EVENT_TYPES` 同一个形状。`registry.ts` 的文件头记着这套做法的由来：
 *
 *   > 从前一项设置的元数据散在六个地方，加一项要改六处，**漏一处静默失败**。
 *
 * ⚠️ 但**不是每张表都要在这里露面**。只有当它**有对外读者**时才需要契约；
 * `dev_snapshot`、`security_subjects`、`identity_rate_limits` 那类内部表
 * **不需要**，由 `pnpm check:data` 的「未登记清单」显式承认 ——
 * 那份清单是**还没还的账**，不是允许。
 */

import { commentStatusIds } from "@/lib/settings/comments";
import { ageRatingIds } from "@/lib/settings/content";
import type { AgeRating } from "@/lib/settings/content";

import type { CollectionDescriptor } from "./contract";

/* -------------------------------------------------------------------------- */
/* 文章                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **列表与详情是两个集合，不是一个集合加一个「要不要带正文」的开关。**

  改造前 `listPublishedArticles()` 返回的是 `ArticleWithCover = Article & { cover }`
  —— **整行**，正文也在里面。于是稿件列表页把每一篇文章的完整 Markdown 都查出来、
  交给渲染层、再丢掉。数据量小的时候看不出来，它是那种「某天列表页突然变慢」
  而没人会想到是这里的原因（那个函数现在已经删掉，首页与 sitemap 都走 `list`）。

  拆成两个契约之后，**「列表不带正文」是形状本身保证的** —— 不是靠谁记得
  少查一列。这与「对外形状显式列举」是同一条规矩用在了另一个维度上。
*/

/**
 * 适龄档位的对外取值。
 *
 * ⚠️ 与 `lib/settings/content.ts` 的 `ageRatingIds` 必须一致 —— 探针会拿两者对账。
 */
export const ARTICLE_AGE_RATINGS = [
  "all",
  "r13",
  "r13-guardian",
  "r16",
  "r18",
  "r18g",
] as const;

/**
 * 技术参与说明的对外取值。
 *
 * ⚠️ 与 `lib/settings/content.ts` 的 `mlDisclosureIds` 必须一致 —— 探针会拿两者对账。
 */
export const ARTICLE_ML_DISCLOSURES = [
  "original",
  "polish",
  "outline",
  "proofread",
  "rewrite",
  "assisted",
  "generated",
  "title",
  "image",
  "custom",
] as const;

/**
 * 自定义横幅的类型。
 *
 * ⚠️ 与 `lib/settings/content.ts` 的 `customBannerTypeIds` 必须一致 —— 探针会拿两者对账。
 */
export const ARTICLE_CUSTOM_BANNER_TYPES = [
  "info",
  "warning",
  "error",
  "success",
  "secondary",
] as const;

/*
  ⚠️ 上面三组字面量是**刻意在这里抄一遍**的，不是 import 进来的。

  契约文件要能被纯 Node 的脚本、CI 快照器、未来的插件 SDK 加载（见 `contract.ts`
  的文件头），所以它不能拖进 `lib/settings/content.ts` 那个模块 —— 那会让「契约」
  依赖「设置」的实现。

  漂移由探针拦：它拿这三组和那边运行时导出的 `ageRatingIds` / `mlDisclosureIds` /
  `customBannerTypeIds` 逐项对账。抄一遍 + 一条守卫，好过 import 进来把边界弄脏。
*/
export type ArticleAgeRating = (typeof ARTICLE_AGE_RATINGS)[number];
export type ArticleMlDisclosure = (typeof ARTICLE_ML_DISCLOSURES)[number];
export type ArticleCustomBanner = {
  type: (typeof ARTICLE_CUSTOM_BANNER_TYPES)[number];
  content: string;
};

/** 列表里的一篇文章。⚠️ **没有正文** —— 见上面那段。 */
/**
 * 文章可以采用的许可协议。
 *
 * ⚠️ 这一串与**两处**必须一字不差地相等：
 *
 *   `lib/license.ts` 的 `ARTICLE_LICENSE_VALUES`（界面用的名字与说明在那儿）
 *   数据库那个 `article_license` 枚举（见 `db/schema.ts`）
 *
 * 三处是**必然的重复** —— 契约这一层不许 import（见本文件头部那条「零依赖」），
 * 而枚举定义在 schema 里。所以有一条探针钉着它们相等（`scripts/probe-license.ts`）：
 * 漏改一处的表现是「库里存得进去、契约认不出」，而那不会报错。
 */
export type ArticleLicense =
  | "none"
  | "all-rights-reserved"
  | "cc-by"
  | "cc-by-sa"
  | "cc-by-nc"
  | "cc-by-nd"
  | "cc-by-nc-sa"
  | "cc-by-nc-nd"
  | "apache-2.0"
  | "public-domain";

export type ArticleSummaryContract = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  publishedAt: string | null;
  isPinned: boolean;
  /**
   * 封面。
   *
   * ⚠️ 两个「不是」：
   *
   *   1. **不是 `coverMediaId`**（那个外键）。外面要的是**画得出来的东西**，
   *      而「怎么从 id 拿到地址」这件事收在取数层。
   *   2. **不是 `mimeType`**。列表要判断的只有一件事 ——
   *      「这张封面是不是视频」（是就只读元数据、不缓冲整个文件）。
   *      把 `mimeType` 原样透出去，等于让每一个调用方各自写一遍
   *      `startsWith("video/")`，而那些写法迟早会有分歧。
   *
   * 📌 这一条是契约层的典型动作：**给判断，不给原料。**
   */
  cover: { url: string; isVideo: boolean } | null;
  /**
   * 最后改动时刻。
   *
   * ⚠️ 列表给它是为了 `sitemap.ts` 的 `lastModified` —— 用 `publishedAt` 会漏掉
   * 一次重要修改，而爬虫据此判断要不要重抓。与 `publishedAt` 一样是 ISO 字符串。
   */
  updatedAt: string;
};

export const ARTICLE_SUMMARY: CollectionDescriptor<ArticleSummaryContract> = {
  id: "articleSummary",
  version: 2,
  owner: "site",
  title: "文章（列表）",
  fields: {
    id: { kind: "string" },
    slug: { kind: "string", max: 200 },
    title: { kind: "string", max: 200 },
    excerpt: { kind: "string" },
    publishedAt: { kind: "timestamp" },
    isPinned: { kind: "boolean" },
    cover: { kind: "json" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  internal: [
    "status",
    "content",
    "coverMediaId",
    "pinLevel",
    "viewCount",
    "createdAt",
  ],
};

/**
 * 详情页的一篇文章。
 *
 * ── 为什么正文与那些「展示字段」都在这里 ────────────────────────────────
 * `viewCount` / `ageRating` / `expiresAt` / `watermark` / `license` /
 * `mlDisclosure` / `mlDisclosureCustom` / `customBanner` 都**渲染在公开详情页上**
 *（观看数、适龄提示、过期提示、水印、版权声明、共创说明、自定义横幅）。
 *
 * ⚠️ 它们一度被标成 `internal` —— 那是标错了，不是「对外承诺要扩大」。
 * 判断标准是「它会不会出现在对外消费者面前」，而它们会。
 */
export type ArticleContract = ArticleSummaryContract & {
  /** 正文原文。怎么读由 `contentFormat` 决定 —— 见那个字段上面的说明。 */
  content: string;
  requiresEntitlement: boolean;
  /**
   * 正文的存储表示。
   *
   * ⚠️ 这个字段的存在是因为 `content` **不再转成 Markdown 了**。
   *
   * 先前 `content` 一律被投影成 Markdown，理由是「消费方只知道文本」。那条理由
   * 在列表页、摘要、SEO 那几处成立，在**详情页不成立** —— 详情页要的是把那篇
   * 文章原样渲染出来，而投影是**有损的**：扩展节点（提示区、照片组、链接卡片、
   * 公式）在 Markdown 里没有对应语法，投影那一步就没了。
   *
   * 于是详情页拿到的是「一篇丢掉了所有富文本元素的 Markdown」，而渲染出来
   * 看不出少了什么 —— 它只是比作者写的更朴素。
   *
   * 现在 `content` 是**按存储格式的原文**，这个字段告诉消费方怎么读它：
   *
   *   "lexical"   交给 `components/site/content-body.tsx` 渲染
   *   "markdown"  交给 `components/markdown.tsx` 渲染
   *
   * 📌 判据就是这一条：**要原样呈现的地方给原文，要读字的地方给投影。**
   * 后者看 `plainText`，前者看这两个字段。
   */
  contentFormat: "markdown" | "lexical";

  /**
   * 正文的**纯文本**投影 —— 搜索索引、页面描述、分享标题用。
   *
   * ⚠️ 它与 `content` 是两件不同的事，不能互相替代。
   *
   * `content` 是**给渲染的**：它带着标记，而那些标记有结构含义。纯文本是**给读字
   * 的地方**的：搜索索引、页面描述、分享标题要的是那几个字本身，标记在那里不是结构
   * 而是噪音 —— 进索引会让「##」变成一个能搜的词，进描述会让搜索结果里显示一串星号。
   *
   * 📌 它是**契约层给出来的**，不是让每个消费方自己去剥标记。剥标记需要知道正文是
   * Markdown 还是 Lexical，而那是存储的细节 —— 消费方不该知道，也拿不到。这里正是
   * 「给判断，不给原料」那条：给一段已经是他要的那种文字。
   */
  plainText: string;
  /**
   * SEO 标题。留空时由「标题 + 站点名」拼出来。
   *
   * ⚠️ 它与 `title` 是两件事：`title` 是**站内**那一行大字，`seoTitle` 是**站外**
   * 那一行 —— 搜索结果与分享卡片读的是它。合成一个的代价是「列表里好看的名字」
   * 与「搜索结果里好看的名字」只能二选一。
   */
  seoTitle: string | null;
  /** SEO 描述。留空时依次退回摘要、正文首段。 */
  seoDescription: string | null;
  viewCount: number;
  ageRating: ArticleAgeRating;
  /** 有效期。⚠️ 只是一条提示，**不影响可见性**。 */
  expiresAt: string | null;
  watermark: boolean;
  /**
   * 这一篇采用的许可协议。`"none"` 表示正文底部不附声明。
   *
   * ⚠️ 它取代了版本 6 里那个 `showLicense: boolean` ——「附不附声明」与「附哪一份」
   * 是同一个问题的两面。原来那些为真的行在迁移里全部落到了 `cc-by-nc-sa`，
   * 因为那是当时唯一写得出来的那一份（渲染是写死的）。
   */
  license: ArticleLicense;
  mlDisclosure: ArticleMlDisclosure;
  /** `mlDisclosure` 选「自定义」时的那段话；其余档位为空串。 */
  mlDisclosureCustom: string;
  customBanner: ArticleCustomBanner | null;
  /**
   * 点赞数。
   *
   * ⚠️ 它**曾经是 `internal`**，而那是错的 —— 判断标准是「它会不会出现在对外消费者
   * 面前」，而它渲染在公开详情页上（页头那个二级导航栏）。这一点与 B 步那次扩契约
   * 是同一个判据：`viewCount` 与它同族，当时一起被标错了。
   */
  likeCount: number;
};

export const ARTICLE: CollectionDescriptor<ArticleContract> = {
  id: "article",
  /*
    version 3：加了 `plainText` —— 正文的纯文本投影，给搜索索引与页面描述用。

    此前那两处各自从正文里剥标记：一处压平空白、一处用正则剔掉井号星号。那能应付
    Markdown，但它是一份**基于字符的猜测** —— 分不清「正文里的一个井号」与「一个
    标题记号」，而 Lexical 的字号、提示区、剧透根本没有对应字符可剔。

    改成由取数层给一份**本来就是文字**的东西，消费方只负责压平与截断。为什么放在
    取数层：剥标记需要知道正文是 Markdown 还是 Lexical，而那是存储的细节，只有
    取数层同时知道表的形状与 `contentFormat`。
  */
  /*
    version 4：加 SEO 那一组（`seoTitle` / `seoDescription`）。
  */
  /*
    version 5：`content` 恢复成原文，另加 `contentFormat`。
    这是一次**破坏性**变更 —— 消费方拿到的不再是 Markdown。
  */
  /*
    version 6：加 `likeCount` —— 点赞实装之后，详情页的二级导航栏要显示它。

    那一列早就在表里（迁移 0014），此前一直标着 internal，理由写在那份清单里
    （「当前没有任何读写方」）。现在它有读写方了，于是它不再属于 internal，
    而是对外形状的一部分 —— 形状变了，版本号跟着走。
  */
  /*
    version 7：`showLicense` 换成 `license`（枚举）。

    这是一次**形状变更**，不只是加字段：原来那个布尔表达不了「用哪一份协议」，而
    渲染那边只能写死一份。原来的真值在迁移里落到 `cc-by-nc-sa`。
  */
  version: 8,
  owner: "site",
  title: "文章",
  fields: {
    ...ARTICLE_SUMMARY.fields,
    requiresEntitlement: { kind: "boolean" },
    content: { kind: "string" },
    contentFormat: { kind: "enum", values: ["markdown", "lexical"] as const },
    plainText: { kind: "string" },
    seoTitle: { kind: "string" },
    seoDescription: { kind: "string" },
    viewCount: { kind: "number" },
    likeCount: { kind: "number" },
    ageRating: { kind: "enum", values: ARTICLE_AGE_RATINGS },
    expiresAt: { kind: "timestamp" },
    watermark: { kind: "boolean" },
    license: {
      kind: "enum",
      values: [
        "none",
        "all-rights-reserved",
        "cc-by",
        "cc-by-sa",
        "cc-by-nc",
        "cc-by-nd",
        "cc-by-nc-sa",
        "cc-by-nc-nd",
        "apache-2.0",
        "public-domain",
      ] as const,
    },
    mlDisclosure: { kind: "enum", values: ARTICLE_ML_DISCLOSURES },
    mlDisclosureCustom: { kind: "string" },
    customBanner: { kind: "json" },
  },
  readable: "public",
  writable: "editor",
  /*
    ⚠️ 与列表的 `internal` **不是**同一份：列表不出去的 `viewCount`，详情是出去的
    （观看数就渲染在标题下面）。所以这里显式写，不再从 `ARTICLE_SUMMARY.internal`
    过滤 —— 那个写法正是「详情多暴露一个字段时，忘了把它从 internal 里摘掉」的来源。
  */
  internal: ["status", "coverMediaId", "pinLevel", "createdAt"],
};

/* -------------------------------------------------------------------------- */
/* 随笔                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 列表里的一篇随笔。
 *
 * ⚠️ **不带正文** —— 与文章列表同一个理由：列表画的是标题、元数据与时间。
 * （瞬息列表带正文，因为时间流渲染的就是正文本身。判据是**页面渲染了什么**，
 * 不是另一条线怎么写的。）
 */
export type EssaySummaryContract = {
  id: string;
  slug: string;
  title: string;
  /** 发布时刻。⚠️ ISO 字符串，不是 `Date` —— 见 `contract.ts` 的 `timestamp`。 */
  publishedAt: string | null;
  /**
   * 心情与天气。
   *
   * 自由文本，没有值域 —— 它们是写作时留下的语气标记，值域应当由当时的写法决定。
   * 两列在库里都可空，所以对外是 `string | null`。
   */
  mood: string | null;
  weather: string | null;
  /** 书签。列表上以绸带的形式标出「值得回头读的一篇」。 */
  bookmark: boolean;
  /**
   * 收件人与发件人。
   *
   * ⚠️ 它们是**作者自己写的自由文本**，与 `mood` / `weather` 同一性质 ——
   * 不是系统按某个人设填上去的。两者都可空；没填时前台**不渲染那一行**，
   * 而不是回退成一个默认的称谓（回退会把「我没写」变成「我写了这个」）。
   */
  recipient: string | null;
  sender: string | null;
  /**
   * 这一篇是不是私密。
   *
   * ⚠️ 对外只到这个程度：外面需要知道「它锁着」，用来画那个「已加密」标记。
   * **密码哈希不在对外形状里**（见 `internal`），「能不能读」由服务端判。
   */
  isPrivate: boolean;
  /**
   * 所属专题。
   *
   * ⚠️ 给的是**解析好的对象**，不是 `topicId` 那个外键 —— 与文章的 `cover` 同一个
   * 做法：外面要的是能直接画出来的东西，而「怎么从 id 拿到名字与地址」收在取数层。
   * 一篇随笔最多属于一个专题（多对一），没有专题时为 `null`。
   */
  topic: { id: string; name: string; slug: string } | null;
  /** 最后改动时刻。列表给它是为了 `sitemap.ts` 的 `lastModified`。 */
  updatedAt: string;
};

export const ESSAY_SUMMARY: CollectionDescriptor<EssaySummaryContract> = {
  id: "essaySummary",
  /*
    version 2：加了 recipient / sender / isPrivate 三个对外字段。
    对外形状变了，版本号跟着动（`check:data` 会拿冻结快照比对）。

    ⚠️ `privatePasswordHash` **不在这里** —— 它进了 `internal`，永远不出这一层。
  */
  version: 2,
  owner: "site",
  title: "随笔（列表）",
  fields: {
    id: { kind: "string" },
    slug: { kind: "string", max: 200 },
    title: { kind: "string", max: 200 },
    publishedAt: { kind: "timestamp" },
    mood: { kind: "string" },
    weather: { kind: "string" },
    bookmark: { kind: "boolean" },
    /* 与 `mood` / `weather` 一样不设 max：值域由作者当时的写法决定。 */
    recipient: { kind: "string" },
    sender: { kind: "string" },
    isPrivate: { kind: "boolean" },
    topic: { kind: "json" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  internal: [
    "status",
    "content",
    "topicId",
    "createdAt",
    "privatePasswordHash",
  ],
};

/**
 * 详情页的一篇随笔。
 *
 * 与列表的差别只有正文。随笔的元数据（心情、天气、书签、专题）在列表上已经全部
 * 呈现，所以这里是**加上** `content`，不是另立一套形状。
 */
export type EssayContract = EssaySummaryContract & {
  /** 正文原文。怎么读由 `contentFormat` 决定。 */
  content: string;
  /**
   * 正文的存储表示。
   *
   * ⚠️ 这个字段的存在是因为 `content` **不再转成 Markdown 了**。
   *
   * 先前 `content` 一律被投影成 Markdown，理由是「消费方只知道文本」。那条理由
   * 在列表页、摘要、SEO 那几处成立，在**详情页不成立** —— 详情页要的是把那篇
   * 文章原样渲染出来，而投影是**有损的**：扩展节点（提示区、照片组、链接卡片、
   * 公式）在 Markdown 里没有对应语法，投影那一步就没了。
   *
   * 于是详情页拿到的是「一篇丢掉了所有富文本元素的 Markdown」，而渲染出来
   * 看不出少了什么 —— 它只是比作者写的更朴素。
   *
   * 现在 `content` 是**按存储格式的原文**，这个字段告诉消费方怎么读它：
   *
   *   "lexical"   交给 `components/site/content-body.tsx` 渲染
   *   "markdown"  交给 `components/markdown.tsx` 渲染
   *
   * 📌 判据就是这一条：**要原样呈现的地方给原文，要读字的地方给投影。**
   * 后者看 `plainText`，前者看这两个字段。
   */
  contentFormat: "markdown" | "lexical";

  /**
   * 正文的**纯文本**投影 —— 搜索索引、页面描述、分享标题用。
   *
   * ⚠️ 它与 `content` 是两件不同的事，不能互相替代。
   *
   * `content` 是**给渲染的**：它带着标记，而那些标记有结构含义。纯文本是**给读字
   * 的地方**的：搜索索引、页面描述、分享标题要的是那几个字本身，标记在那里不是结构
   * 而是噪音 —— 进索引会让「##」变成一个能搜的词，进描述会让搜索结果里显示一串星号。
   *
   * 📌 它是**契约层给出来的**，不是让每个消费方自己去剥标记。剥标记需要知道正文是
   * Markdown 还是 Lexical，而那是存储的细节 —— 消费方不该知道，也拿不到。这里正是
   * 「给判断，不给原料」那条：给一段已经是他要的那种文字。
   */
  plainText: string;
  /** 摘要。留空时由正文首段现裁。 */
  excerpt: string | null;
  /**
   * SEO 标题。留空时由「标题 + 站点名」拼出来。
   *
   * ⚠️ 它与 `title` 是两件事：`title` 是**站内**那一行大字，`seoTitle` 是**站外**
   * 那一行 —— 搜索结果与分享卡片读的是它。合成一个的代价是「列表里好看的名字」
   * 与「搜索结果里好看的名字」只能二选一。
   */
  seoTitle: string | null;
  /** SEO 描述。留空时依次退回摘要、正文首段。 */
  seoDescription: string | null;
  /**
   * 点赞数。
   *
   * ⚠️ 随笔此前**一个计数列都没有**（文章与瞬息早就有），所以这一次是连列一起加的。
   * 加它的直接理由是清单里那条「点赞实装到文章、瞬息、随笔」。
   */
  likeCount: number;
  /**
   * 浏览量。
   *
   * 与文章的浏览量口径相同：计数发生在浏览器，同一访客短时间内重复访问不去重。
   * 只出现在详情契约里，列表不带。
   */
  viewCount: number;
};

export const ESSAY: CollectionDescriptor<EssayContract> = {
  id: "essay",
  /*
    version 3：跟着正文那一处走 —— 加了 `plainText`，理由写在 `ARTICLE` 那一处。
  */
  /*
    version 4：加摘要与 SEO 那一组（`excerpt` / `seoTitle` / `seoDescription`）。
  */
  /* version 5：同文章那一处 —— `content` 恢复成原文，另加 `contentFormat`。 */
  /* version 6：加 `likeCount`，理由同文章那一处；随笔这一列是这一次新加的。 */
  /* version 7：加 `viewCount`，理由与文章的浏览量一项相同。 */
  version: 7,
  owner: "site",
  title: "随笔",
  fields: {
    ...ESSAY_SUMMARY.fields,
    content: { kind: "string" },
    contentFormat: { kind: "enum", values: ["markdown", "lexical"] as const },
    plainText: { kind: "string" },
    excerpt: { kind: "string" },
    seoTitle: { kind: "string" },
    seoDescription: { kind: "string" },
    likeCount: { kind: "number" },
    viewCount: { kind: "number" },
  },
  readable: "public",
  writable: "editor",
  /*
    ⚠️ 与列表那份**不是**同一份：列表不出去的 `content`，详情是出去的。
    与文章那边同一个写法 —— 显式写，不从 `ESSAY_SUMMARY.internal` 过滤。
  */
  internal: ["status", "topicId", "createdAt", "privatePasswordHash"],
};

/**
 * 随笔的专题。
 *
 * 与 `categories` 是两个独立的集合，因为它们回答的不是同一个问题：文章的分类是
 * 一棵会长层级的目录，随笔的专题是一组平铺的集合。`essayTopics` 与 `essays` 也是
 * 分开登记的 —— 专题页按 `slug` 取一个专题，再按 `topicId` 取它下面的随笔。
 */
export type EssayTopicContract = {
  id: string;
  name: string;
  slug: string;
  /**
   * 一句话描述。
   *
   * ⚠️ 非空且在没有内容时是空串（表上那一列是 NOT NULL DEFAULT ''）——
   * 与 `introduce` 的「没有就是 null」不同，这个区别是有意的：见 `schema.ts` 里
   * `essay_topics.description` 那一段。
   */
  description: string;
  /** 详细介绍（Markdown）。没有时是 `null`，专题页据此决定要不要渲染那一段。 */
  introduce: string | null;
  /** 图标。形式不限：一个字符、一个图标名或一段图片地址。 */
  icon: string | null;
  updatedAt: string;
};

export const ESSAY_TOPIC: CollectionDescriptor<EssayTopicContract> = {
  id: "essayTopic",
  /*
    version 2：加了 description / introduce / icon 三个对外字段。
    专题此前只有名字与 slug，够它作为一个分类存在，不够它作为一页的门面 ——
    专题页要显示这三样。对外形状变了，所以版本号跟着动（check:data 强制）。
  */
  version: 2,
  owner: "site",
  title: "随笔专题",
  fields: {
    id: { kind: "string" },
    name: { kind: "string", max: 100 },
    slug: { kind: "string", max: 200 },
    description: { kind: "string", max: 200 },
    introduce: { kind: "string" },
    icon: { kind: "string" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  /** 排序由取数层负责，`sortOrder` 不对外 —— 外面拿到的是排好的顺序。 */
  internal: ["sortOrder", "createdAt"],
};

/* -------------------------------------------------------------------------- */
/* 瞬息                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **列表与详情是两个集合**，与文章那条同一个形状。

  ── 与文章**不一样**的一处：列表也带正文 ──────────────────────────────────
  文章列表只画标题、摘要与封面，所以 `ArticleSummaryContract` 刻意没有 `content`。
  瞬息没有标题 —— 时间流上的每一条卡片渲染的就是**正文本身**（见
  `components/site/moment-card.tsx` 的 `extractStandaloneUrls(moment.content)`）。
  按「公开页面真的渲染了它」这条判据，`content` 必须在列表契约里。

  ⚠️ 所以这里**没有**照抄文章那句「列表不带正文」。判据是页面渲染了什么，
  不是另一条线的形状。反过来也一样：不能因为文章列表不带正文，就把瞬息的正文
  从列表契约里拿掉 —— 那会让时间流整页空掉。

  ── 两个契约今天字段相同，为什么还是拆两个 ────────────────────────────────
  列表页与详情页渲染的是同一张卡片，字段自然一样。拆开不是为了今天有差别，
  而是与文章一致地把「列表路径」与「详情路径」分开登记 —— 将来列表若要减字段
  （长正文截断、卡片不放附件之外的东西），改一个不会波及另一个。硬合成一个
  才是问题：那意味着任何一侧的收窄都会同时改掉另一侧的对外承诺。

  ── 刻意**没有**放进契约的两样 ────────────────────────────────────────────
  卡片上还渲染了附件（`moment_media` 连接表 + `media` 行）与评论数。它们不是
  `moments` 的列，而是关系：
    · 附件 —— 按站主的决定**这一轮先不做**（见 `docs/data-contract.md` 的补记），
      取数留在服务层的 `withMomentRelations`；
    · 评论数 —— 它由评论的审核策略算出来（`services/comments.ts` 的
      `getCommentPolicy`），评论那条线还没迁（C 步的顺序是 comments → moments）。
  两者都随契约字段之外的那一层装配出去（`SiteMoment`），形状由 `moment-card.tsx`
  的入参定义。
*/

/** 列表里的一条瞬息。⚠️ **带正文** —— 时间流渲染的就是正文，见上面那段。 */
export type MomentSummaryContract = {
  id: string;
  /** 正文源码（Markdown）。列表与详情都渲染它。 */
  content: string;
  /** ⚠️ ISO 字符串，不是 `Date` —— 见 `contract.ts` 的 `timestamp`。 */
  publishedAt: string | null;
  /** 观看数。与文章一样渲染在卡片动作排上。 */
  viewCount: number;
  /** 点赞数。**当前只是一个展示位**（还没有 +1 的路径），但卡片上画着它。 */
  likeCount: number;
  /** 最后改动时刻。列表给它是为了 `sitemap.ts` 的 `lastModified`。 */
  updatedAt: string;
};

export const MOMENT_SUMMARY: CollectionDescriptor<MomentSummaryContract> = {
  id: "momentSummary",
  version: 1,
  owner: "site",
  title: "瞬息（列表）",
  fields: {
    id: { kind: "string" },
    content: { kind: "string" },
    publishedAt: { kind: "timestamp" },
    viewCount: { kind: "number" },
    likeCount: { kind: "number" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  /*
    ⚠️ `status`、`createdAt` 这类**不该给外面**的照旧留在 internal。
    `linkCard` 是已废弃、代码里没有任何读写的一列（schema 上有说明），也不出去。
    `internal` 是一份文档 + 守卫的判据，不是实现 —— 见 `contract.ts`。
  */
  internal: ["status", "createdAt", "linkCard"],
};

/**
 * 详情页的一条瞬息。
 *
 * 今天与 `MomentSummaryContract` 字段相同（两处渲染同一张卡片，见上面那段），
 * 但仍然显式写出来 —— 不从列表契约派生，免得将来列表收窄时把详情一起带走。
 */
export type MomentContract = {
  id: string;
  content: string;
  publishedAt: string | null;
  viewCount: number;
  likeCount: number;
  updatedAt: string;
};

export const MOMENT: CollectionDescriptor<MomentContract> = {
  id: "moment",
  version: 1,
  owner: "site",
  title: "瞬息",
  fields: {
    id: { kind: "string" },
    content: { kind: "string" },
        publishedAt: { kind: "timestamp" },
    viewCount: { kind: "number" },
    likeCount: { kind: "number" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  internal: ["status", "createdAt", "linkCard"],
};

/* -------------------------------------------------------------------------- */
/* 分类与标签                                                                  */
/* -------------------------------------------------------------------------- */

export type CategoryContract = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  /** 在分类树里的层级。⚠️ 由 `parentId` 那一列算出来，不是直接读列。 */
  depth: number;
};

export const CATEGORY: CollectionDescriptor<CategoryContract> = {
  id: "category",
  version: 1,
  owner: "site",
  title: "分类",
  fields: {
    id: { kind: "string" },
    name: { kind: "string", max: 100 },
    slug: { kind: "string", max: 200 },
    description: { kind: "string" },
    depth: { kind: "number" },
  },
  readable: "public",
  writable: "editor",
  internal: ["parentId", "sortOrder", "createdAt", "updatedAt"],
};

export type TagContract = {
  id: string;
  name: string;
  /** 有多少篇文章在用这个标签。⚠️ 表里那一列是计数缓存，不是实时算的。 */
  usageCount: number;
};

export const TAG: CollectionDescriptor<TagContract> = {
  id: "tag",
  version: 1,
  owner: "site",
  title: "标签",
  fields: {
    id: { kind: "string" },
    name: { kind: "string", max: 100 },
    usageCount: { kind: "number" },
  },
  readable: "public",
  writable: "editor",
  internal: ["createdAt"],
};

/* -------------------------------------------------------------------------- */
/* 评论                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 评论的审核状态。⚠️ 取值来自 `lib/settings/comments.ts` —— 那里是**唯一**的来源
 * （数据库的 pgEnum、Zod 校验、服务层判断、两套界面都由它派生）。
 * 抄一份到这里就会多出一个「后台能选、数据库拒收」的来源，所以这里只取值、不写字面量。
 */
export const COMMENT_STATUSES = commentStatusIds;

/** 一条评论配图。 */
export type CommentImageContract = {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
  alt: string | null;
  /**
   * 适龄档位。
   *
   * ⚠️ 复用 `ARTICLE_AGE_RATINGS`：适龄档位是**媒体**的属性，文章封面与评论配图
   * 共用同一套取值。将来若真分家，那时再各自开一份 —— 现在开两份只会立刻漂移。
   */
  ageRating: (typeof ARTICLE_AGE_RATINGS)[number];
};

/**
 * 一条评论。
 *
 * ── 这个形状是从 `lib/services/comments.ts` **搬过来**的 ────────────────
 * 与 `USER` 同一个做法：原先那份 `PublicComment` 直接写在服务层，现在形状归契约，
 * 服务层保留一个同名别名（`PublicComment = CommentContract`）给已有调用点用。
 * **形状只有一个来源**，别名不是第二个。
 *
 * ── ⚠️ 这个集合是 `redact` 的唯一用户，而它正是为此而存在的 ───────────────
 *
 * 规则：**评论一旦 `locked`，正文抹成空串、`hidden` 置真**。
 * 但**整行仍然返回** —— 前台要在它原来的位置留一个「此评论已隐藏」的占位。
 * 整行藏掉的话，它下面的回复会凭空挂在别人的回复上，读者看到的是对话结构错乱，
 * 而不是「这里少了一条」。
 *
 * `docs/data-contract.md` §9 记着这条规则**曾经没有家**：它落不进 `Visibility`
 * （锁定对**任何读者**都一样，不依赖「看的人是谁」）、落不进 `project()` 自身的逻辑
 * （那是无条件复制键）、也落不进 `fields` 的静态声明。所以契约多了一个位置
 * —— `CollectionDescriptor.redact`，由 `project()` 在唯一那一处执行。
 *
 * 📌 **它跑在投影之后**，所以这里能用 `status` 做判断（`status` 本来就对外）。
 * 📌 它**只覆盖** `content` 与 `hidden` 两个键，别的键照常从行里复制。
 */
export type CommentContract = {
  id: string;
  /**
   * 所在文章的 id。瞬息评论与随笔评论均为 null。
   *
   * 因此该字段不是「本条评论目标种类」的标记，只是文章列的原样带出。
   * momentId 与 essayId 刻意没有加进来，该决定是判断过的，不是遗漏：
   *
   *   1. 没有消费方。三条详情路径各自调用自己的取数函数
   *      （listArticleComments / listEssayComments / listMomentComments），
   *      调用方本来就知道自己在读哪一种；后台审核列表读的是 CommentTarget 判别联合；
   *      主页两块读的是拼好的 targetUrl 与 targetTitle。
   *      没有任何一处需要从一条评论身上反推目标种类。
   *   2. 加了会撒谎。一个只在一部分行上有值的字段，读起来像「若干条评论没有目标」，
   *      而真相是该目标种类不写在本列上。两种意思，同一个形状。
   *   3. 判据是有没有真实读取方，不是三列对称好看。见 countComments 一段的教训：
   *      一个只写不读的东西，迟早会骗过所有人。
   *
   * 将来真出现消费方（例如插件要按目标种类分流），正确的做法是给三种目标一起加，
   * 并把 articleId 改成一个真正的判别联合；只补一半会让第 2 条更严重。
   */
  articleId: string | null;
  parentId: string | null;
  rootId: string;
  depth: number;
  status: (typeof COMMENT_STATUSES)[number];
  userId: string | null;
  authorName: string;
  authorUrl: string | null;
  /**
   * 登录用户**当前**的头像地址；匿名评论或没有头像时为 `null`。
   *
   * ⚠️ 与 `authorName` 不同：署名是写入那一刻的**快照**（一条旧评论上署的名字是当时
   * 的事实），而头像是**现读的**（它纯粹是装饰，读者换了头像旧评论跟着换才符合直觉）。
   * 所以这一个来自 `LEFT JOIN users`，不是评论表上的一列。
   */
  authorAvatarUrl: string | null;
  /** 作者是不是站长。由 `users.role` 现读算出 —— 前台据此挂「Verified」徽标。 */
  authorIsModerator: boolean;
  /** 已锁定的评论这里是**空串**，并且 `hidden` 为 `true`。见上面 `redact` 那段。 */
  content: string;
  hidden: boolean;
  images: CommentImageContract[];
  /** ISO 8601 字符串。⚠️ 见 `contract.ts` 的 `FieldSpec`：不是 `Date`。 */
  createdAt: string;
};

export const COMMENT: CollectionDescriptor<CommentContract> = {
  id: "comment",
  version: 1,
  owner: "site",
  title: "评论",
  fields: {
    id: { kind: "string" },
    articleId: { kind: "string" },
    parentId: { kind: "string" },
    rootId: { kind: "string" },
    depth: { kind: "number" },
    status: { kind: "enum", values: COMMENT_STATUSES },
    userId: { kind: "string" },
    authorName: { kind: "string" },
    authorUrl: { kind: "string" },
    authorAvatarUrl: { kind: "string" },
    authorIsModerator: { kind: "boolean" },
    content: { kind: "string" },
    hidden: { kind: "boolean" },
    images: { kind: "json" },
    createdAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  /*
    ⚠️ 这四列是**故意不给外面的**，写出来是为了让 `check:data` 能查、
    以及让下一个人一眼看见（`PUBLIC_COMMENT_COLUMNS` 那份选列清单里也没有它们）。

    📌 `author_email` 尤其要紧：匿名评论的署名是别人自己填的，邮箱是**注册用户**的，
    两者在界面上挨着显示 —— 混出去就是在评论列表里泄漏注册邮箱。
  */
  internal: ["authorEmail", "moderatorNote", "moderatedAt", "moderatedBy"],
  /*
    ── 这一行就是整个 `redact` 机制存在的理由 ──────────────────────────────

    「锁定的评论，正文对**所有人**都是空的」—— 站长看到的也是一条空正文的占位。
    它不依赖读者是谁，所以它不是可见性那一档能表达的东西。
  */
  redact: (row) =>
    row.status === "locked" ? { content: "", hidden: true } : { hidden: false },
};

/* -------------------------------------------------------------------------- */
/* 相册                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 相册里的一张照片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这两个时间戳是**字符串**（ISO），不是 `Date`
 * ══════════════════════════════════════════════════════════════════════════
 * 契约的值要跨 RSC 边界，而 `Date` 在那边是**另一种类型**（服务端是对象、到了
 * 浏览器是……一个被序列化过的对象，而它看起来仍然像 `Date`）。
 * 用 ISO 字符串，两边看到的是同一种东西 —— 「同一个字段在两端是不同类型」这件事
 * 就不会被藏起来。
 *
 * 📌 所以值的形状（`Date` → ISO）由 **adapter** 负责：只有它知道那一行长什么样。
 * `project()` 只管裁键。
 *
 * ── ⚠️ GPS 不在这个契约里，而且**加不进来也漏不出去** ────────────────────
 * `gpsLatitude` / `gpsLongitude` 存在库里（站主说位置作预留），但它们在 `internal`
 * 里 —— 于是即使有人在 adapter 里**顺手把整行写进去**，`project()` 也会把它们裁掉。
 *
 * 这是契约那句话的具体样子：「不是靠每个 adapter 的作者自觉」。
 * 一张在家拍的照片会暴露住址，而「记得别带 GPS」不该是一个人的记忆力问题。
 */
export type GalleryPhotoContract = {
  id: string;
  title: string;
  description: string;
  tags: string[];
  /** 原图。「静默加载原图替换低清图」换的就是它。 */
  url: string;
  mediumUrl: string;
  thumbUrl: string;
  /**
   * 占位图的 ThumbHash，base64。**不是地址** —— 前端拿它解出一张极小的色块图。
   *
   * 老照片可能没有（这一列是在它们之后才加的），前台要能渲染那些。
   */
  thumbhash: string | null;
  width: number;
  height: number;
  mimeType: string;
  sizeBytes: number;
  /** 拍摄时间（ISO）。**常常是空的** —— 截图与导出的图没有 EXIF。 */
  takenAt: string | null;
  /**
   * 拍摄地点。空串表示未记录；有值时灯箱的拍摄信息里显示一行。
   *
   * 只给文字不给坐标：坐标在 `internal` 里（一张在家拍的照片会暴露住址），
   * 而展示只需要地点名。
   */
  locationName: string;
  cameraMake: string | null;
  cameraModel: string | null;
  lensModel: string | null;
  focalLengthMm: number | null;
  aperture: number | null;
  /** 快门速度的原文（`1/250`）。 */
  exposureTime: string | null;
  iso: number | null;
  /** 加进相册的时间（ISO）。 */
  createdAt: string;
  /**
   * 适龄档位。**照片的 `ageRating` 是从它底下那条媒体行来的**（见 adapter）——
   * 一张图在媒体库里标了 16+，收进相册之后那个标记跟着走。
   *
   * ⚠️ 它对外是**可读**的（不像 `gpsLatitude` 那样进 `internal`）：前台要靠它决定
   * 画不画那层遮罩，而那是个呈现决定，不是敏感数据 ——
   * 遮罩本身也不是访问控制（见 `components/media/age-mask.tsx` 的文件头）。
   */
  ageRating: AgeRating;
};

export const GALLERY_PHOTO: CollectionDescriptor<GalleryPhotoContract> = {
  id: "galleryPhoto",
  /*
    v2：多了 `ageRating` —— 前台那层遮罩要靠它。
    v3：`blurUrl` 换成 `thumbhash` —— 占位图从「一张 24px 的模糊 webp」改成
        「一段 ThumbHash」。前者是地址，后者是字符串，对外形状因此变了。
    v4：多了 `locationName` —— 拍摄地点的展示文字；坐标仍在 internal。
  */
  version: 4,
  owner: "site",
  title: "照片",
  fields: {
    id: { kind: "string" },
    title: { kind: "string", max: 200 },
    description: { kind: "string" },
    tags: { kind: "json" },
    url: { kind: "string" },
    mediumUrl: { kind: "string" },
    thumbUrl: { kind: "string" },
    thumbhash: { kind: "string" },
    width: { kind: "number" },
    height: { kind: "number" },
    mimeType: { kind: "string" },
    sizeBytes: { kind: "number" },
    takenAt: { kind: "timestamp" },
    locationName: { kind: "string", max: 160 },
    cameraMake: { kind: "string" },
    cameraModel: { kind: "string" },
    lensModel: { kind: "string" },
    focalLengthMm: { kind: "number" },
    aperture: { kind: "number" },
    exposureTime: { kind: "string" },
    iso: { kind: "number" },
    createdAt: { kind: "timestamp" },
    ageRating: { kind: "enum", values: ageRatingIds },
  },
  readable: "public",
  writable: "editor",
  /*
    ⚠️ `gpsLatitude` / `gpsLongitude` 在这里 —— 那是**有意的**，见上面那段。

    另外三个是内部的记账字段：底图是哪一条媒体（外部不必知道）、行什么时候改过。
  */
  internal: ["mediaId", "gpsLatitude", "gpsLongitude", "updatedAt"],
};

/* -------------------------------------------------------------------------- */
/* 统一身份中心（identity_*）                                                   */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **契约在这里，取数不在这里、也不在 `adapters.ts` 的 SQL 里。**

  `identity_*` 的表名只许出现在 `lib/identity/` 下（`pnpm check:identity` 强制）。
  所以这一域的集合形状有四件东西是分开的：

    · 契约（这个文件）          —— 纯数据，零表名
    · 取数（`adapters.ts`）      —— 只 `import` 身份域已有的读函数，**零 SQL**
    · 那些读函数（`lib/identity/`）—— 它们自己的表、自己的列，唯一知道表结构的一方

  形状与 `src/lib/services/key-rotation.ts` 一致：那个文件也是零 SQL，只把两个域
  各自的答案汇总起来。判据不变：`adapters.ts` 里出现的每一个表名，都必须是
  「没有专门归属」的表。

  ── 为什么契约写的是「汇总形状」而不是表整行 ──────────────────────────────
  身份中心对外的一个概念（一个产品、一个应用、一次授权）本来就带计算出来的字段：
  一个产品有几个应用、一次授权是哪个用户的哪段话。那些数字不是表里的列，
  而是关系与聚合。契约照旧只回答「外面看到什么」，「怎么算出来」收在身份域里。
*/

/** 产品的对外状态。⚠️ 与 `identityProductStatusEnum` 的取值必须一致（探针对账）。 */
export const IDENTITY_PRODUCT_STATUSES = ["active", "archived"] as const;

/**
 * 一个身份中心产品。
 *
 * `clientCount` 是**算出来的**（这一产品下有几个应用），不是表里的列 —— 与分类的
 * `depth` 同一条：外面要的是「这个产品下面挂了多少东西」，不是「怎么数的」。
 */
export type IdentityProductContract = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  status: (typeof IDENTITY_PRODUCT_STATUSES)[number];
  /** 本站自身那个产品（自动创建、不可删除）。 */
  isSystem: boolean;
  /** 挂在它下面的应用数。**算出来的**，见上面那段。 */
  clientCount: number;
  createdAt: string;
};

export const IDENTITY_PRODUCT: CollectionDescriptor<IdentityProductContract> = {
  id: "identityProduct",
  version: 1,
  owner: "identity",
  title: "身份中心 · 产品",
  fields: {
    id: { kind: "string" },
    slug: { kind: "string" },
    name: { kind: "string" },
    description: { kind: "string" },
    logoUrl: { kind: "string" },
    status: { kind: "enum", values: IDENTITY_PRODUCT_STATUSES },
    isSystem: { kind: "boolean" },
    clientCount: { kind: "number" },
    createdAt: { kind: "timestamp" },
  },
  readable: "editor",
  writable: "editor",
  internal: ["updatedAt"],
};

/** 应用的凭据类型。⚠️ 与 `identityClientTypeEnum` 一致（探针对账）。 */
export const IDENTITY_CLIENT_TYPES = ["confidential", "public"] as const;
/** 应用的对外状态。⚠️ 与 `identityClientStatusEnum` 一致（探针对账）。 */
export const IDENTITY_CLIENT_STATUSES = ["active", "disabled"] as const;

/**
 * 一个身份中心应用（OAuth 客户端）。
 *
 * ⚠️ **没有 secret。** `clientSecretHash` 是只比不读的摘要，明文只在创建那一刻返回
 * 一次、之后谁也读不回来 —— 它是 `internal` 里最要紧的一条。外面能拿到的是
 * `hasSecret` 这个**判断**（「这个应用有没有凭据」），照 `cover.isVideo` 那条：
 * **给判断，不给原料。**
 */
export type IdentityClientContract = {
  id: string;
  /** 对外的 App ID。 */
  clientId: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  productId: string;
  /** 所属产品的名字。**join 出来的**。 */
  productName: string;
  allowedOrigins: string[];
  redirectUris: string[];
  allowedScopes: string[];
  clientType: (typeof IDENTITY_CLIENT_TYPES)[number];
  status: (typeof IDENTITY_CLIENT_STATUSES)[number];
  isSystem: boolean;
  /** 有没有凭据。见上面那段：给判断，不给摘要。 */
  hasSecret: boolean;
  /** 当前有效授权数。**算出来的**。 */
  activeConsentCount: number;
  lastUsedAt: string | null;
  createdAt: string;
};

export const IDENTITY_CLIENT: CollectionDescriptor<IdentityClientContract> = {
  id: "identityClient",
  version: 1,
  owner: "identity",
  title: "身份中心 · 应用",
  fields: {
    id: { kind: "string" },
    clientId: { kind: "string" },
    name: { kind: "string" },
    description: { kind: "string" },
    logoUrl: { kind: "string" },
    productId: { kind: "string" },
    productName: { kind: "string" },
    allowedOrigins: { kind: "json" },
    redirectUris: { kind: "json" },
    allowedScopes: { kind: "json" },
    clientType: { kind: "enum", values: IDENTITY_CLIENT_TYPES },
    status: { kind: "enum", values: IDENTITY_CLIENT_STATUSES },
    isSystem: { kind: "boolean" },
    hasSecret: { kind: "boolean" },
    activeConsentCount: { kind: "number" },
    lastUsedAt: { kind: "timestamp" },
    createdAt: { kind: "timestamp" },
  },
  readable: "editor",
  writable: "editor",
  internal: [
    "clientSecretHash",
    "createdBy",
    "updatedAt",
    "webhookUrl",
    "webhookOnline",
    "webhookLastSyncedAt",
    "webhookLastError",
    "authorizationSecurityMode",
  ],
};

/**
 * 一次授权（某个用户允许某个应用拿哪些 scope）。
 *
 * `userLabel` / `clientName` / `productName` 都是**读的时候拼出来的**：审核的人
 * 需要知道「谁、给谁授了什么」，而裸的 uuid 读不懂。
 */
export type IdentityConsentContract = {
  id: string;
  userId: string;
  /** 用户的昵称（没有则用户名，再没有则 uuid）。**拼出来的**。 */
  userLabel: string;
  clientId: string;
  clientName: string | null;
  productName: string | null;
  scopes: string[];
  grantedAt: string;
  revokedAt: string | null;
};

export const IDENTITY_CONSENT: CollectionDescriptor<IdentityConsentContract> = {
  id: "identityConsent",
  version: 1,
  owner: "identity",
  title: "身份中心 · 授权",
  fields: {
    id: { kind: "string" },
    userId: { kind: "string" },
    userLabel: { kind: "string" },
    clientId: { kind: "string" },
    clientName: { kind: "string" },
    productName: { kind: "string" },
    scopes: { kind: "json" },
    grantedAt: { kind: "timestamp" },
    revokedAt: { kind: "timestamp" },
  },
  readable: "editor",
  writable: "editor",
  internal: ["updatedAt"],
};

/**
 * 本站与远端身份中心之间的一条互联配置（`identity_interkeys`）。
 *
 * ⚠️ **没有 `clientSecret`。** `getFederation()` 返回值里那一项是明文密钥，而它是
 * `internal` 里最要紧的一条 —— 契约只给 `clientId`（对端认得的那一半）。
 * 解密后的明文出了 `adapters.ts` 就被 `project()` 削掉。
 */
export type IdentityFederationContract = {
  id: string;
  label: string;
  /** 远端 issuer，形如 `https://id.example.com`（无末尾斜杠）。 */
  issuer: string;
  clientId: string;
};

export const IDENTITY_FEDERATION: CollectionDescriptor<IdentityFederationContract> =
  {
    id: "identityFederation",
    version: 1,
    owner: "identity",
    title: "身份中心 · 站点互联",
    fields: {
      id: { kind: "string" },
      label: { kind: "string" },
      issuer: { kind: "string" },
      clientId: { kind: "string" },
    },
    readable: "editor",
    writable: "editor",
    internal: [
      "clientSecret",
      "secretEncrypted",
      "remoteIssuer",
      "keyId",
      "direction",
      "status",
      "expiresAt",
      "isSelf",
    ],
  };

/* -------------------------------------------------------------------------- */
/* 用户                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一个用户**对外**的形状。
 *
 * ⚠️ 这一条是**搬过来的**，不是新写的：它一直叫 `PublicUser`，定义在
 * `lib/db/schema.ts` 里。搬到这里是因为它的判据与这个文件完全一样 ——
 * 「显式列举，不用 `Omit`，让新增敏感列时必须有人手动把它加进来」。
 * 判据写在 `contract.ts` 与 `toPublicUser()` 上，只是类型放错了地方。
 *
 * **`passwordHash` 不在、也永远不该在。** 邮箱与状态也不在：前台不需要它们
 * （后台另有一个 `AdminUserRow`，那个形状只出现在 `/dashboard/users/**`）。
 */
export type UserContract = {
  id: string;
  /** 对外那个自增编号 —— 给人读的，可以口头传达。 */
  uid: number;
  username: string;
  nickname: string;
  avatarUrl: string | null;
  role: "user" | "editor" | "admin";
};

export const USER: CollectionDescriptor<UserContract> = {
  id: "user",
  version: 1,
  owner: "site",
  title: "用户",
  fields: {
    id: { kind: "string" },
    uid: { kind: "number" },
    username: { kind: "string" },
    nickname: { kind: "string" },
    avatarUrl: { kind: "string" },
    role: { kind: "enum", values: ["user", "editor", "admin"] },
  },
  /*
    ⚠️ **`editor`，不是 `public`。**

    形状（`UserContract`）是公开的 —— 评论头像、OOBE 管理员卡片用的就是它。
    但**「列出全部用户」这件事只有后台能做**：一个公开的用户目录等于一个
    `username` / `uid` 的枚举接口。所以这一条集合的可读档位是后台档，
    而前台那几处走的是 `toPublicUser()` 对**已知的一条**用户行做投影，
    不经过这里。
  */
  readable: "editor",
  writable: "editor",
  internal: [
    "email",
    "passwordHash",
    "status",
    "ssoId",
    "bindingDeadline",
    "createdAt",
    "updatedAt",
    "lastLoginAt",
  ],
};

/* -------------------------------------------------------------------------- */
/* 全部登记                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * ⚠️ **这里有一批故意不登记的东西。**
 *
 * 它们不是「漏了」，是**还没做**，而 `pnpm check:data` 每次运行都会把这份清单
 * 打出来（照 `check-identity-boundary.ts` 的 `LEGACY_EXEMPTIONS` 那条规矩：
 * 「一份看不见的豁免清单，与『边界是干净的』在输出上一模一样」）。
 *
 * | 还没做的 | 为什么现在不做 |
 * |---|---|
 * | `moment_media` | 连接表，没有独立对外身份（`check-data.ts` 的 `JOIN_TABLES` 承认它跟着两侧走）；附件字段怎么表达见 `MOMENT` 上面那段与 `docs/data-contract.md` 的补记 |
 * | `media` / `media_collections` | 字段多、且与上传策略耦合，单独排一轮 |
 * | `gallery_photos` | ✅ 已接（`GALLERY_PHOTO`）—— GPS 两列进 `internal`，前台瀑布流读不到坐标 |
 * | `user` | ✅ 已接（`USER`）—— `PublicUser` 从 `schema.ts` **搬进**了契约，`toPublicUser()` 改走 `project(USER, …)` |
 * | `session` | `lib/auth/` 的会话表，查询只许在那一边；是否要对外形状另议 |
 * | `identity_*`（12 张） | ⚠️ 它们的 SQL 归属于 `lib/identity/`（`check:identity` 强制），契约要写在这一份里、取数留在那边 —— 见 `adapters.ts` 的文件头 |
 * | `keyring_entries` | 同上，归属 `lib/keyring/` |
 * | `site_settings` / `dev_snapshot` / `app_meta` / `security_*` | 内部表，**不打算有对外契约**（这一条写在这里，免得下一个人以为忘做了） |
 */
/* -------------------------------------------------------------------------- */
/* Linker —— 友情链接                                                           */
/* -------------------------------------------------------------------------- */

/**
 * 一条对外的友情链接。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这个形状里**没有**审核状态、可见性、以及探测的内部计数
 * ══════════════════════════════════════════════════════════════════════════
 * 原因有两层，第二层才是要紧的那层：
 *
 *   1. **外面不需要它们。** 拿到这个集合的人要画的是友链卡片。
 *   2. **它们不该出去。** 「这条还没审」「这条被站主隐藏了」是**后台的判断**；
 *      把它们放进对外形状，等于对外承诺「未过审的链接也有一个可读的形状」——
 *      而下面那条可见性规矩正是靠「那些行根本不进结果」来保证的。
 *
 * 📌 **过滤在取数层就做掉了**：这个集合永远只返回「已通过 + 前台可见」的。
 * 外面拿到的一定是可以公开的那些，**调用方没有「忘了过滤」这个选项** ——
 * 与 `ESSAY` 那条「受保护的正文不进索引」是同一条判据的另一种应用。
 */
export type LinkerLinkContract = {
  id: string;
  /** 站点名称。 */
  name: string;
  /** 归一化之后的站点根地址（不含尾斜杠）。 */
  url: string;
  description: string;
  /** 图标地址。没有时是 `null`。 */
  iconUrl: string | null;
  /**
   * 卡片色。**原样存、原样给** —— 一个文本字段，格式由站主自己定。
   * ⚠️ 前台用它之前要给一个兜底色：它可能没有，也可能是一个不认识的写法。
   */
  accentColor: string | null;
  /** 所属分类。`null` 表示未分类（分类被删掉之后链接会落到这里）。 */
  categoryId: string | null;
  /** 链出去那个站通不通。三档，见 `lib/linker/model.ts`。 */
  reachability: string;
  /** 最近一次探测的往返毫秒。没测到时是 `null`。 */
  latencyMs: number | null;
  updatedAt: string;
};

export const LINKER_LINK: CollectionDescriptor<LinkerLinkContract> = {
  id: "linkerLink",
  version: 1,
  owner: "site",
  title: "友情链接",
  fields: {
    id: { kind: "string" },
    name: { kind: "string", max: 50 },
    url: { kind: "string" },
    description: { kind: "string", max: 170 },
    iconUrl: { kind: "string" },
    accentColor: { kind: "string" },
    categoryId: { kind: "string" },
    /*
      ⚠️ 取值来自 `lib/linker/model.ts` 的 `LINKER_REACHABILITY`。
      写在这里而不是 import 那个常量，是因为 `fields` 的 `values` 是**声明**：
      它是给读者看「这个字段可能取什么」的，而探针会拿它与 model 对账。
      📌 直接 import 会让契约多一个依赖 —— 它要能被复制出去单独用。
    */
    reachability: { kind: "enum", values: ["unknown", "online", "offline"] },
    latencyMs: { kind: "number" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  /**
   * ⚠️ 这几列**刻意不对外**。
   *
   * `reviewStatus` 与 `isVisible` 是后台的判断，而且它们已经**体现在结果里**了
   * （不在结果里的就是不该看到的）—— 对外再说一遍等于给出一个可以推理的出口。
   * 排序由取数层负责，`sortOrder` 不对外；`checkedAt` 与 `consecutiveFailures`
   * 是探测的内部计数，外面只需要最终的 `reachability`。
   */
  internal: [
    "reviewStatus",
    "isVisible",
    "sortOrder",
    "checkedAt",
    "consecutiveFailures",
    "createdAt",
  ],
};

/**
 * 一个对外的友链分类。
 *
 * ⚠️ **它是一张真表的投影**，不是三个写死的枚举 —— 参考实现把分类存成整数
 * （`0=本星域` / `1=联通百界` / `3=泛星域`），照搬会直接违反「分类名可自定义」。
 * 所以外面拿到的是**一串可以变长的条目**，而不是一个固定的取值集合。
 */
export type LinkerCategoryContract = {
  id: string;
  name: string;
  slug: string;
  description: string;
  updatedAt: string;
};

export const LINKER_CATEGORY: CollectionDescriptor<LinkerCategoryContract> = {
  id: "linkerCategory",
  version: 1,
  owner: "site",
  title: "友链分类",
  fields: {
    id: { kind: "string" },
    name: { kind: "string", max: 100 },
    slug: { kind: "string", max: 200 },
    description: { kind: "string" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  /** 排序由取数层负责，外面拿到的是排好的顺序。 */
  internal: ["sortOrder", "createdAt"],
};

/* -------------------------------------------------------------------------- */
/* Live Text —— 一言                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 一条对外的之一言 —— **卡片那一份**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这个形状里**没有**发布状态、排序、以及默认头像
 * ══════════════════════════════════════════════════════════════════════════
 * 两层理由，第二层才是要紧的那层：
 *
 *   1. **外面不需要它们。** 拿到这个集合的人要画的是那张卡片。
 *   2. **它们不该出去。** 「这条还是草稿」是**后台的状态**；把它放进对外形状，
 *      等于对外承诺「未发布的之一言也有一个可读的形状」—— 而下面那条规矩正是靠
 *      「那些行根本不进结果」来保证的。
 *
 * 📌 **过滤在取数层就做掉了**：这个集合永远只返回已发布、且有发布时间的那些。
 * 外面拿到的一定是可以公开的，**调用方没有「忘了过滤」这个选项** —— 与 `LINKER_LINK`
 * 那条同一条判据。
 */
export type LiveTextContract = {
  id: string;
  content: string;
  /** 发布时间。⚠️ 未发布的根本不进结果，所以这里不会是「草稿的日期」。 */
  publishedAt: string | null;
  /** 出处，如书名或作品名。没有时是 `null`。 */
  source: string | null;
  /** 作者。没有时是 `null`。 */
  author: string | null;
  authorAvatarUrl: string | null;
};

export const LIVE_TEXT: CollectionDescriptor<LiveTextContract> = {
  id: "liveText",
  version: 1,
  owner: "site",
  title: "一言",
  fields: {
    id: { kind: "string" },
    // 上限与 `lib/live-text/model.ts` 的 `LIVE_TEXT_CONTENT_MAX_BYTES` 同一个数（字节）。
    content: { kind: "string", max: 400 },
    publishedAt: { kind: "timestamp" },
    // 与 `LIVE_TEXT_LABEL_MAX_BYTES` 同一个数。
    source: { kind: "string", max: 60 },
    author: { kind: "string", max: 60 },
    authorAvatarUrl: { kind: "string" },
  },
  readable: "public",
  writable: "editor",
  /**
   * ⚠️ 这几列**刻意不对外**。`status` 与 `publishedAt` 已经**体现在结果里**了
   * （不在结果里的就是不该看到的）；排序由取数层负责；默认头像与尾部图片是这一条
   * 详情自己的兜底与装饰，属于下面那个集合。
   */
  internal: [
    "status",
    "sortOrder",
    "defaultAvatarUrl",
    "tailImageUrl",
    "createdAt",
    "updatedAt",
  ],
};

/** 对话里的一条消息。 */
export type LiveTextMessageContract = {
  id: string;
  /** 说话人的名字。没填时是「？？？」—— 见服务层里那个兜底。 */
  speaker: string;
  /** 头像。**已经是可用值**：说话人没填时回退到这一条之一言的默认头像。 */
  avatarUrl: string | null;
  /** 气泡在左还是在右。**由说话人推出**，不是每条消息自己选的。 */
  align: "left" | "right";
  kind: "text" | "img";
  content: string;
};

/** 详情里的一段。**只有两种** —— 见 `lib/live-text/model.ts` 里为什么。 */
export type LiveTextPartContract =
  | { kind: "markdown"; content: string }
  | { kind: "chat"; messages: LiveTextMessageContract[] };

/**
 * 一条对外的之一言 —— **详情那一份**。
 *
 * ⚠️ **它与 `LIVE_TEXT` 是两个集合，不是一个集合加开关**，与文章那对
 * （`ARTICLE` / `ARTICLE_SUMMARY`）同一个判断：卡片那条只读一张表，这一条要带上
 * 三张子表。合成一个的话，列表页每取一页就要把每一条的详情一起捞出来再丢掉。
 */
export type LiveTextDetailContract = LiveTextContract & {
  parts: LiveTextPartContract[];
  /** 详情末尾那张图。没有时是 `null`。 */
  tailImageUrl: string | null;
};

export const LIVE_TEXT_DETAIL: CollectionDescriptor<LiveTextDetailContract> = {
  id: "liveTextDetail",
  version: 1,
  owner: "site",
  title: "一言详情",
  fields: {
    id: { kind: "string" },
    content: { kind: "string", max: 400 },
    publishedAt: { kind: "timestamp" },
    source: { kind: "string", max: 60 },
    author: { kind: "string", max: 60 },
    authorAvatarUrl: { kind: "string" },
    /*
      ⚠️ **`json` 是这一处的退路，不是随手用的。**

      `parts` 是一个**判别联合**（`markdown` 段或 `chat` 段，后者还带一层消息），
      而 `FieldSpec` 只有标量种类 —— 没有一种写法能把嵌套结构声明出来。所以这里
      声明成 `json`：形状由上面那两个 `type` 给出，而不是由 `fields` 给出。

      📌 用它之前先问那句话：**这里面会不会带上不该出去的东西？**
      答案是「不会，且这一点由取数层保证」—— `parts` 里的每一个字都是站主自己写来
      给访客看的，而**未发布的那些根本不进结果**（读路径的 where 里钉着状态）。
      ⚠️ 将来若往段落里加「仅自己可见」这类东西，这一条要重新审 —— 那时它就不再
      成立了。
    */
    parts: { kind: "json" },
    tailImageUrl: { kind: "string" },
  },
  readable: "public",
  writable: "editor",
  internal: [
    "status",
    "sortOrder",
    "defaultAvatarUrl",
    "createdAt",
    "updatedAt",
  ],
};

/* 页面（0.40）                                                                */

/**
 * 页面索引项。
 *
 * 摘要「不含正文」：列表只要标题、地址与元信息。草稿与状态不出该层
 * （公开集合只取已发布），`status` 进 `internal`。
 *
 * `template` 是页面模板 id（`system.default`、`linker.apply` 一类）。取值不再
 * 收窄成枚举：模板清单来自注册表，随 App 启用状态变化，契约只承诺「一个标识」。
 * 模板不可用时前台显示「该功能已关闭」提示页，读取侧仍返回该 id。
 */
export type PageSummaryContract = {
  id: string;
  slug: string;
  title: string;
  /** 页头副标题，留空表示不显示。 */
  subtitle: string | null;
  /** 前台是否显示页面标题。 */
  showTitle: boolean;
  /** 前台是否显示页面副标题。 */
  showSubtitle: boolean;
  excerpt: string | null;
  /** 页面模板 id；迁移前的三档模板分别对应 `system.default` 等标识。 */
  template: string;
  sortOrder: number;
  publishedAt: string | null;
  updatedAt: string;
};

export const PAGE_SUMMARY: CollectionDescriptor<PageSummaryContract> = {
  id: "pageSummary",
  version: 4,
  owner: "site",
  title: "页面（列表）",
  fields: {
    id: { kind: "string" },
    slug: { kind: "string", max: 120 },
    title: { kind: "string", max: 200 },
    subtitle: { kind: "string", max: 300 },
    showTitle: { kind: "boolean" },
    showSubtitle: { kind: "boolean" },
    excerpt: { kind: "string", max: 500 },
    template: { kind: "string", max: 100 },
    sortOrder: { kind: "number" },
    publishedAt: { kind: "timestamp" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  internal: ["status", "content", "contentFormat", "formData", "createdAt"],
};

/**
 * 页面详情。
 *
 * 与索引的差别是正文、正文格式、表单值与 SEO 信息。前台按 slug 直接访问，无内容流。
 */
export type PageContract = PageSummaryContract & {
  content: string;
  contentFormat: "markdown" | "lexical";
  /** 模板声明的表单值，键为模板 YAML `forms` 的 `route`。 */
  formData: Record<string, unknown>;
  seoTitle: string | null;
  seoDescription: string | null;
  createdAt: string;
};

export const PAGE: CollectionDescriptor<PageContract> = {
  id: "page",
  version: 4,
  owner: "site",
  title: "页面",
  fields: {
    id: { kind: "string" },
    slug: { kind: "string", max: 120 },
    title: { kind: "string", max: 200 },
    subtitle: { kind: "string", max: 300 },
    showTitle: { kind: "boolean" },
    showSubtitle: { kind: "boolean" },
    excerpt: { kind: "string", max: 500 },
    template: { kind: "string", max: 100 },
    sortOrder: { kind: "number" },
    publishedAt: { kind: "timestamp" },
    updatedAt: { kind: "timestamp" },
    content: { kind: "string", max: 2_000_000 },
    contentFormat: { kind: "enum", values: ["markdown", "lexical"] },
    formData: { kind: "json" },
    seoTitle: { kind: "string", max: 200 },
    seoDescription: { kind: "string", max: 500 },
    createdAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  internal: ["status"],
};

/* 旅闻纪行（0.40）                                                             */

/**
 * 见证关联到的内容（显式关联与自动匹配共用同一个形状）。
 *
 * `href` 由服务层拼好，前台直接使用；`cover` 与 `publishedAt` 可空。
 */
export type TravelWitnessTargetContract = {
  kind: "article" | "moment" | "essay";
  id: string;
  title: string;
  href: string;
  cover: string | null;
  publishedAt: string | null;
};

/**
 * 一次旅迹下的见证。
 *
 * `mediaUrl` 是已解析的公开地址（不是媒体 id）；`trackId` 为 `null` 表示见证先存在、
 * 还没绑定到某次旅迹上。
 *
 * 关联模型（v2）：
 * - `targetKind` / `targetId` 是显式关联，必须成对；都为空表示无显式关联。
 * - `matchTags` 是逗号分隔的自动匹配关键词，仅在 `targetId` 为空时生效。
 * - `related` 是显式关联解析出的目标；目标已被删除时为 `null`（见证保留）。
 * - `matches` 是关键词自动匹配到的文章与随笔，按发布时间倒序、最多 10 条；
 *   显式关联存在时为空数组。
 */
export type TravelWitnessContract = {
  id: string;
  trackId: string | null;
  targetKind: "article" | "moment" | "essay" | null;
  targetId: string | null;
  matchTags: string | null;
  related: TravelWitnessTargetContract | null;
  matches: TravelWitnessTargetContract[];
  /*
    票券（v3）。整组可空：任一字段都不填表示该见证不含票券。写入时若出现任一
    票券字段，transportKind 或 code 至少要有一项，否则保存被拒。
  */
  transportKind: "train" | "flight" | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  /** ISO 字符串。 */
  departAt: string | null;
  /** ISO 字符串。 */
  arriveAt: string | null;
  seat: string | null;
  gateway: string | null;
  /** 已解析的图片地址。 */
  logo: string | null;
  /** 已解析的图片地址（票券底图）。 */
  ticketBackground: string | null;
  title: string;
  content: string | null;
  mediaUrl: string | null;
  /** `YYYY-MM-DD`。 */
  occurredOn: string | null;
  sortOrder: number;
  updatedAt: string;
};

/** 旅迹索引项（列表与 sitemap 用）：票务摘要，不含正文与绑定内容。 */
export type TravelRecordSummaryContract = {
  id: string;
  title: string;
  region: string | null;
  country: string | null;
  cover: string | null;
  tag: string | null;
  /** 票券交通类型；null 表示未标注（旧数据）。 */
  transportKind: "train" | "flight" | "ship" | "driving" | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  /** UTC ISO 字符串。 */
  departAt: string | null;
  /** UTC ISO 字符串。 */
  arriveAt: string | null;
  gateway: string | null;
  /** 已解析的图片地址。 */
  logo: string | null;
  /** 已解析的图片地址（票面底图）。 */
  ticketBackground: string | null;
  /** 出发机场三字码（航班用）。 */
  departureCode: string | null;
  /** 到达机场三字码（航班用）。 */
  arrivalCode: string | null;
  startedOn: string | null;
  endedOn: string | null;
  summary: string | null;
  sortOrder: number;
  updatedAt: string;
};

export const TRAVEL_RECORD_SUMMARY: CollectionDescriptor<TravelRecordSummaryContract> =
  {
    id: "travelRecordSummary",
    /* v2：票务字段上提到旅迹（见证不再承载票务）；v3：加机场三字码。 */
    version: 3,
    owner: "site",
    title: "旅闻纪行（列表）",
    fields: {
      id: { kind: "string" },
      title: { kind: "string", max: 200 },
      region: { kind: "string", max: 200 },
      country: { kind: "string", max: 200 },
      cover: { kind: "string", max: 1000 },
      tag: { kind: "string", max: 100 },
      transportKind: {
        kind: "enum",
        values: ["train", "flight", "ship", "driving"],
      },
      carrier: { kind: "string", max: 120 },
      code: { kind: "string", max: 60 },
      departure: { kind: "string", max: 120 },
      arrival: { kind: "string", max: 120 },
      departAt: { kind: "timestamp" },
      arriveAt: { kind: "timestamp" },
      gateway: { kind: "string", max: 120 },
      logo: { kind: "string", max: 1000 },
      ticketBackground: { kind: "string", max: 1000 },
      departureCode: { kind: "string", max: 8 },
      arrivalCode: { kind: "string", max: 8 },
      startedOn: { kind: "string", max: 10 },
      endedOn: { kind: "string", max: 10 },
      summary: { kind: "string" },
      sortOrder: { kind: "number" },
      updatedAt: { kind: "timestamp" },
    },
    readable: "public",
    writable: "editor",
    internal: ["published", "content"],
  };

/** 绑定到旅迹详情的文章摘要（只含已发布，`href` 由服务层拼好）。 */
export type TravelBoundArticleContract = {
  id: string;
  title: string;
  slug: string;
  href: string;
  summary: string | null;
  cover: string | null;
  publishedAt: string | null;
};

/** 绑定到旅迹详情的随笔摘要（只含已发布，`href` 由服务层拼好）。 */
export type TravelBoundEssayContract = {
  id: string;
  title: string;
  slug: string;
  href: string;
  summary: string | null;
  publishedAt: string | null;
};

/**
 * 旅迹详情：正文与绑定内容。
 *
 * 与列表拆成两个集合的理由同文章该对 —— 「列表不带正文」由形状保证，而不是靠
 * 调用方记得少取几列。见证不再进入公开契约（表保留用于数据兼容，前台不再展示）。
 */
export type TravelRecordContract = TravelRecordSummaryContract & {
  content: string | null;
  /** 本票绑定的文章分类 id；空数组表示不按分类绑定。 */
  boundArticleCategoryIds: string[];
  /** 本票绑定的随笔专辑 id；空数组表示不按专辑绑定。 */
  boundEssayTopicIds: string[];
  /** 本票按标签绑定的文章关键词；null 表示未设置。 */
  boundTags: string[] | null;
  /** 按本票绑定字段过滤后的已发布文章摘要。 */
  articles: TravelBoundArticleContract[];
  /** 按本票绑定字段过滤后的已发布随笔摘要。 */
  essays: TravelBoundEssayContract[];
};

export const TRAVEL_RECORD: CollectionDescriptor<TravelRecordContract> = {
  id: "travelRecord",
  /*
    v2/v3 的见证形状变化已撤销：v4 起旅迹即票券，见证不再进入公开契约。
    v5：详情加机场三字码与每票绑定字段（boundArticleCategoryIds /
    boundEssayTopicIds / boundTags），绑定内容按本票字段过滤；全局绑定设置移除。
  */
  version: 5,
  owner: "site",
  title: "旅闻纪行",
  fields: {
    id: { kind: "string" },
    title: { kind: "string", max: 200 },
    region: { kind: "string", max: 200 },
    country: { kind: "string", max: 200 },
    cover: { kind: "string", max: 1000 },
    tag: { kind: "string", max: 100 },
    transportKind: {
      kind: "enum",
      values: ["train", "flight", "ship", "driving"],
    },
    carrier: { kind: "string", max: 120 },
    code: { kind: "string", max: 60 },
    departure: { kind: "string", max: 120 },
    arrival: { kind: "string", max: 120 },
    departAt: { kind: "timestamp" },
    arriveAt: { kind: "timestamp" },
    gateway: { kind: "string", max: 120 },
    logo: { kind: "string", max: 1000 },
    ticketBackground: { kind: "string", max: 1000 },
    departureCode: { kind: "string", max: 8 },
    arrivalCode: { kind: "string", max: 8 },
    startedOn: { kind: "string", max: 10 },
    endedOn: { kind: "string", max: 10 },
    summary: { kind: "string" },
    sortOrder: { kind: "number" },
    updatedAt: { kind: "timestamp" },
    content: { kind: "string" },
    boundArticleCategoryIds: { kind: "json" },
    boundEssayTopicIds: { kind: "json" },
    boundTags: { kind: "json" },
    articles: { kind: "json" },
    essays: { kind: "json" },
  },
  readable: "public",
  writable: "editor",
  internal: ["published"],
};

/* The Monument（0.40）                                                        */

/**
 * 纪念日。
 *
 * 公开读取只取「当天命中且启用」的条目（见适配器）—— 契约的形状给全部字段，
 * 「哪几条今天生效」是取数层的事。
 */
export type MonumentEntryContract = {
  id: string;
  title: string;
  message: string | null;
  /** annual：每年同月同日命中；single：只有 `startsOn` 该天。 */
  kind: "annual" | "single";
  /** `YYYY-MM-DD`。 */
  startsOn: string;
  endsOn: string | null;
  /** zero：当天触发 0 级纪念日效果。 */
  level: "normal" | "zero";
  enabled: boolean;
  sortOrder: number;
  updatedAt: string;
};

export const MONUMENT_ENTRY: CollectionDescriptor<MonumentEntryContract> = {
  id: "monumentEntry",
  version: 1,
  owner: "site",
  title: "The Monument",
  fields: {
    id: { kind: "string" },
    title: { kind: "string", max: 120 },
    message: { kind: "string" },
    kind: { kind: "enum", values: ["annual", "single"] },
    startsOn: { kind: "string", max: 10 },
    endsOn: { kind: "string", max: 10 },
    level: { kind: "enum", values: ["normal", "zero"] },
    enabled: { kind: "boolean" },
    sortOrder: { kind: "number" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  internal: [],
};

/* 音乐舱（0.40，预备）                                                         */

export type MusicTrackContract = {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  audioUrl: string;
  cover: string | null;
  /** 歌词。空串表示无歌词（迁移列 notNull default ''）。 */
  lyrics: string;
  /** 时长（秒）。0 = 未知。 */
  durationSeconds: number;
  sortOrder: number;
  enabled: boolean;
  updatedAt: string;
};

export const MUSIC_TRACK: CollectionDescriptor<MusicTrackContract> = {
  id: "musicTrack",
  /*
    v2：新增公开字段 lyrics。对外形状变了，版本号跟着动（check:data 比对冻结快照）。
  */
  version: 2,
  owner: "site",
  title: "音乐舱",
  fields: {
    id: { kind: "string" },
    title: { kind: "string", max: 200 },
    artist: { kind: "string", max: 200 },
    album: { kind: "string", max: 200 },
    audioUrl: { kind: "string", max: 1000 },
    cover: { kind: "string", max: 1000 },
    lyrics: { kind: "string", max: 100_000 },
    durationSeconds: { kind: "number" },
    sortOrder: { kind: "number" },
    enabled: { kind: "boolean" },
    updatedAt: { kind: "timestamp" },
  },
  readable: "public",
  writable: "editor",
  internal: [],
};

/* 浪漫绮绘（0.40）                                                            */

export type RomanceKindContract = "movie" | "novel" | "anime" | "game";

export type RomanceRecommendationContract = "recommend" | "neutral" | "negative";

/**
 * 文娱摘要（列表卡片）：不含长文描述与长评。
 *
 * `status` 是自由文本（「看过」「在读」「想玩」随类型变化），不是枚举；`rating`
 * 为 1–10 的整数，`null` 表示未评分；`genres` 是题材标签数组。
 */
export type RomanceEntrySummaryContract = {
  id: string;
  kind: RomanceKindContract;
  title: string;
  creator: string | null;
  year: number | null;
  cover: string | null;
  status: string | null;
  recommendation: RomanceRecommendationContract | null;
  progress: string | null;
  genres: string[];
  /** 游戏平台键；自由文本，空数组表示未标注。 */
  platforms: string[];
  /** 影视规格键；自由文本，空数组表示未标注。 */
  videoSpecs: string[];
  /** 竖版封面（瀑布流用）；null 表示未设置。 */
  portraitCover: string | null;
  /** 详情顶部背景图。 */
  backdropUrl: string | null;
  /** 是否显示详情背景图。 */
  backdropEnabled: boolean;
  /** 总集数 / 总话数。 */
  seriesTotal: number | null;
  /** 已看集数 / 已读话数。 */
  seriesWatched: number | null;
  /** 制作方列表。 */
  production: string[];
  /** 属性键值（自由布尔键，例如 4K / HDR / 杜比）。 */
  attributes: Record<string, boolean>;
  rating: number | null;
  externalUrl: string | null;
  sortOrder: number;
  updatedAt: string;
};

export const ROMANCE_ENTRY_SUMMARY: CollectionDescriptor<RomanceEntrySummaryContract> =
  {
    id: "romanceEntrySummary",
    /*
      v2：加游戏平台与影视规格键（自由文本数组）。
      v3：加竖版封面、详情背景、集数进度、制作方与属性布尔键。
    */
    version: 3,
    owner: "site",
    title: "浪漫绮绘（列表）",
    fields: {
      id: { kind: "string" },
      kind: {
        kind: "enum",
        values: ["movie", "novel", "anime", "game"],
      },
      title: { kind: "string", max: 200 },
      creator: { kind: "string", max: 120 },
      year: { kind: "number" },
      cover: { kind: "string", max: 1000 },
      status: { kind: "string", max: 40 },
      recommendation: {
        kind: "enum",
        values: ["recommend", "neutral", "negative"],
      },
      progress: { kind: "string", max: 40 },
      genres: { kind: "json" },
      platforms: { kind: "json" },
      videoSpecs: { kind: "json" },
      portraitCover: { kind: "string", max: 1000 },
      backdropUrl: { kind: "string", max: 1000 },
      backdropEnabled: { kind: "boolean" },
      seriesTotal: { kind: "number" },
      seriesWatched: { kind: "number" },
      production: { kind: "json" },
      attributes: { kind: "json" },
      rating: { kind: "number" },
      externalUrl: { kind: "string", max: 1000 },
      sortOrder: { kind: "number" },
      updatedAt: { kind: "timestamp" },
    },
    readable: "public",
    writable: "editor",
    internal: ["published", "description", "review"],
  };

/** 文娱详情：摘要 + 短描述与长评。 */
export type RomanceEntryContract = RomanceEntrySummaryContract & {
  description: string | null;
  review: string | null;
};

export const ROMANCE_ENTRY: CollectionDescriptor<RomanceEntryContract> = {
  id: "romanceEntry",
  /* v3：随摘要加竖版封面/背景/集数/制作方/属性键；详情另含 description / review。 */
  version: 3,
  owner: "site",
  title: "浪漫绮绘",
  fields: {
    ...ROMANCE_ENTRY_SUMMARY.fields,
    description: { kind: "string", max: 2000 },
    review: { kind: "string" },
  },
  readable: "public",
  writable: "editor",
  internal: ["published"],
};

export const COLLECTIONS = [
  ARTICLE,
  ARTICLE_SUMMARY,
  ESSAY,
  ESSAY_SUMMARY,
  ESSAY_TOPIC,
  MOMENT,
  MOMENT_SUMMARY,
  CATEGORY,
  TAG,
  COMMENT,
  LINKER_LINK,
  LINKER_CATEGORY,
  LIVE_TEXT,
  LIVE_TEXT_DETAIL,
  IDENTITY_PRODUCT,
  IDENTITY_CLIENT,
  IDENTITY_CONSENT,
  IDENTITY_FEDERATION,
  USER,
  GALLERY_PHOTO,
  PAGE_SUMMARY,
  PAGE,
  TRAVEL_RECORD_SUMMARY,
  TRAVEL_RECORD,
  MONUMENT_ENTRY,
  MUSIC_TRACK,
  ROMANCE_ENTRY_SUMMARY,
  ROMANCE_ENTRY,
] as const;

/** 按 `id` 取一个契约。找不到返回 `null`（**不抛**）—— 让调用方自己决定说什么。 */
export function collectionById(id: string): { id: string } | null {
  return COLLECTIONS.find((entry) => entry.id === id) ?? null;
}
