/**
 * 内容侧（文章、媒体）的纯数据：枚举取值、中文名称、配色档位与固定的提示文案。
 *
 * ── 为什么这些不写在组件里 ──────────────────────────────────────────────
 * 三个地方要用同一份清单，而且必须一致：数据库的 pgEnum（`lib/db/schema.ts`）、Zod
 * 校验（`lib/validation/`）、以及后台与前台两套界面。抄三遍就会出现「后台能选、数据库
 * 拒收」或者「前台少显示一档」这类只在某个取值上才发作的偏差。
 *
 * ── 与前缀措辞 ──────────────────────────────────────────────────────────
 * 前台的文案一律避开「AI」，改用「机器学习」「神经网络」「深度云计算」「计算机程序」。
 * 后台的选择项保留直白说法（「AI 润色」），否则配置的人看不出来选的是什么 ——
 * `adminLabel` 与 `publicLabel` 因此是两个字段，不是笔误。
 *
 * 本模块零依赖：它被 drizzle-kit（读 schema 时）、纯 Node 脚本、客户端组件与服务端
 * 页面共同加载。不能 import zod、React 或任何组件库。
 *
 * `@/lib/time` 是唯一的例外，而它不是例外：那个模块同样零依赖、同样是纯函数，且
 * 「墙上时间怎么解析」这件事本来就该只有一个实现。维护排期要按站点时区解析字符串，
 * 而那个能力在 `time.ts` 里。
 */

import {
  addFixedDays,
  instantToZonedParts,
  parseWallDateTime,
  zonedWallTimeToInstant,
} from "@/lib/time";

/* -------------------------------------------------------------------------- */
/* 适龄档位                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 内容分级。
 *
 * `tone` 决定前台提示条的颜色：两个 13 岁档位是蓝色，16+ 是橙色，R18 与 R18-G 是红色。
 * 用语义名而不是具体色值 —— 具体色值由「外观 → 色彩」里的语义色设置提供，站点换配色
 * 时这些提示条应该跟着变。
 */
export const AGE_RATINGS = [
  {
    id: "all",
    label: "全龄段",
    short: "全龄",
    tone: "neutral",
    description: "适用于所有年龄段的读者。前台不作任何提示。",
    /** 前台提示条的正文。全龄段为空 —— 它默认不提示。 */
    notice: "",
  },
  {
    id: "r13",
    label: "13 岁限制级",
    short: "13+",
    tone: "info",
    description: "含有不适宜 13 岁以下读者的内容。",
    notice: "本内容适合 13 岁及以上读者阅读。",
  },
  {
    id: "r13-guardian",
    label: "13 岁陪同",
    short: "13 陪同",
    tone: "info",
    description: "含有适合在监护人陪同下阅读的内容。",
    notice: "本内容建议在监护人陪同下阅读。",
  },
  {
    id: "r16",
    label: "16+",
    short: "16+",
    tone: "warning",
    description: "含有可能不适宜未成年人的内容。",
    notice: "本内容可能包含不宜未成年人的内容，建议 16 岁以上读者阅读。",
  },
  {
    id: "r18",
    label: "R18",
    short: "R18",
    tone: "danger",
    description: "仅限成年人阅读。",
    notice: "本内容仅限成年人阅读。",
  },
  {
    id: "r18g",
    label: "R18-G",
    short: "R18-G",
    tone: "danger",
    description: "仅限成年人阅读，且含强烈刺激性内容。",
    notice: "本内容包含强烈刺激性描写，仅限成年人阅读。",
  },
] as const;

export type AgeRating = (typeof AGE_RATINGS)[number]["id"];

export const ageRatingIds = AGE_RATINGS.map((rating) => rating.id) as [
  AgeRating,
  ...AgeRating[],
];

export const DEFAULT_AGE_RATING: AgeRating = "all";

/**
 * 需要打遮罩的档位。
 *
 * 从这个档位起，图片在**任何**位置（封面、正文、相册）都要先糊上再让读者自己点开。
 * 判断集中在这一个函数里，理由与 `iconSources` 一样：三处界面问的是同一个问题。
 */
const MASKED_AGE_RATINGS: readonly AgeRating[] = ["r16", "r18", "r18g"];

export function needsAgeMask(rating: AgeRating): boolean {
  return MASKED_AGE_RATINGS.includes(rating);
}

/** 取一个档位的元数据。未知取值回退到全龄段。 */
export function ageRatingMeta(rating: AgeRating) {
  return AGE_RATINGS.find((candidate) => candidate.id === rating) ?? AGE_RATINGS[0];
}

/**
 * 图片遮罩上那句提示。
 *
 * 用 `short` 而不是 `label`：遮罩上的文字要短，且「R18-G」比「R18-G（仅限成年人，含
 * 强烈刺激性内容）」更适合压在图上。
 */
export function ageMaskNotice(rating: AgeRating): string {
  return `该资料为 ${ageRatingMeta(rating).short}，可能引起不适。`;
}

/* -------------------------------------------------------------------------- */
/* 机器学习技术参与说明                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 创作过程中技术参与的说明档位。
 *
 * `kind` 决定标题行旁边那个小标签写「原创」还是「共创」，`notice` 是共创时显示在关联
 * 阅读下方的那段提示。
 *
 * ── 措辞 ────────────────────────────────────────────────────────────────
 * `label` 是后台看到的（直白），`notice` 是前台读者看到的（避开「AI」）。两者是刻意
 * 分开的：后台需要一眼看懂自己在选什么，前台需要的是站主的表达偏好。
 */
export const ML_DISCLOSURES = [
  {
    id: "original",
    label: "原创",
    kind: "original",
    notice: "",
  },
  {
    id: "polish",
    label: "AI 润色",
    kind: "assisted",
    notice: "本作品的文字经过机器学习模型润色。",
  },
  {
    id: "outline",
    label: "AI 大纲",
    kind: "assisted",
    notice: "本作品的结构大纲由神经网络生成，正文由作者撰写。",
  },
  {
    id: "proofread",
    label: "AI 校对",
    kind: "assisted",
    notice: "本作品经计算机程序校对。",
  },
  {
    id: "rewrite",
    label: "AI 改写",
    kind: "assisted",
    notice: "本作品的部分段落由机器学习模型改写。",
  },
  {
    id: "assisted",
    label: "AI 辅助创作",
    kind: "assisted",
    notice: "本作品由作者主笔，创作过程使用了机器学习技术辅助。",
  },
  {
    id: "generated",
    label: "AI 独自创作",
    kind: "assisted",
    notice: "本作品的正文由深度云计算生成，作者仅作整理与校对。",
  },
  {
    id: "title",
    label: "AI 标题生成",
    kind: "assisted",
    notice: "本作品的标题由神经网络生成，正文由作者撰写。",
  },
  {
    id: "image",
    label: "AI 生成图像",
    kind: "assisted",
    notice: "本作品使用的配图由深度云计算生成。",
  },
  {
    id: "custom",
    label: "自定义",
    kind: "assisted",
    /** 空串表示「用作者自己写的那段话」，见 `mlDisclosureNotice`。 */
    notice: "",
  },
] as const;

export type MlDisclosure = (typeof ML_DISCLOSURES)[number]["id"];

export const mlDisclosureIds = ML_DISCLOSURES.map((entry) => entry.id) as [
  MlDisclosure,
  ...MlDisclosure[],
];

export const DEFAULT_ML_DISCLOSURE: MlDisclosure = "original";

export function mlDisclosureMeta(disclosure: MlDisclosure) {
  return (
    ML_DISCLOSURES.find((candidate) => candidate.id === disclosure) ??
    ML_DISCLOSURES[0]
  );
}

/** 标题行旁边那个小标签写什么：原创 / 共创。 */
export function disclosureKind(disclosure: MlDisclosure): "original" | "assisted" {
  return mlDisclosureMeta(disclosure).kind;
}

/**
 * 共创时显示的那段提示。
 *
 * 选了「自定义」就用作者自己写的那段；其余档位用表里那份固定文案。作者选了自定义却
 * 没写内容时返回空串 —— 调用方据此不渲染这个横幅，而不是渲染一个空盒子。
 */
export function mlDisclosureNotice(
  disclosure: MlDisclosure,
  customText: string,
): string {
  const meta = mlDisclosureMeta(disclosure);
  if (meta.id === "custom") return customText.trim();
  return meta.notice;
}

/* -------------------------------------------------------------------------- */
/* 自定义横幅                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 自定义横幅的样式。
 *
 * 五档对应常见提示语义。`tone` 映射到「外观 → 色彩」里的语义色，因此站点换配色时横幅
 * 跟着变 —— 与适龄提示用的是同一套机制。
 */
export const CUSTOM_BANNER_TYPES = [
  { id: "info", label: "信息 Info", tone: "info" },
  { id: "warning", label: "警告 Warning", tone: "warning" },
  { id: "error", label: "错误 Error", tone: "danger" },
  { id: "success", label: "成功 Success", tone: "success" },
  { id: "secondary", label: "次要 Secondary", tone: "neutral" },
] as const;

export type CustomBannerType = (typeof CUSTOM_BANNER_TYPES)[number]["id"];

export const customBannerTypeIds = CUSTOM_BANNER_TYPES.map((type) => type.id) as [
  CustomBannerType,
  ...CustomBannerType[],
];

export const DEFAULT_CUSTOM_BANNER_TYPE: CustomBannerType = "info";

export function customBannerMeta(type: CustomBannerType) {
  return (
    CUSTOM_BANNER_TYPES.find((candidate) => candidate.id === type) ??
    CUSTOM_BANNER_TYPES[0]
  );
}

/** 一条自定义横幅。整条为空（没内容）时前台不渲染。 */
export type CustomBanner = {
  type: CustomBannerType;
  content: string;
};

export const DEFAULT_CUSTOM_BANNER: CustomBanner = {
  type: DEFAULT_CUSTOM_BANNER_TYPE,
  content: "",
};

/* -------------------------------------------------------------------------- */
/* 媒体分类                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 媒体库的初始分类。
 *
 * 这是**种子数据，不是枚举**：`media_collections` 是一张真表，管理员将来可以往里加新
 * 分类，所以这里只负责「全新安装时该有哪几个」。三个的分类依据是**谁来管它**：
 *
 *   - `system` 系统资源：由后台设置页上传，替换时自动删掉旧文件。读者不会直接浏览它，
 *     但它出现在文件库里，好让站主知道磁盘上都有什么。
 *   - `avatar` 头像：用户自己传的，按用户分目录。
 *   - `album`  相册：站主在文件页或文章编辑器里主动传的，需要自己管理。
 *
 * `slug` 会写进数据库并被代码引用（例如「替换时删旧文件」只对 `system` 生效），所以
 * 改名等于破坏已有数据；`label` 只用于界面。
 */
export const MEDIA_COLLECTIONS = [
  {
    slug: "system",
    label: "系统资源",
    description: "由后台设置页上传的站点图标与背景。本分类不接受上传。",
    sortOrder: 0,
    isSystem: true,
    // 它的内容全部来自设置页。见 `media_collections.allow_upload` 上那段说明。
    allowUpload: false,
  },
  {
    slug: "avatar",
    label: "头像",
    description: "由用户在其个人主页上传的头像。本分类不接受上传。",
    sortOrder: 1,
    isSystem: true,
    // 同上：头像是用户传的，后台没有理由代劳。
    allowUpload: false,
  },
  {
    slug: "album",
    label: "相册",
    description: "经由照片页或文章编辑器主动上传的图片与视频。",
    sortOrder: 2,
    isSystem: true,
    allowUpload: true,
  },
  {
    slug: "comment",
    label: "评论",
    description: "登录用户在评论框里上传的图片。",
    sortOrder: 3,
    isSystem: true,
    /*
      与「系统资源」「头像」同一个理由：这个分类的内容来自**别处**（评论框），后台没有
      理由在这里代劳 —— 一张没有挂在任何评论上的评论配图，在文件页里是看不出它属于谁、
      该不该删的。

      但它与那两者有一个重要差别，也是它值得单独存在的理由：**它是可以整个清空的**。
      评论配图是站内唯一一类由普通登录用户上传的文件，万一有人拿它当图床，站主要能一眼
      找到它们、一次删掉 —— 混在「相册」里就做不到了。
    */
    allowUpload: false,
  },
  {
    slug: "moment",
    label: "瞬息",
    description: "瞬息里以附件形式挂载的图片与视频。",
    sortOrder: 4,
    isSystem: true,
    /*
      与「评论」同一个理由：内容来自别处（瞬息编辑器），后台没有理由在这里代劳 ——
      一个没有挂在任何瞬息上的附件，在文件页里看不出它属于谁、该不该删。

      它同样值得单独存在而不是混进相册：删掉一条瞬息时，它的附件要跟着从媒体库消失
      （见 `services/moments.ts` 的 `deleteMoment`），而「哪些文件是某条内容的附件」
      要能一眼查出来。
    */
    allowUpload: false,
  },
  {
    slug: "files",
    label: "文件",
    description: "文章里以附件或下载卡片挂载的压缩包、文档与其他非图片资源。",
    sortOrder: 5,
    isSystem: true,
    /*
      ⚠️ 它是除「相册」之外唯一一个**可以代劳上传**的集合。

      其余几个（系统资源、头像、评论、瞬息）的内容都来自别处，后台传一份没有挂在
      任何内容上的文件，在那里看不出该不该留。而文件不同：作者写文章时手上就有那个
      压缩包，就地传上去是最自然的动作 —— 要求他先去别处传完再回来挑，等于把一件事
      拆成两件。

      ── 它管的是「干什么用」，「能不能预览」是另一条判据 ──────────────────
      一个 .zip 传到相册里仍然是压缩包，一个 .docx 也一样。归到哪个集合说的是用途，
      而预览形态由 `lib/media-kind.ts` 按 mimeType 判 —— 两者刻意分开，因为混在一起
      的话，「传到哪里」会决定「它长什么样」，而那不是同一件事。
    */
    allowUpload: true,
  },
] as const;

export type MediaCollectionSlug = (typeof MEDIA_COLLECTIONS)[number]["slug"];

/** 系统资源的分类 slug。上传自设置页的文件归到这里，替换时会被自动清理。 */
export const SYSTEM_COLLECTION = "system" satisfies MediaCollectionSlug;

/** 相册的分类 slug。文件页与文章编辑器的默认归属。 */
export const ALBUM_COLLECTION = "album" satisfies MediaCollectionSlug;

/**
 * 附件的分类 slug。
 *
 * 「文件管理」那一页上传的东西归到这里 —— 它是那个集合唯一的**常规**写入方
 * （相册页也能往里传，因为相册 Accept 收得住），而分出来是为了让「哪些文件是文章
 * 附件」查得出来：删一篇随笔时它的附件要跟着消失，而那个清理按分类走。
 */
export const FILES_COLLECTION = "files" satisfies MediaCollectionSlug;

/**
 * 评论配图的分类 slug。
 *
 * 单独一个分类而不是混进相册：见上面那条 `allowUpload` 的说明 —— 它要能被一次清空。
 */
export const COMMENT_COLLECTION = "comment" satisfies MediaCollectionSlug;

/**
 * 瞬息附件的分类 slug。
 *
 * 与评论配图同一套理由：它要能被单独找出来。差别在于这里还多一条 —— **删掉一条瞬息时，
 * 它的附件要跟着从媒体库消失**，而那时候「哪些文件属于这条瞬息」是靠 `moment_media`
 * 的连接行查的（见 `services/moments.ts`），不是靠分类。分类管的是「在文件页里它们
 * 聚成一组」，连接表管的才是归属。
 */
export const MOMENT_COLLECTION = "moment" satisfies MediaCollectionSlug;

/**
 * 不能当作**内容附件**的分类：它们服务于「设置」与「个人资料」，不是素材。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主 2026-09-11 定的口径：分类是**标签**，不是归属边界
 * ══════════════════════════════════════════════════════════════════════════
 * 原话：「本来主动上传的东西就应该属于相册的，瞬息这个照片分类做成标签即可。这个分类
 * 主要做的是隔离系统设置和其他非站长的用户上传，站长在维护运营自己的个人空间时，
 * 上传的图片聚合在一起是最好的」。
 *
 * 所以内容类之间**不互相设卡**：相册里的图可以直接挂进瞬息（不必先「移」过来），而
 * 从瞬息编辑器传的图也仍在相册里看得见。要隔开的是下面这两类 ——
 *
 *   system  站点图标、登录背景。它们是某个设置位的**当前取值**（替换时还会被自动清理），
 *           不是可以拿去做内容配图的素材。
 *   avatar  用户头像。它是账号的一部分。
 *
 * ── 挂上去不是安全问题 ──────────────────────────────────────────────────
 * 「必须是本人上传的」那条所有权校验一直在（见 `services/moments.ts`），所以这里挡的
 * 不是越权，是**语义错乱**：把登录背景挂成一条瞬息的配图之后，文件页里就再没人说得清
 * 那个文件是干什么的，而它替换时还会被自动清理 —— 那两张图会在不同的时候各坏一次。
 */
export const NON_CONTENT_COLLECTIONS = [
  SYSTEM_COLLECTION,
  "avatar",
] as const satisfies readonly MediaCollectionSlug[];

/* -------------------------------------------------------------------------- */
/* 系统默认分类                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 系统默认分类。所有没有分类的文章都归入它。
 *
 * ── 与媒体分类同一套语义 ────────────────────────────────────────────────
 * 它是**代码拥有**的数据：`is_system` 标的就是这件事，seed 每次对账覆盖它的名字与
 * 说明。站主想用自己的文案应该新建一个分类 —— 自建的不会被碰到。
 *
 * ── slug 是机器名，不是文案 ─────────────────────────────────────────────
 * 它被两处代码引用（`services/article-placement.ts` 的兜底归属、seed 的对账目标），
 * 所以改名等于破坏行为。`name` 只用于界面。
 *
 * ── 为什么要有这么一个分类 ──────────────────────────────────────────────
 * 因为「文章可以没有分类」在界面上是个说不清的状态：文章编辑器里取消所有勾选之后，
 * 那篇文章在按分类浏览时就没有任何入口能到达。给它一个兜底归属，比让一批文章悬空
 * 更可解释。
 */
export const DEFAULT_CATEGORY = {
  slug: "default",
  name: "默认分类",
  description: "未指定分类的文章归入此分类。",
  /*
    排在站主自建的分类之前。兜底分类不该混在中间 —— 它是「其余全部」，
    而「其余全部」放在列表中间读起来像一条普通分类。
  */
  sortOrder: -1,
  isSystem: true,
} as const;

/**
 * 系统默认分类的 slug。
 *
 * 单独导出一个字符串常量而不是让调用方写 `DEFAULT_CATEGORY.slug`：兜底归属那段 SQL
 * 要把它当参数传，读起来是「按 SYSTEM_CATEGORY_SLUG 找那一行」，比解一层对象属性清楚。
 */
export const SYSTEM_CATEGORY_SLUG = DEFAULT_CATEGORY.slug;

/* -------------------------------------------------------------------------- */
/* 文章有效期的默认时长                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 发布之后多少天算「内容可能已过时」。
 *
 * 一个经验值，不是从任何地方算出来的：技术教程、新闻一类的文章，八九十天之后基本都
 * 需要回头看一眼。写成常量而不是散在服务层与界面文案里 —— 描述里那句「第 80 天」和
 * 实际计算用的是同一个数，改的时候只有一处。
 */
export const AUTO_EXPIRE_DAYS = 80;

/**
 * 按 `AUTO_EXPIRE_DAYS` 算出失效时刻。
 *
 * ── 固定时长，不是日历日 ────────────────────────────────────────────────
 * 这里曾经是 `result.setDate(result.getDate() + 80)` —— 保持**钟点**的日历加法
 * （今天 09:00 → 第 80 天的 09:00）。而回填那条 SQL 用的是
 * `published_at + make_interval(days => 80)`，也就是固定的 80 × 24 小时。同一批文章
 * 因为触发路径不同会得到相差一小时的 `expiresAt`，而那一小时只在跨夏令时的日期上
 * 显现 —— 一个每年出现两次、每次只影响一部分文章的差异。
 *
 * 现在两者都是固定时长。「发布 80 天后过期」的自然语义本来就是经过的时长，而不是
 * 墙上的钟点；而且这个函数不再依赖任何时区，不必把站点时区传进来。
 */
export function autoExpireAt(publishedAt: Date): Date {
  return addFixedDays(publishedAt, AUTO_EXPIRE_DAYS);
}

/**
 * 「按分类自动设置有效期」那份清单最多能选多少个分类。
 *
 * 一条防御性的上限，不是产品规则：这个值会作为一个数组写进 JSONB，没有上限意味着一个
 * 被改过的请求能塞进任意长的内容。分类本来也不该有几千个，200 是宽松到用不完的数。
 *
 * 放在这里而不是校验模块里：注册表（`registry.ts`）要用它声明约束，而那个模块是**纯
 * 数据、零依赖**的，不能为了一个数字去 import 一个依赖 zod 的文件。
 */
export const MAX_AUTO_EXPIRE_CATEGORIES = 200;

/* -------------------------------------------------------------------------- */
/* 自定义配置项：值的分类                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 自定义配置项的**值类型**。
 *
 * 它同时决定三件事，而正是「这三件事本来就该一起决定」才让它们合并成一个字段：
 *   1. 值按什么解析后写进库（字符串、数字、对象……）
 *   2. 用什么控件编辑（文本框、数字框、开关、带高亮的代码框）
 *   3. 在列表里怎么标注
 *
 * ── 为什么 `hint` 要写在数据里 ──────────────────────────────────────────
 * 「文本」这一档有一个真实的坑：它按字符串存，所以站主填 `42`，代码读出来是文本 `"42"`
 * 而不是数字。这既不是错误也不是常识，只能说出来。与其在界面里为这一档写一个 if，不如
 * 让每一档自己带着要说的话 —— 加类型时也不会忘记补。
 *
 * `language` 为 `null` 表示不做语法高亮（纯文本）。
 */
/*
  ⚠️ 这里原来有 `ENCRYPTION_SETTING_KEYS`（`security.encryption.enabled` /
  `.wrappedKey` / `.recoveryWrappedKey`），2026-09-12 连同它们代表的那套机制一起删掉了。

  那三行装的是蝴蝶锁**自己的**数据密钥（DEK）与它的开关。现在：

    · 钥匙统一住在 **密钥环**（`keyring_entries`），设置这边不再自己存一份；
    · 保护级别**不另存一行设置** —— 它就是密钥环里 `data` 那一代的 `wrap_kind`；
    · 数据**永远加密**，所以「加不加密」这个开关本身没有意义了。

  注册表里那三条描述符同步删掉，库里那三行由迁移 `0032` 删掉。⚠️ 不删也不行了：
  读取侧现在按 `enc:v2:` 判密文，而 `wrappedKey` / `recoveryWrappedKey` 两行装的
  正是 `enc:v1:` 的旧密文 —— 它们一旦被读到会**当场抛错**（这是刻意的，
  见 `services/settings.ts` 的 `openValue`）。
*/

export const VALUE_TYPES = [
  {
    id: "text",
    kind: "data",
    label: "文本",
    language: null,
    hint: "按字符串保存。值 42 读出为文本 \"42\"，不是数值。",
  },
  {
    id: "number",
    kind: "data",
    label: "数值",
    language: null,
    hint: "按数字保存。取值不是数字时无法保存。",
  },
  {
    id: "boolean",
    kind: "data",
    label: "布尔",
    language: null,
    hint: "按 true 或 false 保存。",
  },
  {
    id: "json",
    kind: "data",
    label: "JSON",
    language: "json",
    hint: "解析为对象或数组。格式非法时无法保存。",
  },
  {
    id: "yaml",
    kind: "data",
    label: "YAML",
    language: "yaml",
    hint: "按文本保存。",
  },
  {
    id: "css",
    kind: "code",
    label: "CSS",
    language: "css",
    hint: "按文本保存。",
  },
  {
    id: "js",
    kind: "code",
    label: "JavaScript",
    language: "javascript",
    hint: "按文本保存。",
  },
  /*
    Air Code（0.40）。

    与上面 css/js 两档的区别不是「更安全的代码」，而是带作用域的代码：一个 Air
    Code 值同时说明了此段代码是什么语言、在哪些页面上生效。所以该的值是一段 JSON
    （形状见 `services/air-code.ts`），不是裸代码文本。

     此项的 kind 为 `code`，因此只有「自定义」归属能用 —— 系统与 App 归属下没人解析
    此段代码，存进去也只是一串字符（见 `isValueTypeAllowed` 的说明）。

     执行边界写在 `services/air-code.ts` 的文件头：只在浏览器、只在前台、只由
    编辑者写入、不接触服务端秘密。校验与读取都在该处，此处只登记值类型本身。
  */
  {
    id: "air-code",
    kind: "code",
    label: "Air Code",
    language: "json",
    hint: "一段带作用域的 CSS 或 JavaScript。值是一段 JSON：language、scope、code；页面作用域填写页面 slug。",
  },
] as const;

export type ValueTypeId = (typeof VALUE_TYPES)[number]["id"];

export const DEFAULT_VALUE_TYPE: ValueTypeId = "text";

/** 取值 → 词条。不认识的类型回退到「文本」，见 `languageForValueType` 的说明。 */
export function valueTypeMeta(valueType: string) {
  return VALUE_TYPES.find((entry) => entry.id === valueType) ?? VALUE_TYPES[0];
}

/** 值类型 → 高亮语言。不认识的类型按纯文本处理。 */
export function languageForValueType(valueType: string): string | null {
  return valueTypeMeta(valueType).language;
}

/**
 * 一项自定义配置由谁写入。
 *
 * 与「暴露域」正交：暴露域说的是**允许被谁读到**，归属说的是**由谁负责写**。一个由系统
 * 写入的计数器完全可以同时是对外公开的 —— 访客读得到，但后台里不该有人手动改它。
 *
 * 顺序按「离站主有多远」排：系统在最前（基础设施）、App 居中（跑在它上面的程序）、
 * 自定义最后。界面上也按这个顺序列。
 */
export const SETTING_OWNERS = [
  { id: "system", label: "系统", hint: "由站点系统写入，本项只读。" },
  {
    id: "app",
    label: "App",
    hint: "由程序跨注册域写入，本项只读。",
  },
  { id: "custom", label: "自定义", hint: "值由站主在本页维护。" },
] as const;

export type SettingOwnerId = (typeof SETTING_OWNERS)[number]["id"];

export const DEFAULT_SETTING_OWNER: SettingOwnerId = "custom";

/**
 * 这一档归属能不能用某种值类型。
 *
 * ── 为什么是「禁用」而不是「从选项里去掉」 ──────────────────────────────
 * 七种值类型是**一组并列的选项** —— 站主选的是「我要存什么」，而数据与代码片段在他的
 * 心里就是同一张列表上的东西。按归属把它们拆成两个下拉、或者动态地把两项抽走，会让人
 * 以为「CSS 这一档在别的归属下存在，只是我这儿没有」；而实际上它一直都在，只是当前
 * 这一档不该用它。留在列表里并置灰，说的是后一句。
 *
 * 收窄的理由：系统与 App 由程序读写，交给它们的 CSS 或 JavaScript 只是一串没人解析的
 * 字符 —— 程序拿到的是一个字符串，除了原样吐回去之外做不了任何事。允许它只会制造出
 * 一批看起来像配置、实际没人解析的内容。站主要往页面里塞自定义 CSS，那本来就该由
 * 「自定义」这一档来管：那是他的东西，不是系统的。
 */
export function isValueTypeAllowed(
  owner: SettingOwnerId,
  valueType: ValueTypeId,
): boolean {
  if (owner === "custom") return true;

  return VALUE_TYPES.find((entry) => entry.id === valueType)?.kind === "data";
}

/** 这一档归属是否允许手改值。只有「自定义」可以。 */
export function ownerIsEditable(owner: SettingOwnerId): boolean {
  return owner === "custom";
}

/* -------------------------------------------------------------------------- */
/* 系统保留的注册域                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 这几个单词被系统自己占着。
 *
 * ── 为什么是「提醒」而不是「禁止」 ──────────────────────────────────────
 * 保留不等于非法。站主完全可能有一个正当的理由要用 `ui.theme.accent` 这样的键，禁掉它
 * 只会逼他去用 `com.icerya.ui.theme.accent` 这种绕路写法 —— 绕完之后冲突照旧存在，只是
 * 更难看清。所以这里让他用，但要说清楚风险：这几个域下**将来会有**直接干预系统行为的
 * 配置项，撞名的后果不是「两个人各写各的」，而是一方的值覆盖另一方。
 *
 * 反向域名（`com.icerya`）没有这个问题：它靠的是全世界唯一的那个域名，不需要任何约定
 * 就能保证不冲突。提醒文案因此指向它，而不是让站主去猜一个「安全的单词」。
 *
 * 判断的是**整段相等**，不是「包含」。`com.icerya.api` 的注册域是 `com.icerya.api`，
 * 与 `api` 是两个不同的域，不会撞 —— 那正是反向域名要解决的问题。所以只有当站主把
 * `api` 单独填进注册域那一栏时才提醒。
 */
export const RESERVED_DOMAINS = [
  "system",
  "ui",
  "api",
  "security",
  "interface",
  "space",
] as const;

export function isReservedDomain(domain: string): boolean {
  return (RESERVED_DOMAINS as readonly string[]).includes(domain);
}

/**
 * 系统与内置模块保留的键名前缀。
 *
 * 「自定义配置项」列表原本仅凭 `!getDescriptor(key)` 筛选，导致系统内部运行期键
 * （如 `security.encryption.migrationPending`）或历史版本已停用的内置/应用键
 * （如 `apps.cloud.*`、`apps.travel.*`）在脱离注册表后重新暴露给站主。
 * 统一按内部命名空间前缀屏蔽后，只要键名属于站点/系统/内置应用域（而非站主的倒写域名
 * 或 `custom.*`），即便未来停用也不会再污染自定义配置项列表。
 */
const INTERNAL_SETTING_PREFIXES = [
  "system.",
  "security.",
  "apps.",
  "app.",
  "appearance.",
  "site.",
  "ui.",
  "api.",
  "interface.",
  "space.",
  "reading.",
  "commerce.",
  "identity.",
  "auth.",
  "ai.",
  "dearAi.",
  "storage.",
  "media.",
  "mail.",
  "notify.",
  "backup.",
  "update.",
  "oauth.",
  "content.",
  "editor.",
  "seo.",
  "social.",
  "comments.",
  "homepage.",
  "developer.",
  "internal.",
  "migration.",
] as const;

export function isInternalSettingKey(key: string): boolean {
  return INTERNAL_SETTING_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * 保留域那段的提醒文案。
 *
 * 只说三件事：这是保留的、会撞、换个写法不撞。不写系统「以后打算」做什么（那是一条
 * 会过期的预告），不给建议（取舍是站主的事），也不举例子（举出来的那个会被当成唯一
 * 正确的写法）。见 `docs/copy-style.md` 二之五。
 */
export const RESERVED_DOMAIN_WARNING =
  "该注册域为系统保留。系统占用同名注册域时，本项取值将与之相互覆盖。反向域名不受此限。";

/* -------------------------------------------------------------------------- */
/* 系统环境变量配置项                                                           */
/* -------------------------------------------------------------------------- */

/**
 * 环境变量配置项所在的注册域与名称前缀。
 *
 * 合成出来的键是 `system.env.DATABASE_URL` 这种形式 —— 它是**凭空造出来的**，数据库里
 * 没有对应的行（见 `lib/env-file.ts` 里那段说明）。给它们一个和普通自定义项一致的键名，
 * 是为了让列表、分组、键名显示这些既有逻辑不必为它们开一条分支。
 */
export const ENV_SETTING_DOMAIN = "system";
export const ENV_SETTING_PREFIX = "system.env.";

export function isEnvSettingKey(key: string): boolean {
  return key.startsWith(ENV_SETTING_PREFIX);
}

/* -------------------------------------------------------------------------- */
/* 维护模式                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 维护页面上那个图标。
 *
 * 存的是**名字**而不是 svg 本身：图标是呈现，换个设计不该需要改数据库。取值在这里
 * 声明成纯数据（这个模块零依赖），组件那边有一张同名的表把它映成真正的图标。
 *
 * 挑的都是「这里在施工 / 暂时停摆」一眼能读出来的形状，没有选抽象图形 —— 访客看到
 * 这个页面时不会有第二句话解释，图标得自己把意思说清楚。
 */
export const MAINTENANCE_ICONS = [
  { value: "wrench", label: "扳手" },
  { value: "hammer", label: "锤子" },
  { value: "construction", label: "施工围栏" },
  { value: "settings", label: "齿轮" },
  { value: "clock", label: "时钟" },
  { value: "server-off", label: "停机" },
] as const;

export type MaintenanceIcon = (typeof MAINTENANCE_ICONS)[number]["value"];

export const DEFAULT_MAINTENANCE_ICON: MaintenanceIcon = "wrench";

export function maintenanceIconValue(value: unknown): MaintenanceIcon {
  const found = MAINTENANCE_ICONS.find((entry) => entry.value === value);
  return found?.value ?? DEFAULT_MAINTENANCE_ICON;
}

/**
 * 「定期开启维护模式」的值。
 *
 * 一个对象而不是两个独立的设置项，因为这两半只有合在一起才有意义 —— 分开存的话，
 * 中间会出现「开始时间属于新排期、结束时间还是旧排期」的状态，而没有任何东西能判断
 * 那一刻是不是维护中。
 *
 * 时间是**本地时间的 `datetime-local` 字符串**（`2026-09-11T22:00:00`），不是 ISO
 * 带时区的时刻。存本地时间是有意的：站主想说的是「每天这个点」，而带时区的时刻会在
 * 他换一个时区看的时候变成另一个钟点。
 */
export type MaintenanceSchedule = {
  enabled: boolean;
  /** `datetime-local` 字符串；空串表示未设置。 */
  start: string;
  end: string;
};

export const DEFAULT_MAINTENANCE_SCHEDULE: MaintenanceSchedule = {
  enabled: false,
  start: "",
  end: "",
};

export function maintenanceScheduleValue(value: unknown): MaintenanceSchedule {
  if (typeof value !== "object" || value === null) {
    return DEFAULT_MAINTENANCE_SCHEDULE;
  }

  const raw = value as Partial<Record<keyof MaintenanceSchedule, unknown>>;

  return {
    enabled: raw.enabled === true,
    start: typeof raw.start === "string" ? raw.start : "",
    end: typeof raw.end === "string" ? raw.end : "",
  };
}

/**
 * 排期背后的那个时间区间。
 *
 * ── 时区是参数，不是环境 ────────────────────────────────────────────────
 * `start` / `end` 是 `<input type="datetime-local">` 交上来的**墙上时间**，不带时区。
 * 它必须被某个时区解释，而那个时区由调用方作为参数传进来 —— 取自设置里的「站点时区」。
 *
 * 曾经这里是 `new Date(schedule.start)`，也就是按**运行环境**的时区解释。那让同一份
 * 配置在服务器（容器里是 UTC）与站主的浏览器（+08:00）上指向两个不同的时刻：站主选
 * 「12:00」，服务端理解成 UTC 12:00，也就是当地 20:00。排期设了却不按预期生效，而
 * 后台那个预览是浏览器算的，于是界面说「处于维护时段」、服务端说不是，两边各说各话。
 *
 * 改成显式传参之后，两边算的是同一个东西。
 */
export type MaintenanceWindow = {
  start: Date;
  end: Date;
  /** 区间长度（毫秒）。跨午夜时按「到次日」算。 */
  durationMs: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 把排期解析成一个时间区间；任一半缺失或无法解析时返回 `null`。
 *
 * ── 跨午夜按「到次日」理解 ──────────────────────────────────────────────
 * `end` 早于 `start` 时（22:00 到次日 02:00 是常见的维护窗口）把它当成第二天。
 * 不这么处理的话那段时间会被判成空区间，于是排期设了却永远不进维护 —— 一个不会
 * 报错、只是不生效的配置。
 *
 * 「加一天」加的是**日历日**而不是 24 小时：先把结束时刻的日期往后挪一格，再按同一个
 * 时区重新解析。这样跨夏令时切换的那一天，结束时刻仍然是「次日 02:00」这个钟点，
 * 而不是「前一天的 02:00 再加 24 小时」。
 */
export function maintenanceWindowAt(
  schedule: MaintenanceSchedule,
  zone: string,
): MaintenanceWindow | null {
  if (!schedule.enabled || schedule.start === "" || schedule.end === "") {
    return null;
  }

  const start = parseWallDateTime(schedule.start, zone);
  const end = parseWallDateTime(schedule.end, zone);

  if (!start || !end) return null;

  if (end > start) {
    return { start, end, durationMs: end.getTime() - start.getTime() };
  }

  const crossed = nextCalendarDay(end, zone);
  if (!crossed) return null;

  return {
    start,
    end: crossed,
    durationMs: crossed.getTime() - start.getTime(),
  };
}

/**
 * 同一时刻在**次日同一钟点**。
 *
 * 日期部分用 `Date.UTC` 归一化（`Date.UTC(2026, 0, 32)` → 2 月 1 日），再把年月日
 * 连同原来的时分秒交回去让 `zonedWallTimeToInstant` 按站点时区解析。中间那一步不涉及
 * 任何时区 —— 它只是把「1 月 32 日」这样的日期规整成「2 月 1 日」。
 */
function nextCalendarDay(at: Date, zone: string): Date | null {
  const parts = instantToZonedParts(at, zone);
  const normalized = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day + 1),
  );

  return zonedWallTimeToInstant(
    {
      year: normalized.getUTCFullYear(),
      month: normalized.getUTCMonth() + 1,
      day: normalized.getUTCDate(),
      hour: parts.hour,
      minute: parts.minute,
      second: parts.second,
    },
    zone,
  );
}

/** 此刻是否落在排期区间内。 */
export function isWithinMaintenanceWindow(
  schedule: MaintenanceSchedule,
  now: Date,
  zone: string,
): boolean {
  const window = maintenanceWindowAt(schedule, zone);
  if (!window) return false;

  return now >= window.start && now <= window.end;
}

/**
 * 距维护开始不足这么久时，前台开始提示。
 *
 * 24 小时。写成常量而不是散在判断里：那个横幅的文案、判断、以及将来可能出现的
 * 「提前多久提醒」设置项都该读同一个数。
 */
export const MAINTENANCE_NOTICE_LEAD_MS = DAY_MS;

/**
 * 即将开始的排期维护；距开始超过 `leadMs`、已经开始、或者没设排期时返回 `null`。
 *
 * 只看**未来**的那一段：已经进入区间时该由维护页去说话，两个提示同时出现只会让人
 * 分不清站点到底关没关。
 */
export function upcomingMaintenanceWindow(
  schedule: MaintenanceSchedule,
  now: Date,
  zone: string,
  leadMs: number = MAINTENANCE_NOTICE_LEAD_MS,
): MaintenanceWindow | null {
  const window = maintenanceWindowAt(schedule, zone);
  if (!window) return null;

  const untilStart = window.start.getTime() - now.getTime();
  if (untilStart <= 0 || untilStart > leadMs) return null;

  return window;
}
