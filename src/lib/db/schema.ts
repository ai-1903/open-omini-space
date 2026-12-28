import { sql, type SQL } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/*
  相对路径而不是 `@/`：drizzle-kit 自己读这个文件，它的模块解析不一定认 tsconfig 的
  路径映射。`db/seed.ts` 出于同样的理由用相对路径。
*/
import {
  LINKER_REACHABILITY,
  LINKER_REVIEW_STATUSES,
  LINKER_RULE_LISTS,
} from "../linker/model";
import {
  LIVE_TEXT_MESSAGE_KINDS,
  LIVE_TEXT_PART_KINDS,
  LIVE_TEXT_STATUSES,
} from "../live-text/model";
import {
  ageRatingIds,
  customBannerTypeIds,
  mlDisclosureIds,
} from "../settings/content";
import { PAGE_APP_IDS } from "../settings/page-app";
import { commentStatusIds } from "../settings/comments";

/**
 * 「这一列不能只有空白」的判据。全库每一条 `*_not_blank` 都用它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么必须显式给出字符集
 * ══════════════════════════════════════════════════════════════════════════
 * `btrim(x)` **只去空格**，不去制表符与换行 —— 于是 `length(btrim(E'  \t\n ')) > 0`
 * 是**成立**的。一个标题只写一个换行就能过，而那条约束的名字叫 `*_not_blank`，
 * 它说的显然不是这个意思。
 *
 * 这不是推出来的：`scripts/probe-moment-constraints.sql` 里那个用例原本断言「只有空白
 * 的正文被拒绝」，第一次跑就红了。
 *
 * ── 收成一个函数，是因为它原来是散的 ────────────────────────────────────
 * 2026-09-11 之前，八条 `*_not_blank` 里有七条是 `length(btrim(x)) > 0`、只有 moments
 * 那条带了字符集（那一轮只动了瞬息，缺口是在别处发现的、当时按「不在本轮范围」记下了）。
 * 同一条短规则在八处长得不一样，下一个照着近处抄的人会抄到**错的那一条** —— 而抄错的
 * 表现是「约束还在、名字还一样、测试还是绿的」。
 *
 * ── 与校验层的关系 ──────────────────────────────────────────────────────
 * JS 的 `trim()` 顺带处理不换行空格（U+00A0）与全角空格（U+3000），所以**校验层仍然比
 * 这里严** —— 数据库是兜底，不是唯一防线。这个方向是安全的：数据库漏掉的，Zod 拦得住；
 * 反过来才会出事。
 *
 * ⚠️ **字符集写成 `E' \\t\\r\\n'`（JS 里双反斜杠）不要改成单个。** 这是一个 JS 模板
 * 字面量，`\t` 在**它**里面就已经被解释成一个真实的制表符 —— 于是生成出来的 `.sql`
 * 文件里躺着裸的控制字符，而不是 `\t` 这两个字符。功能上一样，但那个文件经不起任何
 * 一次行尾规范化：一个工具顺手把 CR 去掉，字符集就悄悄少一个字符，而约束还在、名字还
 * 一样、测试还是绿的。双反斜杠让 PostgreSQL 自己去解释它，语义于是成了文件里读得出来
 * 的一行字。
 */
function notBlank(column: AnyPgColumn): SQL {
  return sql`length(btrim(${column}, E' \\t\\r\\n')) > 0`;
}

/* -------------------------------------------------------------------------- */
/* app_meta                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Records when the schema was first provisioned. The home page reads it to
 * prove the full request → app → Postgres path works end to end.
 */
export const appMeta = pgTable("app_meta", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Human-readable label for this environment, e.g. "local". */
  environment: text("environment").notNull().default("local"),
  /** Free-form note, handy for confirming which migration last ran. */
  note: text("note"),
  provisionedAt: timestamp("provisioned_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* -------------------------------------------------------------------------- */
/* site_settings                                                              */
/* -------------------------------------------------------------------------- */

/**
 * How far a setting is allowed to travel.
 *
 * This replaced an `is_public` boolean, which could only say "browser-visible"
 * or "not". The four values distinguish cases the boolean conflated — most
 * usefully "the dashboard may read this" from "this may be serialised into a
 * client bundle", which are not the same permission.
 *
 * Only `public` is enforced today (it is the read filter for public pages); the
 * remaining three are all server-side-only, which is the safe default. The
 * finer per-registration-domain resolution arrives with the developer options.
 */
export const settingExposureEnum = pgEnum("setting_exposure", [
  "system",
  "private",
  "protected",
  "public",
]);

/**
 * 一项配置由谁写入。
 *
 * 与 `exposure` **不是**一回事，尽管两者常常一起出现：`exposure` 说的是这个值允许被谁
 * 读到，`owner` 说的是这个值由谁负责写。一个由系统写入的计数器完全可以同时是 `public`
 * 的 —— 访客读得到它，但后台不该有人手动去改它。把两件事挤进一列，将来就再也没有地方
 * 表达「可读但不可手改」。
 *
 * 三档的分工：
 *   - `custom` 由站主在本页维护。唯一可以手改值的一档。
 *   - `app`    由程序写入，且是**跨注册域**工作的那些程序 —— 一个把多个域的数据串起来
 *              的任务、一次迁移、一个同步器。它比 `system` 高一层：系统管的是自己的
 *              状态，app 管的是域与域之间的关系。
 *   - `system` 由站点系统自身读写（版本号、初始化标记一类）。
 *
 * 后两档在界面上同样是只读，区别只在**谁**在写；把它们分开是为了让读的人一眼看出这个
 * 值属于基础设施还是属于某个跑在它上面的程序。
 *
 * 只有自定义配置项用得到这一列。内置设置项的所有权由代码决定（写在注册表里），
 * 不需要在数据库里再存一份会与代码漂移的副本。
 */
export const settingOwnerEnum = pgEnum("setting_owner", [
  "custom",
  "app",
  "system",
]);

/**
 * Key/value site configuration.
 *
 * Values live in JSONB so a new ordinary setting never needs a migration —
 * add a key, done. Only settings that need indexing, sorting, or a foreign key
 * belong in a real column (see the note at the bottom of this file).
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  Secrets **do** live here now (站主 2026-09-11 拍板)
 * ══════════════════════════════════════════════════════════════════════════
 * 这张表上原来写着「Secrets do NOT belong here」—— 那条是上一版方案里的选择，现在
 * 不成立了。站主要的是「在后台点两下就能换验证码密钥」，而走环境变量意味着上服务器
 * 改文件、重启进程。
 *
 * 所以那张表的规则换成了：**密钥可以在这里，但它必须是一个只写字段**。
 * 具体由 `settingExposureEnum` 的 `private` 与控件类型 `secret` 共同保证 ——
 * 后者负责四件事：初值不给、渲染不回显、留空表示不修改、另有一个显式的清除信号。
 * 见 `lib/settings/registry.ts` 的 `SECRET_CONTROLS`。
 *
 * **代价是真实的，不是免费的**：密钥进数据库就等于进 `pg_dump` 的备份、进导出、
 * 进任何一次 `SELECT *`；另外 `dev_snapshot` 在开发模式打开时会把整张 `site_settings`
 * 复制一份，密钥也跟着复制。写在这里是为了让以后读这段的人知道它是**有意的**，
 * 不要「顺手修回去」。
 *
 * 别的密钥（数据库口令一类）仍然走环境变量 —— 那些不是这个后台该管的东西。
 */
export const siteSettings = pgTable(
  "site_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Dotted namespace, e.g. "site.title", "posts.perPage". */
    key: text("key").notNull(),
    /**
     * 注册域 —— 键名里属于「谁注册的」那一段，例如 `com.icerya`。
     *
     * ── 为什么必须单独存一份，而不是从 `key` 里切出来 ────────────────────
     * 因为注册域本身可以带点（反向域名写法 `com.icerya`）。在
     * `com.icerya.feature.flag` 里，「域名到哪儿结束」是不确定的：可以是 `com`，
     * 也可以是 `com.icerya`，还可以是 `com.icerya.feature`。切不出来就只能规定
     * 「域名只能有一段」——而那正好把反向域名这条最有用的约定排除掉了。
     */
    domain: text("domain").notNull().default(""),
    /**
     * The value. JSONB holds strings, numbers, booleans, objects, and arrays
     * alike, so no schema change is needed per setting.
     */
    value: jsonb("value").notNull(),
    /** Groups settings in the UI, e.g. "general", "appearance". */
    category: text("category").notNull().default("general"),
    /**
     * 自定义配置项的**值类型**：值按什么解析、用哪个控件编辑、在列表里怎么归类。
     * 取值是 `lib/settings/content.ts` 里 `VALUE_TYPES` 的 id。
     *
     * 内置设置项不用这一列 —— 它们的类型是 `control`，由注册表描述，不需要在数据库里
     * 再存一遍。这一列存在的理由只有一个：自定义项没有任何代码替它声明类型。
     */
    valueType: text("value_type").notNull().default("text"),
    /** 谁在写。`system` 表示由站点系统读写，界面上只读。见 `settingOwnerEnum`。 */
    owner: settingOwnerEnum("owner").notNull().default("custom"),
    /** Human-readable explanation shown in the dashboard. */
    description: text("description"),
    /**
     * Where this value may travel. Defaults to `private` — a setting has to opt
     * in explicitly before it can reach the browser.
     */
    exposure: settingExposureEnum("exposure").notNull().default("private"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // The uniqueness guarantee lives in the database, not just in the service
    // layer, so a race between two admins cannot create duplicate keys.
    uniqueIndex("site_settings_key_unique").on(table.key),
    index("site_settings_category_idx").on(table.category),
    // Every public read filters on this, so it earns its own index.
    index("site_settings_exposure_idx").on(table.exposure),
  ],
);

/**
 * 开发模式打开那一刻，整张 `site_settings` 的副本。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是「整表快照」，而不是「逐行暂存改动」
 * ══════════════════════════════════════════════════════════════════════════
 * 逐行暂存要解决的问题是「这条改动还没生效」，于是写入路径上每一个函数都得知道
 * 自己该写哪一层，读取路径上每一个函数都得知道该读哪一层 —— 而改名、删除这类操作
 * 各自还需要一个额外的标记来表达「这一行是要没的」，否则应用之后会留下一批无人
 * 认领的旧行。
 *
 * 换成快照之后，**写入路径一行都不用改**：开发模式期间的改动照旧写进
 * `site_settings`，和平时完全一样。变的只是「谁读得到」——
 *
 *   - 后台（管理员）：读 `site_settings`，也就是**工作副本**。改什么立刻看得见。
 *   - 前台与其他人：读这张快照，也就是**已发布的版本**。什么都不会变。
 *   - 应用：删掉快照。此后所有人读的都是 `site_settings`。
 *
 * 「丢弃」于是不需要写任何代码 —— 那张快照还在，工作副本连同它的改动一起被弃用。
 * 代价是快照存了整张表，而这个项目的设置项在几百条量级、每条几百字节，整表副本远
 * 小于一张图片。
 *
 * ── `rows` 为什么是一整块 JSONB 而不是照着 `site_settings` 再声明一遍列 ──
 * 那样就有两套列定义，而它们的差异只会是笔误：加一列而忘了另一张表，症状是「某些
 * 字段应用之后莫名其妙丢了」。快照是一份**整体**，它的用途只有两个（比对差异、
 * 或者整体丢弃），没有按列查询的需求，所以整块存取反而少一层会出错的地方。
 */
export const devSnapshot = pgTable("dev_snapshot", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** 快照里的 `site_settings` 行，按原列名存放。 */
  rows: jsonb("rows").notNull(),
  /** 打开开发模式的管理员名。仅用于显示。 */
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* -------------------------------------------------------------------------- */
/* 内容枚举                                                                    */
/* -------------------------------------------------------------------------- */

/*
  取值来自 `lib/settings/content.ts`，那里同时存着中文名、配色档位与前台文案。

  刻意不给 enum 加 `satisfies` 之类的一致性检查 —— 上面那个数组已经用
  `as [T, ...T[]]` 把取值钉死在类型上，改一边而另一边没跟上，`pgEnum` 这一行就是
  编译错误。这正是想要的效果。
*/

/** 适龄档位。见 AGE_RATINGS。 */
export const ageRatingEnum = pgEnum("age_rating", ageRatingIds);

/** 机器学习技术参与说明。见 ML_DISCLOSURES。 */
export const mlDisclosureEnum = pgEnum("ml_disclosure", mlDisclosureIds);

/** 自定义横幅的样式。见 CUSTOM_BANNER_TYPES。 */
export const customBannerTypeEnum = pgEnum(
  "custom_banner_type",
  customBannerTypeIds,
);

/* -------------------------------------------------------------------------- */
/* 媒体库                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 媒体分类。
 *
 * 是一张真表而不是一个枚举：站主将来要能自己加分类。种子脚本会写入
 * `MEDIA_COLLECTIONS` 里那三条，之后可以随时增删。
 *
 * `slug` 会被代码引用（例如「系统资源替换时自动删旧文件」这条规则只看 `system`），
 * 所以它是稳定的机器名；`label` 只用于界面，随便改。
 */
export const mediaCollections = pgTable(
  "media_collections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    label: text("label").notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").notNull().default(0),
    /**
     * 内置分类。标了 true 的不能从界面上删除 —— 删掉 `system` 会让设置页的上传直接
     * 无处可归，删掉 `album` 会让照片页失去默认归属。
     */
    isSystem: boolean("is_system").notNull().default(false),

    /**
     * 允不允许在这个分类里**主动上传**。
     *
     * `system` 与 `avatar` 是 false：它们装的是「别处的上传落下来的东西」—— 站点图标与
     * 背景来自后台设置页，头像来自用户在自己主页传的那一张。在媒体库里给它们摆一个上传
     * 按钮，等于说「你可以往这儿放东西」，而实际上放进去的东西不属于任何一个功能，
     * 也没有任何地方会引用它。
     *
     * 关掉之后这些分类仍然**可见可浏览**，只是没有上传入口 —— 读者需要知道磁盘上有什么，
     * 只是这件事不该由他们来做。
     */
    allowUpload: boolean("allow_upload").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("media_collections_slug_unique").on(table.slug)],
);

/**
 * 存储目标的访问形态。
 *
 * 私有读写：对象不可公开读，唯一入口是本站的两个读端点。
 * 公有读私有写：对象可公开读，写仍需凭据。
 *
 * 相册的照片只允许落在私有读写的目标上 —— 理由见 `docs/air-data.md` 第 4.2.3 节：
 * 相册走签名地址，而该链成立的前提是私有桶加唯一入口。
 */
export const storageAccessEnum = pgEnum("storage_access", [
  "private",
  "public-read",
]);

/**
 * 一个对象存储目标。一行一个。
 *
 * 为什么是多行而不是一份配置：单一配置下换一个桶，旧桶里的对象就再无配置指向的
 * 地方 —— 而桶里的对象还在、还在计费，却无路径能取回。多行之后，读取按顺序问遍
 * 所有启用目标。
 *
 * 本地存储不进本表：始终存在、始终可读、始终私有，无配置项，也无停用的理由。
 *
 * 只有 enabled，无删除入口：删掉一个仍有对象的行，其中对象就此失联 —— 正是上面要
 * 解决的问题换了个地方发生。`media.backend_id` 的外键用 restrict 把该约束钉在数据库上，
 * 不指望调用方记得。
 */
export const storageBackends = pgTable("storage_backends", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** 站主可读的名字，例如「主站 R2」。 */
  label: text("label").notNull(),
  /** 形如 `https://<账号ID>.r2.cloudflarestorage.com`。 */
  endpoint: text("endpoint").notNull(),
  bucket: text("bucket").notNull(),
  /** R2 必须为 `auto`。空值与 `us-east-1` 会别名过去。 */
  region: text("region").notNull().default("auto"),
  accessKeyId: text("access_key_id").notNull(),
  /**
   * 访问密钥的密文，形如 `enc:v2:<keyId>:<base64>`。
   *
   * 用密钥环直接封（`sealValue("data", …)`），不走设置项的 `secret` 控件：后者要求
   * 值是字符串，装不下多行。封印用的是蝴蝶锁所管的同一把 `data` 钥匙，因此保护级别
   * 与锁定行为完全一致。见 `docs/air-data.md` 第 4.4.2 节。
   */
  secretAccessKey: text("secret_access_key").notNull(),
  /** 桶内的前缀。留空即桶根。 */
  pathPrefix: text("path_prefix").notNull().default(""),
  /**
   * 公开文件链接的 CDN 基址，空串表示不用 CDN。
   *
   * 单独一列而不是在服务地址上做判断：对象存储服务地址与对外访问地址可以完全不同，
   * 前者用于签名请求，后者用于把对象路径交给任何持有人直接取用。填了本列之后，
   * 公开链接按「CDN 基址 + 桶内路径」拼接，不再暴露服务地址。
   */
  cdnUrl: text("cdn_url").notNull().default(""),
  access: storageAccessEnum("access").notNull().default("private"),
  /** 停用而不是删除。停用的目标不参与读写。 */
  enabled: boolean("enabled").notNull().default(true),
  /** 读写顺序。数字小的先问。 */
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * 媒体的来源维度。
 *
 * 取值只有两个：本站上传的字节，以及在别处、仅登记进文件管理的外部地址。
 * 用 pgEnum 而不是 text：该组取值是封闭的，加一个都要同时想清楚过滤与显示怎么改。
 *
 * 与 backendId 不是同一件事。backendId 回答「字节落在哪个存储目标」
 * （空值为本机盘），本列回答「该行是怎么来的」。外链行两者都固定为 external 与 null，
 * 所以判「本机存储」要两条一起看 —— 只看 backendId 会把外链显示成本机存储。
 */
export const mediaSourceIds = ["upload", "external"] as const;

export const mediaSourceEnum = pgEnum("media_source", mediaSourceIds);

/**
 * 一个上传的文件。
 *
 * ── 为什么要有这张表 ────────────────────────────────────────────────────
 * 在此之前上传只是「落盘 + 返回一个 URL」，磁盘上有什么、谁传的、多大的，数据库一概
 * 不知道。要做文件库（网格、详情、Alt、适龄），这些信息就得有个地方记。
 *
 * ── 注册发生在服务端，不是客户端 ────────────────────────────────────────
 * 尺寸与时长由浏览器在上传前探测（`<img>` 的 naturalWidth、`<video>` 的 duration ——
 * 浏览器本来就知道，服务端为此引一个图片解析库不值得），但**它们只是提交上来的建议
 * 值**，行本身的创建仍然在服务端完成。
 */
export const media = pgTable(
  "media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => mediaCollections.id, { onDelete: "restrict" }),
    /** 用户上传时的原始文件名。仅用于显示，绝不参与路径拼接。 */
    filename: text("filename").notNull(),
    /**
     * 后台自定义的显示名，空串表示沿用原始文件名。
     *
     * 与 filename 分开：原始文件名是下载时的落盘名，也是识别文件来源的线索；
     * 显示名只影响列表与选择器的标注。两件事合用一个字段时，改显示名就会改掉
     * 下载文件名，而下载名又是用户拿去存档的名字。
     */
    displayName: text("display_name").notNull().default(""),
    /** 公开可访问的路径，形如 `/uploads/site/<32位hex>.<ext>`。外链行则是原始地址。 */
    url: text("url").notNull(),
    /**
     * 该行是怎么来的：本站上传，还是在别处、仅登记进文件管理的外部地址。
     *
     * 与下一列 backendId 配合才说得清「文件在哪」：
     *   source='upload' + backendId=null    本机盘上的本站文件
     *   source='upload' + backendId 非空   某个存储目标里的本站文件
     *   source='external'                  字节不在本站，backendId 恒为空
     * 只看 backendId 的旧判据会把外链显示成「本机存储」，所以本轮把来源显式化。
     */
    source: mediaSourceEnum("source").notNull().default("upload"),
    /**
     * 字节所属的存储目标。空值为本地盘。
     *
     * 记录的理由有两个：图片选择器要按访问形态过滤 —— 不记录就只能逐条去问各个目标，
     * 一页几十张图就是几十次网络往返；删除时也不必猜。
     *
     * 外键用 restrict：仍有对象的目标不允许被删掉，只能停用。见 `storageBackends`
     * 上面一段。历史行为空，语义是本地，与「不管存量」的口径一致。
     */
    backendId: uuid("backend_id").references(() => storageBackends.id, {
      onDelete: "restrict",
    }),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),

    /*
      下面两组都由客户端探测后随上传提交，因此都可能为 null：视频的时长要等元数据
      加载，而有些格式（尤其是 SVG）根本没有固有尺寸。
    */
    /**
     * 占位图的哈希（ThumbHash），base64。**上传时自动算，不是手填的。**
     *
     * ══════════════════════════════════════════════════════════════════════
     *  为什么它在这一张表上，而不是像相册那样另有一条派生图链
     * ══════════════════════════════════════════════════════════════════════
     * 相册那边的 `gallery_photos` 有 `thumb_url` / `medium_url` 那一套，那是因为
     * **瀑布流要按比例排版**，非有真实尺寸不可。而占位哈希不需要任何文件、不生成
     * 任何派生图 —— 它只是把原图读一遍、算出二十来个字节。
     *
     * 所以它落在 `media` 上，跟着**所有**图片走：文章内图、封面、评论配图、头像，
     * 凡是从统一上传口进来的，都自动有。`gallery_photos` 自己那一列是同一件事的
     * 另一个副本，因为相册的入库路径不走这里。
     *
     * ⚠️ 可空，而且**要允许它空**：老文件（在这一列存在之前传的）没有它；
     * 非图片（视频、音频、附件）本来就不该有；以及算失败时（文件损坏、格式解不了）
     * 也不该让整个上传失败 —— 图已经落盘了，占位图是锦上添花。
     */
    thumbhash: text("thumbhash"),

    width: integer("width"),
    height: integer("height"),
    /** 视频时长，秒。图片为 null。用 `real` 而不是整数 —— 1.5 秒是合法的时长。 */
    durationSeconds: real("duration_seconds"),

    /** 无障碍替代文本。空串表示没有，理由同 `SocialEntry.icon`。 */
    alt: text("alt").notNull().default(""),
    ageRating: ageRatingEnum("age_rating").notNull().default("all"),

    /** 谁传的。系统初始化时的上传可能没有用户，所以可空。 */
    uploadedBy: uuid("uploaded_by").references(() => users.id, {
      onDelete: "set null",
    }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // 一个 URL 只该有一行。文件名是 16 字节随机串，重复只可能是重复登记。
    uniqueIndex("media_url_unique").on(table.url),
    index("media_collection_idx").on(table.collectionId),
    index("media_created_at_idx").on(table.createdAt),
    // 适龄内容在列表里要能被筛出来，也得能按它排序。
    index("media_age_rating_idx").on(table.ageRating),
  ],
);

/* -------------------------------------------------------------------------- */
/* 分类与标签                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 文章分类。一棵自引用的树。
 *
 * 用 `parentId` 而不是物化路径或左右值：分类的数量级是几十到几百，一次全量读出在内存
 * 里拼树足够快，而物化路径要多维护一列、左右值每次插入都要改一批行。真到了几千个分类
 * 再换不迟。
 *
 * ── 环 ──────────────────────────────────────────────────────────────────
 * 数据库只挡得住「自己是自己的父级」这一种（下面那条 CHECK）。更长的环（A→B→C→A）
 * 需要在服务层遍历祖先链来挡 —— 那是 `services/categories.ts` 的职责，因为 SQL 里
 * 表达它要么递归 CTE 要么触发器，都不如一个几十行的函数清楚。
 */
export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    /**
     * 父分类。null 表示这是一个顶层分类。
     *
     * 自引用外键必须写成回调并标注 `AnyPgColumn`：不标注的话类型推断会绕回自己，
     * TypeScript 直接报循环引用。
     *
     * `set null` 而不是 `cascade`：删掉一个父分类时，它的子分类被**提升为顶层**，
     * 而不是跟着一起消失。静默删掉一整棵子树、连带那些文章的分类归属，是这里最不该
     * 成为默认的行为。
     */
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "set null",
    }),
    sortOrder: integer("sort_order").notNull().default(0),
    /**
     * 系统分类。标了 true 的不允许删除。
     *
     * 与 `media_collections.is_system` 是同一套语义：**代码拥有这条数据**，seed 每次
     * 对账覆盖它的名字与说明，站主要用自己的文案应该新建一个分类。
     *
     * 这一条尤其不能删 —— 它是「无分类文章」的兜底归属（见迁移 0015 与
     * `services/article-placement.ts`）。删掉之后，那些文章会第二次变成孤儿，
     * 而这一次没有任何地方能把它们接住。
     */
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("categories_slug_unique").on(table.slug),
    index("categories_parent_idx").on(table.parentId),
    check("categories_name_not_blank", notBlank(table.name)),
    check(
      "categories_not_self_parent",
      sql`${table.parentId} IS NULL OR ${table.parentId} <> ${table.id}`,
    ),
  ],
);

/**
 * 文章标签。
 *
 * `usageCount` 是一列**缓存**，不是真相 —— 真相是 `article_tags` 里有几行。它存在的
 * 理由是标签列表要按使用频率排序，而那不该每次去 COUNT 一张关联表。
 *
 * `services/tags.ts` 在任何一次挂载或摘除之后都**重新算一遍**，而不是做 +/- 1。理由：
 * 增量维护会在任何一次异常路径（事务回滚、并发、手工改库）之后永久偏掉，而重算只是
 * 多扫几行 —— 这个规模下代价可以忽略，换来的是「这一列永远等于 COUNT(*)」这个不变量。
 */
export const tags = pgTable(
  "tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    usageCount: integer("usage_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    /*
      按小写唯一，而不是直接唯一列。中文标签没有大小写问题，但英文标签有 ——
      「Next.js」与「next.js」在两个作者手里是不同的写法，指同一个标签。唯一索引建在
      `lower(name)` 上，查重与插入冲突目标都走它。
    */
    uniqueIndex("tags_name_lower_unique").on(sql`lower(${table.name})`),
    index("tags_usage_count_idx").on(table.usageCount),
    check("tags_name_not_blank", notBlank(table.name)),
  ],
);

/* -------------------------------------------------------------------------- */
/* articles                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 正文在库里用什么表示。
 *
 * `markdown` 是引入富文本编辑器之前写下的内容，`lexical` 是之后的。
 *
 * 这个列存在的唯一理由，是让「读到一份 Markdown」有**确定**的行为。没有它的话，
 * 渲染层只能去猜一段文本是不是 JSON —— 猜错的失败方式是整个页面的正文变成一串
 * 转义过的 JSON 源码，而那看起来像数据损坏，不像格式不匹配。
 *
 * 📌 它与「用户手上的正文」无关，是**存储表示**：对外（契约、前台、搜索）
 * 一律是 Markdown，投影发生在取数层。
 */
export const contentFormatEnum = pgEnum("content_format", [
  "markdown",
  "lexical",
]);

export const articleStatusEnum = pgEnum("article_status", [
  "draft",
  "published",
]);

/**
 * 文章可以采用的许可协议。
 *
 * ⚠️ 存的是**稳定的标识符**，不是文案。协议全名与那句说明由 `lib/license.ts` 按它
 * 映射出来 —— 改了那句说明不该动数据，而两处各存一份的话，改了文案就得回填历史行。
 *
 * 📌 「保留所有权利」与「公共领域」也在这一列里，它们不是 CC 协议：这一列的语义是
 * 「这一篇怎么授权」，而不是「它用哪一份 CC」。
 */
export const articleLicenseEnum = pgEnum("article_license", [
  /** 不附声明。**出厂值** —— 与那个布尔列此前的默认值（false）是同一个意思。 */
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
]);

/**
 * A Markdown article.
 *
 * `content` stores the original Markdown, never rendered HTML — the HTML is
 * produced at render time so the source stays editable and diffable.
 */
export const articles = pgTable(
  "articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    /** URL identifier. Unique across all articles, enforced by index below. */
    slug: text("slug").notNull(),
    /** Optional summary for list pages and meta descriptions. */
    excerpt: text("excerpt"),
    /*
      SEO 那一组。

      ⚠️ 它们与 `excerpt` 是**两件事**，不是同一份数据的两个名字。

      `excerpt` 是**站内**的引子 —— 它出现在列表页、出现在正文上方那叠提示里，
        读者看得到。
      `seoTitle` / `seoDescription` 是**给站外**的 —— 搜索引擎与分享卡片读的是
        它们，读者在站内一个字都看不到。

      合成一份的代价是：想让分享卡片上的描述与列表页的引子不一样时，做不到。
      而那恰恰是最常见的需求（列表里可以写「继续读下去」，搜索结果里不能）。
    */
    /** 页面标题。留空时由「文章标题 + 站点名」拼出来。 */
    seoTitle: text("seo_title"),
    /** 页面描述。留空时由摘要、再由正文首段兜底。 */
    seoDescription: text("seo_description"),
    /** Markdown source. */
    content: text("content").notNull(),
    /** `content` 的存储表示，见 `contentFormatEnum`。 */
    contentFormat: contentFormatEnum("content_format")
      .notNull()
      .default("markdown"),
    status: articleStatusEnum("status").notNull().default("draft"),
    /**
     * When the article was published. NULL while it is a draft.
     *
     * Policy (kept consistent in the service layer and enforced by a CHECK
     * below): publishing sets this if it is unset; reverting to draft clears
     * it. That makes "a draft has no publish date" a database-level invariant
     * rather than a convention, so the public query can rely on it.
     */
    publishedAt: timestamp("published_at", { withTimezone: true }),

    /* ---------------------------- 展示与声明 ---------------------------- */

    /**
     * 封面。指向媒体库里的一个条目，图片或视频都行。
     *
     * 用外键而不是直接存 URL：媒体表那一行带着宽度、时长与适龄档位，而封面要按适龄
     * 打遮罩、要按宽高比排版，这些都得读得到。存 URL 的话每渲染一次封面就要再查一次
     * 媒体表，且查不到时无从判断是「没有封面」还是「被删了」。
     *
     * `set null` 而不是 `cascade`：媒体被删掉时该做的是让文章退回无封面，而不是把
     * 整篇文章删掉。
     */
    coverMediaId: uuid("cover_media_id").references(() => media.id, {
      onDelete: "set null",
    }),

    /**
     * 这一篇采用的许可协议。`"none"` 表示正文底部不附声明。
     *
     * ⚠️ 它取代了原来那个布尔列（`show_license`，已在迁移里删除）。「附不附声明」与
     * 「附哪一份」是同一个问题的两面，分两列的话会出现「附了声明、但不知道是哪一份」
     * 这种状态 —— 而那时只能靠一个没人记得的隐含约定（「布尔为真就一律
     * CC BY-NC-SA」）来兜。
     *
     * 迁移里做了回填：原来为真的行全部落到 `cc-by-nc-sa` —— 那是当时**唯一**写得出来
     * 的那一份（渲染是写死的）。所以回填不是猜的，是把那个隐含约定写明。
     */
    license: articleLicenseEnum("license").notNull().default("none"),

    /** 是否给访客叠一层 IP / 用户名水印。 */
    watermark: boolean("watermark").notNull().default(false),

    /* ------------------------------- 置顶 ------------------------------- */

    isPinned: boolean("is_pinned").notNull().default(false),
    /**
     * 置顶等级。**值越小等级越高**，可以为负 —— 负数是「比所有正数都更靠前」的位置，
     * 留给真正需要顶到最前面的那几篇。
     */
    pinLevel: integer("pin_level").notNull().default(0),

    /* ----------------------------- 有效期 ------------------------------- */

    /**
     * 文章有效期。到点之后前台在标题下方显示一条「可能已过期」的提示。
     *
     * 它只是一条提示，**不影响可见性** —— 过期的文章照样能打开。这一点是刻意的：
     * 「内容可能过时」和「不该被看到」是两回事，而后者已经有 `status` 在管。
     */
    expiresAt: timestamp("expires_at", { withTimezone: true }),

    /* --------------------------- 分级与声明 ----------------------------- */

    ageRating: ageRatingEnum("age_rating").notNull().default("all"),
    mlDisclosure: mlDisclosureEnum("ml_disclosure")
      .notNull()
      .default("original"),
    /** `mlDisclosure` 选「自定义」时的那段话。其余档位为空串。 */
    mlDisclosureCustom: text("ml_disclosure_custom").notNull().default(""),

    /**
     * 自定义横幅。`{ type, content }`，内容为空时前台不渲染。
     *
     * 放在 JSONB 而不是两个真列里：它是一整块要么全有要么全无的可选内容，从来不参与
     * 筛选或排序，也不需要单独索引 —— 正是这个文件末尾那条规则说的「长尾」。
     */
    customBanner: jsonb("custom_banner").$type<{
      type: (typeof customBannerTypeIds)[number];
      content: string;
    }>(),

    /* ------------------------------- 计数 ------------------------------- */

    /**
     * 观看次数。文章被打开一次加一，**不去重** —— 刷新、重复访问都再计一次。
     *
     * 增长路径只有一条：访客的浏览器在页面挂载后发一次匿名信标（见
     * `actions/views.ts`）。刻意**不**在服务端渲染时自增：文章页的详情由
     * `get(ARTICLE, slug)` 取，它在 `generateMetadata` 与页面体里各调一次（`cache()`
     * 让它只查一次库，但那仍是一次**渲染**），而且列表页的 `<Link>` 会预取文章页 ——
     * 服务端计数会把这些没有读者的渲染全算成观看。
     */
    viewCount: integer("view_count").notNull().default(0),

    /**
     * 点赞数。**当前不参与点赞、排序或任何展示逻辑** —— 它只是一个先建好的计数位，
     * 等点赞功能成形时再接入。
     *
     * 之所以把这句话写在列上，是因为这个项目已经吃过一次亏：`devMode.enabled` 那个
     * 只写不读的设置，因为没有任何读取方，它说「开着」而实际已经关了这件事永远不会
     * 被发现。**没有读取方的字段必须写明它当前不参与什么**，否则迟早有人把它当成权威。
     *
     * 真接入时，写入要照 `viewCount` 用原始 SQL 表达式自增，不要用字面值 set。
     */
    likeCount: integer("like_count").notNull().default(0),

    /**
     * Low-frequency, non-critical extension data. Deliberately NOT used for
     * anything that needs indexing or filtering — those get real columns.
     */
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("articles_slug_unique").on(table.slug),
    index("articles_status_idx").on(table.status),
    index("articles_published_at_idx").on(table.publishedAt),
    // The public list query is `status = 'published' ORDER BY published_at
    // DESC`, so a composite index serves both the filter and the sort.
    index("articles_status_published_at_idx").on(
      table.status,
      table.publishedAt,
    ),
    /*
      置顶之后的排序是「先置顶的（按 pin_level 升序），再按发布时间倒序」。这条索引
      覆盖前一半：置顶的通常只有几篇，剩下的顺序仍然交给上面那条复合索引。
    */
    index("articles_pinned_idx").on(
      table.status,
      table.isPinned,
      table.pinLevel,
    ),
    // 「哪些文章快到期了」是后台列表与回填脚本要扫的。
    index("articles_expires_at_idx").on(table.expiresAt),

    // Blank titles and bodies are rejected by the database, not only by Zod.
    // 「空白」的判据见文件开头的 `notBlank()` —— 普通的 `btrim(x)` 只去空格，
    // 一个只含换行的标题在它眼里是**非空**的。
    check("articles_title_not_blank", notBlank(table.title)),
    check("articles_content_not_blank", notBlank(table.content)),

    // Keeps published_at and status from ever disagreeing.
    check(
      "articles_published_at_consistent_with_status",
      sql`(${table.status} = 'published' AND ${table.publishedAt} IS NOT NULL)
          OR (${table.status} = 'draft' AND ${table.publishedAt} IS NULL)`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* 文章与分类 / 标签 / 关联阅读的关系表                                          */
/* -------------------------------------------------------------------------- */

/*
  三张纯连接表。都用复合主键而不是自增 id —— 一个 (文章, 分类) 对本来就不该出现两次，
  用主键表达这条约束，比再加一个唯一索引干净。

  ── 为什么关联阅读不是 articles 上的一个 uuid 数组 ──────────────────────
  数组列没有引用完整性：被关联的文章删掉之后，数组里会留一个指向不存在文章的 id，
  每次渲染都得自己过滤。用连接表则由外键级联删除，读出来的一定是存在的文章。
*/

export const articleColumnStatusEnum = pgEnum("article_column_status", ["draft", "published"]);

export const articleColumns = pgTable("article_columns", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  coverUrl: text("cover_url"),
  status: articleColumnStatusEnum("status").notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
}, (table) => [
  uniqueIndex("article_columns_slug_unique").on(table.slug),
  index("article_columns_status_slug_idx").on(table.status, table.slug),
  check("article_columns_revision_positive", sql`${table.revision} > 0`),
]);

export const articleColumnEntries = pgTable("article_column_entries", {
  columnId: uuid("column_id").notNull().references(() => articleColumns.id, { onDelete: "cascade" }),
  articleId: uuid("article_id").notNull().references(() => articles.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
}, (table) => [
  primaryKey({ columns: [table.columnId, table.articleId] }),
  unique("article_column_entries_position_unique").on(table.columnId, table.position),
  index("article_column_entries_article_idx").on(table.articleId),
  check("article_column_entries_position_nonnegative", sql`${table.position} >= 0`),
]);

export const articleCategories = pgTable(
  "article_categories",
  {
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    /*
      分类用 `cascade` 而不是 `restrict`：删掉一个分类应当把文章从它里面摘出来，而不是
      让删除失败。文章本身不受影响 —— 这正是「在文章编辑器移除文章分类，不影响分类本身
      被移除」那句话的另一面。
    */
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.articleId, table.categoryId] }),
    // 「这个分类下有哪些文章」要靠它，主键的方向反着用不上。
    index("article_categories_category_idx").on(table.categoryId),
  ],
);

export const articleTags = pgTable(
  "article_tags",
  {
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.articleId, table.tagId] }),
    /*
      这条索引是 `refreshTagUsage()` 用的：它按 tag_id 数行数。没有它，每篇文章每摘掉
      一个标签都要全表扫一遍。
    */
    index("article_tags_tag_idx").on(table.tagId),
  ],
);

/**
 * 关联阅读。
 *
 * 有方向：A 关联 B 不代表 B 关联 A。这不是疏漏 —— 关联是作者对「读完这篇该看什么」
 * 的编辑判断，它天然是单向的。
 */
export const articleRelated = pgTable(
  "article_related",
  {
    articleId: uuid("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    relatedId: uuid("related_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    /** 作者排的顺序。列表按它升序渲染。 */
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.articleId, table.relatedId] }),
    index("article_related_related_idx").on(table.relatedId),
    // 自己关联自己没有意义，在数据库层面挡掉。
    check("article_related_not_self", sql`${table.articleId} <> ${table.relatedId}`),
  ],
);

/* -------------------------------------------------------------------------- */
/* essays                                                                     */
/* -------------------------------------------------------------------------- */

export const essayStatusEnum = pgEnum("essay_status", ["draft", "published"]);

/**
 * 随笔的专题。
 *
 * 与 `categories` 分开：文章的层级分类是给一个会不断生长的目录用的，随笔是低频、
 * 逐篇读的内容，它需要的是一组平铺的集合，而不是一棵要在列表里展开层级的树。
 * 分开之后两者的取舍互不影响。
 */
export const essayTopics = pgTable(
  "essay_topics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),

    /**
     * 一句话描述。列表与卡片上用。
     *
     * 默认空串而不是可空：这里的「没有描述」与「描述是空的」是同一件事，而两列表示
     * 同一件事的话，每一个读取处都要同时处理 `null` 与 `""` 两种「没有」。
     */
    description: text("description").notNull().default(""),

    /**
     * 详细介绍，Markdown。专题页上那段长文。
     *
     * 这个**可空**，与 `description` 不同：它是一段可以有也可以完全没有的内容，
     * 而空串在这里会让人以为「作者写了一个空介绍」。
     */
    introduce: text("introduce"),
    /** `introduce` 的存储表示，见 `contentFormatEnum`。 */
    introduceFormat: contentFormatEnum("introduce_format")
      .notNull()
      .default("markdown"),

    /** 图标。存什么形式（emoji 字符、图标名、还是一段 URL）留给站主定。 */
    icon: text("icon"),

    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("essay_topics_slug_unique").on(table.slug),
    index("essay_topics_sort_idx").on(table.sortOrder),
    check("essay_topics_name_not_blank", notBlank(table.name)),
  ],
);

/**
 * 随笔：介于文章与动态之间的中长篇非正式文稿，是独立于 `articles` 的第三种内容类型。
 *
 * 不做成 `articles` 上的一个 `type` 取值，是因为两者的叙事节奏不同：文章有摘要、
 * 分类树、关联阅读、有效期与年龄分级，随笔只有标题、正文、心情、天气、书签与专题。
 * 压进一张表意味着每一处读取都要先判断类型，而两边的字段只会越差越多。
 *
 * `mood` 与 `weather` 是自由文本而非枚举：它们是写作时留下的语气标记，值域应当由
 * 当时的写法决定，而不是在这里预先列举出来。
 */
export const essays = pgTable(
  "essays",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    /*
      随笔原本没有摘要这一列 —— 它的页面描述是渲染时从 `plainText` 现裁的
      （见 essays/[slug]/page.tsx 里那段说明）。

      现在补上，是为了让两个编辑器的设置面板长得一样：文章有摘要框、随笔没有的话，
      写随笔的人会以为那个框漏了。留空时行为不变，仍然现裁。

      SEO 那两列与文章表里的同名同义，理由见那边。
    */
    /** 摘要。留空时由正文首段现裁。 */
    excerpt: text("excerpt"),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    content: text("content").notNull(),
    /** `content` 的存储表示，见 `contentFormatEnum`。 */
    contentFormat: contentFormatEnum("content_format")
      .notNull()
      .default("markdown"),

    status: essayStatusEnum("status").notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),

    mood: text("mood"),
    weather: text("weather"),
    bookmark: boolean("bookmark").notNull().default(false),

    /**
     * 点赞数。
     *
     * ⚠️ 它与 `likes` 那张行表是**同一个事实的两个来源**，由「插一行」与「加一」
     * 写在同一个事务里保持一致，有一条对账探针钉着。见 `likes` 表那段。
     *
     * 📌 文章与瞬息早就有这一列（迁移 0014 与 0022），随笔此前一个计数列都没有 ——
     * 「点赞实装到文章、瞬息、随笔」这条要求里，随笔是唯一需要新列的。
     */
    likeCount: integer("like_count").notNull().default(0),

    /**
     * 浏览量。
     *
     * 与 `articles.view_count` 逐条相同，包括一个最重要的取舍：计数发生在浏览器，
     * 一次详情页访问加一，同一访客短时间内重复访问不去重。所以该数只反映
     * 「被打开过多少次」，不反映「有多少人看过」。
     *
     * 写入必须用原始 SQL 表达式自增，不能读出再写回：后者的并发会丢更新，
     * 两万次观看可能只涨到几千。
     */
    viewCount: integer("view_count").notNull().default(0),

    /*
      收件人与发件人。

      ⚠️ 它们是**作者自己写的自由文本**，不是系统按某个人设填上去的。这一点是它们
      成立的全部理由 —— 一封由系统写「TO: 你 / FROM: 站主」的信是假装的仪式感，
      读两遍就会发现那里没有真信息；而作者写下「寄给三年后的自己」是真的写了。
    */
    recipient: text("recipient"),
    sender: text("sender"),

    /*
      私密访问。两列必须一起读，只看 `isPrivate` 是不够的：

      | isPrivate | privatePasswordHash | 非发布者看到什么 |
      |---|---|---|
      | false     | （必为 null）        | 正常可见 |
      | true      | null                | **完全没有这一篇** —— 列表里没有，直连 URL 也是 404 |
      | true      | 有值                | 401，以及一个密码门；输对了才读得到正文 |

      「没有密码的私密」刻意**不是** 401：没有可以解开的东西时，承认它存在本身就是
      泄漏。那种行由 `lib/data/adapters.ts` 的可见性过滤挡在 SQL 层，根本查不出来。
    */
    isPrivate: boolean("is_private").notNull().default(false),
    privatePasswordHash: text("private_password_hash"),

    topicId: uuid("topic_id").references(() => essayTopics.id, {
      onDelete: "set null",
    }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("essays_slug_unique").on(table.slug),
    index("essays_status_idx").on(table.status),
    index("essays_published_at_idx").on(table.publishedAt),
    index("essays_status_published_at_idx").on(table.status, table.publishedAt),
    index("essays_topic_idx").on(table.topicId),
    check("essays_title_not_blank", notBlank(table.title)),
    check("essays_content_not_blank", notBlank(table.content)),
    check(
      "essays_published_at_consistent_with_status",
      sql`(${table.status} = 'published' AND ${table.publishedAt} IS NOT NULL)
          OR (${table.status} = 'draft' AND ${table.publishedAt} IS NULL)`,
    ),
    /*
      不私密时不许留着密码哈希。

      防的是「取消私密、但哈希还在行里」这种自相矛盾的状态：它不会当场出错，只会在
      下一次有人把这篇改回私密时**悄悄沿用一个谁都不记得的旧密码** —— 而那意味着
      作者以为设了新密码，实际生效的是旧的。
    */
    check(
      "essays_private_password_requires_private",
      sql`${table.isPrivate} OR ${table.privatePasswordHash} IS NULL`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* users                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 个人签名的长度上限。
 *
 * ⚠️ 它与 users 表上那条 `users_signature_length` 是**同一个数**，所以只写在这里一处
 * —— 校验 schema（`lib/validation/auth.ts`）与那条 CHECK 都引用它。两处各写一个
 * 数字的话，改了一个之后另一个仍然放行，而那时数据库会拒掉一个界面认为合法的值。
 */
export const MAX_SIGNATURE_LENGTH = 200;

/*
 账号状态。五档，含义见 `lib/auth/user-status.ts` —— 该文件是唯一登记处语义与
 界面文案的登记处，登录判定与后台界面都从其取。

 加一档要同时改三处：该枚举、`user-status.ts` 的登记表、以及登录/会话
 判定里对该状态的处理。`pnpm check:identity` 管不到此类跨层一致性，改动时
 自身核对。
*/
export const userStatusEnum = pgEnum("user_status", [
  "active",
  "pending",
  "suspended",
  "banned",
  "deleted",
]);

export const userRoleEnum = pgEnum("user_role", [
  "admin",
  "editor",
  "user",
]);

/**
 * 用户的性别。
 *
 * `undisclosed` 是默认值，也是唯一一档「不披露」：OIDC 的 `gender` claim 在它上面
 * 会被**整个省略**，而不是发一个空串或发一个 `"undisclosed"` 的值 —— claim 缺席
 * 就是「没有这个信息」，而发出去的任何值都会被接入方当成一个真值渲染出来。
 * 见 `app/api/identity/oauth/userinfo/route.ts`。
 */
export const userGenderEnum = pgEnum("user_gender", [
  "male",
  "female",
  "undisclosed",
  "self_described",
]);

/**
 * 用户账号。
 *
 * 标识符分了三种，各有明确用途：
 *
 * - `uid`     本地可读编号，从 100000001 起。可口头传达、可写进 URL。
 * - `ssoId`   站点无关的随机字符串，留给未来的统一登录。任何新站点都应该用它
 *             来识别同一个人，而不是 uid 或 username —— 后两者在别处可能已被
 *             占用或含义不同。现在不参与鉴权，只是先把身份锚点固定下来。
 * - `username` / `email`  登录与展示用，各自唯一（大小写不敏感）。
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /**
     * 可读的本地编号，从 100000001 开始。
     *
     * 起点设在高位是为了把本地编号和将来统一认证下发的编号区分开 —— 一眼
     * 就能看出 `100000001` 是本机分配的，`42` 之类则是全局账号。IDENTITY 序列
     * 不接受自定义起点，因此用 `START WITH` 显式指定。
     */
    uid: integer("uid").notNull().generatedAlwaysAsIdentity({
      startWith: 100000001,
    }),

    /**
     * 跨站点的统一身份标识，为将来的 SSO 预留，当前不参与鉴权。
     *
     * 类型是 uuid（而非 text）：将来接统一认证时，标识符由认证服务生成，
     * 但格式约定为 UUID，数据库层面就用正确的类型表达它。
     */
    ssoId: uuid("sso_id").notNull().defaultRandom(),

    /**
     * 「尽快绑定统一身份账户」的截止时间。**只在从站模式下有值。**
     *
     * ── 什么时候被写 ───────────────────────────────────────────────────────
     * 站长把本站切成从站之后，老用户**首次登录时**写入 = 登录时刻 + N 天
     * （N 由站长在从站设置里配）。宽限期内只弹一个**可关闭**的提醒；到期之后
     * 弹**不可关闭**的窗，并且服务端开始拒绝该用户的写操作。
     *
     * ── 为什么不用 `status` 表达「冻结」 ────────────────────────────────────
     * 被冻结的用户**必须还能登录** —— 否则他看不到绑定提示，也就永远绑不上。
     * 所以 `user_status` 枚举不动：这个状态说的不是「能不能进来」，而是
     * 「进来之后能做什么」。
     *
     * ── 为什么这里不存「绑定了没有」 ────────────────────────────────────────
     * 那由 `identity_links` 有没有对应行决定。再存一个布尔列的话两者迟早不一致，
     * 而那时没有任何判据能说清谁是对的。
     */
    bindingDeadline: timestamp("binding_deadline", { withTimezone: true }),

    /**
     * 用户**申请注销**的时刻。**只在冷静期内有值。**
     *
     * ── 它表达什么 ─────────────────────────────────────────────────────────
     * 非空 = 这个账号处于注销冷静期。到期时刻**不存**，由这个值加冷静期天数
     * （`DELETION_GRACE_DAYS`）算出来。
     *
     * ⚠️ **为什么只存一列、不存「什么时候真删」**：冷静期天数是一个常量，哪天
     * 管理员要将该值从 14 天改成 30 天，只该改该处。存两列的话，改天数就得回头
     * 重算所有历史行 —— 而重算这件事没有任何判据能验证它做对了，只会留下两种
     * 互不相同的算法各自算出来的一批数据。
     *
     * ── 什么时候被清掉 ─────────────────────────────────────────────────────
     * **登录时自动取消**（管理员定的规则）。落点在 `createSession()` —— 它是所有
     * 登录路径的唯一出口，所以新加一条登录路径时不需要记得处理它。理由与紧挨着的
     * `ensureBindingDeadline()` 完全一样。
     *
     * ── 为什么不复用 `status` ──────────────────────────────────────────────
     * 与 `binding_deadline` 上面那段同一条：`user_status` 说的是「能不能进来」，
     * 而冷静期里的人**必须能进来** —— 否则他既看不到提示，也没法反悔。这一列说的是
     * 「进来之后会发生什么」。
     */
    deletionRequestedAt: timestamp("deletion_requested_at", {
      withTimezone: true,
    }),

    username: text("username").notNull(),
    email: text("email").notNull(),

    /*
      `email` 的两列密文与索引（批次 2）。

      · `email_enc`：`enc:v2:data:N:` 密文，读的时候解开；
      · `email_index`：盲索引值（HMAC，不可逆），唯一索引建在其上面。

       `email_index` 为什么必须存在：加密之后 `lower(email) = ?` 比较不了明文
      （同一个明文的密文每次都不同），于是等值查找与唯一性都只能建在索引值上。
      其泄露等值模式，属该条路的固有代价 —— 见 lib/keyring/blind-index.ts。

       两列都可空，而且过渡期的读法有两段：先按索引查，未命中再按旧明文列
      查 —— 未回填的行（`email_index` 为空）必须照旧能登录、能找到。
    */
    emailEnc: text("email_enc"),
    emailIndex: text("email_index"),

    /**
     * 这个地址**什么时候被确认过**。没验证过就是 NULL。
     *
     * ── 为什么是时刻而不是布尔 ────────────────────────────────────────────
     * 「他什么时候验的」在排查时有用（比如「这个人注册当天就验了，后来换了邮箱」），
     * 而布尔把那一刻丢掉了 —— 存时刻不比存布尔贵，但事后补不回来。
     *
     * ── 换了邮箱之后这一列会变 ────────────────────────────────────────────
     * 换地址时把它清回 NULL、等新地址验过了再写新的那个时刻。**不清的话**，一个
     * 从没验过新地址的账号会带着旧地址的验证记录继续通过「强制验证」那一关 ——
     * 而那正是那个开关要挡的事。见 `services/users.ts` 的 `setUserEmail()`。
     *
     * ⚠️ 与 `status` 是两件事：这一列说「邮箱确认过没有」，`status` 说「这个账号
     * 能不能用」。一个没验邮箱的账号照常能登录（除非站主开了强制那一档），
     * 而他能不能登录不由这一列决定。
     */
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),

    nickname: text("nickname").notNull(),

    /**
     * 头像路径，形如 /uploads/avatars/<userId>/<file>。
     * 按用户分目录存储，见 `lib/services/avatars.ts`。
     */
    avatarUrl: text("avatar_url"),

    /**
     * scrypt 派生的口令散列，编码为 `scrypt$N$r$p$salt$hash`。
     *
     * 用 Node 内置的 crypto 而非 argon2/bcrypt：本项目在容器里构建，避免为
     * 原生模块再引入一套编译依赖。参数都写在字符串里，因此日后调参不影响
     * 旧口令的校验。
     *
     * ── 为什么这一列是可空的（2026-09-12 起） ──────────────────────────────
     * 统一身份中心接进来之后会有**纯 OIDC 用户**：身份由 iCe ID 持有，本站
     * 根本没有、也不需要他的口令。原先的 NOT NULL 会让这类用户插不进来 ——
     * 这是现有结构里**唯一**挡住统一登录的地方。
     *
     * ⚠️ 可空**不等于可以没有密码**：走本地口令登录的用户仍然必须有一条散列。
     * 那条保证在写入路径（`services/users.ts`）与校验层（`validation/auth.ts`），
     * **不在这张表的约束上**。所以「这一列可空」这件事本身不构成任何放行。
     */
    passwordHash: text("password_hash"),

    /*
      口令散列的密文（第三批）。散列列与密文列同时存在，过渡期双写：

        · 写入端两份都写（services/users.ts 的三处写入点）；纯 OIDC 用户两列都是
          NULL —— 「无本地口令」该语义由两列都为空表达。
        · 读取端只认以 enc:v2: 开头的值：是密文就解开，否则按明文散列用并告警
          （回填窗口内旧行仍是明文）。判据与该四个分支写在
          services/user-protected-fields.ts 的 openPasswordHash()。
        · 全部可空：NULL 表示无本地口令，不是「空口令」。

       scrypt 散列本身已经不可逆，该列加的是离线爆破该层：库被单独拿走
      时，攻击者手上无可爆破的对象（要破 AES-256-GCM）。
    */
    passwordHashEnc: text("password_hash_enc"),

    status: userStatusEnum("status").notNull().default("active"),
    role: userRoleEnum("role").notNull().default("user"),

    /**
     * 会员等级。**目前所有用户都是 `"0"`，没有任何代码读它。**
     *
     * ── 为什么是字符串，而不是整数 ──────────────────────────────────────────
     * 因为它将来要表达的不只是「第几档」：等级可能来自订阅、可能来自赠送、也可能来自
     * 某个外部体系，而用一个字符串就能让这些来源各自写自己的标识（`"0"`、`"plus"`、
     * `"pro-2026"`）而不必先约好一套数字。整数的麻烦在于它看起来有顺序，于是迟早有人
     * 写 `member_lv > 1` 这种判断 —— 而那要等到等级体系真的定下来才知道对不对。
     *
     * 默认 `"0"` 表示「非会员」，且**将来加档位时不必回填**：空着与 `"0"` 是同义的，
     * 而默认值保证不会出现 NULL。
     *
     * ── 这条注释为什么必须存在 ──────────────────────────────────────────────
     * 这个项目已经吃过一次亏：`devMode.enabled` 那个只写不读的设置，因为没有任何地方读
     * 它，「它说开着而实际已关」这件事永远不会被发现。**一个还没有读取方的列必须写明它
     * 当前不参与什么**，否则迟早有人把它当成权威。目前没有读取方，也没有写入方 ——
     * 注册与 OOBE 都不给它赋值，走默认值。
     */
    memberLv: text("member_lv").notNull().default("0"),

    /* ------------------------- 公开主页显示什么 ------------------------- */

    /**
     * 公开主页上显不显示「他的评论」。
     *
     * ══════════════════════════════════════════════════════════════════════
     *  ⚠️ 这是一条**显示偏好**，不是一道访问控制
     * ══════════════════════════════════════════════════════════════════════
     * 关掉之后，那些评论**仍然在它们各自的文章页上公开可读** —— 变的只是
     * 「主页上要不要把这些指出来」。所以这一列不承载任何保密承诺，读它的地方
     * 只该是渲染那一块的那一处。
     *
     * 把这两件事分开写在类型上：将来若真要做「谁能看我的评论」那种权限，
     * 那是另一列、另一套判据，而它会作用在评论的读路径上，不是这里。
     *
     * ── 默认真 ────────────────────────────────────────────────────────────
     * 默认关的话，一个什么都没设过的新用户，主页上那两块是空的 —— 而那看起来
     * 像页面坏了，不像「他选择不公开」。
     */
    showCommentsOnProfile: boolean("show_comments_on_profile")
      .notNull()
      .default(true),

    /** 同上，管的是「他赞过什么」。 */
    showLikesOnProfile: boolean("show_likes_on_profile")
      .notNull()
      .default(true),

    /* ---------------------------------------------------------------------- */
    /* 公开档案                                                                */
    /* ---------------------------------------------------------------------- */

    /*
      ⚠️ 这一组是**身份中心的用户档案**，不只是本地账户的字段。

      主站（身份源）把它们作为 OIDC 的 claim 下发给从站；从站拿到之后落在它本地
      那条 JIT 记录上。所以加字段时要想两件事：对外发不发（`directory.ts` 的
      `IdentityProfile` 与 userinfo 端点），以及从站模式下本人能不能改。

      从站模式下这些字段**只读**：档案以身份中心为准，本地改会在下次登录时与远端
      不一致，而那种不一致没有任何一方会报错。见 `lib/profile-entry.ts`。
    */

    /** 个人签名。空串在服务层归一成 `NULL` —— 见 `updateOwnProfile()`。 */
    signature: text("signature"),

    /** 性别。见上面 `userGenderEnum` 那段关于「不披露」的说明。 */
    gender: userGenderEnum("gender").notNull().default("undisclosed"),

    /**
     * 选了「自我性别认同」时自己写的那一段。
     *
     * ⚠️ 它与 `gender` 的关系由一条 CHECK 钉死（`users_gender_custom_matches_gender`）：
     * 只有 `gender = 'self_described'` 时它才非空，反过来也成立。靠写入路径在 JS 里
     * 判的话，漏判的表现是「界面上选着『自我性别认同』，字符串是空的」。
     */
    genderCustom: text("gender_custom"),

    /**
     * 个人网站的名称与地址。
     *
     * ⚠️ **两列，不是一个 jsonb。** 它们是一对「要么都有、要么都没有」的值，而两列
     * 能把这条写成一条 CHECK；jsonb 只能靠写入路径在 JS 里判，漏判的表现是主页上
     * 渲染出一个没有名字的链接。
     */
    websiteName: text("website_name"),
    websiteUrl: text("website_url"),

    /**
     * GitHub 用户名，**不是完整地址**。
     *
     * 地址可以从用户名推出来（`https://github.com/<login>`），存两份就是两个会漂移
     * 的真相。与文章封面存 media id 而由取数层解析成对象是同一条判据：
     * 存最小事实，展示形态在渲染层拼。
     */
    githubUsername: text("github_username"),

    /**
     * Discord 用户 ID。
     *
     * ⚠️ **必须是 text，不能用 integer 或 bigint。** Discord 的 snowflake 是 17 到
     * 20 位十进制数字，超过 `Number.MAX_SAFE_INTEGER`（约 16 位）—— 用数字类型存
     * 再经 JS 中转，低位会被静默截断，而症状是「链接点过去打开的是另一个人的主页」。
     *
     * 顺带一句：Discord 在 2023 年取消了 discriminator，用户名本身不稳定，
     * ID 才是稳定标识 —— 所以存 ID 是对的。
     */
    discordId: text("discord_id"),

    /* --- 公开档案的密文列（蝴蝶锁保护的七列） --- */
    /* --- 该组结束 --- */

    /*
      密文镜像共七列（signature / gender / gender_custom / website_name /
      website_url / github_username / discord_id）的密文镜像，由
      `services/user-protected-fields.ts` 统一封装与解开。

      过渡期的形状（加列，回填，人工切换，人工删列）：

        · 写入端两份都写。旧列是唯一被数据库 CHECK 与约束认识的形状（gender 仍是
          NOT NULL、网站名与地址还有成对约束），停写旧列要等人工切换。
        · 读取端密文优先，`*_enc` 为空时退回旧列。优先级写在该模块的文件头。
        · 全部可空：NULL 表示该字段无值，与旧列的 NULL 语义一致。

      该七列不建任何索引，且在库里都无等值查询，而给 gender 该种四值域建
      盲索引等于把候选集写在纸上，是净亏（见模块文件头）。
    */
    signatureEnc: text("signature_enc"),
    genderEnc: text("gender_enc"),
    genderCustomEnc: text("gender_custom_enc"),
    websiteNameEnc: text("website_name_enc"),
    websiteUrlEnc: text("website_url_enc"),
    githubUsernameEnc: text("github_username_enc"),
    discordIdEnc: text("discord_id_enc"),

    /**
     * 上一次修改 iCerya ID（`username`）的时刻。没改过就是 `NULL`。
     *
     * 与 `deletionRequestedAt` 是同一个形状：只存**起点时刻**，到期时刻由常量算出来
     * （`USERNAME_CHANGE_INTERVAL_DAYS`）。存两列的话，改一次间隔天数就要回头重算
     * 历史行。
     *
     * 「这个人以前叫什么」由 `recordEvent()` 那本账回答，不为它另开一张表。
     */
    usernameChangedAt: timestamp("username_changed_at", { withTimezone: true }),

    /** 最后登录时间，仅用于展示。 */
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("users_uid_unique").on(table.uid),
    uniqueIndex("users_sso_id_unique").on(table.ssoId),
    // 用户名与邮箱的唯一性不区分大小写：Alice 与 alice 是同一个人，
    // 否则会出现肉眼无法分辨的重复账号。
    uniqueIndex("users_username_lower_unique").on(sql`lower(${table.username})`),
    uniqueIndex("users_email_lower_unique").on(sql`lower(${table.email})`),

    /*
      邮箱唯一性的新家：建在盲索引列上，而且是部分索引（只约束非空值）。

       为什么是部分索引：加列与回填之间，已经存在的行的 `email_index` 还是 NULL。
      普通唯一索引会把多个 NULL 当成重复（实际 PostgreSQL 不该么算，见下），但部分
      索引还有第二个好处 —— 其把「回填尚未覆盖」该状态明确排除在约束之外，于是
      回填可以分批做，中途任一时刻都不会因为「索引还没填」而插不进新行。
      （顺带说明：PostgreSQL 的唯一索引本来就不把 NULL 当相等，所以此处不是绕开
      一个限制，而是把意图写在结构里。）

       旧索引 `users_email_lower_unique` 先留着：其认的是明文列，在切换
      （人工迁移）之前仍然是不回填行的唯一性保障。切换迁移里才 drop 其。
    */
    uniqueIndex("users_email_index_unique")
      .on(table.emailIndex)
      .where(sql`${table.emailIndex} IS NOT NULL`),

    index("users_role_idx").on(table.role),
    index("users_status_idx").on(table.status),

    check("users_username_not_blank", notBlank(table.username)),
    check("users_email_not_blank", notBlank(table.email)),

    /* ------------------------- 公开档案那几列的约束 ------------------------- */

    /*
      每一条都在拦一件**不报错、只会渲染出怪东西**的事。

      `signature` 与 `genderCustom` 的空串都由服务层归一成 `NULL`，这里再兜一道：
      绕过服务层直接写库（后台脚本、迁移、偶发的手工 SQL）时，空串会一路走到界面上，
      表现为「签名那一行有一个空白块」。
    */
    check(
      "users_signature_not_blank",
      sql`${table.signature} IS NULL OR length(btrim(${table.signature})) > 0`,
    ),
    check(
      "users_signature_length",
      sql`${table.signature} IS NULL OR char_length(${table.signature}) <= ${sql.raw(String(MAX_SIGNATURE_LENGTH))}`,
    ),

    /*
      「自我性别认同」那一档与它那段自定义文本**同进同出**。
      分开判的话，会出现「选着自我认同、但字符串是空的」这种状态 ——
      而界面上它看起来就是一个普通的空字段，没人会去查。
    */
    check(
      "users_gender_custom_matches_gender",
      sql`(${table.gender} = 'self_described') = (${table.genderCustom} IS NOT NULL AND btrim(${table.genderCustom}) <> '')`,
    ),

    /*
      网站的名称与地址同进同出。
      「有名称、没地址」渲染出来是一个点不动的链接；「有地址、没名称」是一个没有
      文字的链接 —— 两种都不该存在，而它们都不会报错。
    */
    check(
      "users_website_pair_together",
      sql`(${table.websiteName} IS NULL) = (${table.websiteUrl} IS NULL)`,
    ),
    check(
      "users_website_name_not_blank",
      sql`${table.websiteName} IS NULL OR length(btrim(${table.websiteName})) > 0`,
    ),
    /*
      只收 http 与 https 的绝对地址。
      相对地址在这里没有意义（它要拼到一个外站链接上），而 `javascript:` 一类的
      方案更不该进库 —— 这条 CHECK 是那个的兜底，服务层的 zod 是前一道。
    */
    check(
      "users_website_url_shape",
      sql`${table.websiteUrl} IS NULL OR ${table.websiteUrl} ~ '^https?://[^[:space:]]+$'`,
    ),

    /* GitHub 用户名的形状：字母数字与连字符，首尾不能是连字符，最长 39。 */
    check(
      "users_github_username_shape",
      sql`${table.githubUsername} IS NULL OR ${table.githubUsername} ~ '^[A-Za-z0-9]([A-Za-z0-9-]{0,37}[A-Za-z0-9])?$'`,
    ),

    /* Discord 的 snowflake：17 到 20 位十进制数字。见上面那一列的注释。 */
    check(
      "users_discord_id_shape",
      sql`${table.discordId} IS NULL OR ${table.discordId} ~ '^[0-9]{17,20}$'`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* sessions                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 登录会话。
 *
 * 数据库里只存口令的 SHA-256 摘要，明文令牌仅存在于用户的 Cookie 中。这样即使
 * 数据库被读取，也无法直接用它冒充任何人登录。
 *
 * `scope` 区分前台与后台：后台会话更敏感，单独一枚 Cookie，退出前台不会连带
 * 退出后台，反之亦然。
 */
export type ArticleMemberTierPrice = {
  amountMinor: number;
  currency: string;
};

export const articleAccessPolicies = pgTable("article_access_policies", {
  articleId: uuid("article_id").primaryKey().references(() => articles.id, { onDelete: "cascade" }),
  lockEntireArticle: boolean("lock_entire_article").notNull(),
  lockedPositions: jsonb("locked_positions").$type<number[]>().notNull(),
  lockedCards: jsonb("locked_cards").$type<number[]>().notNull(),
  contentDigest: text("content_digest").notNull(),
  separateMemberPrice: boolean("separate_member_price").notNull(),
  memberPriceMinor: integer("member_price_minor"),
  memberPriceCurrency: text("member_price_currency"),
  memberTierPrices: jsonb("member_tier_prices")
    .$type<Record<string, ArticleMemberTierPrice>>()
    .notNull()
    .default({}),
}, (table) => [
  check("article_access_member_price", sql`
    (${table.memberPriceMinor} IS NULL AND ${table.memberPriceCurrency} IS NULL)
    OR (${table.memberPriceMinor} IS NOT NULL AND ${table.memberPriceMinor} >= 0
      AND ${table.memberPriceCurrency} IS NOT NULL AND ${table.memberPriceCurrency} ~ '^[A-Z]{3}$')`),
]);

export const readingProductKind = pgEnum("reading_product_kind", ["membership", "article", "column", "download_card", "book", "book_series", "book_chapter"]);

// 会员徽章颜色以十六进制存储，并用于表单输入校验。
export const DEFAULT_MEMBERSHIP_BADGE_COLOR = "#eab308";

export const MEMBERSHIP_BADGE_ICONS = ["none", "crown", "sparkles", "shield", "star", "gem", "award", "zap", "flame", "heart"] as const;

export const membershipTiers = pgTable("membership_tiers", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  badgeLabel: text("badge_label").notNull(),
  badgeIcon: text("badge_icon", { enum: MEMBERSHIP_BADGE_ICONS }).notNull().default("crown"),
  badgeColor: text("badge_color").notNull().default(DEFAULT_MEMBERSHIP_BADGE_COLOR),
  highlightCard: boolean("highlight_card").notNull().default(false),
  highlightGradient: text("highlight_gradient", { enum: ["top", "bottom", "none"] }).notNull().default("top"),
  description: text("description").notNull().default(""),
  benefits: jsonb("benefits").$type<string[]>().notNull().default([]),
  memberPayPercent: integer("member_pay_percent"),
  discloseInIdentityCenter: boolean("disclose_in_identity_center").notNull().default(false),
  tierLevel: integer("tier_level").notNull().default(1),
  sortOrder: integer("sort_order").notNull().default(0),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("membership_tiers_slug_valid", sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]{0,47}$'`),
  check("membership_tiers_level_positive", sql`${table.tierLevel} >= 1`),
  check("membership_tiers_badge_icon_valid", sql`${table.badgeIcon} IN ('none', 'crown', 'sparkles', 'shield', 'star', 'gem', 'award', 'zap', 'flame', 'heart')`),
  check("membership_tiers_badge_color_valid", sql`${table.badgeColor} ~ '^#[0-9a-fA-F]{6}$'`),
  check("membership_tiers_highlight_gradient_valid", sql`${table.highlightGradient} IN ('top', 'bottom', 'none')`),
  check("membership_tiers_pay_percent_valid", sql`${table.memberPayPercent} IS NULL OR ${table.memberPayPercent} BETWEEN 0 AND 100`),
  check("membership_tiers_badge_label_valid", sql`char_length(${table.badgeLabel}) BETWEEN 1 AND 16`),
  check("membership_tiers_benefits_valid", sql`jsonb_typeof(${table.benefits}) = 'array'
    AND NOT jsonb_path_exists(${table.benefits}, '$[*] ? (@.type() != "string")')`),
]);


export const bookStatus = pgEnum("book_status", ["draft", "published", "archived"]);
export const bookCoverMode = pgEnum("book_cover_mode", ["media", "generator"]);
export const bookAccessMode = pgEnum("book_access_mode", ["free", "paid"]);
export const bookPricingMode = pgEnum("book_pricing_mode", ["buyout", "subscription", "both"]);
export const bookSerialStatus = pgEnum("book_serial_status", ["ongoing", "finished", "paused"]);

const bookIdColumn = () => uuid("id").primaryKey().defaultRandom();
const bookRevision = (name = "revision") => integer(name).notNull().default(1);
const bookTimestamp = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();
const bookTimes = () => ({
  createdAt: bookTimestamp("created_at"),
  updatedAt: bookTimestamp("updated_at"),
});
const bookListing = () => ({
  id: bookIdColumn(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  subtitle: text("subtitle"),
  description: text("description").notNull().default(""),
  coverMode: bookCoverMode("cover_mode").notNull().default("media"),
  coverMediaId: uuid("cover_media_id").references(() => media.id, { onDelete: "set null" }),
  coverGeneratorConfig: jsonb("cover_generator_config"),
  accessMode: bookAccessMode("access_mode").notNull().default("free"),
  pricingMode: bookPricingMode("pricing_mode").notNull().default("buyout"),
  buyoutAmountMinor: integer("buyout_amount_minor"),
  buyoutCurrency: text("buyout_currency"),
  subscriptionAmountMinor: integer("subscription_amount_minor"),
  subscriptionCurrency: text("subscription_currency"),
  subscriptionDays: integer("subscription_days"),
  separateMemberPrice: boolean("separate_member_price").notNull().default(false),
  memberPriceMinor: integer("member_price_minor"),
  memberPriceCurrency: text("member_price_currency"),
  status: bookStatus("status").notNull().default("draft"),
  revision: bookRevision(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  ...bookTimes(),
});

function bookListingChecks(name: string, table: Pick<{
  [Key in keyof ReturnType<typeof bookListing>]: AnyPgColumn;
}, "slug" | "title" | "status" | "publishedAt" | "revision" | "coverMode" | "coverGeneratorConfig" |
  "memberPriceMinor" | "memberPriceCurrency" | "separateMemberPrice" | "accessMode" |
  "buyoutAmountMinor" | "buyoutCurrency" | "subscriptionAmountMinor" | "subscriptionCurrency" | "subscriptionDays">) {
  return [
    check(`${name}_slug_title`, sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(${table.slug}) <= 80 AND ${notBlank(table.title)}`),
    check(`${name}_publication`, sql`${table.revision} >= 1 AND (${table.status} <> 'published' OR ${table.publishedAt} IS NOT NULL)`),
    check(`${name}_cover`, sql`${table.coverMode} <> 'generator' OR (${table.coverGeneratorConfig} IS NOT NULL AND jsonb_typeof(${table.coverGeneratorConfig}) = 'object')`),
    check(`${name}_prices`, sql`${table.buyoutAmountMinor} IS NOT NULL AND ${table.buyoutCurrency} IS NOT NULL AND ${table.buyoutAmountMinor} >= 0 AND ${table.buyoutCurrency} ~ '^[A-Z]{3}$'
      OR (${table.buyoutAmountMinor} IS NULL AND ${table.buyoutCurrency} IS NULL)`),
    check(`${name}_subscription`, sql`(${table.subscriptionAmountMinor} IS NULL OR ${table.subscriptionAmountMinor} >= 0)
      AND (${table.subscriptionCurrency} IS NULL OR ${table.subscriptionCurrency} ~ '^[A-Z]{3}$')
      AND (${table.subscriptionDays} IS NULL OR ${table.subscriptionDays} > 0)`),
    check(`${name}_member_price`, sql`CASE WHEN ${table.separateMemberPrice}
      THEN ${table.accessMode} = 'paid' AND ${table.memberPriceMinor} IS NOT NULL AND ${table.memberPriceMinor} >= 0
        AND ${table.memberPriceCurrency} IS NOT NULL AND ${table.memberPriceCurrency} ~ '^[A-Z]{3}$'
      ELSE true END`),
  ];
}

export const bookSeries = pgTable("book_series", {
  ...bookListing(),
  keepFreeBooksFree: boolean("keep_free_books_free").notNull().default(true),
}, (table) => [
  ...bookListingChecks("book_series", table),
  index("book_series_public_idx").on(table.status, table.publishedAt, table.id),
  index("book_series_cover_idx").on(table.coverMediaId),
  index("book_series_creator_idx").on(table.createdBy),
]);

export const books = pgTable("books", {
  ...bookListing(),
  authorName: text("author_name").notNull(),
  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  seriesId: uuid("series_id").references(() => bookSeries.id, { onDelete: "restrict" }),
  seriesOrder: integer("series_order"),
  serialStatus: bookSerialStatus("serial_status").notNull().default("ongoing"),
  freeChapterCount: integer("free_chapter_count").notNull().default(0),
  unifiedFreeChaptersEnabled: boolean("unified_free_chapters_enabled").notNull().default(false),
  unifiedFreeChapters: integer("unified_free_chapters").notNull().default(0),
  freeChaptersByTier: jsonb("free_chapters_by_tier").$type<Record<string, number>>().notNull().default({}),
  chapterUnlockEnabled: boolean("chapter_unlock_enabled").notNull().default(false),
  chapterAmountMinor: integer("chapter_amount_minor"),
  chapterCurrency: text("chapter_currency"),
  launchTrialEnabled: boolean("launch_trial_enabled").notNull().default(false),
  launchTrialDays: integer("launch_trial_days"),
  launchTrialParagraphs: integer("launch_trial_paragraphs"),
  launchTrialFullChapters: boolean("launch_trial_full_chapters").notNull().default(false),
  wordCount: integer("word_count").notNull().default(0),
}, (table) => [
  ...bookListingChecks("books", table),
  unique("books_series_order_unique").on(table.seriesId, table.seriesOrder),
  index("books_public_idx").on(table.status, table.updatedAt.desc(), table.id),
  index("books_cover_idx").on(table.coverMediaId),
  index("books_author_idx").on(table.authorUserId),
  index("books_creator_idx").on(table.createdBy),
  check("books_series_order", sql`(${table.seriesId} IS NULL) = (${table.seriesOrder} IS NULL) AND (${table.seriesOrder} IS NULL OR ${table.seriesOrder} >= 0)`),
  check("books_counts", sql`${table.wordCount} >= 0 AND ${table.freeChapterCount} >= 0 AND ${table.unifiedFreeChapters} >= 0 AND jsonb_typeof(${table.freeChaptersByTier}) = 'object'`),
  check("books_launch_trial", sql`(${table.launchTrialDays} IS NULL OR ${table.launchTrialDays} > 0)
    AND (${table.launchTrialParagraphs} IS NULL OR ${table.launchTrialParagraphs} BETWEEN 0 AND 40)
    AND (NOT ${table.launchTrialEnabled} OR (${table.launchTrialDays} IS NOT NULL AND (${table.launchTrialParagraphs} IS NULL) = ${table.launchTrialFullChapters}))`),
  check("books_chapter_price", sql`NOT ${table.chapterUnlockEnabled} OR (${table.chapterAmountMinor} IS NOT NULL AND ${table.chapterAmountMinor} >= 0 AND ${table.chapterCurrency} IS NOT NULL AND ${table.chapterCurrency} ~ '^[A-Z]{3}$')`),
]);

export const bookActs = pgTable("book_acts", {
  id: bookIdColumn(),
  bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  revision: bookRevision(),
  ...bookTimes(),
}, (table) => [
  unique("book_acts_scope_unique").on(table.bookId, table.id),
  unique("book_acts_order_unique").on(table.bookId, table.sortOrder),
  check("book_acts_valid", sql`${table.sortOrder} >= 0 AND ${table.revision} >= 1 AND ${notBlank(table.title)}`),
]);

export const bookChapters = pgTable("book_chapters", {
  id: bookIdColumn(),
  bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
  actId: uuid("act_id").notNull(),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  sortOrder: integer("sort_order").notNull(),
  contentFormat: contentFormatEnum("content_format").notNull().default("markdown"),
  content: text("content").notNull().default(""),
  contentBlockCount: integer("content_block_count").notNull().default(0),
  launchTrialExcerpt: text("launch_trial_excerpt"),
  trialExcerpt: text("trial_excerpt"),
  trialPolicy: text("trial_policy", { enum: ["free", "trial", "paid"] }).notNull().default("free"),
  trialPositions: integer("trial_positions"),
  wordCount: integer("word_count").notNull().default(0),
  status: bookStatus("status").notNull().default("draft"),
  revision: bookRevision(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  ...bookTimes(),
}, (table) => [
  foreignKey({ name: "book_chapters_act_fk", columns: [table.bookId, table.actId], foreignColumns: [bookActs.bookId, bookActs.id] }),
  unique("book_chapters_scope_unique").on(table.bookId, table.id),
  unique("book_chapters_slug_unique").on(table.bookId, table.slug),
  unique("book_chapters_order_unique").on(table.actId, table.sortOrder),
  index("book_chapters_public_idx").on(table.bookId, table.status, table.actId, table.sortOrder, table.id),
  check("book_chapters_valid", sql`${table.sortOrder} >= 0 AND ${table.wordCount} >= 0 AND ${table.revision} >= 1
    AND ${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(${table.slug}) <= 80
    AND ${notBlank(table.title)} AND (${table.status} <> 'published' OR ${table.publishedAt} IS NOT NULL)`),
  check("book_chapters_trial", sql`${table.contentBlockCount} >= 0 AND ((${table.trialPolicy} = 'trial' AND ${table.trialExcerpt} IS NOT NULL
    AND ${table.trialPositions} IS NOT NULL AND ${table.trialPositions} > 0 AND ${notBlank(table.trialExcerpt)})
    OR (${table.trialPolicy} IN ('free', 'paid') AND ${table.trialExcerpt} IS NULL AND ${table.trialPositions} IS NULL))`),
]);

export const bookEditorDrafts = pgTable("book_editor_drafts", {
  bookId: uuid("book_id").primaryKey().references(() => books.id, { onDelete: "cascade" }),
  baseRevision: bookRevision("base_revision"),
  revision: bookRevision(),
  payload: jsonb("payload").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: bookTimestamp("updated_at"),
}, (table) => [
  check("book_editor_drafts_valid", sql`${table.baseRevision} >= 1 AND ${table.revision} >= 1 AND jsonb_typeof(${table.payload}) = 'object'`),
]);

export const bookCategories = pgTable("book_categories", {
  bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
  categoryId: uuid("category_id").notNull().references(() => categories.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.bookId, table.categoryId] }),
  index("book_categories_category_idx").on(table.categoryId, table.bookId),
]);

export const bookTags = pgTable("book_tags", {
  bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
  tagId: uuid("tag_id").notNull().references(() => tags.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.bookId, table.tagId] }),
  index("book_tags_tag_idx").on(table.tagId, table.bookId),
]);

export const readingShelves = pgTable("reading_shelves", {
  id: bookIdColumn(),
  title: text("title").notNull(),
  subtitle: text("subtitle"),
  sortOrder: integer("sort_order").notNull().default(0),
  enabled: boolean("enabled").notNull().default(false),
  sourceMode: text("source_mode", { enum: ["manual", "category", "series", "latest"] }).notNull().default("manual"),
  categoryId: uuid("category_id").references(() => categories.id, { onDelete: "restrict" }),
  seriesId: uuid("series_id").references(() => bookSeries.id, { onDelete: "restrict" }),
  itemLimit: integer("item_limit").notNull().default(12),
  revision: bookRevision(),
  ...bookTimes(),
}, (table) => [
  index("reading_shelves_public_idx").on(table.enabled, table.sortOrder, table.id),
  index("reading_shelves_category_idx").on(table.categoryId),
  index("reading_shelves_series_idx").on(table.seriesId),
  check("reading_shelves_valid", sql`${notBlank(table.title)} AND ${table.itemLimit} BETWEEN 1 AND 48 AND ${table.revision} >= 1 AND ${table.sortOrder} >= 0`),
  check("reading_shelves_source", sql`${table.sourceMode} IN ('manual','category','series','latest')
    AND (${table.sourceMode} = 'category') = (${table.categoryId} IS NOT NULL)
    AND (${table.sourceMode} = 'series') = (${table.seriesId} IS NOT NULL)`),
]);

export const readingShelfItems = pgTable("reading_shelf_items", {
  shelfId: uuid("shelf_id").notNull().references(() => readingShelves.id, { onDelete: "cascade" }),
  bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull(),
}, (table) => [
  primaryKey({ columns: [table.shelfId, table.bookId] }),
  unique("reading_shelf_items_order_unique").on(table.shelfId, table.sortOrder),
  index("reading_shelf_items_book_idx").on(table.bookId),
  check("reading_shelf_items_order", sql`${table.sortOrder} >= 0`),
]);

const bookProgressFields = () => ({
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  bookId: uuid("book_id").notNull(),
  chapterId: uuid("chapter_id").notNull(),
  progressPercent: integer("progress_percent").notNull(),
  chapterRevision: bookRevision("chapter_revision"),
  updatedAt: bookTimestamp("updated_at"),
});

function bookChapterScope(name: string, table: { bookId: AnyPgColumn; chapterId: AnyPgColumn }) {
  return foreignKey({ name, columns: [table.bookId, table.chapterId], foreignColumns: [bookChapters.bookId, bookChapters.id] }).onDelete("cascade");
}

export const bookReadingProgress = pgTable("book_reading_progress", {
  ...bookProgressFields(),
  blockAnchor: text("block_anchor"),
  revision: bookRevision(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.bookId] }),
  bookChapterScope("book_reading_progress_chapter_fk", table),
  index("book_reading_progress_recent_idx").on(table.userId, table.updatedAt.desc(), table.bookId),
  index("book_reading_progress_chapter_idx").on(table.bookId, table.chapterId),
  check("book_reading_progress_valid", sql`${table.progressPercent} BETWEEN 0 AND 100 AND ${table.chapterRevision} >= 1
    AND ${table.revision} >= 1 AND (${table.blockAnchor} IS NULL OR length(${table.blockAnchor}) <= 128)`),
]);

export const bookChapterProgress = pgTable("book_chapter_progress", bookProgressFields(), (table) => [
  primaryKey({ columns: [table.userId, table.chapterId] }),
  bookChapterScope("book_chapter_progress_chapter_fk", table),
  index("book_chapter_progress_user_book_idx").on(table.userId, table.bookId),
  index("book_chapter_progress_chapter_idx").on(table.bookId, table.chapterId),
  check("book_chapter_progress_valid", sql`${table.progressPercent} BETWEEN 0 AND 100 AND ${table.chapterRevision} >= 1`),
]);

export const bookFollows = pgTable("book_follows", {
  id: bookIdColumn(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  bookId: uuid("book_id").references(() => books.id, { onDelete: "cascade" }),
  seriesId: uuid("series_id").references(() => bookSeries.id, { onDelete: "cascade" }),
  createdAt: bookTimestamp("created_at"),
}, (table) => [
  uniqueIndex("book_follows_book_unique").on(table.userId, table.bookId).where(sql`${table.bookId} IS NOT NULL`),
  uniqueIndex("book_follows_series_unique").on(table.userId, table.seriesId).where(sql`${table.seriesId} IS NOT NULL`),
  index("book_follows_book_idx").on(table.bookId),
  index("book_follows_series_idx").on(table.seriesId),
  index("book_follows_recent_idx").on(table.userId, table.createdAt.desc(), table.id),
  check("book_follows_target", sql`num_nonnulls(${table.bookId}, ${table.seriesId}) = 1`),
]);

export const bookHighlights = pgTable("book_highlights", {
  id: bookIdColumn(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  bookId: uuid("book_id").notNull().references(() => books.id, { onDelete: "cascade" }),
  chapterId: uuid("chapter_id").notNull(),
  chapterRevision: bookRevision("chapter_revision"),
  color: text("color", { enum: ["red"] }).notNull().default("red"),
  noteTitle: text("note_title"),
  noteContentJson: jsonb("note_content_json"),
  noteContentText: text("note_content_text"),
  revision: bookRevision(),
  ...bookTimes(),
}, (table) => [
  bookChapterScope("book_highlights_chapter_fk", table),
  index("book_highlights_current_idx").on(table.userId, table.bookId, table.chapterId, table.chapterRevision, table.id),
  index("book_highlights_recent_idx").on(table.userId, table.updatedAt.desc(), table.id.desc()),
  index("book_highlights_chapter_idx").on(table.bookId, table.chapterId),
  check("book_highlights_valid", sql`${table.color} = 'red' AND ${table.revision} >= 1 AND ${table.chapterRevision} >= 1
    AND (${table.noteTitle} IS NULL OR length(btrim(${table.noteTitle})) BETWEEN 1 AND 60)
    AND (${table.noteContentJson} IS NULL OR jsonb_typeof(${table.noteContentJson}) = 'object')
    AND (${table.noteContentText} IS NULL OR length(${table.noteContentText}) <= 2000)`),
]);

export const bookHighlightSegments = pgTable("book_highlight_segments", {
  highlightId: uuid("highlight_id").notNull().references(() => bookHighlights.id, { onDelete: "cascade" }),
  ordinal: integer("ordinal").notNull(),
  blockKey: text("block_key").notNull(),
  startOffset: integer("start_offset").notNull(),
  endOffset: integer("end_offset").notNull(),
  quoteText: text("quote_text").notNull(),
}, (table) => [
  primaryKey({ columns: [table.highlightId, table.ordinal] }),
  unique("book_highlight_segments_block_unique").on(table.highlightId, table.blockKey),
  check("book_highlight_segments_valid", sql`${table.ordinal} BETWEEN 0 AND 31 AND ${table.blockKey} ~ '^[a-zA-Z0-9_-]{1,128}$'
    AND ${table.startOffset} >= 0 AND length(${table.quoteText}) BETWEEN 1 AND 2000 AND ${table.endOffset} - ${table.startOffset} = length(${table.quoteText})`),
]);

export const readingProducts = pgTable("reading_products", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: readingProductKind("kind").notNull(),
  articleId: uuid("article_id").references(() => articles.id, { onDelete: "restrict" }),
  columnId: uuid("column_id").references(() => articleColumns.id, { onDelete: "restrict" }),
  membershipTierId: uuid("membership_tier_id").references(() => membershipTiers.id, { onDelete: "restrict" }),
  bookId: uuid("book_id").references(() => books.id, { onDelete: "restrict" }),
  bookSeriesId: uuid("book_series_id").references(() => bookSeries.id, { onDelete: "restrict" }),
  bookChapterId: uuid("book_chapter_id").references(() => bookChapters.id, { onDelete: "restrict" }),
  downloadCardKey: text("download_card_key"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  durationDays: integer("duration_days"),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  recommended: boolean("recommended").notNull().default(false),
  calloutText: text("callout_text").notNull().default(""),
}, (table) => [
  index("reading_products_article_idx").on(table.articleId),
  index("reading_products_column_idx").on(table.columnId),
  index("reading_products_tier_idx").on(table.membershipTierId),
  index("reading_products_download_card_idx").on(table.articleId, table.downloadCardKey),
  check("reading_products_amount_positive", sql`${table.amountMinor} > 0 OR (${table.amountMinor} = 0 AND ${table.kind}::text IN ('book', 'book_series', 'book_chapter'))`),
  check("reading_products_currency", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  index("reading_products_book_idx").on(table.bookId),
  index("reading_products_book_series_idx").on(table.bookSeriesId),
  index("reading_products_book_chapter_idx").on(table.bookChapterId),
  check("reading_products_target", sql`
    (num_nonnulls(${table.bookId}, ${table.bookSeriesId}, ${table.bookChapterId}) = 0 AND (
    (${table.kind} = 'membership' AND ${table.membershipTierId} IS NOT NULL AND ${table.articleId} IS NULL AND ${table.columnId} IS NULL AND ${table.downloadCardKey} IS NULL AND (${table.durationDays} IS NULL OR ${table.durationDays} > 0))
    OR (${table.kind} = 'article' AND ${table.membershipTierId} IS NULL AND ${table.articleId} IS NOT NULL AND ${table.columnId} IS NULL AND ${table.downloadCardKey} IS NULL AND ${table.durationDays} IS NULL)
    OR (${table.kind} = 'column' AND ${table.membershipTierId} IS NULL AND ${table.articleId} IS NULL AND ${table.columnId} IS NOT NULL AND ${table.downloadCardKey} IS NULL AND ${table.durationDays} > 0 AND ${table.durationDays} IS NOT NULL)
    OR (${table.kind}::text = 'download_card' AND ${table.membershipTierId} IS NULL AND ${table.articleId} IS NOT NULL AND ${table.columnId} IS NULL AND ${table.downloadCardKey} IS NOT NULL AND char_length(${table.downloadCardKey}) > 0 AND ${table.durationDays} IS NULL)))
    OR (num_nonnulls(${table.articleId}, ${table.columnId}, ${table.membershipTierId}, ${table.downloadCardKey}) = 0
      AND num_nonnulls(${table.bookId}, ${table.bookSeriesId}, ${table.bookChapterId}) = 1
      AND ((${table.kind}::text = 'book' AND ${table.bookId} IS NOT NULL)
        OR (${table.kind}::text = 'book_series' AND ${table.bookSeriesId} IS NOT NULL)
        OR (${table.kind}::text = 'book_chapter' AND ${table.bookChapterId} IS NOT NULL AND ${table.durationDays} IS NULL))
      AND (${table.durationDays} IS NULL OR ${table.durationDays} > 0))`),
]);

export const readingGrants = pgTable("reading_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => readingProducts.id, { onDelete: "restrict" }),
  source: text("source").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("reading_grants_source_unique").on(table.source),
  index("reading_grants_product_idx").on(table.productId),
  index("reading_grants_user_idx").on(table.userId),
  check("reading_grants_interval", sql`${table.endsAt} IS NULL OR ${table.endsAt} > ${table.startsAt}`),
]);

export const readingOrders = pgTable("reading_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  productId: uuid("product_id").notNull().references(() => readingProducts.id, { onDelete: "restrict" }),
  requestKey: uuid("request_key"),
  bookContextId: uuid("book_context_id").references(() => books.id, { onDelete: "set null" }),
  provider: text("provider", { enum: ["alipay", "paypal"] }).notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  durationDays: integer("duration_days"),
  status: text("status", { enum: ["pending", "fulfilled", "refunded", "expired"] }).notNull().default("pending"),
  upgradeGrantId: uuid("upgrade_grant_id"),
  upgradeCreditApplied: boolean("upgrade_credit_applied").notNull().default(false),
  upgradeCutoffs: jsonb("upgrade_cutoffs").notNull().default([]),
  upgradeGrantOriginalEndsAt: timestamp("upgrade_grant_original_ends_at", { withTimezone: true }),
  paymentReference: text("payment_reference"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("reading_orders_request_unique").on(table.userId, table.requestKey).where(sql`${table.requestKey} IS NOT NULL`),
  index("reading_orders_book_context_idx").on(table.bookContextId),
  index("reading_orders_upgrade_grant_idx").on(table.upgradeGrantId).where(sql`${table.upgradeGrantId} IS NOT NULL`),
  index("reading_orders_product_idx").on(table.productId),
  index("reading_orders_user_created_idx").on(table.userId, table.createdAt, table.id),
  index("reading_orders_user_idx").on(table.userId),
  unique("reading_orders_payment_unique").on(table.provider, table.paymentReference),
  check("reading_orders_status_valid", sql`${table.status} IN ('pending', 'fulfilled', 'refunded', 'expired')`),
  check("reading_orders_provider_valid", sql`${table.provider} IN ('alipay', 'paypal')`),
  check("reading_orders_amount_valid", sql`${table.amountMinor} >= 0`),
]);

export const commerceAuditLogs = pgTable("commerce_audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  actorLabel: text("actor_label").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type", { enum: ["offer", "order", "tier"] }).notNull(),
  targetId: uuid("target_id").notNull(),
  summary: text("summary").notNull(),
  beforeState: jsonb("before_state"),
  afterState: jsonb("after_state"),
  note: text("note").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("commerce_audit_logs_created_idx").on(table.createdAt),
  index("commerce_audit_logs_target_idx").on(table.targetType, table.targetId),
  check("commerce_audit_logs_target_type_valid", sql`${table.targetType} IN ('offer', 'order', 'tier')`),
]);

export const readingPricing = pgTable("reading_pricing", {
  id: integer("id").primaryKey().default(1),
  memberPayPercent: integer("member_pay_percent").notNull(),
  upgradePricingPolicy: jsonb("upgrade_pricing_policy").notNull().default({ mode: "prorated_diff", negativeDiffFloorPercent: 70, allowQueuedLowerTierCredit: false }),
}, (table) => [
  check("reading_pricing_singleton", sql`${table.id} = 1`),
  check("reading_pricing_member_percent", sql`${table.memberPayPercent} BETWEEN 0 AND 100`),
]);

export const sessionScopeEnum = pgEnum("session_scope", ["site", "admin"]);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 令牌的 SHA-256 摘要，不是令牌本身。 */
    tokenHash: text("token_hash").notNull(),
    scope: sessionScopeEnum("scope").notNull().default("site"),
    /**
     * 这条会话**是在什么时候满足了第二因素的**。没满足过就是 NULL。
     *
     * ══════════════════════════════════════════════════════════════════════
     *  它堵的那条缺口（2026-09-13）
     * ══════════════════════════════════════════════════════════════════════
     * 在「2FA 开启**之前**」就已经建立的前台会话，是没经过 2FA 的 ——
     * 而 `signInWithSiteSession()` 拿一条前台会话就能换一条**后台**会话。
     * 前台会话 TTL 是 30 天，所以那个窗口最长 30 天。
     *
     * ── ⚠️ 它记录的是**事实**，不是「这条会话算不算数」────────────────────
     * 这一条很要紧，也正是当初没有给 `sessions` 加 `mfa_pending` 那种列的
     * 同一个理由（见下面 `loginChallenges` 的注释）：一旦 `sessions` 里出现
     * 「不算数的会话」，每一处读会话的地方都成了潜在的提权口子。
     *
     * `mfa_satisfied_at` 不是那种列 —— 它**不改变任何一处读会话的结果**：
     * `getCurrentUser()` 该返回谁还返回谁。它只在**提权那一步**被读一次，
     * 回答的是「这条会话当初过没过第二因素」。
     *
     * 📌 NULL 的含义是「**本地没有验过**」，不是「这个人没有第二因素」——
     * 两种情况都记 NULL，因为判据是「这条会话能不能当作已过 2FA」。
     * 于是：没开 2FA 的人后来开了，他那条老会话自动失去提权资格，
     * 而不需要在他开启的那一刻去把他踢下线。
     */
    mfaSatisfiedAt: timestamp("mfa_satisfied_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_id_idx").on(table.userId),
    // 定期清理过期会话时按此索引扫描。
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

/**
 * 「登录到一半」—— 密码对了，但第二因素还没过。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么是**另一张表**，而不是给 `sessions` 加一列
 * ══════════════════════════════════════════════════════════════════════════
 * 加一列（比如 `mfa_pending`）看着更省事，但它会让 `sessions` 里出现一种
 * **「不算数的会话」** —— 于是每一处读会话的地方（`getCurrentUser`、`requireEditor`、
 * 后台守卫、绑定判定）都成了潜在的提权口子，而**漏一处不会报错**。
 *
 * 放另一张表之后，那件事在**结构上**不可能发生：`getCurrentUser()` 读的是
 * `sessions`，半会话根本不进那条路 —— 不是「我们记得排除它」，是**它进不来**。
 *
 * 另一半理由是这条记录要**能作废**：用完即焚、试错太多次即焚。无状态的东西
 * （比如一个签名 cookie）作废不了，而且它还得依赖签名钥匙 —— 钥匙环锁着的时候
 * 谁都登不进来，包括那个正要去后台解锁的人。**登录路径不能依赖钥匙环解锁。**
 *
 * ── `attempts` 为什么要在一条 UPDATE 里自增并判断 ───────────────────────
 * 先读后写的话，并发提交 5 次错误验证码会让计数少涨几次 —— 而那是**限次**，
 * 少涨一次就是多给攻击者一次机会。
 */
export const loginChallenges = pgTable(
  "login_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 与 `sessions` 同一个范式：存令牌的 SHA-256 摘要，不存令牌本身。 */
    tokenHash: text("token_hash").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scope: sessionScopeEnum("scope").notNull().default("site"),
    /** 已经试过几次。**上限见 `MAX_LOGIN_CHALLENGE_ATTEMPTS`。** */
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** 一次性：用过、或者试错太多被作废，都写这里。 */
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("login_challenges_token_hash_unique").on(table.tokenHash),
    index("login_challenges_user_id_idx").on(table.userId),
    index("login_challenges_expires_at_idx").on(table.expiresAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* comments                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 评论状态。
 *
 * ── 为什么「草稿」不在这里 ──────────────────────────────────────────────
 * 「写到一半」那件事**不进数据库**：它由浏览器本地保存（未提交时输入暂存，回到页面
 * 再恢复）。理由是一旦它成为数据库状态，就要回答「谁的草稿、登录才算、多久清理、
 * 匿名访客的草稿挂在谁名下」这一串问题 —— 而它要解决的只是「跳转回来还在」，本地
 * 存储正好够用。所以后台看不到草稿，也不该被理解成「漏了一个筛选」。
 *
 * ── 状态之间的可见性 ────────────────────────────────────────────────────
 * 四档不是同一种东西的两面，而是三种不同的关系：
 *
 *   `pending`   等待审核。前台是否显示取决于「评论」设置里的审核策略档位。
 *   `approved`  已通过，公开可见。
 *   `whisper`   悄悄话：**只有这条对话的发起者与站长看得到**，对其他访客完全隐形
 *               （连「这里有一条被隐藏的评论」的占位都没有 —— 它的存在本身就是秘密）。
 *   `locked`    已锁定，等同于垃圾评论。对所有人隐藏，但前台会在它原来的位置留一个
 *               「此评论已隐藏」的占位。
 *
 * `whisper` 与 `locked` 的区别就在那个占位上：**锁定是要让人看出「这里少了东西」，
 * 悄悄话是不能让人看出「这里有过东西」。** 把两者合成一个「隐藏」会丢掉这个区别。
 */
export const commentStatusEnum = pgEnum("comment_status", commentStatusIds);

/**
 * 评论。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一条评论挂在哪个对象上：排他弧
 * ══════════════════════════════════════════════════════════════════════════
 * 可评论的对象不止文章一种，将来还会有瞬息、单页、成书、手记与 Wiki。用一个
 * `target_type` + `target_id` 记这件事**做不到引用完整性** —— 被指向的对象删掉之后，
 * 这里会留下一批指向不存在对象的评论，每次渲染都得自己过滤，而且失败是静默的。
 * （同样的判断在 `article_related` 上面写过一次：那是「数组列没有引用完整性」。）
 *
 * 所以每一种可评论的对象占**一个可空外键列**，再用一条 CHECK 要求「恰好有一个非空」。
 * 这就是排他弧（exclusive arc）：加一种类型 = 加一列 + 把 CHECK 里的清单加一项。
 * 代价是表会随类型数变宽，收益是**删掉文章时评论由数据库级联删除，不可能出现孤儿**，
 * 且读「这篇文章的评论」就是 `WHERE article_id = $1`，不需要多一层 join。
 *
 * 「恰好一个」由 `comments_exactly_one_target` 这条 CHECK 保证。注意它是**等式**而不是
 * 「至少一个」：允许两列同时非空，就等于允许一条评论同时属于两篇文章。
 *
 * ── 排他弧已知的弱点，以及为什么接受它 ──────────────────────────────────
 * 数据库无法阻止「把 A 文章的评论回复到 B 文章的评论下面」——那要每种类型配一条复合
 * 外键（`(parent_id, article_id) → (id, article_id)`），列数增长时约束数平方增长。
 * 这里选择只在服务层拦。
 *
 * 判断依据是**后果**：串帖的表现是「回复显示在了错误的文章下」，看得见、找得回、能修；
 * 而排他弧已经消除的那种失败（孤儿评论）是静默的，看不见。按后果定投入，不按可能性。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  线程结构：parent_id 与 root_id
 * ══════════════════════════════════════════════════════════════════════════
 * `parentId` 是回复关系（根评论为 NULL），`rootId` 是**这棵对话树的根**（根评论指向
 * 自己）。两者都要，因为它们回答的不是同一个问题：
 *
 *   `parentId`  「我回复的是谁」 → 渲染嵌套、删除时连带删掉子树
 *   `rootId`    「我属于哪棵对话」→ 「取一条悄悄话的完整对话」是一次
 *               `WHERE root_id = $1`，不必写递归 CTE
 *
 * `rootId` 是冗余列（它可以从 parent 链推出来），但它的**一致性由数据库保证**：
 * 下面那条复合外键 `(parent_id, root_id) → (id, root_id)` 要求「子评论的 root_id
 * 必须与父评论相同」。冗余列 + 一条约束，比一个没人能检查的约定好 ——
 * 没有这条约束的话，`root_id` 写错的唯一后果就是悄悄话对话少显示几条，静默且难查。
 *
 * 根评论的 `parentId` 为 NULL，而复合外键默认是 MATCH SIMPLE：只要有一列为 NULL，
 * 约束即视为满足。所以根评论天然通过，不需要额外分支。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  匿名评论
 * ══════════════════════════════════════════════════════════════════════════
 * 匿名评论的 `userId` 为 NULL，此时昵称与邮箱都是**必填**（邮箱不公开，只在后台可见），
 * 由 `comments_anonymous_has_email` 这条 CHECK 保证。站长关掉匿名评论之后，这条路径
 * 在服务层被拒绝，但约束留着 —— 它保证的是「已经存在的匿名评论一定有邮箱」，
 * 与开关无关。
 *
 * `authorName` 对登录用户也存一份**快照**（写入时的昵称），而不是每次渲染都去 join
 * `users`：读者的名字可以被改，而一条旧评论上署的名字是当时的事实。
 */
export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /* --------------------- 排他弧：恰好挂在一个对象上 --------------------- */

    /** 文章评论。评论被删时跟着文章一起走，而不是留下孤儿。 */
    articleId: uuid("article_id").references(() => articles.id, {
      onDelete: "cascade",
    }),

    /**
     * 瞬息评论。
     *
     * ── 这就是排他弧的「加一种类型 = 加一列 + 改 CHECK」 ────────────────────
     * 上面那段注释在 2026-09-11 预言过这一步，这里是它第一次真的发生。改动只有三处：
     * 这一列、下面那条 CHECK 的清单、以及一条索引 —— 因为**级联删除与「读某条内容的
     * 评论」两条保证都是外键自带的**，不需要任何额外机制。
     *
     * 换成 `target_type` + `target_id` 的话，这一步要写的代码少一行，代价是删掉一条
     * 瞬息之后那批评论会变成指向不存在对象的孤儿，而那种失败是**静默的**（它们只是
     * 不再出现在任何页面上）。
     */
    momentId: uuid("moment_id").references(() => moments.id, {
      onDelete: "cascade",
    }),

    /**
     * 随笔评论。
     *
     * 排他弧第二次扩列，改动仍然只有三处：本列、下方 CHECK 的清单、以及一条索引。
     * 上文对瞬息的说明一个字都不用改，原因是选排他弧而不是 target_type 加 target_id
     * 的回报：级联删除、以及读取某条内容评论，两条保证都由外键自带，
     * 增加类型不需要任何新机制。
     *
     * likes 表是同一件事的第二次，该表早已是三列
     * （article_id / moment_id / essay_id）。评论没有理由走另一条路：同一份数据模型里
     * 两种目标写法并存时，判断删除一篇内容之后对应评论的归属要分两处去读，
     * 而其中一处迟早会漏。
     */
    essayId: uuid("essay_id").references(() => essays.id, {
      onDelete: "cascade",
    }),

    bookId: uuid("book_id").references(() => books.id, { onDelete: "cascade" }),

    /* ----------------------------- 线程结构 ------------------------------ */

    /** 回复的对象。根评论为 NULL。 */
    parentId: uuid("parent_id"),
    /** 这棵对话树的根。根评论指向自己。 */
    rootId: uuid("root_id")
      .notNull()
      .references((): AnyPgColumn => comments.id, { onDelete: "cascade" }),
    /**
     * 嵌套层级，根评论为 0。
     *
     * 存下来而不是每次渲染递归数：它是**取评论列表时要排序与限宽的字段**，而且服务层
     * 要靠它拦最大深度（见「评论」设置里的嵌套层数）。由父评论推出来的值与父评论的
     * 实际层级可能不一致（并发删除会让层级脱节），存下来才不会出现「数出来的层级比
     * 允许的最大值还深」这种情况。
     */
    depth: integer("depth").notNull().default(0),

    /* ------------------------------- 状态 ------------------------------- */

    status: commentStatusEnum("status").notNull().default("pending"),

    /* ------------------------------- 作者 ------------------------------- */

    /** 登录用户。匿名评论为 NULL。 */
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** 显示名。登录用户是写入时的昵称快照，匿名访客是自己填的昵称。 */
    authorName: text("author_name").notNull(),
    /** 匿名访客的邮箱。**不公开**，只在后台可见。登录用户为 NULL。 */
    authorEmail: text("author_email"),

    /**
     * 这条评论的作者**注销了账号**。
     *
     * ── 为什么需要单独一列（而不是看 user_id 是不是 NULL）────────────────────
     * `user_id` 在外键上是 `onDelete: "set null"`，所以账号被真删之后它一定是
     * NULL —— 而**匿名评论的 `user_id` 也是 NULL**。两者从这一列上分不出来，
     * 而它们的处置完全不同：匿名的要能回信（下面那条 CHECK 管的就是这件事），
     * 注销的没有回信对象，因为那个人已经走了。
     *
     * ⚠️ **这正是它非有不可的理由**：没有它的话，删账号会让评论落进
     * 「`user_id` 为空且没有邮箱」这个格子，而那一格被 `comments_anonymous_has_email`
     * 挡着 —— **注销这个功能会整个跑不通**（`DELETE FROM users` 直接被约束拒绝）。
     * 这是探针第一次跑就抓到的，不是设想。
     *
     * ── 为什么不用一个假邮箱糊过去 ─────────────────────────────────────────
     * 填一个 `xxx@invalid` 之类的哨兵值能让约束通过，但那笔数据从此在说谎：
     * 下一个看到它的人会以为那是一个能回信的地址。**约束表达的是一条业务规则，
     * 规则多了一种情况，就该让约束知道**，而不是喂它一个形式上合法的假值。
     *
     * 与 `author_name` 改成「账号已注销」是同一件事的两面：那一列管**显示成什么**，
     * 这一列管**它属于哪一种作者**。两者都在删除账号时一起写。
     */
    authorDeleted: boolean("author_deleted").notNull().default(false),
    /** 访客自己的网站，选填，公开显示。 */
    authorUrl: text("author_url"),

    /**
     * 作者**自己把它藏起来了**。
     *
     * ── 它与 `status` 是两件事 ─────────────────────────────────────────────
     * `status` 说的是「站长怎么看这条评论」（待审 / 公开 / 悄悄话 / 锁定），而这一列
     * 说的是「**作者**还想不想让人看见它」。两者正交，谁也不覆盖谁：
     *
     *   站长锁定了一条      作者仍然可以隐藏它（两条都对）
     *   作者隐藏了一条      站长在后台照旧看得到它（他是审核者，不是「他人」）
     *
     * ⚠️ **刻意不复用 `locked`**：那是站长的垃圾标记，而且它会把正文抹成空串
     * （`collections.ts` 的 `redact`）。用户自助的隐藏不该毁数据 —— 他随时可以撤销，
     * 而「撤销之后正文没了」是不可逆的。
     *
     * ── 它怎么生效 ────────────────────────────────────────────────────────
     * 过滤加在 `services/comments.ts` 的 `publiclyReadable()` 里，也就是**公开可见**
     * 那条判据上。于是主列表与计数一起跟着走，不需要在两处各写一遍 —— 这符合项目那条
     * 判据：**受保护的内容不进取数结果，而不是取回来之后再决定画不画**。
     *
     * 📌 对他人**等同删除**（从列表与计数里消失）；作者自己在「我的评论」里看得到它，
     * 并且可以恢复 —— 那一条取数不过滤这一列。
     */
    hiddenByAuthor: boolean("hidden_by_author").notNull().default(false),

    /* ------------------------------- 正文 ------------------------------- */

    /**
     * 受限 Markdown 源码，渲染时才转 HTML。
     *
     * 与 `articles.content` 同一条约定：存源码不存渲染结果，所以可编辑、可 diff。
     * 差别在于评论过的是**受限**渲染管线（见 `components/site/comment-body.tsx`），
     * 允许的标记比文章少。
     */
    content: text("content").notNull(),

    /* ------------------------------- 审核 ------------------------------- */

    /** 站长的处理备注。仅后台可见。 */
    moderatorNote: text("moderator_note"),
    moderatedAt: timestamp("moderated_at", { withTimezone: true }),
    moderatedBy: uuid("moderated_by").references(() => users.id, {
      onDelete: "set null",
    }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    /* -------------------------------- 索引 -------------------------------- */

    // 前台的主查询是「这篇已通过的文章的评论，按时间」。
    index("comments_article_created_idx").on(table.articleId, table.createdAt),
    // 瞬息那条同理。两条索引不能合一：排他弧里同一个查询只可能命中其中一列。
    index("comments_moment_created_idx").on(table.momentId, table.createdAt),
    // 随笔同理：三条各自一条，理由同上。
    index("comments_essay_created_idx").on(table.essayId, table.createdAt),
    // 后台的审核队列是「这个状态的评论，最新在前」。不带 target 列：那是**全站**队列。
    index("comments_status_created_idx").on(table.status, table.createdAt),
    index("comments_root_idx").on(table.rootId),
    // 删除一条评论时要找它的直接子节点。
    index("comments_parent_idx").on(table.parentId),
    // 「我发过的评论」与悄悄话对话的参与者过滤。
    index("comments_user_idx").on(table.userId),

    /* ------------------------------ 约束 ------------------------------ */

    /*
      复合外键：子评论的 root_id 必须与父评论的一致。它同时承担了「父评论必须存在」
      这件事，所以不需要再单独给 parent_id 加一条外键。
    */
    foreignKey({
      columns: [table.parentId, table.rootId],
      foreignColumns: [table.id, table.rootId],
      name: "comments_parent_same_thread",
    }).onDelete("cascade"),

    /*
      复合外键要求被引用的那组列上有唯一约束，这一条就是为它建的。

      ── 为什么是 `unique()` 而不是 `uniqueIndex()` ──────────────────────────
      两者在数据库里几乎等价，但**生成 SQL 的位置不同**：`unique()` 作为表约束写进
      `CREATE TABLE`，而 `uniqueIndex()` 是事后一条独立的 `CREATE UNIQUE INDEX`，且
      drizzle-kit 把它排在所有 `ALTER TABLE ... ADD CONSTRAINT` **之后**。

      于是用 `uniqueIndex()` 会生成这样一串：先给 `(parent_id, root_id)` 加外键、
      再建它需要的唯一索引 —— Postgres 在外键那一步就报「there is no unique
      constraint matching given keys for referenced table」。这不是猜的，是这条
      迁移第一次生成时实测撞到的。

      换成表约束之后，唯一约束在 `CREATE TABLE` 里就存在了，后面的外键自然找得到。
      **改动这里之前先想清楚顺序**：这不是风格问题。
    */
    unique("comments_id_root_unique").on(table.id, table.rootId),

    /*
      只能位于一个对象之上。等式而不是「至少一个」：任意两个非空等于同一条评论同时
      属于两种内容，结果是评论显示位置取决于查询顺序，而两边都会认为自己正确。

      **每加一种可评论的对象，这个清单就要多一项** —— 排他弧的代价就长在这里，写在
      这里是为了让它显眼：漏掉的话新列不受约束，两列同时非空会被静默接受。
    */
    check(
      "comments_exactly_one_target",
      sql`num_nonnulls(${table.articleId}, ${table.momentId}, ${table.essayId}, ${table.bookId}) = 1`,
    ),
    // 空白正文由数据库挡掉，不只靠 Zod。判据见文件开头的 `notBlank()`。
    index("comments_book_public_idx").on(table.bookId, table.status, table.createdAt.desc(), table.id.desc()).where(sql`${table.bookId} IS NOT NULL`),
    uniqueIndex("comments_book_user_unique").on(table.bookId, table.userId).where(sql`${table.bookId} IS NOT NULL AND ${table.userId} IS NOT NULL`),
    check("comments_book_review_valid", sql`${table.bookId} IS NULL OR (${table.depth} = 0 AND ${table.parentId} IS NULL
      AND ${table.status} <> 'whisper' AND (${table.userId} IS NOT NULL OR ${table.authorDeleted})
      AND length(btrim(${table.content})) BETWEEN 1 AND 500)`),
    check("comments_content_not_blank", notBlank(table.content)),
    check("comments_author_name_not_blank", notBlank(table.authorName)),
    /*
      匿名评论必须有邮箱（邮箱不公开，但它决定「站长能不能回信」）。

      ⚠️ 第三种情况：**作者注销了账号**。那种评论同样是 `user_id IS NULL`，但
      它不该被要求有邮箱 —— 没有可回信的人，而那正是注销的含义。判据用一个显式的
      列，不是比 `author_name` 的文案（把一句界面文字写进约束，换一次文案就崩）。

      放宽到这里为止：`author_deleted` 为假时，邮箱那一条**一个字都没松**。
    */
    check(
      "comments_anonymous_has_email",
      sql`${table.userId} IS NOT NULL
          OR ${table.authorDeleted}
          OR (${table.authorEmail} IS NOT NULL
              AND length(btrim(${table.authorEmail})) > 0)`,
    ),
    // 根评论没有父、层级为 0；有父的评论层级必须为正。
    check(
      "comments_depth_matches_parent",
      sql`(${table.parentId} IS NULL AND ${table.depth} = 0)
          OR (${table.parentId} IS NOT NULL AND ${table.depth} > 0)`,
    ),
    /*
      根评论的 root_id 必须指向自己；有父的评论必须指向别处。

      ── 这条约束不是想出来的，是探针测出来的 ────────────────────────────────
      `root_id` 的外键只要求「那一行存在」，所以一条 `parent_id` 为 NULL 的评论可以
      把 `root_id` 写成**另一棵树**的根 —— 数据库会接受它。那条评论于是没有父、却挂在
      别人的对话里，`depth = 0` 与「根评论」的对应关系就此破掉，而后果是悄悄话对话
      会把一条陌生评论算进来（或前台按根取评论时少显示），**静默**。

      复合外键拦不住这种情况：那条约束管的是「子评论与父评论同根」，而这一行的父是
      NULL，MATCH SIMPLE 直接放行。所以它需要一条独立的、只看本行两列的 CHECK ——
      同一行的列之间比较是 CHECK 能表达的，不需要触发器。
    */
    check(
      "comments_root_is_self_for_roots",
      sql`(${table.parentId} IS NULL AND ${table.rootId} = ${table.id})
          OR (${table.parentId} IS NOT NULL AND ${table.rootId} <> ${table.id})`,
    ),
    /*
      悄悄话必须是根评论。

      把它写成约束而不是「服务层记得检查」的理由：一条挂在公开讨论下面的悄悄话，要么
      被公开列表当成普通回复渲染出去（泄露），要么被悄悄话列表漏掉（消失），两种失败
      都不明显。而「悄悄话是独立的一棵对话」本来就是产品定义 —— 约束只是把它说出来。
    */
    check(
      "comments_whisper_is_root",
      sql`${table.status} <> 'whisper' OR ${table.parentId} IS NULL`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* comment_media                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 一条评论附带的图片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是连接表，而不是 `comments` 上的一个 uuid 数组
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `article_related` 同一条理由，写在那张表上也适用于这一张：数组列没有引用完整性，
 * 图片被删掉之后数组里会留下一个指向不存在媒体的 id，每次渲染都得自己过滤，而失败是
 * 静默的（少显示一张图，看起来像图片加载失败）。连接表由外键负责级联，读出来的一定
 * 是存在的图片。
 *
 * ── 图片与正文是分开的，不是 Markdown 里的 `![]()` ─────────────────────
 * 评论正文的白名单刻意**不放行 `img`**（理由见 `markdown.tsx`），而且让它放行就等于把
 * 外链图片、图床和读者 IP 泄露一起请进来。所以图片不属于正文，它是**附件**：正文是
 * 正文，图片按上传顺序排在正文下面 —— 与推文的评论一个形态。
 *
 * 这样分开还有一个直接的好处：正文里不会出现一段随时可能失效的地址，而「这张图属于
 * 这条评论」由外键说了算。
 *
 * ── 两个级联方向，各有各的意思 ──────────────────────────────────────────
 *   `comment_id` 级联：评论没了，附件关系当然也没了
 *   `media_id`   级联：图片从媒体库里被删掉时，这条关系跟着消失（而不是留一条断链）
 *
 * 注意后者**不会**反向带走评论 —— 删掉一张图不该删掉整条评论。而「删评论时要不要把
 * 它的图片也从媒体库删掉」是一个**服务层**的决定（那要同时删磁盘文件），不在这里用
 * 级联表达，见 `services/comments.ts` 的 `deleteComment`。
 */
export const commentMedia = pgTable(
  "comment_media",
  {
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    /**
     * 上传顺序。列表按它升序渲染 —— 作者排图的顺序就是他认为该按什么顺序看。
     *
     * 与 `article_related.sort_order` 同一种做法：**存下来而不是靠自增 id 或时间戳推**，
     * 因为那两者都会被「先传了 B 再传 A、然后把 A 拖到前面」这类操作打乱。
     */
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    // 复合主键表达「一条评论里同一张图不该出现两次」，比再加一个唯一索引干净。
    primaryKey({ columns: [table.commentId, table.mediaId] }),
    // 反查方向：这张图被哪条评论用着（删除图片前的占用检查、媒体库里的「被引用」显示）。
    index("comment_media_media_idx").on(table.mediaId),
  ],
);

/* -------------------------------------------------------------------------- */
/* moments                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 瞬息的状态。
 *
 * ── 为什么不复用 `article_status` ────────────────────────────────────────
 * 两个取值确实一样，但 PostgreSQL 的枚举是一个**共享的类型对象**：复用意味着
 * 以后给文章加一档（比如「定时发布」）会同时改变瞬息那一列允许的取值，而反方向
 * 更糟 —— 加完之后没有任何地方提示「瞬息现在也能被设成那个值了」。
 *
 * 两个功能各自拥有自己的状态类型，多出来的代价是几行声明，换来的是它们的演进
 * 互不牵连。这与「瞬息不是文章的一张表」是同一个判断。
 */
export const momentStatusEnum = pgEnum("moment_status", ["draft", "published"]);

/**
 * 一条瞬息带的那张链接卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么整块存 JSONB，而不是四个真列
 * ══════════════════════════════════════════════════════════════════════════
 * 这张文件末尾那条规则说的「长尾」正是它：卡片**从不参与筛选、排序或索引**，
 * 只在渲染那一条时整块读出来。拆成 `link_url` / `link_title` / … 四列的话，
 * 每加一个字段（将来可能有 `favicon`、`publishedAt`）都要一次迁移，而收益是零。
 *
 * `articles.custom_banner` 是同一个判断的另一个例子。
 *
 * ── 字段用空串而不是可选 ────────────────────────────────────────────────
 * 与 `media.alt` 同一条约定：**空串表示没有**。可选字段会让「作者没填标题」与
 * 「卡片没有标题这个概念」变成两种无法区分的状态，而渲染时两者要做一样的事。
 *
 * ── `url` 由校验层保证是 http/https ─────────────────────────────────────
 * 它会被渲染成一个可点的外链，`javascript:` 与 `data:` 必须在校验层就被拒掉。
 * 数据库这一列只保证它是个字符串 —— 那是**校验层**的职责，不是 CHECK 的
 * （CHECK 里写 URL 协议判断会把这条约束变成一个没人看得懂的正则）。
 */
export type MomentLinkCard = {
  /** 卡片指向的地址。必填，且必须是 http/https。 */
  url: string;
  /** 卡片标题。作者手填 —— 本站**不抓取**对方页面的 OG 标签。 */
  title: string;
  description: string;
  /** 卡片配图，站内 `/uploads/` 地址或外站地址。空串表示不放图。 */
  imageUrl: string;
  /** 站点名，显示在卡片顶部那一行。 */
  siteName: string;
};

/**
 * 瞬息：Twitter 形态的短图文。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 articles 是什么关系（以及为什么不是同一张表加一列 kind）
 * ══════════════════════════════════════════════════════════════════════════
 * 两者共享的东西比看上去少得多。文章有标题、slug、摘要、分类、标签、关联阅读、
 * 封面、版权声明、水印、适龄档、有效期、自定义横幅 —— 一条瞬息一样都没有。
 * 反过来瞬息有链接卡片，文章没有。
 *
 * 合并成一张表的话，上面那十几个列对瞬息而言全部可空，而「可空」会一路传染到
 * 每一个读它们的查询与组件上（`if (article.title)` 变成常态）。而 README 里那条
 * 「一个功能的设置只对该功能生效」也说明了方向：**它们是两个功能**。
 *
 * ── 名字为什么叫 moments 而不是 instants ────────────────────────────────
 * 「瞬息」是对外的中文名，代码里沿用它最常见的英文对应词。库里、路由里、变量名里
 * 到处都会出现它，所以它得是一个读得顺的单词。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  没有时效：内容永久留存
 * ══════════════════════════════════════════════════════════════════════════
 * 站主明确过：「瞬息」只是这个名字，**不是功能**。所以这里没有 `expires_at`，
 * 也没有任何「到期后隐藏」的档位 —— 别因为名字而给它加一个。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  刻意**没有**的东西
 * ══════════════════════════════════════════════════════════════════════════
 *   - `is_pinned` / `pin_level` —— 还没有「置顶某一条」这个需求。判据与下面那条
 *     一样：**没有读取方的列必须写明它不参与什么**（`articles.like_count` 与
 *     `users.member_lv` 都为这句话付过代价）。等真要排序时再加，那是一次直白的迁移。
 *   - `age_rating` —— 适龄档在**媒体**那一层（`media.age_rating`），附件各自带
 *     自己的档位。一条由文字与附件组成的瞬息本身没有「整体档位」可言。
 *   - `metadata` —— 没有要放进去的东西。留着它只会让下一个人以为有人用。
 *
 * ⚠️ `view_count` / `like_count` 曾经在这张单子上，**现在不在了** —— 前台要显示它们
 * （迁移 0022 加的两列）。留这一句是因为这段的判据是「没有读取方的列不要加」，而它们
 * 有读取方；而 `link_card` 那个反例还挂在表里（见那一列的注释）：**没人读写的列不要
 * 因为「以后可能用得上」而留着**。
 */
export const moments = pgTable(
  "moments",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /**
     * 正文。**这样一条瞬息的主体**，附件挂在它后面。
     *
     * 与 `articles.content` / `comments.content` 同一条约定：存**源码**不存渲染结果。
     * 渲染在白名单受限的管线里做，所以正文随时可编辑、可 diff。
     *
     * ── 为什么正文是必填的（纯图帖发不出来）────────────────────────────────
     * 站主的定义是「短文字为主体，图片/视频以附件形式挂在**所有文字**后面」。正文
     * 为空时那句话没有主语，而「只发一张图」这件事在本站有它自己的去处（照片页）。
     *
     * 这个判断由下面那条 CHECK 兜底，所以它是**数据层的**事实而不是约定。站主若
     * 想让纯图帖成立，要改的是这条约束加服务层的同一条判断 —— 两处，不是一处。
     */
    content: text("content").notNull(),

    status: momentStatusEnum("status").notNull().default("draft"),

    /**
     * 发布时间。草稿为 NULL。
     *
     * 与文章同一条策略，且由 CHECK 与 `status` 锁死：发布时写入，降级为草稿时清空，
     * 所以「草稿没有发布时间」是数据库层面的事实，公开查询可以直接依赖它。
     * 往返一次草稿再发布会得到一个**新的**时间 —— `publishedAt` 的含义是
     * 「这个版本是什么时候上线的」。
     */
    publishedAt: timestamp("published_at", { withTimezone: true }),

    /**
     * ⚠️ **已废弃的一列，代码里没有任何地方读写它。**
     *
     * 它曾经是瞬息带的链接卡片。站主 2026-09-11 改了方向：卡片数据不入库，改由正文里
     * 单独成行的地址在渲染时推导（见 `lib/link-card/`）。
     *
     * ── 为什么还留着，而不是删掉 ────────────────────────────────────────────
     * 删一列要生成迁移，而 `drizzle-kit` 会对「删除 + 新增」的组合弹一个
     * **「这是改名吗」的交互提问**，它要求真 TTY —— 在那个环境里生成不了。
     * 站主的决定是：**不折腾这一列，正式部署新建表时不带它就行**。
     *
     * 所以这是**已知的、被接受的不一致**，不是漏改。真要清掉它时：在能看见提示的
     * 终端里跑一次 `pnpm db:generate` 并答 No（新建列/删除列，都不是改名），
     * 然后连同这一列与 `MomentLinkCard` 类型一起删掉。
     */
    linkCard: jsonb("link_card").$type<MomentLinkCard>(),

    /* ------------------------------- 计数 ------------------------------- */

    /**
     * 观看次数。被打开一次加一，**不去重** —— 刷新、重复访问都再计一次。
     *
     * 与 `articles.view_count` 逐条相同，包括那条最重要的取舍：**计数发生在浏览器**。
     * 服务端渲染时自增会把 `generateMetadata` 里那次调用、以及列表页 `<Link>` 的
     * 预取都算成观看 —— 而那些渲染没有读者。所以增长路径只有一条：访客的浏览器在页面
     * 挂载后发一次匿名信标（见 `actions/views.ts`）。
     */
    viewCount: integer("view_count").notNull().default(0),

    /**
     * 点赞数。**当前不参与点赞、排序或任何展示逻辑** —— 它是一个先建好的计数位。
     *
     * 与 `articles.like_count` 同一条：**没有读取方的字段必须写明它当前不参与什么**，
     * 否则迟早有人把它当成权威。`devMode.enabled` 那个只写不读的设置就是这么烂掉的。
     *
     * 前台的时间流**显示**它（站主要求的），但显示的永远是一个 0 —— 显示一个预留位
     * 与「它参与逻辑」是两回事。真接入时写入要照 `viewCount` 用原始 SQL 表达式自增，
     * 不要用字面值 set。
     */
    likeCount: integer("like_count").notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    /*
      前台时间流的主查询是「已发布的、按发布时间倒序」，所以复合索引把过滤与排序
      一起覆盖 —— 与 `articles_status_published_at_idx` 同一个形状。
    */
    index("moments_status_published_at_idx").on(
      table.status,
      table.publishedAt,
    ),
    // 后台列表按更新时间倒序（见 `listAllMoments`）。
    index("moments_updated_at_idx").on(table.updatedAt),

    /*
      空白正文由数据库挡掉，不只靠 Zod。

      ── 这里的 btrim 为什么要多给一个字符集 ────────────────────────────────
      `btrim(x)` **只去空格**，不去制表符与换行。所以 `length(btrim(E'  \t\n ')) > 0`
      是**成立**的 —— 一条正文只有一个换行的瞬息会被数据库放行。

      这不是推出来的，是 `scripts/probe-moment-constraints.sql` 测出来的：那个用例
      原本断言「只有空白的正文被拒绝」，第一次跑就红了。

      显式给出字符集之后，`\t`、`\n`、`\r` 与空格一样被当空。JS 那边的 `trim()` 还
      会顺带处理不换行空格（U+00A0）与全角空格（U+3000），所以**校验层仍然比这里严**
      —— 数据库是兜底，不是唯一防线，这个方向是安全的。

      ── 它曾经是唯一这么写的一条，现在全库统一了 ────────────────────────────
      `articles.content`、`comments.content` 与其余几条 `*_not_blank` 当时用的都是
      同一个 `length(btrim(...)) > 0`，因此带着完全一样的缺口。它们**在同一轮里一起
      修掉了** —— 只修这一张表会让同一条短规则在八处长得不一样，而下一个照着近处抄的
      人会抄到错的那一条。

      判据现在收在文件开头的 `notBlank()` 里（连同「为什么必须写双反斜杠」那段），
      这里是它的用法之一。
    */
    check("moments_content_not_blank", notBlank(table.content)),
    // 让 status 与 published_at 永远不可能各说各话。
    check(
      "moments_published_at_consistent_with_status",
      sql`(${table.status} = 'published' AND ${table.publishedAt} IS NOT NULL)
          OR (${table.status} = 'draft' AND ${table.publishedAt} IS NULL)`,
    ),
  ],
);

/**
 * 一条瞬息附带的图片或视频。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  与 `comment_media` 是同一张表的两次声明，为什么还是分开建
 * ══════════════════════════════════════════════════════════════════════════
 * 两者的形状确实一模一样。合并成一张 `attachments(owner_type, owner_id, media_id)`
 * 看起来更省事，但那正是 `comments` 的排他弧一段里否决过的 `target_type` 方案：
 * 它**没有引用完整性** —— 媒体被删掉时数据库不知道要级联到哪里，而失败是静默的。
 *
 * 所以每多一种「能挂附件的东西」，就多一张两个外键的连接表。代价是表变多，
 * 收益是每条附件关系都由数据库保证两端都存在。
 *
 * ── 附件为什么不是正文里的 `![]()` ──────────────────────────────────────
 * 与评论配图逐字同一条理由，写在那张表上：正文白名单不放行 `img`，图片是**附件**，
 * 按作者排的顺序排在全部文字之后。这样正文里不会出现一段随时可能失效的地址，
 * 而「这张图属于这条瞬息」由外键说了算。
 *
 * ── 两个级联方向 ────────────────────────────────────────────────────────
 *   `moment_id` 级联：瞬息没了，附件关系当然也没了
 *   `media_id`  级联：图片从媒体库里被删掉时，这条关系跟着消失（而不是留一条断链）
 *
 * 后者**不会**反向带走瞬息 —— 删掉一张图不该删掉整条内容。
 * 「删瞬息时要不要把它的附件也从媒体库删掉」是**服务层**的决定（那还要删磁盘文件），
 * 见 `services/moments.ts` 的 `deleteMoment`。
 */
export const momentMedia = pgTable(
  "moment_media",
  {
    momentId: uuid("moment_id")
      .notNull()
      .references(() => moments.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    /**
     * 作者排的顺序。列表按它升序渲染。
     *
     * 与 `comment_media.sort_order` 同一种做法：**存下来而不是靠自增 id 或时间戳推**，
     * 因为那两者都会被「先传了 B 再传 A、然后把 A 拖到前面」这类操作打乱。
     */
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    // 复合主键表达「一条瞬息里同一个文件不该出现两次」。
    primaryKey({ columns: [table.momentId, table.mediaId] }),
    // 反查方向：这个文件被哪条瞬息用着（删除文件前的占用检查、媒体库里的「被引用」）。
    index("moment_media_media_idx").on(table.mediaId),
  ],
);

/* -------------------------------------------------------------------------- */
/* security_events                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 行为日志。**同时是风险评分的唯一数据来源。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么 `type` 是 text 而不是 pgEnum
 * ══════════════════════════════════════════════════════════════════════════
 * 这是这张表最重要的一个决定。pgEnum 每加一个取值都要 `ALTER TYPE ... ADD VALUE`，
 * 而「加一种事件类型」本该是在 `lib/security/event-types.ts` 里写一行的事。
 *
 * 代价是**数据库不认识这些取值**。所以判定挪到了代码里：`services/security-events.ts`
 * 的 `recordEvent` 在写入前查注册表，认不出的类型直接拒绝并打印告警。保证还在，只是
 * 不在这一层。
 *
 * `kind` 则相反 —— 它是一个只有三个取值、且不会随事件类型增长的封闭集合，所以这里
 * 用 CHECK 把它钉住（见下面的约束）。那个 CHECK 拦的是「代码写错了 kind」，不是
 * 「加了新事件类型」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么存 `kind` 一份快照
 * ══════════════════════════════════════════════════════════════════════════
 * 它是注册表里那个 `kind` 的副本，看起来是冗余。但注册表是可以改的：今天把某事件从
 * `negative` 改成 `neutral`，历史行如果只存 `type`，它们在后台日志里会跟着改变分类 ——
 * 而「当时它算不算异常」是一个**已经发生过的事实**，不该被后来的编辑改写。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一列**不存权重**
 * ══════════════════════════════════════════════════════════════════════════
 * 权重与半衰期在读取时从注册表映射。改权重会追溯性地改变历史分数，那是有意的取舍
 * （换来「调参不回填、不迁移」）。见 `event-types.ts` 顶部那段警告。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  IP 只存网段，不存原始地址
 * ══════════════════════════════════════════════════════════════════════════
 * `203.0.113.0/24` 而不是 `203.0.113.47`。评分只需要「大致是同一片网络」，而完整地址
 * 是一份可以被滥用的个人信息。校验请求发给提供方时可以带完整地址（对方本来就收得到），
 * 但它不落库。
 */
export const securityEvents = pgTable(
  "security_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** 事件类型 id，见 `lib/security/event-types.ts`。**由代码校验，数据库不管。** */
    type: text("type").notNull(),
    /** `negative` / `neutral` / `positive` 的快照。见上面那段论证。 */
    kind: text("kind").notNull(),

    /* ------------------------------- 特征 ------------------------------- */

    /** 登录用户。匿名行为为 NULL。用户被删除时置空，而不是连带删掉这条日志。 */
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** 第一方设备 cookie（`space_device`）。不透明的随机串，不含任何用户信息。 */
    deviceId: text("device_id"),
    /** IP 网段，例如 `203.0.113.0/24`。**不是完整地址**。 */
    ipBucket: text("ip_bucket"),
    /**
     * 正文归一化之后的哈希。
     *
     * 用来识别「同一特征反复提交相同正文」。存哈希而**不存正文**：这个功能的用途是
     * 比对，不是留档，而留档会让这张表变成一份内容副本 —— 它连评论表都没有的隐私
     * 问题都会带上。
     */
    contentHash: text("content_hash"),

    /* ------------------------------- 上下文 ------------------------------ */

    /** 受保护功能 id，例如 `comment.create`。非受保护入口产生的事件为 NULL。 */
    feature: text("feature"),
    /** 涉及的人机验证提供方，例如 `turnstile`。 */
    provider: text("provider"),
    /** 长尾细节。**永不索引** —— 需要按它查询的东西就该升成真列。 */
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),

    /* ------------------------------- 时间 ------------------------------- */

    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * 这一行的保留期限，**没有默认值** —— 写入方必须显式算出来。
     *
     * 与 `sessions.expires_at` 同一种做法，理由也一样：给一个 `.defaultNow()` 的话，
     * 遗忘的写入会得到一条「今天到期」的日志，它静默地什么都不留下。
     * 天数由 `eventTtlDays(type)` 给。
     */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    /* -------------------------------- 索引 -------------------------------- */

    /*
      下面三条是评分查询用的。评分的三信号是「按用户的、按设备的、按网段的」，
      每一种都是「等值匹配 + 按时间范围取窗口」，所以都是复合索引且时间在后 ——
      与 `comments_status_created_idx` 同一个形状。
    */
    index("security_events_user_occurred_idx").on(table.userId, table.occurredAt),
    index("security_events_device_occurred_idx").on(
      table.deviceId,
      table.occurredAt,
    ),
    index("security_events_ip_occurred_idx").on(
      table.ipBucket,
      table.occurredAt,
    ),
    // 后台日志按类型筛选（本轮还没有界面，但索引要跟表一起建好）。
    index("security_events_type_occurred_idx").on(table.type, table.occurredAt),
    // 清理过期行时按此扫描。
    index("security_events_expires_at_idx").on(table.expiresAt),

    /* -------------------------------- 约束 -------------------------------- */

    /*
      `kind` 是三个取值的封闭集合。加新的事件类型不需要改这里 —— 只有加新的**大类**
      才需要，而那是要改 `scoring.ts` 的事，不是一次日常调整。
    */
    check(
      "security_events_kind_known",
      sql`${table.kind} IN ('negative', 'neutral', 'positive')`,
    ),
    /*
      刻意**不**要求「至少有一个信号非空」。

      一条三个信号全空的事件会进日志、但不参与任何人的评分（`signalStrength` 对它
      返回 0）。这在首次请求时是真实会发生的：设备 cookie 还没种下、访客未登录、
      请求又没有可用的 IP 头。与其丢掉这条记录，不如留着 —— 它没有危害，而丢掉会让
      「日志里为什么少了这一段」变成一个要重新推的问题。
    */
  ],
);

/**
 * 系统日志与操作日志。两者同一张表，用 `channel` 分开。
 *
 * 为什么不并进 `security_events`：后者记的是访客与账号的安全行为，列里带着网段、
 * 设备、正文摘要等安全特征，而且每一条的类型都要先在 `event-types.ts` 里登记。
 * 本表记的是「站点自己出了什么事」与「管理员做过什么」：既不参与风险评分，也没有
 * 专属安全列。并进去的话，安全专用列对本表每一行都是空值，而每写一条运维日志
 * 都要先登记一个事件类型。
 *
 * 两个通道：
 *
 *   system     站点运行时。调度任务失败、启动期校验失败、外部依赖不可用。
 *   operation  管理员的写操作。建号、改资料、改设置。
 *
 * 判据是「谁产生的」，不是「重不重要」。
 *
 * 保留：每通道最多一万条，另有三十天的最长保留期，先到先得。清理在调度器里，见
 * `lib/logs/prune.ts`。本表刻意不带 `expires_at` 式的逐行期限（对比
 * `security_events`）：保留策略是全局的，逐行存一份等于多出一列会漂移的真相。
 */
export const systemLogs = pgTable(
  "system_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** `system` / `operation`。由下面的 CHECK 钉住。 */
    channel: text("channel").notNull(),
    /** `info` / `success` / `warning` / `error`。界面按该值选色。 */
    level: text("level").notNull(),

    /**
     * 稳定标识，例如 `scheduler.taskFailed`。筛选与聚合认该列，不认 `message`。
     *
     * 与 `security_events.type` 同一层意思：给人读的文案会改，标识不该跟着改。
     * 与 `type` 不同的是，此处不做登记校验 —— 运维日志的取值本来就该随手能加，
     * 而代价只是「多了一个没见过的标识」，不是「一条安全事件被静默丢弃」。
     */
    event: text("event").notNull(),
    /** 一行摘要，写入时定稿。多行内容放 `detail`，此处只留一句。 */
    message: text("message").notNull(),

    /**
     * 操作者。系统日志为 NULL。
     *
     * 与 `security_events.userId` 同一处理：用户被删除时置空，而不是连带删掉日志 ——
     * 「彼时发生过」是已经发生的事实。
     */
    actorId: uuid("actor_id").references(() => users.id, {
      onDelete: "set null",
    }),

    /**
     * 结构化详情。永不索引 —— 需要按此查询的东西就该升成真列。
     *
     * 只放标识符与计数。此处不是给邮箱、口令、令牌原文留的位置：本表会被导出成
     * 文件交给内测的反馈流程，写进去就等于带着该值出了站。
     */
    detail: jsonb("detail")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),

    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // 页面按通道分 Tab，每个 Tab 都是「通道 + 时间倒序」。
    index("system_logs_channel_occurred_idx").on(
      table.channel,
      table.occurredAt,
    ),
    // 按级别筛选。
    index("system_logs_level_occurred_idx").on(table.level, table.occurredAt),
    // 按操作者查询：某个管理员做过什么。
    index("system_logs_actor_occurred_idx").on(table.actorId, table.occurredAt),

    /*
      两个都是封闭集合，且不随业务增长 —— 与 `security_events.kind` 用 CHECK 是同一条
      判断。界面按 `level` 选色、按 `channel` 分页，写错一个取值，该行在页面上就是
      一个没有颜色的东西。
    */
    check(
      "system_logs_channel_known",
      sql`${table.channel} IN ('system', 'operation', 'ui')`,
    ),
    check(
      "system_logs_level_known",
      sql`${table.level} IN ('info', 'success', 'warning', 'error')`,
    ),
  ],
);

/**
 * 导出暂存：日志被导出成文件之后留下的一行记录。
 *
 * 为什么需要一张表，而不是去列目录：文件本身写在 `storage/exports/`（不是
 * `public/` —— 正式构建在启动时把 `public/` 快照成表，运行期写进去的东西一律
 * 404）。而「有哪些导出、各包含什么」要在界面上列出来，靠解析文件名去猜内容，
 * 是一件迟早对不上的事。
 *
 * 此处为内测的反馈系统准备：投稿时把某一份导出一起带走。
 *
 * `createdBy` 与 `system_logs.actorId` 同一处理：删人不删导出的记录 —— 文件还在盘上，
 * 记录先没了，留下来的就是一份查不到来路的文件。
 */
export const logExports = pgTable("log_exports", {
  id: uuid("id").primaryKey().defaultRandom(),

  /** `storage/exports/` 下的文件名，不含目录。 */
  filename: text("filename").notNull(),
  /** 该导出涵盖哪个通道；NULL 表示两个通道都在。 */
  channel: text("channel"),
  /** 按级别筛过的话记下来；NULL 表示未筛。 */
  level: text("level"),
  /** 导出时实际包含的条数。 */
  count: integer("count").notNull(),
  /** 文件字节数。界面上要显示，免得为了一行数字去 stat 磁盘。 */
  sizeBytes: integer("size_bytes").notNull(),

  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* -------------------------------------------------------------------------- */
/* security_subjects                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 一个评分主体的**持久锚点**。只存事实，**不存分数**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要这张表（而不是从事件里算出来）
 * ══════════════════════════════════════════════════════════════════════════
 * 正向加分是「这个身份稳定存在了多久」的函数（见 `scoring.ts` 的 `positiveScore`），
 * 所以它需要一个**首见时间**。有三个看起来更省事的来源，都不能用：
 *
 *   1. `MIN(security_events.occurred_at)` —— 事件会过期被清理，清完之后锚点就往前滑，
 *      于是长期访客的信任分**周期性归零**。而且归零的时机取决于清理任务跑没跑，
 *      不是一个能被复现的行为。
 *   2. cookie 里带一个签发时间 —— 客户端可以伪造。那等于让人自己把首见时间改到一年前，
 *      信任分就成了自选。
 *   3. `users.created_at` —— 只对登录用户存在，而匿名访客（评论的主要来源）没有账号。
 *
 * 所以需要一个自己的、不受 TTL 影响的行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它不存分数
 * ══════════════════════════════════════════════════════════════════════════
 * 分数每次查询现算（见 `scoring.ts` 顶部）。在这张表里放一个 `score` 列的话，它立刻
 * 变成一个会漂移的派生值：衰减要不要每天跑？跑漏了怎么办？多实例同时写呢？这个项目
 * 已经在别处吃过「缓存与真相不一致」的亏。
 *
 * 将来若要做「管理员手动信任某人」，加一列 `manual_adjustment`（一个**事实型输入**），
 * 而不是在这里存结果。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么 `verification_pass_count` 是事实而不是分数
 * ══════════════════════════════════════════════════════════════════════════
 * 它记录「这个人完成过几次验证」。它现在不参与评分 —— 记它是因为「通过率」是一个
 * 以后很可能想看的信号（反复失败又突然通过是可疑的），而现在多存一个整数远比以后
 * 回填历史便宜。
 */
export const securitySubjects = pgTable(
  "security_subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /**
     * `user:<uuid>` / `device:<uuid>` / `ip:<网段>`。
     *
     * 前缀不是装饰：它让「kind 与 key 不一致」这件事可以被一条 CHECK 挡住（见下）。
     * 那种不一致是静默的 —— `kind` 决定正向加分的权重（user 1.0 / device 0.4 /
     * ip 0.1），两者对不上会让一个身份按错误的速率涨分，而界面上什么都看不出来。
     */
    subjectKey: text("subject_key").notNull(),
    /** `user` / `device` / `ip`。决定正向加分的权重。 */
    kind: text("kind").notNull(),
    /**
     * 这个身份第一次出现在站点上的时刻。**正向加分的唯一锚点。**
     *
     * 它写在默认值上，但只在插入那一行时生效 —— 之后的更新永远不该碰它。
     */
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** 最近一次见到它。用于清理长期不活跃的主体（本轮还没有清理任务）。 */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** 完成过多少次人机验证。见上面那段论证。 */
    verificationPassCount: integer("verification_pass_count").notNull().default(0),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  },
  (table) => [
    /*
      一个特征只有一行 —— `recordEvent` 靠 `onConflictDoUpdate` 用它做 upsert。
      用 `uniqueIndex` 而不是表级 `unique()`：这张表**没有被任何外键引用**，所以
      drizzle-kit 那条「唯一约束必须排在外键之前」的顺序坑在这里不成立。
      （`comments_id_root_unique` 上面解释了那个坑什么时候才要命。）
    */
    uniqueIndex("security_subjects_key_unique").on(table.subjectKey),
    index("security_subjects_last_seen_idx").on(table.lastSeenAt),

    check(
      "security_subjects_kind_known",
      sql`${table.kind} IN ('user', 'device', 'ip')`,
    ),
    // key 的前缀必须与 kind 一致。见 `subjectKey` 那一列上的论证。
    check(
      "security_subjects_key_matches_kind",
      sql`${table.subjectKey} LIKE ${table.kind} || ':%'`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* identity: 统一身份中心                                                       */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
  这一组表在逻辑上不属于「本站」，而属于**统一身份中心（iCe ID）**。
  ══════════════════════════════════════════════════════════════════════════

  站主的定位是「本站用户中心 vs 统一身份中心」两个主体，两者之间也走 API —— 本站
  自己是 iCe ID 的第一个接入方。所以这几张表描述的是**身份服务自己的账本**，
  而不是本站的业务数据。

  ── 硬规矩：谁能读这几张表 ────────────────────────────────────────────────
  **只有 `src/lib/identity/**` 可以。** 其它任何模块（包括本站后台）要用户数据，
  一律经 `lib/identity/directory.ts` 这一个出口。这条由
  `scripts/check-identity-boundary.ts`（`pnpm check:identity`）强制。

  ── 共同的存储约定 ────────────────────────────────────────────────────────
  凡是「凭据」性质的东西 —— 应用 secret、互联密钥 secret、授权码、令牌 ——
  **一律只存 SHA-256 摘要，明文只在签发的那一刻出现一次**。这与 `sessions` 表
  存会话令牌摘要是同一套范式，理由也一样：库被读走也不等于身份被冒充。
*/

/* ---- 枚举 ----------------------------------------------------------------- */

/** 应用凭据类型。public 指无法保密的环境（SPA、原生 App），必须走 PKCE。 */
export const identityClientTypeEnum = pgEnum("identity_client_type", [
  "confidential",
  "public",
]);

export const identityClientStatusEnum = pgEnum("identity_client_status", [
  "active",
  "disabled",
]);

export const identityProductStatusEnum = pgEnum("identity_product_status", [
  "active",
  "archived",
]);

/**
 * 密钥的方向。**两边的语义完全不同，不要混用。**
 * - `inbound`：**别人拿它来访问我**（我是发证方，他站是来验身份的）
 * - `outbound`：**我拿它去访问别人**（我是从站，另一边的身份中心是发证方）
 */
export const identityInterkeyDirectionEnum = pgEnum("identity_interkey_direction", [
  "inbound",
  "outbound",
]);

export const identityInterkeyStatusEnum = pgEnum("identity_interkey_status", [
  "active",
  "disabled",
  "revoked",
]);

export const identityTokenKindEnum = pgEnum("identity_token_kind", [
  "access",
  "refresh",
  "id",
]);

/* ---- 产品 ----------------------------------------------------------------- */

/**
 * 产品 —— 站主的一个产品占一行。
 *
 * ── 为什么产品和应用要分开 ────────────────────────────────────────────────
 * 一个产品通常有多个接入端（Web、iOS、桌面、服务端），它们是**不同的 OAuth
 * 客户端**（各自的回调地址、各自的 secret），但属于同一个产品、共享同一套
 * 用户与授权。把这两层压成一层的话，「同一个产品下再加一个端」就得再造一个
 * 看起来像新产品的东西。
 */
export const identityProducts = pgTable(
  "identity_products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** URL 友好的稳定标识，一旦定下不建议改（会出现在接入方的配置里）。 */
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    logoUrl: text("logo_url"),
    status: identityProductStatusEnum("status").notNull().default("active"),

    /**
     * 本站自身那个产品。站长一开启主站模式就自动建出来，**不可删除**。
     * 见 `docs/identity-center/spec.md`「5.2 产品与应用」。
     */
    isSystem: boolean("is_system").notNull().default(false),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("identity_products_slug_unique").on(table.slug),
    /*
      ⚠️ **「本站自身」只能有一个。**
      部分唯一索引（只约束 is_system 为真的那些行）—— 普通的行不限个数。

      少了它，自动配置**跑两次就会建出两个**「本站自身」，而后果不是报错：
      `describeSelfHosting()` 的 `limit(1)` 会随机挑一个，于是密钥轮换改的
      可能是另一个 —— 从站登录时好时坏，而没有任何地方看得出来。
    */
    uniqueIndex("identity_products_system_unique")
      .on(table.isSystem)
      .where(sql`${table.isSystem}`),
    check("identity_products_slug_not_blank", notBlank(table.slug)),
    check("identity_products_name_not_blank", notBlank(table.name)),
  ],
);

/* ---- 应用（OAuth 客户端） -------------------------------------------------- */

/**
 * 应用 —— 一个具体的接入端。**`clientId` 就是对外的 App ID。**
 *
 * 站主要求每个应用注册时必须填三样：**App ID、白名单域、回调地址**。
 */
export const identityClients = pgTable(
  "identity_clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => identityProducts.id, { onDelete: "cascade" }),

    /** App ID。对外公开，形如 `ice_<随机>`。 */
    clientId: text("client_id").notNull(),

    /**
     * 应用凭据的摘要。**明文只在创建那一刻返回一次，之后谁也读不回来。**
     * public 类型（SPA / 原生 App）没有 secret，这一列为空。
     */
    clientSecretHash: text("client_secret_hash"),

    name: text("name").notNull(),
    description: text("description"),
    logoUrl: text("logo_url"),

    /**
     * 白名单域。该应用允许的来源，例如 `https://app.example.com`。
     *
     * ⚠️ 它是**第二道闸**，不是 `redirectUris` 的替代品：回调地址必须逐字符
     * 落在 `redirectUris` 里，白名单域另有一道校验（CORS 与来源检查）。
     */
    allowedOrigins: jsonb("allowed_origins").$type<string[]>().notNull().default([]),

    /**
     * 回调地址。授权完成后跳回哪里。
     *
     * ⚠️ **校验必须逐字符精确比对，禁止前缀 / 子串 / 通配匹配。**
     * 这是 OAuth 最经典的漏洞点（开放重定向 → 授权码被窃取）。项目里
     * `lib/link-card/` 做过同类防护，是同一条道理：**别让用户提供的字符串
     * 决定我们要把凭据送到哪儿去**。
     */
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),

    allowedScopes: jsonb("allowed_scopes").$type<string[]>().notNull().default([]),

    /** 从站接收会员变更通知与断线重连同步的 Webhook 地址（选填，HTTPS）。 */
    webhookUrl: text("webhook_url"),
    /** 最近一次 Webhook 投递的在线判定；掉线后恢复在线时触发全量重同步。 */
    webhookOnline: boolean("webhook_online").notNull().default(true),
    /** 最近一次 Webhook 投递或同步成功的时间。 */
    webhookLastSyncedAt: timestamp("webhook_last_synced_at", {
      withTimezone: true,
    }),
    /** 最近一次 Webhook 投递失败的错误摘要，成功时清空。 */
    webhookLastError: text("webhook_last_error"),

    clientType: identityClientTypeEnum("client_type")
      .notNull()
      .default("confidential"),
    /**
     * 授权码流程安全模式：
     * - `enhanced`（默认）：强制使用 S256 PKCE，防授权码截获与恶意兑换；
     * - `standard`（兼容，不安全）：仅允许机密客户端在未传 PKCE 时走传统授权码 + client_secret 认证。
     */
    authorizationSecurityMode: text("authorization_security_mode")
      .$type<"enhanced" | "standard">()
      .notNull()
      .default("enhanced"),
    status: identityClientStatusEnum("status").notNull().default("active"),

    /** 本站自身那个应用。自动创建、不可删除，凭据可轮换（见 spec 5.2）。 */
    isSystem: boolean("is_system").notNull().default(false),

    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("identity_clients_client_id_unique").on(table.clientId),
    index("identity_clients_product_idx").on(table.productId),
    index("identity_clients_status_idx").on(table.status),

    /** 同 `identity_products_system_unique`：本站自身那条应用也只有一个。 */
    uniqueIndex("identity_clients_system_unique")
      .on(table.isSystem)
      .where(sql`${table.isSystem}`),

    check("identity_clients_name_not_blank", notBlank(table.name)),

    /*
      jsonb 列存错类型是**无声的**：一个误写成对象的 redirect_uris 在读取端会
      变成「找不到回调地址」，而不是报错。这几条把它挡在写入那一刻。
    */
    check(
      "identity_clients_origins_is_array",
      sql`jsonb_typeof(${table.allowedOrigins}) = 'array'`,
    ),
    check(
      "identity_clients_redirect_uris_is_array",
      sql`jsonb_typeof(${table.redirectUris}) = 'array'`,
    ),
    check(
      "identity_clients_scopes_is_array",
      sql`jsonb_typeof(${table.allowedScopes}) = 'array'`,
    ),

    /*
      非 public 的应用必须有 secret 摘要；public 的必须没有。
      两个方向都要写死 —— 只写一个方向的话，一个被误设成 public 的机密应用
      会「看起来正常」，而它的凭据其实已经不再被校验了。
    */
    check(
      "identity_clients_secret_matches_type",
      sql`(${table.clientType} = 'public') = (${table.clientSecretHash} IS NULL)`,
    ),
    check(
      "identity_clients_auth_security_mode_valid",
      sql`${table.authorizationSecurityMode} IN ('enhanced', 'standard')`,
    ),
    check(
      "identity_clients_standard_mode_requires_confidential",
      sql`${table.authorizationSecurityMode} = 'enhanced' OR ${table.clientType} = 'confidential'`,
    ),
  ],
);

/* ---- 站点互联密钥 ---------------------------------------------------------- */

/**
 * 站点之间的互联密钥 —— 站主说的「多个 API Key 和 Secret Key 的管理」。
 *
 * ⚠️ **不要和 `identity_clients` 混为一谈。** 那是「应用接进 iCe ID」，
 * 这是「一个 iCe ID 接另一个 iCe ID」。两者的凭据不可互换。
 */
export const identityInterkeys = pgTable(
  "identity_interkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** 给人看的名字，便于站长分辨哪条是哪个站。 */
    label: text("label").notNull(),

    /** 公开的那一半 —— 相当于用户名，随请求一起发出去。形如 `ik_<随机>`。 */
    keyId: text("key_id").notNull(),

    /**
     * Secret 的**摘要**。用于 `inbound` —— 别人拿它来访问我，我只需要**验证**，
     * 不需要读回原文，所以哈希就够（与 `identity_clients` 同一条规矩）。
     *
     * ⚠️ `outbound` 时这一列为空，理由见 `secretEncrypted`。
     */
    secretHash: text("secret_hash"),

    /**
     * Secret 的**密文**。用于 `outbound` —— 我作为 RP 连主站时，要拿它去
     * `主站/token` 做客户端认证。
     *
     * ── 为什么这里必须是可逆的（一个**有理由的**例外）──────────────────────
     * 项目里凡是凭据一律只存哈希，但那条规矩的适用条件是**「我验证别人给我的」**。
     * 这里是反过来的：**「我要向别人出示」** —— 读不回原文就用不了。
     *
     * 所以它用 `lib/identity/crypto.ts` 的 AES-256-GCM 加密，密钥由 SYSTEM_KEY
     * 派生。于是它的保密性最终落在**那把主密钥**上（`.env` 里、不进镜像层），
     * 而不是落在这张表的访问控制上。这是 SYSTEM_KEY 的第一个真实用途。
     *
     * ⚠️ 代价要说清：**换了 SYSTEM_KEY，这一列就永久解不开**，从站得重新连一次
     * 主站。这也是为什么 `crypto.ts` 里的密文带 `enc:v1:` 版本前缀 —— 将来要让
     * 新旧密钥并存、把这一列平滑迁移过去，那个前缀就是入口。
     */
    secretEncrypted: text("secret_encrypted"),

    direction: identityInterkeyDirectionEnum("direction").notNull(),

    /**
     * 对端的 issuer（只有 `outbound` 有意义）。
     * 从站模式下记录「我连的是谁」，供连接测试与失效告警使用。
     */
    remoteIssuer: text("remote_issuer"),

    /**
     * **本站自身那条。** 站长开启主站模式时自动创建。
     *
     * 后台「密钥管理」页里它置顶、不可删除 —— 因为删掉它等于把本站用户中心
     * 从身份中心上摘下来。轮换它之后要「一键注入本站用户中心」（spec 5.2）。
     */
    isSelf: boolean("is_self").notNull().default(false),

    status: identityInterkeyStatusEnum("status").notNull().default("active"),

    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),

    /*
      ── 轮换的痕迹（现在用不上，但必须先把位置留出来） ──────────────────────
      站主说主密钥「目前不可轮换，但需要做好未来支持轮换的准备」。这里同理：
      轮换不是覆盖，而是**新增一条 + 把旧的标记为 superseded**。留着这两列，
      将来才能回答「这把密钥是谁换掉的、换了之后旧的那把还在不在」。
    */
    rotatedFromId: uuid("rotated_from_id"),
    keyVersion: integer("key_version").notNull().default(1),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("identity_interkeys_key_id_unique").on(table.keyId),
    index("identity_interkeys_direction_idx").on(table.direction),
    index("identity_interkeys_status_idx").on(table.status),

    check("identity_interkeys_label_not_blank", notBlank(table.label)),

    /* outbound 必须知道对端是谁；inbound 不该有。 */
    check(
      "identity_interkeys_remote_matches_direction",
      sql`(${table.direction} = 'outbound') = (${table.remoteIssuer} IS NOT NULL)`,
    ),

    /*
      ⚠️ **两个方向的凭据存在不同的列里。**

      少了它，会漏掉两种都很难发现的错：

        - 一个 `inbound` 行带着一份**可解密的密文** —— 那是别人的 secret 落在
          我们库里、而且我们还能读出来。它看起来完全正常（有 label、有 key_id），
          只有哪天库被读走时才会现形。
        - 一个 `outbound` 行只带**哈希** —— 从站根本连不上主站，而那要等到有人
          真的去连才发现，而那可能是几天之后。

      ── 为什么写成一条，而不是「两个方向各一条」────────────────────────────
      第一版是分成两条的（`..._inbound_hashes` 与 `..._outbound_encrypts`），
      探针当场发现它们**重叠**：「outbound 带了 hash」同时违反两条，而 Postgres
      报哪一条是**随机的** —— 于是那条「断言是哪一条拒的」的用例变得不可靠。

      写成一条既有**唯一的答案**，也把「两个方向各自该长什么样」放在同一个地方
      读得出来。**约束的重叠不是冗余，是让失败信息变得不能依赖。**
    */
    check(
      "identity_interkeys_secret_matches_direction",
      sql`(
        (${table.direction} = 'inbound'  AND ${table.secretHash} IS NOT NULL AND ${table.secretEncrypted} IS NULL)
        OR
        (${table.direction} = 'outbound' AND ${table.secretEncrypted} IS NOT NULL AND ${table.secretHash} IS NULL)
      )`,
    ),

    /*
      ⚠️ **这一列里必须躺着密文，不能是明文。**

      用途与 `identity_totp_credentials` 上那条一样：保证「有人手滑把明文密钥
      直接写进库里」这件事**在数据库这一层就被拦住**，而不是靠每一个写入点自觉。

      ⚠️ 加它是因为 2026-09-12 站主提的那件事：「所有受蝴蝶锁保护的数据，它的
      增删改查都应该通过蝴蝶锁自己的安全通道完成，避免被绕过。」
      当时盘了一遍，**这一列是唯一没有闸的那个** —— TOTP 那张表早就有，
      而互联凭据这一张只有「方向与哈希对得上」那条（它管的是**形状**，不是**密文**）。

      ⚠️ **`IS NULL OR` 不能省。** `inbound` 的行这一列本来就是 NULL
      （它只带哈希），而 `NULL LIKE 'enc:v2:%'` 求值为 NULL —— CHECK 见到 NULL
      是放行的，所以理论上可以省；但写出来更清楚，也不依赖读者记得那条 SQL 语义。

      📌 这是**第二处**把密文格式硬编码进数据库的地方（第一处是 TOTP）。
      失败方式很安静：格式一改、约束没改，于是每一次写入都被拒，而报出来的
      是一句 `23514` 加一段行内容。**改 `enc:v2:` 时要一起 grep 这两处。**
    */
    check(
      "identity_interkeys_secret_is_sealed",
      sql`${table.secretEncrypted} IS NULL OR ${table.secretEncrypted} LIKE 'enc:v2:%'`,
    ),
  ],
);

/* ---- 授权码 ---------------------------------------------------------------- */

/**
 * OAuth 授权码。**寿命只有 60 秒，且只能用一次。**
 *
 * 表里存摘要而不是明文码：授权码是短暂凭据，但「短暂」不等于「泄露无所谓」——
 * 拿到它就能在 60 秒内换到令牌。
 */
export const identityAuthorizationCodes = pgTable(
  "identity_authorization_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 授权码的 SHA-256 摘要。 */
    codeHash: text("code_hash").notNull(),

    /**
     * ⚠️ 外键指向 `identity_clients.client_id`，**不是它的主键 id**。
     *
     * 少了这个外键，删掉一个应用之后，它签发的授权码会变成孤儿留在表里。
     * 「删应用 = 它的东西一起没」这句话，依据必须是数据库的 cascade，
     * 不能是「调用方记得手动清理」。
     *
     * （2026-09-12 补：原先这一列是裸 `text`。雪梨在写 `deleteProduct` 时按
     * 「级联会带走令牌」写注释，而那在当时**根本不成立** —— 见迁移 0025。）
     */
    clientId: text("client_id")
      .notNull()
      .references(() => identityClients.clientId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    /** 换取令牌时必须与这次完全一致 —— 这是防开放重定向的第二道锁。 */
    redirectUri: text("redirect_uri").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),

    /** PKCE。`code_challenge_method` 目前只允许 S256。 */
    codeChallenge: text("code_challenge"),
    codeChallengeMethod: text("code_challenge_method"),

    /** OIDC 的 nonce，要原样带进 ID Token。 */
    nonce: text("nonce"),

    /** 用户是何时完成认证的 —— ID Token 里的 `auth_time` 取自这里。 */
    authTime: timestamp("auth_time", { withTimezone: true }).notNull().defaultNow(),

    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** 被兑换过就填上。重放时据此拒绝，并记一条审计事件。 */
    consumedAt: timestamp("consumed_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("identity_authorization_codes_code_hash_unique").on(table.codeHash),
    index("identity_authorization_codes_expires_idx").on(table.expiresAt),
    index("identity_authorization_codes_user_idx").on(table.userId),
  ],
);

/* ---- 令牌 ------------------------------------------------------------------ */

/**
 * access / refresh / id token。三种在这里是同一张表的不同 `kind`。
 *
 * ⚠️ `kind` 是 `id` 的行**不会被查**（ID Token 是 JWT，验证方靠公钥自证）。
 * 记它只是为了审计「什么时候给谁签过一张 ID Token」，以及支持撤销。
 */
export const identityTokens = pgTable(
  "identity_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull(),
    kind: identityTokenKindEnum("kind").notNull(),

    /**
     * ⚠️ 外键指向 `identity_clients.client_id`。理由与授权码那一列逐字相同。
     *
     * 这一列尤其要紧：**令牌是长期凭据**。删掉一个应用而它的令牌还留着，
     * 那些令牌就是一把还在生效的钥匙 —— 而 `findToken()` 只查这张表，
     * 不看那个 client 还在不在。
     */
    clientId: text("client_id")
      .notNull()
      .references(() => identityClients.clientId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),

    /** refresh 链：续签出来的令牌指回它换掉的那一个。 */
    parentId: uuid("parent_id"),

    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),

    /** 设备与网段信息，供「会话与设备」页展示。**不放 IP 原文。** */
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),

    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("identity_tokens_token_hash_unique").on(table.tokenHash),
    index("identity_tokens_user_idx").on(table.userId),
    index("identity_tokens_client_idx").on(table.clientId),
    index("identity_tokens_expires_idx").on(table.expiresAt),

    /* 「没被撤销」与「没有撤销时间」必须同时成立，否则撤销状态无法解释。 */
    check(
      "identity_tokens_revocation_consistent",
      sql`(${table.revokedAt} IS NULL) = (${table.revokedReason} IS NULL)`,
    ),
  ],
);

/* ---- 授权同意 -------------------------------------------------------------- */

/**
 * 用户对某个应用的授权记录。
 *
 * 这张表支撑「授权记录」页 —— 用户能看到自己授权过谁，并能撤销。
 * Google / Apple 都有这个页面；没有它，一次授权就等于永久授权。
 */
export const identityConsents = pgTable(
  "identity_consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** ⚠️ 外键指向 `identity_clients.client_id`，理由同授权码那张表。 */
    clientId: text("client_id")
      .notNull()
      .references(() => identityClients.clientId, { onDelete: "cascade" }),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),

    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    /*
      一个用户对一个应用只有一条**有效**记录。
      部分唯一索引（只约束 revoked_at IS NULL 的那些）—— 撤销之后可以重新授权，
      历史记录保留下来，而「当前有没有授权」的判据仍然唯一。
    */
    uniqueIndex("identity_consents_active_unique")
      .on(table.userId, table.clientId)
      .where(sql`${table.revokedAt} IS NULL`),
    index("identity_consents_user_idx").on(table.userId),
    check(
      "identity_consents_scopes_is_array",
      sql`jsonb_typeof(${table.scopes}) = 'array'`,
    ),
  ],
);

/* Webhook 投递队列（会员变更与断线重连补推） */

/**
 * 第三方应用 Webhook 待重试/补推记录。
 *
 * 从站掉线导致单次推送失败时入队，按指数退避探测从站恢复在线后，
 * 立即触发 `membership.batch_sync` 全量补齐该从站所有授权用户的最新会员状态。
 */
export const identityWebhookDeliveries = pgTable(
  "identity_webhook_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => identityClients.clientId, { onDelete: "cascade" }),
    /** `null` 表示整站批量对齐任务（`membership.batch_sync`）。 */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastError: text("last_error"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("identity_webhook_deliveries_due_idx").on(
      table.status,
      table.nextAttemptAt,
    ),
    index("identity_webhook_deliveries_client_idx").on(
      table.clientId,
      table.status,
    ),
    check(
      "identity_webhook_deliveries_event_valid",
      sql`${table.event} IN ('membership.updated', 'membership.batch_sync')`,
    ),
    check(
      "identity_webhook_deliveries_status_valid",
      sql`${table.status} IN ('pending', 'delivered', 'failed')`,
    ),
  ],
);

/* ---- 身份链接（从站模式） -------------------------------------------------- */

/**
 * 本地用户 ↔ 远端身份 的映射。**从站模式的核心表。**
 *
 * `remote_subject` 是对端 issuer 下的用户标识（OIDC 的 `sub`）。它与
 * `users.sso_id` 的关系：`sso_id` 是**本站给这个人分配的**跨站身份锚点，
 * 而这一行记录的是「这个本地账号对应远端哪个人」。一台机器可以同时连多个
 * issuer，所以唯一性是 `(issuer, subject)` 而不是单独的 subject。
 */
export const identityLinks = pgTable(
  "identity_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    /** 对端的 issuer。切换/重连另一个身份中心时，旧链接不会被误用。 */
    remoteIssuer: text("remote_issuer").notNull(),
    remoteSubject: text("remote_subject").notNull(),

    /** 远端最后一次同步过来的资料快照，供排查「为什么昵称没更新」。 */
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),

    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("identity_links_remote_unique").on(
      table.remoteIssuer,
      table.remoteSubject,
    ),
    index("identity_links_user_idx").on(table.userId),
    check("identity_links_issuer_not_blank", notBlank(table.remoteIssuer)),
    check("identity_links_subject_not_blank", notBlank(table.remoteSubject)),
  ],
);

/* ---- 限流 ------------------------------------------------------------------ */

/**
 * 限流计数。**为什么落库而不是放内存 Map。**
 *
 * token 端点是没有身份之前的暴力破解入口，必须限流。而本站跑在多个容器里，
 * 进程内的 Map 各算各的 —— 攻击者只要轮着打就能把限制除以容器数。落在共享库上
 * 才是全局的。
 *
 * 固定窗口计数：`(bucket_key, window_start)` 是主键，每来一次就 upsert +1。
 * 它有自己的已知弱点（窗口边界处可能放过两倍流量），对当前的规模完全够用，
 * 而且实现简单到不会有第二种解释。
 */
export const identityRateLimits = pgTable(
  "identity_rate_limits",
  {
    /** 形如 `token:client:<clientId>` 或 `token:ip:<网段>`。**ip 只存网段，不存原文。** */
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: "identity_rate_limits_pk",
      columns: [table.bucketKey, table.windowStart],
    }),
    check("identity_rate_limits_bucket_not_blank", notBlank(table.bucketKey)),
  ],
);

/* ---- 第二因素：Passkey 与双重验证 ------------------------------------------ */

/*
  ⚠️ 下面四张表都在 `identity_` 名下，所以 `pnpm check:identity` 会自动把它们管住：
  **只有 `src/lib/identity/**` 能直查**。

  这是有意的，不是顺手放在这里。第二因素凭据回答的是「这个人是这个人吗」，
  和 `identity_links` / `identity_consents` 同级 —— 它属于身份中心，不属于
  设置系统、更不属于任何调用方。谁要读，走身份中心的 API。
*/

/**
 * TOTP 凭据 —— 「双重验证」的底座。**一个用户最多一条。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一列的密钥是**密文**，而别的凭据都是散列
 * ══════════════════════════════════════════════════════════════════════════
 * 会话令牌、授权码、client secret、恢复码 —— 全项目一律只存 `sha256`，因为校验
 * 只需要「比对」。**TOTP 做不到**：服务端必须拿得到密钥原文，才能算出用户此刻
 * 屏幕上应该显示的那六位数。所以它只能**可逆加密**地存，走 `crypto.ts` 的
 * `encryptString()`（AES-256-GCM，SYSTEM_KEY 经 HKDF 派生）。
 *
 * 代价有两面，两面都要说清楚：
 *
 * 1. **`.env` 里的 SYSTEM_KEY 丢了，所有人的 TOTP 都解不开** —— 与「蝴蝶锁」
 *    同一类后果、同一把根密钥。所以它带着 `enc:v1:` 版本前缀，将来换钥能双读，
 *    而不是把所有人锁在门外。
 * 2. 它**比散列弱一格**：拿到库 + 拿到 SYSTEM_KEY，等于拿到所有人的第二因素。
 *    这是「可逆」这件事本身的性质，不是实现没做好。
 *
 * ── 为什么算法参数要存下来 ────────────────────────────────────────────────
 * SHA1 / 6 位 / 30 秒是今天的默认值（RFC 6238 附录里的互操作档），但**不是永久
 * 的**。把它们写进每一行，将来改默认值时老密钥仍按当初的参数校验 —— 否则升级
 * 那一刻，所有已开启的人会被锁在外面。
 */
export const identityTotpCredentials = pgTable(
  "identity_totp_credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    /** 共享密钥的密文，形如 `enc:v1:<base64(iv|tag|ciphertext)>`。 */
    secretEncrypted: text("secret_encrypted").notNull(),

    /** `SHA1` / `SHA256` / `SHA512`。**大写**，与 `node:crypto` 的 `createHmac` 同名。 */
    algorithm: text("algorithm").notNull().default("SHA1"),
    /** 验证码位数。RFC 6238 默认 6。 */
    digits: integer("digits").notNull().default(6),
    /** 时间步长（秒）。RFC 6238 默认 30。 */
    periodSeconds: integer("period_seconds").notNull().default(30),

    /**
     * 确认时刻。**为 `null` 表示「已生成密钥、但还没验过一次码」。**
     *
     * ⚠️ 「生效」的判据是 `confirmed_at IS NOT NULL`，不是「这一行存在」。
     * 少了这一步，一次扫码失败（用户扫了但没输入验证码就关掉页面）就会留下一条
     * 半开的凭据 —— 而那时用户既没记下密钥、也没见过恢复码，等于被自己的账号
     * 关在门外。所以未确认的行**不参与校验**，并且允许被直接覆盖重来。
     */
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),

    /**
     * 最后一次**成功**校验的时间步（`floor(unixSeconds / period)`）。
     *
     * ⚠️ 这是防重放的：同一个六位数在它的 30 秒窗口内可以被重复提交，而攻击者
     * 若拿到一个用过的码，不该还能再用一次。校验通过时要求 `step > last_used_step`，
     * 成功后再写回。**它只增不减** —— 时钟回拨不该让一个用过的码重新生效。
     */
    lastUsedStep: bigint("last_used_step", { mode: "number" }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    /*
      一个人只有一条 TOTP —— 用唯一索引表达，而不是靠服务层自觉。
      两条并存的话，「现在用哪一条校验」就成了一个没有答案的问题：按创建时间取最新
      的话，旧密钥永远校验不过，而界面上又看不出来它还开着。
    */
    uniqueIndex("identity_totp_credentials_user_unique").on(table.userId),
    check(
      "identity_totp_credentials_algorithm_not_blank",
      notBlank(table.algorithm),
    ),
    check(
      "identity_totp_credentials_digits_range",
      sql`${table.digits} BETWEEN 6 AND 8`,
    ),
    check(
      "identity_totp_credentials_period_positive",
      sql`${table.periodSeconds} > 0`,
    ),
    check(
      "identity_totp_credentials_secret_prefixed",
      /*
        ⚠️ 前缀从 `enc:v1:` 改成了 `enc:v2:`（2026-09-12，密钥环）。

        这条约束的**用途没变**：保证这一列里躺着的是一个密文，而不是有人
        手滑把明文密钥写了进去。变的是格式 —— 数据密文现在自带「是哪一代钥匙」
        （`enc:v2:data:N:`），见 `lib/keyring/seal.ts`。

        ⚠️ 它是**上一版里唯一一处把密文格式硬编码进数据库**的地方，而这类耦合
        的失败方式很安静：服务层改了格式、约束没改，于是**每一次写入都被
        数据库拒掉**，而报出来的是一句 `23514` 加一段行内容 —— 看不出是格式问题。

        📌 抓到它的是 `probe-identity-mfa-db`（真去写一行 TOTP 凭据）。
        读代码是看不出来的：`LIKE 'enc:v1:%'` 在 schema 里长得完全正常。

        ⚠️ 包钥匙用的**仍然是 `enc:v1:`**（`keyring_entries.wrapped`）——
        那是另一个格式，别把这两处一起改。
      */
      sql`${table.secretEncrypted} LIKE 'enc:v2:%'`,
    ),
  ],
);

/**
 * TOTP 的恢复码。
 *
 * ── 为什么是**多行**，不是一行里塞一个 JSON 数组 ──────────────────────────
 * 每个码要被**单独**标记用过（`used_at`）。塞进一个 jsonb 数组的话，「第 3 个码
 * 用过了」这件事要么读改写整行（并发下会丢更新），要么把数组拆开查 —— 而拆开查
 * 正是这张表的样子。何况「还剩几个没用」是这一页最常问的问题，一行一个计数查询
 * 就够了。
 *
 * ── 与 TOTP 密钥不同，这里存的是散列 ─────────────────────────────────────
 * 恢复码校验只需要「比对」，不需要还原 —— 所以照全项目的规矩只存 `sha256`。
 * 明文只在生成那一刻返回一次。
 */
export const identityRecoveryCodes = pgTable(
  "identity_recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    /**
     * 规范化之后的码的 `sha256`。
     *
     * ⚠️ **规范化必须在哈希之前做**：「`a1b2-c3d4`」「`A1B2C3D4`」「`a1b2 c3d4`」
     * 是同一个码的三种写法，用户抄下来时一定会混用。哈希在规范化之后，比对才有意义。
     * 规范化函数在 `lib/identity/mfa/recovery.ts`，**它是接口的一部分**，别在别处
     * 再写一份。
     */
    codeHash: text("code_hash").notNull(),

    /** 用过一次就作废。**不删行** —— 删了就查不出「这个账号的恢复码被谁用掉了」。 */
    usedAt: timestamp("used_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    /*
      全局唯一，不只是「同一用户内唯一」：`code_hash` 是查这一行时唯一的入口，
      检索时手里**没有** `user_id`（用户只是把码输进来，还没证明他是谁）。
      局部唯一的话，两条同值的码会让那个查询返回多行，而「挑哪一行」没有正确答案。
    */
    uniqueIndex("identity_recovery_codes_hash_unique").on(table.codeHash),
    index("identity_recovery_codes_user_idx").on(table.userId),
  ],
);

/**
 * WebAuthn 凭据（Passkey）。
 *
 * ── 一个用户**可以有多条** ────────────────────────────────────────────────
 * 与 TOTP 相反。手机、笔记本、硬件钥匙各是一条 —— 这正是 Passkey 相对 TOTP 的
 * 好处，也是为什么「移除最后一条」必须被服务层拦住（见 `mfa/credentials.ts`）。
 */
export const identityWebauthnCredentials = pgTable(
  "identity_webauthn_credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    /**
     * 凭据 ID，base64url。
     *
     * ⚠️ **它由验证器生成、对服务端是不透明的字节串** —— 不要试图解析它，
     * 也不要假设它有长度上限之外的结构。
     */
    credentialId: text("credential_id").notNull(),

    /**
     * COSE 编码的公钥，base64url。
     *
     * ⚠️ 存的是**编码后的原字节**，不是某种「解析好的」结构 —— 断言校验时
     * 要把它原样交回 `@simplewebauthn/server`。自己拆成 `{x, y}` 再拼回去，
     * 就是给自己造一个「大部分时候对」的实现。
     */
    publicKey: text("public_key").notNull(),

    /**
     * 验证器报告的签名计数。
     *
     * ⚠️ **它只在有的验证器上有意义**：单设备凭据每次签名都会递增，而多设备
     * （iCloud 钥匙串、Google 密码管理器这类**已备份**的凭据）**恒为 0**。
     * 所以「计数没涨就拒绝」这条经典规则会**把所有同步型 Passkey 直接拒掉** ——
     * 那不是安全加固，是把主流用法封死。判据见 `mfa/webauthn.ts`。
     */
    counter: bigint("counter", { mode: "number" }).notNull().default(0),

    /** 验证器自报的传输方式（`internal` / `hybrid` / `usb` / `nfc` / `ble`）。 */
    transports: jsonb("transports").$type<string[]>().notNull().default([]),

    /** 用户自己起的名字（「我的 MacBook」）。列出来时总得有个能认出来的东西。 */
    name: text("name").notNull(),

    /** 验证器型号标识。**大多数消费级 Passkey 是全零**，所以只作参考、不作判据。 */
    aaguid: text("aaguid"),

    /** `singleDevice` | `multiDevice`。与 `backed_up` 一起决定上面那条计数规则走哪支。 */
    deviceType: text("device_type").notNull(),

    /** 是否已同步到云端。**多设备的凭据为真**，也正是计数恒为 0 的那些。 */
    backedUp: boolean("backed_up").notNull().default(false),

    /** 最后一次用它登录的时刻。列表里给用户看，也用来判断一条凭据是不是死的。 */
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    /*
      全局唯一：登录那一刻只有一个 `credential_id`，**没有任何用户信息**。
      靠它反查是哪个人，正是这张索引存在的理由；局部唯一的话那个查询会返回多行，
      而这在安全路径上是不能有歧义的。
    */
    uniqueIndex("identity_webauthn_credentials_credential_unique").on(
      table.credentialId,
    ),
    index("identity_webauthn_credentials_user_idx").on(table.userId),
    check("identity_webauthn_credentials_name_not_blank", notBlank(table.name)),
    check(
      "identity_webauthn_credentials_transports_is_array",
      sql`jsonb_typeof(${table.transports}) = 'array'`,
    ),
    check(
      "identity_webauthn_credentials_device_type_known",
      sql`${table.deviceType} IN ('singleDevice', 'multiDevice')`,
    ),
    check("identity_webauthn_credentials_counter_not_negative", sql`${table.counter} >= 0`),
  ],
);

/**
 * WebAuthn 的仪式种类。
 *
 * ⚠️ 两种仪式**不能共用一个挑战**。注册的挑战被回放到登录上是一次伪造登录，
 * 反过来是一次伪造注册。把种类存下来，消费挑战时才能断言「这个挑战当初是为
 * 哪种仪式签发的」—— 而不是只看它没过期。
 */
export const identityWebauthnCeremonyEnum = pgEnum("identity_webauthn_ceremony", [
  "registration",
  "authentication",
]);

/**
 * WebAuthn 挑战。**为什么落库，而不是塞进一枚加密 Cookie。**
 *
 * 挑战必须满足三条：**一次性**、**短时**、**由服务端说了算**。Cookie 能表达前两条，
 * 第三条不行 —— 它是用户手里的东西，客户端可以拒绝带回、也可以带一个旧的回来。
 * 落库之后，「这个挑战还没被用过」是数据库说的，不是请求说的。
 *
 * 这与 `identity_authorization_codes` 是同一个形状（存起来、标消费、过期即拒），
 * 区别只在生命周期短得多（分钟级）。
 */
export const identityWebauthnChallenges = pgTable(
  "identity_webauthn_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    /**
     * 挑战值，base64url。
     *
     * ⚠️ **不存散列。** 别的凭据存散列是因为「比对」，而这里要把它**原样交回**
     * 验证库去比对 —— 与 TOTP 密钥同理：一次性、短命，但它必须是原文。
     */
    challenge: text("challenge").notNull(),

    ceremony: identityWebauthnCeremonyEnum("ceremony").notNull(),

    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** 消费时刻。非空即表示已用过，**重放一律拒绝并记审计事件**。 */
    consumedAt: timestamp("consumed_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("identity_webauthn_challenges_challenge_unique").on(
      table.challenge,
    ),
    /*
      按「谁 + 哪种仪式」找最新的那一条 —— 服务层每次签发新挑战时会顺手把同一
      (userId, ceremony) 下没消费完的旧挑战作废，所以这个索引扫到的行很少。
    */
    index("identity_webauthn_challenges_lookup_idx").on(
      table.userId,
      table.ceremony,
    ),
    index("identity_webauthn_challenges_expires_idx").on(table.expiresAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* 密钥环                                                                      */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
    它为什么独立于 `identity_*` 与 `site_settings`
  ══════════════════════════════════════════════════════════════════════════

  这是**第三层**：`site_settings` 存的是「站长希望站点是什么样」，
  `identity_*` 存的是身份中心自己的数据，而密钥环存的是**保护这两者（以及将来的
  用户数据与文件）的钥匙**。

  它比两者都靠下 —— 蝴蝶锁的钥匙、ID Token 的签名钥匙都在这张表里，
  各自独立轮换。设计全文见 `docs/butterfly-lock.md`。
*/

/** 这把钥匙被**谁**包住。 */
export const keyringWrapKindEnum = pgEnum("keyring_wrap_kind", [
  /** 被主密钥（SYSTEM_KEY）包住 —— 服务端启动时能自动打开。 */
  "system",
  /** 被**恢复密钥**包住 —— 只有站长手上有，所以服务端起不来时就是「锁定」。 */
  "recovery",
]);

export const keyringStatusEnum = pgEnum("keyring_status", [
  /** 当前在用的那一代。 */
  "active",
  /** 已经被新一代取代。**留着但它保护的老数据还要它。** */
  "retired",
]);

export const keyringEntries = pgTable(
  "keyring_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** 钥匙的名字：`data`（蝴蝶锁）/ `signing`（ID Token 签名）/ 将来的 `files` … */
    name: text("name").notNull(),

    /** 第几代。同一把钥匙每轮换一次 +1。**老数据永远记着它当年是哪一代。** */
    generation: integer("generation").notNull(),

    /**
     * 写进密文里的那串，形如 `data:3`。
     *
     * ⚠️ 它**不是主键** —— 同一把钥匙可以有多行（见下面那条唯一索引）。
     */
    keyId: text("key_id").notNull(),

    /** 钥匙材料本身，**被包住之后**的形态（`enc:v1:` 那段密文）。 */
    wrapped: text("wrapped").notNull(),

    wrapKind: keyringWrapKindEnum("wrap_kind").notNull(),

    /**
     * 包它的那一代主密钥（`v1` / `v2` / ……）。
     *
     * ⚠️ 主密钥轮换的全部靠它：换钥时**新增**一行 `v2` 的、旧的 `v1` 那行**先留着**，
     * 于是任何时刻手上的主密钥都解得开至少一份 —— **没有「读不出来」的窗口**。
     * 确认无误后再按这个值把旧行删掉。
     *
     * `wrap_kind = recovery` 的行这里是常量 `recovery` —— 恢复密钥不随主密钥轮换。
     */
    wrappedBy: text("wrapped_by").notNull(),

    status: keyringStatusEnum("status").notNull().default("active"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
  },
  (table) => [
    /*
      ⚠️ 唯一的是**这三列的组合**，不是 `key_id`。

      因为同一把钥匙在同一时刻可以有多行，合法的情况有两种：
        · 主密钥轮换期间：`data:3` 同时有 `v1` 包的和 `v2` 包的（各一行）
        · `data` 在标准保护下有 `system` 一行、切到高级保护后换成 `recovery` 一行

      写成 `key_id` 唯一会把第一种直接堵死 —— 而那个「两份并存」正是主密钥轮换
      能做到无停机的原因。
    */
    uniqueIndex("keyring_entries_wrap_unique").on(
      table.keyId,
      table.wrapKind,
      table.wrappedBy,
    ),
    index("keyring_entries_name_idx").on(table.name, table.status),
    check("keyring_entries_name_not_blank", notBlank(table.name)),
    check("keyring_entries_key_id_not_blank", notBlank(table.keyId)),
    check("keyring_entries_wrapped_not_blank", notBlank(table.wrapped)),
    check("keyring_entries_wrapped_by_not_blank", notBlank(table.wrappedBy)),
    // 代号从 1 起。0 或负数说明有人手工写过，而不是算错过。
    check(
      "keyring_entries_generation_positive",
      sql`${table.generation} >= 1`,
    ),
    /*
      「退役了」与「什么时候退的」必须同时成立。

      只标 `retired` 而忘了时间戳，那段历史就断了；反过来有时间戳却没标状态，
      读取方还会把它当在用的。一条 check 让这两种半成品都插不进去。
    */
    check(
      "keyring_entries_retired_consistent",
      sql`(${table.status} = 'retired') = (${table.retiredAt} is not null)`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* gallery_photos                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 相册里的照片 —— 「从媒体库里挑出来、并且加了元信息的那一些」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这是**另一张表**，而不是给 `media` 加几列
 * ══════════════════════════════════════════════════════════════════════════
 * `media` 回答的是「这个站在磁盘上有哪些文件」，而照片回答的是
 * 「**我挑出哪些、它们是什么**」。三处差别：
 *
 *   1. **一条 `media` 行可以没有照片**（文章封面、瞬息附件、评论配图都是媒体，
 *      但它们不在相册里）。给 `media` 加 `title`/`takenAt` 这些列，等于让
 *      每一个附件都多出十个永远为空的字段。
 *   2. **EXIF 只对照片有意义**。视频、图标、头像没有「光圈」这回事。
 *   3. **派生图**（缩略图 / 中清图 / 模糊占位）是相册这一处特有的需求 ——
 *      它是为了让瀑布流一口气排几十张图，别的媒体不需要。
 *
 * 于是照片是**策展记录**：它指向一条媒体，外加它自己的那一套。
 *
 * ── 为什么 `media_id` 唯一 ──────────────────────────────────────────────
 * 同一张图不该在相册里出现两次。加两次会得到两张一模一样的卡片，而它们**看起来
 * 完全一样**（同一张底图），站长点删除时会删掉「其中一张」—— 那种状态没有任何
 * 界面说得清。要改说明、加标签，改的是那一张就够了。
 *
 * ⚠️ 删媒体会连带删照片（`onDelete: "cascade"`）：底图没了，策展记录也就无处依附。
 */
export const galleryPhotos = pgTable(
  "gallery_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** 底图。它决定这张照片的分辨率、格式与文件大小。 */
    mediaId: uuid("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),

    /** 标题。空串表示没写 —— 前台上不渲染那一行。 */
    title: text("title").notNull().default(""),

    /** 描述。同上，空串不渲染。 */
    description: text("description").notNull().default(""),

    /**
     * 标签。**照片自己的**，与文章的 `tags` 表无关。
     *
     * 站主 2026-09-12 定的：照片标签是「我给自己的照片写的注释」，不是站点的内容
     * 分类体系 —— 复用 `tags` 会让两边的标签混在同一个列表里，而照片的临时标签
     * 会污染文章那边的候选。
     *
     * ⚠️ 它**不进导航、不进筛选**（这一轮）：标签目前只是显示用的。做成可筛选的
     * 那一天要给它加索引 —— 而 jsonb 上的 `@>` 需要一个 GIN 索引，不是 btree。
     */
    tags: jsonb("tags").$type<string[]>().notNull().default([]),

    /* ---- EXIF：拍摄信息 ---- */

    /**
     * 拍摄时间。
     *
     * ⚠️ **它和 `created_at` 不是一回事**：`created_at` 是「这张图什么时候传到
     * 这个站的」，这个是「快门按下的那一刻」。相机里的照片可以拍于三年前、
     * 今天才导进来。
     *
     * 空值表示**文件里没有这个信息**（截图、从聊天软件保存的图、被处理过的导出图
     * 都会丢 EXIF）。前台要能容忍它 —— 拿 `created_at` 顶替是**错的**：
     * 那会让「这张是 2019 年拍的」这句话在界面上变成一句谎话。
     */
    takenAt: timestamp("taken_at", { withTimezone: true }),

    /** 拍摄设备。厂商与型号分开存：`Canon` / `Canon EOS R6`。 */
    cameraMake: text("camera_make"),
    cameraModel: text("camera_model"),
    /** 镜头型号。手机照片通常没有。 */
    lensModel: text("lens_model"),

    /*
      拍摄参数。

      ⚠️ **它们是给「显示成一串」用的，不是给计算用的** —— 除了 `iso`。
      所以快门是文本（`1/250`、`2.5"`、`30` 都是常见写法，做成数字就得决定
      分母怎么放），而光圈与焦距是数字（它们总是「f/2.8」「35mm」这种形式）。
    */
    /** 焦距，毫米。 */
    focalLengthMm: real("focal_length_mm"),
    /** 光圈值（f-number，例如 2.8）。 */
    aperture: real("aperture"),
    /** 快门速度的**原文**，例如 `1/250`。 */
    exposureTime: text("exposure_time"),
    /** 感光度。 */
    iso: integer("iso"),

    /* ---- 位置（预留）---- */

    /*
      ⚠️ **解析出来就存着，但这一轮不显示、也不参与任何判断。**

      站主 2026-09-12：「位置信息作预留，现在没工夫做定位 SDK 集成」。存下来是因为
      ——**EXIF 一旦不上传就没了**（原图在浏览器里、在手机里，而库里只留一份）。
      将来要做地图视图时，那些老照片的位置只可能来自这一次解析。

      ⚠️ 但要记得：**GPS 是敏感信息**。真做展示时得先回答「谁看得到」——
      一张在家拍的照片会暴露住址。它的 `exposure` 语义应当比照片本身更严。
    */
    gpsLatitude: real("gps_latitude"),
    gpsLongitude: real("gps_longitude"),

    /**
     * 拍摄地点，可读地址或站主手动填写的文字。空串表示未记录。
     *
     * 与坐标分列：坐标由 EXIF 或浏览器定位写入，字符串用于展示与手动修正；
     * 无坐标时也可以只有地点文字（例如「家里」「公司」）。
     */
    locationName: text("location_name").notNull().default(""),

    /* ---- 尺寸与派生图 ---- */

    /**
     * 原图的像素尺寸。
     *
     * ⚠️ **瀑布流靠它排版**，所以它是 `notNull` 而不是沿用 `media` 那边的可空
     * （那边的宽高是浏览器探测后「顺手带上」的建议值）。一张没有尺寸的图在瀑布流里
     * 会让整列在它加载完之后重新排一次 —— 那是「滚动时页面乱跳」的来源。
     * 所以这一列由服务端在生成派生图时**顺便从 sharp 拿到**，不依赖客户端。
     */
    width: integer("width").notNull(),
    height: integer("height").notNull(),

    /**
     * 派生图的 URL。两档，都是**服务端生成**的 webp。
     *
     * | 列 | 宽度 | 用途 |
     * |---|---|---|
     * | `thumbUrl` | 480 px | 瀑布流里那一格 |
     * | `mediumUrl` | 1280 px | 点开之后、原图还没到时的中间档 |
     *
     * 原图**不存在这一列**：它就是 `media.url`（底图本身）。所以「静默加载原图替换」
     * 这件事在前台只是把 `src` 换成 `media.url`，不需要另一条 URL。
     */
    thumbUrl: text("thumb_url").notNull(),
    mediumUrl: text("medium_url").notNull(),

    /**
     * 占位图的哈希（ThumbHash），base64。**没有对应的文件** —— 它不是 URL。
     *
     * ── 它取代了原先那张 24px 的模糊图（`blur_url` 那一列，已删除）──────────
     * 那个做法是「把原图缩到 24px 存成 webp」，代价是**放大之后仍然留着画面的结构**：
     * 一条地平线、一堵墙的边，模糊之后还是一道能认出来的印子，看起来就是一张糊掉的
     * 照片而不是「这片图还没到」。
     *
     * ThumbHash 是**按构造**平滑的：它把整张图压成十来个 DCT 系数（约 25 字节），
     * 解码出来是一团低饱和度的色块，本来就没有高频信息可留。观感上更接近「这张图的
     * 颜色先到了」，而且**省掉一次落盘、一条 URL、一次签名** —— 它只是一个字符串。
     *
     * ── 可空 ────────────────────────────────────────────────────────────────
     * 老照片（在这一列存在之前加进来的）没有它，前台必须能渲染那些 —— 一格没有占位图
     * 就用背景色顶一下，不该整页崩掉。回填见 `scripts/` 里那支一次性脚本。
     */
    thumbhash: text("thumbhash"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("gallery_photos_media_unique").on(table.mediaId),
    /*
      「按上传时间排列」是这一页的默认顺序，而上传时间取自 `media.created_at`
      （见 `services/gallery.ts`）—— 所以索引建在照片自己的 `created_at` 上其实
      帮不上那个查询。

      ⚠️ 留着它是因为**它服务的是另一个问题**：后台列表按「什么时候加进相册的」
      排序（站主刚加的照片应该在最上面），而那个排序走的就是这一列。
      两个时间在这里是**两个真实的问题**，不是同一个问题的两种写法。
    */
    index("gallery_photos_created_at_idx").on(table.createdAt),
    // 拍摄时间也要能排（将来「按拍摄时间看」那一类视图）。
    index("gallery_photos_taken_at_idx").on(table.takenAt),
    check("gallery_photos_dimensions_positive", sql`${table.width} > 0 and ${table.height} > 0`),
  ],
);

/* -------------------------------------------------------------------------- */
/* Linker —— 友情链接                                                          */
/* -------------------------------------------------------------------------- */

/*
  取值来自 `lib/linker/model.ts`，理由与 `ageRatingEnum` / `commentStatusEnum` 相同：
  那一份是给三个读者（这里、客户端组件、探针）共用的，而枚举写在这里的话，取值就
  有了两个来源，改一处漏一处的表现是「界面上有一个选项，存进去被数据库拒掉」。
*/
export const linkerReviewStatusEnum = pgEnum(
  "linker_review_status",
  LINKER_REVIEW_STATUSES,
);

export const linkerReachabilityEnum = pgEnum(
  "linker_reachability",
  LINKER_REACHABILITY,
);

export const linkerRuleListEnum = pgEnum("linker_rule_list", LINKER_RULE_LISTS);

/**
 * 链接分类。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么是一张表，而不是一个枚举
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现把分类写死成三个取值（`0=本星域` / `1=联通百界` / `3=泛星域`），存成一个
 * 整数列。照搬会**直接违反**「分类名可自定义」这条要求 —— 而那句话不只是「名字能
 * 改」，它意味着分类的**个数**也由站主定：三个写死的取值既加不了第四个，也删不掉。
 *
 * 所以分类是一等实体：有自己的名字、自己的顺序、自己的地址。链接通过外键指过来。
 *
 * ── `slug` 为什么必填且唯一 ──────────────────────────────────────────────
 * 分类要出现在 URL 与锚点上（`?category=xxx`），而名字是可改的 —— 用名字当标识，
 * 站主改一次名就会让所有既有链接失效，且不会有任何报错。
 */
export const linkerCategories = pgTable(
  "linker_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("linker_categories_slug_unique").on(table.slug),
    index("linker_categories_sort_idx").on(table.sortOrder),
    check("linker_categories_name_not_blank", notBlank(table.name)),
    check("linker_categories_slug_not_blank", notBlank(table.slug)),
  ],
);

/**
 * 一条链接。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三件事分别由三处写，互不覆盖
 * ══════════════════════════════════════════════════════════════════════════
 * 这是与参考实现最大的一处分歧。它那一个 `status` 列同时承担了三件事，而它们的
 * 写入时机完全不同：
 *
 *   `review_status`    人写的。审核通过或拒绝时改一次。
 *   `is_visible`       人写的。审核之外的另一件事 —— 「通过了但先不显示」是
 *                      一个真实的状态，压进同一个枚举里表达不了。
 *   `reachability` 等  探测写的。每过一段时间自己就变。
 *
 * 混成一列的直接后果：一次连接检测会把「这条还没审」覆盖成「失联」，而站主那边
 * 看起来就像它被审过了、并且坏了。拆开之后，探测只碰后四列。
 *
 * ── `url` 存的是归一化之后的 origin ──────────────────────────────────────
 * 唯一索引要能真的挡住重复提交，而 `https://a.com` 与 `https://a.com/` 是同一个
 * 站点的两种写法。所以写入前统一成 `new URL(x).origin`（不带尾斜杠）。校验那一侧
 * 已经把带路径的地址挡在外面了（见 `lib/linker/rules.ts` 的 `checkLinkUrl`），
 * 所以这里存的形态是确定的。
 */
export const linkerLinks = pgTable(
  "linker_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** 归一化之后的 origin，例如 `https://example.com`。 */
    url: text("url").notNull(),
    description: text("description").notNull().default(""),
    iconUrl: text("icon_url"),
    /**
     * 卡片色。参考实现的格式是 `R G B / A`（空格分隔）。
     *
     * 存文本而不是拆成四列：它是一个**展示用的**值，没有任何一处按分量读过它 ——
     * 拆成 `r` / `g` / `b` / `a` 四列会让「换个表示」（比如以后改用 OKLCH）变成
     * 一次迁移，而它本该只是一次写入。
     */
    accentColor: text("accent_color"),

    categoryId: uuid("category_id").references(() => linkerCategories.id, {
      /*
        ⚠️ `set null` 而不是 `cascade`。删一个分类**不该删掉链接** ——
        分类是标签，链接是被标注的东西。级联删除会让「整理一下分类」变成一次
        不可逆的数据丢失，而界面上那只是点一下删除。

        `set null` 之后那些链接落进「未分类」，站主还能把它们捞回来。
      */
      onDelete: "set null",
    }),

    reviewStatus: linkerReviewStatusEnum("review_status")
      .notNull()
      .default("pending"),
    isVisible: boolean("is_visible").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),

    /* ── 以下四列由连接检测写，人改的那几处一律不碰它们 ── */
    reachability: linkerReachabilityEnum("reachability")
      .notNull()
      .default("unknown"),
    /** 最近一次探测的往返毫秒数。没测到（超时 / 未知）时为空。 */
    latencyMs: integer("latency_ms"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /**
     * 连续失败次数。
     *
     * 单独一列而不是「一次不通就是失联」：一次超时可能只是那一刻网络抖了，而
     * 「失联」这个结论一旦写下去，站主就会去处理一个其实好着的站。这一列是四级
     * 状态机的输入 —— 详见连接检测那一轮。
     */
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("linker_links_url_unique").on(table.url),
    index("linker_links_category_idx").on(table.categoryId),
    index("linker_links_review_idx").on(table.reviewStatus),
    index("linker_links_sort_idx").on(table.sortOrder),
    /*
      前台那条查询的形状：可见 + 已通过 + 按顺序。建一个复合索引而不是三个单列 ——
      单列索引在「三个条件一起」时只用一个，而这一页要的是「既要又要还要」。
    */
    index("linker_links_visible_idx").on(
      table.isVisible,
      table.reviewStatus,
      table.sortOrder,
    ),
    check("linker_links_name_not_blank", notBlank(table.name)),
    check("linker_links_url_not_blank", notBlank(table.url)),
    check(
      "linker_links_failures_non_negative",
      sql`${table.consecutiveFailures} >= 0`,
    ),
  ],
);

/**
 * 域名规则 —— 允许 / 拒绝。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是数据，不是写死的名单
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现把六个域名写死在 `js/inCheck.js` 里，且把它们放在浏览器那一侧。这里
 * 做成一张表，站主在 App 自己的「自定义设置」里增删 —— 那六个是**种子数据**，
 * 写完就与代码再无关系。
 *
 * ⚠️ **判定不读代码里的常量。** `model.ts` 里那份 `LINKER_PRESET_BLOCKED_DOMAINS`
 * 只有种子写入这一个消费者。站主删掉一条规则之后代码里那份还在挡，而界面上显示的
 * 是「已经删了」—— 那种不一致没有任何地方会报出来。
 *
 * ── `pattern` 是域名后缀，不是正则 ───────────────────────────────────────
 * 匹配规则见 `lib/linker/rules.ts` 的 `ruleMatches`。做成正则会让一条规则的
 * 行为取决于写它的人，而这是站主要自己填的东西。
 */
export const linkerDomainRules = pgTable(
  "linker_domain_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    list: linkerRuleListEnum("list").notNull(),
    pattern: text("pattern").notNull(),
    /**
     * 站主自己记的一句话。**系统不读它，也不生成它** —— 预设的那六条是空的。
     * 这一列存在的理由见 `model.ts` 的 `LINKER_RULE_LISTS`：系统不给规则附理由，
     * 但站主可能想给自己留一个。
     */
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    /*
      同一个域名在同一个名单里只该有一条。跨名单（同域名既允许又拒绝）**不**挡 ——
      黑名单优先那条规则已经决定了结论，而挡住这种写法会让站主无法表达「暂时把
      它从黑名单挪到白名单」这种过渡状态。
    */
    uniqueIndex("linker_domain_rules_list_pattern_unique").on(
      table.list,
      table.pattern,
    ),
    check("linker_domain_rules_pattern_not_blank", notBlank(table.pattern)),
  ],
);

/* -------------------------------------------------------------------------- */
/* Live Text —— 一言                                                           */
/* -------------------------------------------------------------------------- */

export const liveTextStatusEnum = pgEnum("live_text_status", LIVE_TEXT_STATUSES);

export const liveTextPartKindEnum = pgEnum(
  "live_text_part_kind",
  LIVE_TEXT_PART_KINDS,
);

export const liveTextMessageKindEnum = pgEnum(
  "live_text_message_kind",
  LIVE_TEXT_MESSAGE_KINDS,
);

/**
 * 一条一言。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  卡片上那四个字段，与「详情」分开
 * ══════════════════════════════════════════════════════════════════════════
 * 默认卡片只读四样：**正文 · 日期 · 出处 · 作者** —— 它们就是这张表上的列。
 * 而详情（`live_text_parts` + 对话）**是另外三张表** —— 见下。
 *
 * 分开的理由不是洁癖：列表要按页取几十条，而每条的详情可能是一大段带图片与对话的
 * 结构化内容。合成一张表意味着**列表页要把所有详情一起捞出来再丢掉**，
 * 那是「某天列表突然变慢」而没人会想到是这里的那类原因
 * （与 `collections.ts` 里文章列表不带正文是同一条判断）。
 *
 * ── 三张头像的列，各管各的 ──────────────────────────────────────────────
 *   `authorAvatarUrl`   卡片上那个作者头像。
 *   `defaultAvatarUrl`  **对话**里没填头像的人用它。站主通常填一张自己的。
 *   `tailImageUrl`      详情末尾那张图。
 *
 * ⚠️ 三个都是可空且互不回退。合成一个「头像」会让「作者头像」与「对话默认头像」
 * 变成同一件事 —— 而站主完全可能只想要后者（对话里都是别人，而作者是自己）。
 */
export const liveTexts = pgTable(
  "live_texts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 正文。卡片上显示的就是它。 */
    content: text("content").notNull(),

    status: liveTextStatusEnum("status").notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),

    /** 出处。**是作者自己写的自由文本**，不是系统填的。 */
    source: text("source"),
    /** 作者。同上。 */
    author: text("author"),
    authorAvatarUrl: text("author_avatar_url"),

    /** 对话里没填头像的人用它。 */
    defaultAvatarUrl: text("default_avatar_url"),
    /** 详情末尾那张图。 */
    tailImageUrl: text("tail_image_url"),

    sortOrder: integer("sort_order").notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("live_texts_status_idx").on(table.status),
    index("live_texts_published_idx").on(table.publishedAt),
    index("live_texts_sort_idx").on(table.sortOrder),
    check("live_texts_content_not_blank", notBlank(table.content)),
  ],
);

/**
 * 一段详情。
 *
 * ⚠️ **顺序由 `sort_order` 决定，不由创建时间。** 站主会回头往中间插一段 ——
 * 按创建时间排的话，插进去的那一段会跑到最后，而他在后台看到的是自己刚放的位置。
 *
 * ⚠️ **`content` 对 `chat` 段是空的**，那是有意的：对话的内容在
 * `live_text_messages` 里。让两种段共用一列而不是各开一张表，是因为「这一段是
 * 第几段、叫什么」这类问题是共用的 —— 分表会让「这一条一言的详情有哪几段」
 * 变成要合并两个查询才知道。
 */
export const liveTextParts = pgTable(
  "live_text_parts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    textId: uuid("text_id")
      .notNull()
      /*
        ⚠️ `cascade`：段是这一条一言**的一部分**，不是独立实体。
        删掉一言之后留下孤儿段，会让「这条一言的详情」这个概念失去唯一的主人。
        与 Linker 那边「删分类不删链接」是**相反**的选择，因为关系不同：
        那边是「标签与被标注的东西」，这边是「整体与部分」。
      */
      .references(() => liveTexts.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    kind: liveTextPartKindEnum("kind").notNull().default("markdown"),
    /** Markdown 正文。`chat` 段为空串。 */
    content: text("content").notNull().default(""),
    /** `content` 的存储表示，见 `contentFormatEnum`。 */
    contentFormat: contentFormatEnum("content_format")
      .notNull()
      .default("markdown"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("live_text_parts_text_idx").on(table.textId, table.sortOrder)],
);

/**
 * 一个「对话人」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 左右**在这里定**，不在每条消息上
 * ══════════════════════════════════════════════════════════════════════════
 * 管理员 2026-09-14 定：「对话气泡左右是在『创建对话人』时确定为『发送者』，
 * 发送者在右侧，然后其他人无论多少默认在左侧。」
 *
 * 这个决定比「每条消息各选左右」好，理由不在于省事：
 *
 *   · **同一个人的气泡不会忽左忽右。** 逐条选的话，同一个人上下两条分在两侧，
 *     读起来像换了一个人说话 —— 而那正是聊天界面最基本的可读性约定。
 *   · **「谁是发送者」是这条一言的一个属性**，不是每条消息的属性。它回答的是
 *     「这段话是从谁的角度发出来的」，那在一组对话里是固定的一件事。
 *
 * 📌 所以库里的形状是「一个对话人 + 一个 `is_sender` 标记」，而**渲染时**由它
 * 推出左右。存一个 `align` 字段是同一件事的第二种说法，两处会漂移。
 *
 * ── 至少要有几个对话人 ──────────────────────────────────────────────────
 * 一个 `chat` 段至少要有 1 个对话人（否则每条消息都没有主人）。
 * **但不必强制有一个发送者** —— 一组全是「对方」的独白是合法的，
 * 那种情况下全部靠左。所以 `is_sender` 可以一个都没有。
 */
export const liveTextSpeakers = pgTable(
  "live_text_speakers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    textId: uuid("text_id")
      .notNull()
      .references(() => liveTexts.id, { onDelete: "cascade" }),
    /** 留空则界面显示 `LIVE_TEXT_ANONYMOUS_NAME`。**空串与「就叫这个名字」是两件事。** */
    name: text("name").notNull().default(""),
    /** 留空则用这一条一言的 `defaultAvatarUrl`。 */
    avatarUrl: text("avatar_url"),
    /** 发送者 —— 气泡在右侧。同一条一言里只该有一个。 */
    isSender: boolean("is_sender").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("live_text_speakers_text_idx").on(table.textId, table.sortOrder),
  ],
);

/**
 * 对话里的一条消息。
 *
 * `kind` 为 `img` 时 `content` 是一段图片地址，与 `text` 共用一列 ——
 * 见 `LIVE_TEXT_MESSAGE_KINDS` 那段：它们的区别只有怎么渲染。
 */
export const liveTextMessages = pgTable(
  "live_text_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partId: uuid("part_id")
      .notNull()
      .references(() => liveTextParts.id, { onDelete: "cascade" }),
    /*
      ⚠️ `set null` 而不是 `cascade`：删掉一个对话人**不该把他说的那些话也删掉**。
      那些话是这条一言的内容，而「谁说的」是另一件事 —— 丢了主人之后按
      `LIVE_TEXT_ANONYMOUS_NAME` 显示，站主还能把它们认领回去。
    */
    speakerId: uuid("speaker_id").references(() => liveTextSpeakers.id, {
      onDelete: "set null",
    }),
    sortOrder: integer("sort_order").notNull().default(0),
    kind: liveTextMessageKindEnum("kind").notNull().default("text"),
    content: text("content").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("live_text_messages_part_idx").on(table.partId, table.sortOrder),
  ],
);

/* -------------------------------------------------------------------------- */
/* 点赞                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 点赞。文章、瞬息、随笔三种目标共用一张表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两个排他弧，都照评论那张表的做法
 * ══════════════════════════════════════════════════════════════════════════
 * 「这个赞挂在哪个对象上」与「是谁点的」各自恰好有一个：
 *
 *   num_nonnulls(article_id, moment_id, essay_id) = 1
 *   num_nonnulls(user_id, device_id) = 1
 *
 * ⚠️ **没有用 `target_type` + `target_id` 那种写法**，与 `comments` 是同一个判断：
 * 那样写少一列，代价是删掉一篇文章之后那批点赞会变成指向不存在对象的孤儿，而那种
 * 失败是**静默的**（它们从此不再被任何计数算进去，也没有任何地方会报错）。三列外键
 * 各自带级联删除，「删内容连带删赞」由数据库保证，不需要任何清理任务。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  刻意**不加**唯一约束 —— 这是产品决定，不是漏了
 * ══════════════════════════════════════════════════════════════════════════
 * 同一个人对同一个对象点两次就是两行，计数加二。判据是访客那一侧：他的标识是一枚
 * 随手清掉就换一个的设备 Cookie，本来就认不出人来；只对登录用户去重会让两档语义
 * 分叉，而分叉出来的差别在界面上看不见。
 *
 * 于是「取消点赞」的定义是「删掉**该来源对该目标的全部行**」—— 界面上那个心是亮与
 * 不亮的二态，只删最近一行会让「点两次再取消一次」之后仍然亮着，看起来像没生效。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  计数不在这张表里
 * ══════════════════════════════════════════════════════════════════════════
 * `articles.like_count` / `moments.like_count` / `essays.like_count` 三列各自自增，
 * 与「插一行」在同一个事务里发生。代价是同一个事实有两个来源（行表与计数列），
 * 所以有一条对账探针钉着「计数等于行数」。
 *
 * 📌 为什么不 `count(*)` 现算：计数渲染在列表页的每一张卡片上，聚合会把代价放到最热
 * 的那条路径上；而列自增这条路 `view_count` 已经走过一遍。
 */
export const likes = pgTable(
  "likes",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /* -------------------- 排他弧一：恰好挂在一个对象上 -------------------- */

    articleId: uuid("article_id").references(() => articles.id, {
      onDelete: "cascade",
    }),
    momentId: uuid("moment_id").references(() => moments.id, {
      onDelete: "cascade",
    }),
    essayId: uuid("essay_id").references(() => essays.id, {
      onDelete: "cascade",
    }),

    /* ---------------------- 排他弧二：恰好一个来源 ---------------------- */

    /**
     * 登录用户。访客为 NULL。
     *
     * ⚠️ 这里是**级联删除**，与评论那边（`set null` 并把评论挂到「账号已注销」下）
     * 刻意不同：评论是**内容**，人走了内容还在，只是不再署他的名字；而一个赞离开
     * 它的主人之后没有任何意义，也没有人要看它。
     */
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    /**
     * 访客的设备标识，取自 `space_device` 那枚 Cookie（见 `lib/security/device.ts`）。
     *
     * 它是一个随机 UUID、**不签名** —— 清掉 Cookie 就换一个身份。这是已知且接受的：
     * 规则就是「缓存期内可以取消，过期之后认不出访客了就不能取消，但可以重复点赞」。
     */
    deviceId: text("device_id"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "likes_exactly_one_target",
      sql`num_nonnulls(${table.articleId}, ${table.momentId}, ${table.essayId}) = 1`,
    ),
    check(
      "likes_exactly_one_actor",
      sql`num_nonnulls(${table.userId}, ${table.deviceId}) = 1`,
    ),

    /*
      索引按**查询**给，不按列给。这张表只有三种读法：

        某个对象有多少赞     → 不需要索引，计数在内容表的列上
        这个人赞过这个没有   → 目标列 + 来源列
        这个人赞过哪些       → 来源列（账户主页那三类列表要用）

      两者都是等值查询、都只问「有没有」，而这张表在个人站点上很小 —— 复合索引那点
      收益抵不上多维护几列的成本。
    */
    index("likes_article_idx").on(table.articleId),
    index("likes_moment_idx").on(table.momentId),
    index("likes_essay_idx").on(table.essayId),
    index("likes_user_idx").on(table.userId),
    index("likes_device_idx").on(table.deviceId),
  ],
);

/* -------------------------------------------------------------------------- */
/* 邮箱验证                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 这封信是**为了什么**发的。
 *
 * ⚠️ 它决定验证通过之后做什么，所以是数据而不是标签：注册那一种要把账号标成已验证，
 * 换邮箱那一种要把新地址写进 `users.email`，找回密码那一种只是**证明这个邮箱是他的**
 * （真正的改密码是另一个动作）。
 */
export const emailVerificationPurposeEnum = pgEnum(
  "email_verification_purpose",
  ["register", "reset", "change"],
);

/**
 * 邮箱验证的令牌。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  存哈希，不存明文
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `sessions` 同一条：明文令牌只出现在那封邮件里，库里存它的 SHA-256。所以即使库被
 * 读走，那些链接也换不成一次验证 —— 而这条接口恰好是「谁能改这个账号的邮箱」的入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  四条规矩，都是清单里点名的
 * ══════════════════════════════════════════════════════════════════════════
 *   · **30 分钟过期** —— `expiresAt`，校验时判
 *   · **一次性** —— `consumedAt`，用掉之后留痕（不是删行：删了就看不出「这枚用过」）
 *   · **60 秒重发冷却** —— 靠这张表本身算（最近一条的 `createdAt`），不另开计数
 *   · **每日最多 5 次** —— 同上，数 24 小时内的行数
 *
 * 📌 后两条**不另建一张限流表**：这里每一行本来就是「一次发送」，而限流要问的正是
 * 「他最近发了几次」。另存一份计数就有了两个会各自漂移的真相 —— 而漂移的表现是
 * 「冷却期明明过了却发不出去」，看不出是哪里对不上。
 *
 * ⚠️ `tokenHash` 上那条唯一索引不只是为了查得快：它让「同一枚令牌写两遍」在结构上
 * 不可能。令牌是随机的，撞不上；但一次重试逻辑写错就会插两行，而症状是「点链接时
 * 有时说已经用过」。
 */
export const emailVerifications = pgTable(
  "email_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /**
     * 这条令牌属于谁。**非空** —— 三种用途都发生在已有账号的前提下。
     *
     * ⚠️ 级联删除：账号被真删时这些行跟着走。它们是一串**凭据**，人没了就该没了
     * （与评论不同 —— 那是内容）。
     */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    /**
     * 这次要验证的地址。
     *
     * ⚠️ 它**不一定等于** `users.email`：换邮箱那一种验的是**新**地址，验证通过了
     * 才写回去。存一份在这里，是因为「发信给谁」与「用户现在是什么邮箱」在那段时间里
     * 是两个不同的答案。
     */
    email: text("email").notNull(),

    /*
      该地址的密文与盲索引（批次 2a）。形状与 `users` 上该两列相同，理由也相同
      —— 见 users 表里对 email_enc / email_index 的注释。

       与 users 的差别有两条：

        1. 不需要回填。行是短命的（30 分钟），历史行自然过期，重新发一封即可；
           所以本表只双写 + 读两条都认，回填脚本不覆盖其。
        2. 本表的等值查询是限流判据（「每天给该地址发几封」）。此类判据错判
           的后果是静默的：限流失效或误限流，两边都不报错。所以读法必须把
           「索引为空但旧列有值」的行与「索引有值」的行算进同一个计数。
    */
    emailEnc: text("email_enc"),
    emailIndex: text("email_index"),

    /** 令牌的 SHA-256。明文只在邮件里。 */
    tokenHash: text("token_hash").notNull(),

    purpose: emailVerificationPurposeEnum("purpose").notNull(),

    /** 到期时刻。30 分钟。 */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),

    /** 用掉的时刻。非空即作废 —— 留着是为了分辨「用过了」与「根本没这枚」。 */
    consumedAt: timestamp("consumed_at", { withTimezone: true }),

    /**
     * 连续输错的次数。
     *
     * 自助找回链路的验证码是短数字，可猜 —— 达到上限即让该行失效，上限与判据见
     * `lib/email/recovery.ts`。邮件链接链路不使用该列，一直为 0。
     */
    attempts: integer("attempts").notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("email_verifications_token_unique").on(table.tokenHash),
    index("email_verifications_user_idx").on(table.userId),
    index("email_verifications_email_idx").on(table.email),
    /*
      限流判据的新入口。非唯一：同一地址本来就允许多次发送（受每日上限约束）。
    */
    index("email_verifications_email_index_idx").on(table.emailIndex),
    index("email_verifications_expires_idx").on(table.expiresAt),
  ],
);

/* Pages（0.40 · 页面）                                                        */

/**
 * 独立页面的状态。与文章一样只有草稿/已发布两态 —— 「定时发布」此类档位等真有需求
 * 再加，加的时候只动该枚举与读取侧的分支。
 */
export const pageStatusEnum = pgEnum("page_status", ["draft", "published"]);

/**
 * 页面的「应用」选项（WordPress 式页面模板的对应物）。
 *
 * 该选项决定前台用哪一种外壳渲染页面，不决定内容：
 *
 *   default    常规页面：页头、正文、页脚，与站点其他页面一致
 *   full-width 全宽页面：去掉版心宽度限制，适合整页表格 / 地图
 *   blank      空白页面：不渲染页头页脚，适合活动页与独立落地页
 *
 * 标识符是接口：加一档要同时改此处、服务层的读取校验与前台的分派表。改已有标识符
 * 等于把已经存好的页面变成认不出的模板。
 */
export const pageAppEnum = pgEnum("page_app", PAGE_APP_IDS);

/**
 * 页面元信息。
 *
 * 用 JSONB 而不是一组真列：该类字段从不参与筛选或排序（页面按 `sort_order` 排），
 * 而「将来可能再加一项」是该位置最确定的事实 —— SEO 标题、描述、模板之外，以后
 * 大概率还有自定义布局参数。真列每加一项都要一条迁移。
 *
 *  写入侧必须校验形状（见 `lib/validation/pages.ts`）：JSONB 不会替你拒收
 * `{ app: "whatever" }`，而前台会按 `app` 分派渲染器。
 *
 *  现状（2026-10-30）：模板已改由真列 `pages.template_id` 表达，`app` 只作为旧
 *  读取方的兼容值保留。服务层写入时按 `templateId` 折算一个旧值写进来，回滚到
 *  旧代码时前台仍能按模板外壳渲染；新读取方一律看 `template_id`。
 */
export type PageMeta = {
  /** 旧模板「应用」选项（兼容值）。缺省等于 `default`。 */
  app: (typeof pageAppEnum.enumValues)[number];
  /** 页面标题，留空时由「页面标题 + 站点名」拼出来。 */
  seoTitle?: string | null;
  /** 页面描述，留空时取摘要或正文首段。 */
  seoDescription?: string | null;
};

/**
 * 独立页面。
 *
 * 与文章/随笔的区别不是内容长度，而是该页面不属于内容流：无时间线、无分类
 * 与标签、不做摘要、不出现在 RSS 里。前台按 slug 直接访问，后台按 `sort_order` 排。
 *
 *  slug 是地址的一部分（`/<slug>`，可含 `/` 形成父子路径，由接口层决定），唯一且
 * 不与已有地址冲突由服务层保证；数据库侧的唯一索引是最后一道兜底。
 */
export const pages = pgTable(
  "pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    /**
     * 页面副标题。
     *
     * 独立真列而不是 `meta` 里的一项：副标题是前台页头的一部分（标题下方一行，
     * 18/28），渲染器与列表都要读取，属于经常使用的展示字段；`meta` 留给 SEO
     * 一类只在后台写入的配置。
     */
    subtitle: text("subtitle"),
    /**
     * 前台是否显示页面标题。
     *
     * 与副标题分开两个开关：块页面可能把标题写在首块里，或者整页由块自带的标题
     * 组织；只藏其中一个的情况比「两个一起藏」更常见。
     */
    showTitle: boolean("show_title").notNull().default(true),
    /** 前台是否显示页面副标题。副标题留空时本项不起作用。 */
    showSubtitle: boolean("show_subtitle").notNull().default(true),
    showToc: boolean("show_toc").notNull().default(true),
    /** 页面级「沉浸式导航栏」：首块顶部叠加透明导航，滚过首块半数视口后切换为常规导航。 */
    immersiveNav: boolean("immersive_nav").notNull().default(false),
    isHomepage: boolean("is_homepage").notNull().default(false),
    /**
     * 页面 slug，允许父子路径（`a`、`a/b`、`a/b/c`）。
     *
     * 唯一性与「不与已有地址冲突」由服务层保证；前台按整条路径精确匹配，
     * 因此父页面与子页面可以同时存在。
     */
    slug: text("slug").notNull(),
    /** 正文。格式由 `contentFormat` 决定。 */
    content: text("content").notNull().default(""),
    contentFormat: contentFormatEnum("content_format")
      .notNull()
      .default("markdown"),
    /** 列表与 SEO 用的摘要。留空表示由正文推导。 */
    excerpt: text("excerpt"),
    status: pageStatusEnum("status").notNull().default("draft"),
    /**
     * 发布时间。与文章同一条不变量：发布时写入、退回草稿时清空 ——
     * 于是「草稿无发布时间」是数据库层面的约定，公开查询可以依赖该不变量。
     */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    meta: jsonb("meta")
      .$type<PageMeta>()
      .notNull()
      .default({ app: "default" }),
    /**
     * 页面模板 id（注册表里的模板标识，例如 `system.default`、`linker.apply`）。
     *
     * 只存 id、不存模板正文：模板由受信任 YAML 定义、随 App 包分发，注册表负责
     * 判定 id 当前是否可用、摘要是否匹配。登记成外键会造出第二份模板清单，
     * 因此用一列自由文本，可用性由服务层在保存时判定。
     *
     * 缺省 `system.default` 对应迁移前的「默认」档，老页面在迁移 0081 里按
     * `meta->>'app'` 回填。
     */
    templateId: text("template_id").notNull().default("system.default"),
    /**
     * 模板表单的已保存值。
     *
     * 键是模板 YAML `forms` 里声明的 `route`（表单注册表标识），值由该表单的
     * 校验函数决定。用 JSONB 而不是若干真列：不同模板声明不同表单，列形状会随
     * 模板变化；同时该列从不参与筛选或排序。
     */
    formData: jsonb("form_data")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    /** 后台列表与前台（若展示页面索引）的排序依据。小的在前。 */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("pages_slug_unique").on(table.slug).where(sql`${table.isHomepage} = false`),
    uniqueIndex("pages_homepage_unique").on(table.isHomepage).where(sql`${table.isHomepage} = true`),
    index("pages_status_idx").on(table.status),
    index("pages_published_idx").on(table.publishedAt),
    index("pages_sort_idx").on(table.sortOrder),
    check("pages_title_not_blank", notBlank(table.title)),
    check("pages_slug_not_blank", notBlank(table.slug)),
  ],
);

/* traffic_events（0.40 · 推流优化）                                           */

/**
 * 一类流量事件。
 *
 *   inbound 一次页面打开（入站流量）：前台信标在页面挂载后发来，带路径与来源域名。
 *   read    一次「阅读」（阅读流量）：文章或随笔详情被打开，由 `recordArticleView` /
 *           `recordEssayView` 在自增计数的同时写入。
 *
 * 两类分开，是因为两类事件回答的是不同的问题：入站流量看「站被打开了多少次、从哪里来」，
 * 阅读流量看「内容被读了多少次」。合成一类的话，热门页面排行榜会被列表页的打开量
 * 淹没，而阅读量又无法分辨「从外站来的」与「站内跳转」。
 */
export const trafficEventKindEnum = pgEnum("traffic_event_kind", [
  "inbound",
  "read",
]);

/**
 * 推流优化的原始事件。
 *
 *  此处是唯一有时间维度的事实表。 文章与瞬息上的 `view_count` 只是累计计数器
 * ——无时间、无路径、无来源，用其做不出「最近七天走势」「热门页面」「入站
 * 根域名」。所以统计另建一张 append-only 表，聚合在查询时做（`date_trunc`）。
 *
 * ── 不存什么 
 * 不存 IP、User-Agent、完整来源 URL 或可定位到人的字段。`referrer_host` 只保留
 * 根域名（`example.com`），用于「入站流量排行榜」；直接访问为 `NULL`。真要统计独立
 * 访客时需要的是「去重标识」，此项必须经过单独的隐私评审（加盐散列、保留期），不在
 * 本次范围内 —— 所以 `fetchTrafficOverview` 的 `uniqueVisitors` 先返回 `null`。
 *
 * ── 保留期 
 * 目前不自动清理。个人站点的事件量级可控；要加保留期应当做成一条有明确目标与授权
 * 的清理任务，而不是在读取时「顺带」截断。
 */
export const trafficEvents = pgTable(
  "traffic_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: trafficEventKindEnum("kind").notNull(),
    /**
     * 站内路径，已归一化：以 `/` 开头、不带查询串与 hash（见 `services/traffic.ts`
     * 的归一化函数）。聚合按该分组，所以写入侧必须先归一化 —— 存原始地址会让
     * `/posts/a?x=1` 与 `/posts/a` 变成两行。
     */
    path: text("path").notNull(),
    /** 入站来源的根域名，小写、无端口。直接访问或本站内跳转为 `NULL`。 */
    referrerHost: text("referrer_host"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    /* 时间序列与两类计数都按 (kind, occurred_at) 过滤。 */
    index("traffic_events_kind_time_idx").on(table.kind, table.occurredAt),
    index("traffic_events_path_idx").on(table.path),
    index("traffic_events_referrer_idx").on(table.referrerHost),
    check("traffic_events_path_not_blank", notBlank(table.path)),
  ],
);

/* The Monument（0.40 · 纪念日）                                               */

/** 纪念日的重复方式。`annual` = 每年同月同日；`single` = 只有该日。 */
export const monumentKindEnum = pgEnum("monument_kind", ["annual", "single"]);

/**
 * 纪念日等级。
 *
 * `zero` 是「0 级纪念日」—— 前台会按设置里的「0 级纪念日效果」改变整页呈现的档位。
 * 用枚举而不是 `isZero: boolean`：等级将来若再加（1 级、2 级），布尔列就得改成新列
 * 再迁数据；枚举加一档只是一条改类型的迁移，读取侧按同一张表分派。
 */
export const monumentLevelEnum = pgEnum("monument_level", [
  "normal",
  "zero",
]);

/**
 * 一个纪念日。
 *
 * `startsOn` / `endsOn` 是带年份的日期：`single` 只用 `startsOn`（该年该日）；
 * `annual` 只取两者的月日，年份被忽略 —— 于是「1998-05-01 的生日」每年 5 月 1 日命中，
 * 不需要为每一年各建一行。`endsOn` 非空时表示一段区间（例如「五一小长假」），
 * 跨年区间（12-31 到 01-02）由服务层按「按月日环状比较」处理。
 */
export const monumentEntries = pgTable(
  "monument_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 纪念日名称，例如「她的生日」。 */
    title: text("title").notNull(),
    /** 当天是否在前台显示的一句话。留空则只显示名称。 */
    message: text("message"),
    kind: monumentKindEnum("kind").notNull().default("annual"),
    startsOn: date("starts_on").notNull(),
    /** 区间结束日。`NULL` = 只有 `startsOn` 一天。 */
    endsOn: date("ends_on"),
    level: monumentLevelEnum("level").notNull().default("normal"),
    enabled: boolean("enabled").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("monument_entries_enabled_idx").on(table.enabled),
    index("monument_entries_sort_idx").on(table.sortOrder),
    check("monument_entries_title_not_blank", notBlank(table.title)),
    /*
      区间必须「结束不早于开始」，按完整日期比较；annual 跨年区间（12-31对应01-02）
      在 yearly 比较里是合法的，所以此处不能按月日比。跨年情形由服务层处理。
    */
    check(
      "monument_entries_range_ordered",
      sql`${table.endsOn} IS NULL OR ${table.endsOn} >= ${table.startsOn}`,
    ),
  ],
);

/* 旅闻纪行（0.40 · 旅迹与见证）                                                */

/**
 * 见证关联内容的类型。
 *
 * 见证可以指向已存在的文章、随笔或瞬息；也可以只填 matchTags，由服务层按标签
 * 关键词自动匹配。类型与 id 都不加多态外键：多态外键在 PostgreSQL 里无法用单一
 * 约束表达，而目标被删除时见证应当保留（见证属独立记录）。
 */
export const travelWitnessTargetKindEnum = pgEnum(
  "travel_witness_target_kind",
  ["article", "moment", "essay"],
);

/**
 * 见闻里票券的交通类型。
 *
 * 目前只有火车与航班两类。列可空：见闻可以不含票券（旧数据与纯文字记录）。
 */
export const travelTransportKindEnum = pgEnum("travel_transport_kind", [
  "train",
  "flight",
  "ship",
  "driving",
]);

/**
 * 一条旅迹：去过的一个地点，以及本次出行的记录。
 *
 * `startedOn` / `endedOn` 是出行日期，可以只填一个；`content` 与文章一样是
 * Markdown 源（格式列留给将来接 Lexical 时再加，现在只有 Markdown）。
 *
 * `cover` 存已解析的公开地址（站内媒体地址或外链），不是媒体外键：旅迹封面可能
 * 来自外链图床，和文章封面「必须是站内上传物」的约束不同。代价是媒体被删后此处会
 * 留下一个坏地址 —— 因此前台必须按「加载失败就不显示」处理，而不是假设该地址一定存在。
 */
export const travelTracks = pgTable(
  "travel_tracks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 地点名，例如「杭州」。 */
    title: text("title").notNull(),
    /** 省 / 州等上级区域。只用于展示与分组。 */
    region: text("region"),
    country: text("country"),
    cover: text("cover"),
    /** 自由标签，例如「大地纪行」。 */
    tag: text("tag"),
    /*
      票务信息。一个旅迹本身就是一张票券：交通类型与票面字段放在本表，见闻表
      不再承载前台展示。

      全部可空：旧数据无对应列；driving（自驾）只有路线与日期，票面基础信息
      （carrier / code / gateway / logo / ticketBackground）在写入侧被拒绝。
    */
    transportKind: travelTransportKindEnum("transport_kind"),
    carrier: text("carrier"),
    code: text("code"),
    departure: text("departure"),
    arrival: text("arrival"),
    departAt: timestamp("depart_at", { withTimezone: true }),
    arriveAt: timestamp("arrive_at", { withTimezone: true }),
    gateway: text("gateway"),
    logo: text("logo"),
    ticketBackground: text("ticket_background"),
    /** 出发机场三字码（航班用）；可空，形状在写入侧宽松校验。 */
    departureCode: text("departure_code"),
    /** 到达机场三字码（航班用）；可空。 */
    arrivalCode: text("arrival_code"),
    /*
      每张票自身的绑定内容：详情页按本票绑定的分类与专辑自动列出文章与随笔。

      默认空数组而不是可空：无绑定是常态，读取侧因此少一种形状要处理。
    */
    boundArticleCategoryIds: jsonb("bound_article_category_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    boundEssayTopicIds: jsonb("bound_essay_topic_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    /** 按标签绑定的关键词；可空。 */
    boundTags: text("bound_tags").array(),
    startedOn: date("started_on"),
    endedOn: date("ended_on"),
    summary: text("summary"),
    content: text("content"),
    sortOrder: integer("sort_order").notNull().default(0),
    published: boolean("published").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("travel_tracks_published_idx").on(table.published),
    index("travel_tracks_sort_idx").on(table.sortOrder),
    check("travel_tracks_title_not_blank", notBlank(table.title)),
  ],
);

/**
 * 一条见证：与某个地点相关的一张照片与一段文字。
 *
 * `trackId` 可空 —— 允许一条「还没归到哪次出行」的见证先存在，再由后台关联到旅迹上。
 * `on delete set null`：删掉旅迹时见证留下（见证属独立记录），而不是被一起删掉。
 * 与「整体与部分」（一言的段）是相反的选择，因为关系不同。
 */
export const travelWitnesses = pgTable(
  "travel_witnesses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trackId: uuid("track_id").references(() => travelTracks.id, {
      onDelete: "set null",
    }),
    /** 关联内容类型；与 `targetId` 同时为空表示无显式关联。 */
    targetKind: travelWitnessTargetKindEnum("target_kind"),
    /**
     * 关联内容的 id。不加外键：目标类型由 `targetKind` 决定，一条列无法同时指向
     * 三张表；目标被删除时见证保留，读取侧把解析不到的目标当作未关联。
     */
    targetId: uuid("target_id"),
    /**
     * 自动匹配关键词，逗号分隔（中英文逗号都接受）。
     *
     * 仅在 `targetId` 为空时参与自动匹配（显式关联优先）。读取侧按标签交集匹配
     * 文章与随笔：文章看标签名，随笔看专题名。空值表示不自动匹配。
     */
    matchTags: text("match_tags"),
    /*
      票券信息（火车票 / 机票）。全部可空：旧数据与不含票券的见闻照常可用。

      约束不在数据库层做（`transport_kind` 与 `code` 至少一项）—— 旧数据无对应列，
      加 NOT NULL 或 CHECK 会把历史行判死；成对校验放在服务层写入侧。
    */
    /** 交通类型；null 表示不含票券。 */
    transportKind: travelTransportKindEnum("transport_kind"),
    /** 承运方：航空公司、铁路局或具体承运主体。 */
    carrier: text("carrier"),
    /** 车次或航班号。 */
    code: text("code"),
    /** 出发地（站名 / 机场名）。 */
    departure: text("departure"),
    /** 到达地（站名 / 机场名）。 */
    arrival: text("arrival"),
    /** 出发时间。 */
    departAt: timestamp("depart_at", { withTimezone: true }),
    /** 到达时间。 */
    arriveAt: timestamp("arrive_at", { withTimezone: true }),
    /** 站台 / 登机口 / 航站楼。 */
    gateway: text("gateway"),
    /** 承运方标志的图片地址（图片管理器解析后的公开地址）。 */
    logo: text("logo"),
    /** 票面背景的图片地址（图片管理器解析后的公开地址）。 */
    ticketBackground: text("ticket_background"),
    title: text("title").notNull(),
    content: text("content"),
    /** 已解析的公开地址；与旅迹封面同一条口径。 */
    mediaUrl: text("media_url"),
    occurredOn: date("occurred_on"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("travel_witnesses_track_idx").on(table.trackId),
    index("travel_witnesses_sort_idx").on(table.sortOrder),
    check("travel_witnesses_title_not_blank", notBlank(table.title)),
  ],
);

/* 音乐舱（0.40 · 预备）                                                        */

/**
 * 一首曲目。
 *
 * 本轮是预备：数据模型与服务先落地，前台播放器与后台编辑器后续再接。字段按
 * Devuki Beta 音乐舱的数据形状裁剪：标题、艺人、专辑、音频地址、封面、时长、顺序。
 *
 * `audioUrl` 存已解析的公开地址（站内上传物或外链）。与旅迹封面同一条口径；
 * 播放失败由前台处理，服务层不探测可播性。
 */
export const musicTracks = pgTable(
  "music_tracks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    artist: text("artist"),
    album: text("album"),
    audioUrl: text("audio_url").notNull(),
    cover: text("cover"),
    /**
     * 歌词。LRC 文本，空串表示无歌词。
     *
     * 长度上限（100000 字符）由写入侧校验：数据库的 text 本身无长度限制，而把上限
     * 写成 CHECK 会让历史导入或手工改库的整行被拒；此处只保证列非空且默认空串。
     * 不做 LRC 语法强校验：歌词来源多样，时机标签写错不该阻止保存。
     */
    lyrics: text("lyrics").notNull().default(""),
    /** 时长（秒）。0 表示未知 —— 前台按「未知」显示，不显示 00:00。 */
    durationSeconds: integer("duration_seconds").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("music_tracks_enabled_idx").on(table.enabled),
    index("music_tracks_sort_idx").on(table.sortOrder),
    check("music_tracks_title_not_blank", notBlank(table.title)),
    check("music_tracks_audio_not_blank", notBlank(table.audioUrl)),
  ],
);

/* 浪漫绮绘（0.40） */

/** 文娱记录的类型：影视、小说、动漫、游戏。 */
export const romanceKindEnum = pgEnum("romance_kind", [
  "movie",
  "novel",
  "anime",
  "game",
]);

/** 推荐态度：推荐、中庸、不推荐。可空表示未标记。 */
export const romanceRecommendationEnum = pgEnum("romance_recommendation", [
  "recommend",
  "neutral",
  "negative",
]);

/**
 * 一条文娱收藏记录。
 *
 * 四种类型共用一张表：字段语义一致（标题、作者、年份、封面、状态、评分、进度、
 * 标签、短描述、长评），按 `kind` 区分。状态与进度是自由文本 —— 「看过 / 在读 /
 * 想读」等词随类型而变，固定枚举反而要在每次新增类型时改表。
 */
export const romanceEntries = pgTable(
  "romance_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: romanceKindEnum("kind").notNull(),
    title: text("title").notNull(),
    /** 作者 / 导演 / 制作方 / 开发商。 */
    creator: text("creator"),
    /** 发行年份。 */
    year: integer("year"),
    /** 封面图片地址（横版/通用）。 */
    cover: text("cover"),
    /** 竖版封面，供现代/异次元瀑布流。 */
    portraitCover: text("portrait_cover"),
    /** 背景大图地址。 */
    backdropUrl: text("backdrop_url"),
    /** 是否显示背景大图。 */
    backdropEnabled: boolean("backdrop_enabled").notNull().default(false),
    /** 状态文本，例如「看过」「在读」「想玩」。 */
    status: text("status"),
    recommendation: romanceRecommendationEnum("recommendation"),
    /** 进度文本，例如「26/26」「读至第 3 章」。 */
    progress: text("progress"),
    /** 系列总集数（番剧/系列作品）。 */
    seriesTotal: integer("series_total"),
    /** 已看/已读集数。 */
    seriesWatched: integer("series_watched"),
    /** 制作方清单。 */
    production: text("production").array().notNull().default([]),
    /**
     * 规格布尔键，例如 4K / HDR / Dolby Vision / Dolby Atmos / 3D。
     *
     * 自由键值而非常量枚举：规格名词会随年代增加，锁死键集合会让每次新增规格都要
     * 改表；前端按已知键展示图标，未知键忽略即可。
     */
    attributes: jsonb("attributes")
      .$type<Record<string, boolean>>()
      .notNull()
      .default({}),
    /** 题材标签。 */
    genres: text("genres").array().notNull().default([]),
    /** 游戏平台键（PS5 / Xbox / Switch / Steam / PC 等）。 */
    platforms: text("platforms").array().notNull().default([]),
    /** 影视规格键（4K / HDR / Dolby Vision / Dolby Atmos / 3D 等）。 */
    videoSpecs: text("video_specs").array().notNull().default([]),
    /** 短描述。 */
    description: text("description"),
    /** 长评。 */
    review: text("review"),
    /** 评分（1–10）；null 表示未评分。 */
    rating: integer("rating"),
    /** 外部链接（豆瓣、Bangumi 等）。 */
    externalUrl: text("external_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** 前台是否可见。默认 false：记录先存为草稿，由站主逐条发布。 */
    published: boolean("published").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("romance_entries_kind_idx").on(table.kind),
    index("romance_entries_published_idx").on(table.published),
    index("romance_entries_sort_idx").on(table.sortOrder),
    check("romance_entries_title_not_blank", notBlank(table.title)),
    check(
      "romance_entries_rating_range",
      sql`${table.rating} is null or (${table.rating} between 1 and 10)`,
    ),
  ],
);

/* 0.41 · 插件检索文档 */

/**
 * 插件上报的检索文档。
 *
 * 插件在站外生成内容，把可检索的字段报给站点；索引重建时把对应记录并入。正文由
 * 插件提供，站点不保证其完整或最新，因此只作为检索语料，不构成公开数据契约。
 *
 * source 由上报令牌推导（见 lib/search/plugin-auth.ts），不与请求体自报的值合并。
 * source 与 external_id 合起来是幂等覆盖的键。url 只接受站内路径：搜索结果要能被
 * 点击，外站地址会把读者带离站点。
 *
 * locked 为真时 body 在写入前清空，与受保护正文同一条纪律：命中与否本身也是出口。
 */
export const searchPluginDocuments = pgTable(
  "search_plugin_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    kind: text("kind"),
    title: text("title"),
    body: text("body").notNull().default(""),
    url: text("url").notNull(),
    cover: text("cover"),
    locked: boolean("locked").notNull().default(false),
    scope: text("scope").notNull().default("editor"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    unique("search_plugin_documents_source_external_id_key").on(
      table.source,
      table.externalId,
    ),
    index("search_plugin_documents_scope_idx").on(table.scope),
  ],
);

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type AppMeta = typeof appMeta.$inferSelect;
export type NewAppMeta = typeof appMeta.$inferInsert;

export type SiteSetting = typeof siteSettings.$inferSelect;
export type NewSiteSetting = typeof siteSettings.$inferInsert;

export type Article = typeof articles.$inferSelect;
export type NewArticle = typeof articles.$inferInsert;
export type ArticleStatus = (typeof articleStatusEnum.enumValues)[number];

export type Essay = typeof essays.$inferSelect;
export type NewEssay = typeof essays.$inferInsert;
export type EssayStatus = (typeof essayStatusEnum.enumValues)[number];

export type EssayTopic = typeof essayTopics.$inferSelect;
export type NewEssayTopic = typeof essayTopics.$inferInsert;

export type Media = typeof media.$inferSelect;
export type NewMedia = typeof media.$inferInsert;
export type MediaCollection = typeof mediaCollections.$inferSelect;
export type NewMediaCollection = typeof mediaCollections.$inferInsert;

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;

export type Tag = typeof tags.$inferSelect;
export type NewTag = typeof tags.$inferInsert;

export type Comment = typeof comments.$inferSelect;
export type NewComment = typeof comments.$inferInsert;
export type CommentStatus = (typeof commentStatusEnum.enumValues)[number];

export type CommentMedia = typeof commentMedia.$inferSelect;
export type NewCommentMedia = typeof commentMedia.$inferInsert;

export type Moment = typeof moments.$inferSelect;
export type NewMoment = typeof moments.$inferInsert;
export type MomentStatus = (typeof momentStatusEnum.enumValues)[number];

export type MomentMedia = typeof momentMedia.$inferSelect;
export type NewMomentMedia = typeof momentMedia.$inferInsert;

export type SecurityEvent = typeof securityEvents.$inferSelect;
export type NewSecurityEvent = typeof securityEvents.$inferInsert;

export type SystemLog = typeof systemLogs.$inferSelect;
export type NewSystemLog = typeof systemLogs.$inferInsert;

/*
  刻意不从本层导出 `LogLevel` / `LogChannel` 的联合类型。

  两列都是 text，`$inferSelect` 给出来的是 `string`。而从本层再导出一个同名的
  union，会与 `lib/logs/levels.ts` 里的真源撞名 —— 两个 `LogLevel` 一个是 string
  一个是四值联合，导入时挑错一个不会报错，只会让校验悄悄失效。
*/

export type LogExport = typeof logExports.$inferSelect;
export type NewLogExport = typeof logExports.$inferInsert;

export type SecuritySubject = typeof securitySubjects.$inferSelect;
export type NewSecuritySubject = typeof securitySubjects.$inferInsert;
export type SecuritySubjectKind = SecuritySubject["kind"];

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserStatus = (typeof userStatusEnum.enumValues)[number];
export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type UserGender = (typeof userGenderEnum.enumValues)[number];

/* ---- 相册 ---- */

export type GalleryPhoto = typeof galleryPhotos.$inferSelect;
export type NewGalleryPhoto = typeof galleryPhotos.$inferInsert;

/* ---- identity ---- */

export type IdentityProduct = typeof identityProducts.$inferSelect;
export type NewIdentityProduct = typeof identityProducts.$inferInsert;
export type IdentityProductStatus =
  (typeof identityProductStatusEnum.enumValues)[number];

export type IdentityClient = typeof identityClients.$inferSelect;
export type NewIdentityClient = typeof identityClients.$inferInsert;
export type IdentityClientType = (typeof identityClientTypeEnum.enumValues)[number];
export type AuthorizationSecurityMode = "enhanced" | "standard";
export type IdentityClientStatus =
  (typeof identityClientStatusEnum.enumValues)[number];

export type IdentityInterkey = typeof identityInterkeys.$inferSelect;
export type NewIdentityInterkey = typeof identityInterkeys.$inferInsert;
export type IdentityInterkeyDirection =
  (typeof identityInterkeyDirectionEnum.enumValues)[number];
export type IdentityInterkeyStatus =
  (typeof identityInterkeyStatusEnum.enumValues)[number];

export type IdentityAuthorizationCode =
  typeof identityAuthorizationCodes.$inferSelect;
export type NewIdentityAuthorizationCode =
  typeof identityAuthorizationCodes.$inferInsert;

export type IdentityToken = typeof identityTokens.$inferSelect;
export type NewIdentityToken = typeof identityTokens.$inferInsert;
export type IdentityTokenKind = (typeof identityTokenKindEnum.enumValues)[number];

export type IdentityConsent = typeof identityConsents.$inferSelect;
export type NewIdentityConsent = typeof identityConsents.$inferInsert;

export type IdentityWebhookDelivery =
  typeof identityWebhookDeliveries.$inferSelect;
export type NewIdentityWebhookDelivery =
  typeof identityWebhookDeliveries.$inferInsert;

export type IdentityLink = typeof identityLinks.$inferSelect;
export type NewIdentityLink = typeof identityLinks.$inferInsert;

export type IdentityRateLimit = typeof identityRateLimits.$inferSelect;
export type NewIdentityRateLimit = typeof identityRateLimits.$inferInsert;

export type IdentityTotpCredential =
  typeof identityTotpCredentials.$inferSelect;
export type NewIdentityTotpCredential =
  typeof identityTotpCredentials.$inferInsert;

export type IdentityRecoveryCode =
  typeof identityRecoveryCodes.$inferSelect;
export type NewIdentityRecoveryCode =
  typeof identityRecoveryCodes.$inferInsert;

export type IdentityWebauthnCredential =
  typeof identityWebauthnCredentials.$inferSelect;
export type NewIdentityWebauthnCredential =
  typeof identityWebauthnCredentials.$inferInsert;

export type IdentityWebauthnChallenge =
  typeof identityWebauthnChallenges.$inferSelect;
export type NewIdentityWebauthnChallenge =
  typeof identityWebauthnChallenges.$inferInsert;
export type IdentityWebauthnCeremony =
  (typeof identityWebauthnCeremonyEnum.enumValues)[number];

export type Session = typeof sessions.$inferSelect;
export type SessionScope = (typeof sessionScopeEnum.enumValues)[number];

export type LinkerCategory = typeof linkerCategories.$inferSelect;
export type NewLinkerCategory = typeof linkerCategories.$inferInsert;

export type LinkerLink = typeof linkerLinks.$inferSelect;
export type NewLinkerLink = typeof linkerLinks.$inferInsert;
export type LinkerReviewStatus =
  (typeof linkerReviewStatusEnum.enumValues)[number];
export type LinkerReachability =
  (typeof linkerReachabilityEnum.enumValues)[number];

export type LinkerDomainRule = typeof linkerDomainRules.$inferSelect;
export type NewLinkerDomainRule = typeof linkerDomainRules.$inferInsert;
export type LinkerRuleList = (typeof linkerRuleListEnum.enumValues)[number];

export type LiveText = typeof liveTexts.$inferSelect;
export type NewLiveText = typeof liveTexts.$inferInsert;
export type LiveTextStatus = (typeof liveTextStatusEnum.enumValues)[number];

export type LiveTextPart = typeof liveTextParts.$inferSelect;
export type NewLiveTextPart = typeof liveTextParts.$inferInsert;
export type LiveTextPartKind = (typeof liveTextPartKindEnum.enumValues)[number];

export type LiveTextSpeaker = typeof liveTextSpeakers.$inferSelect;
export type NewLiveTextSpeaker = typeof liveTextSpeakers.$inferInsert;

export type LiveTextMessage = typeof liveTextMessages.$inferSelect;
export type NewLiveTextMessage = typeof liveTextMessages.$inferInsert;
export type LiveTextMessageKind =
  (typeof liveTextMessageKindEnum.enumValues)[number];

/*  0.40 · 页面  */

export type Page = typeof pages.$inferSelect;
export type NewPage = typeof pages.$inferInsert;
export type PageStatus = (typeof pageStatusEnum.enumValues)[number];
export type PageApp = (typeof pageAppEnum.enumValues)[number];

/*  0.40 · 推流优化  */

export type TrafficEvent = typeof trafficEvents.$inferSelect;
export type NewTrafficEvent = typeof trafficEvents.$inferInsert;
export type TrafficEventKind = (typeof trafficEventKindEnum.enumValues)[number];

/*  0.40 · The Monument  */

export type MonumentEntry = typeof monumentEntries.$inferSelect;
export type NewMonumentEntry = typeof monumentEntries.$inferInsert;
export type MonumentKind = (typeof monumentKindEnum.enumValues)[number];
export type MonumentLevel = (typeof monumentLevelEnum.enumValues)[number];

/*  0.40 · 旅闻纪行  */

export type TravelTrack = typeof travelTracks.$inferSelect;
export type RomanceEntry = typeof romanceEntries.$inferSelect;
export type NewRomanceEntry = typeof romanceEntries.$inferInsert;
export type NewTravelTrack = typeof travelTracks.$inferInsert;
export type TravelWitness = typeof travelWitnesses.$inferSelect;
export type NewTravelWitness = typeof travelWitnesses.$inferInsert;

/*  0.40 · 音乐舱  */

export type MusicTrack = typeof musicTracks.$inferSelect;
export type NewMusicTrack = typeof musicTracks.$inferInsert;

/*  0.41 · 插件检索文档  */

export type SearchPluginDocument = typeof searchPluginDocuments.$inferSelect;
export type NewSearchPluginDocument =
  typeof searchPluginDocuments.$inferInsert;

/**
 * When adding a field later:
 *
 * - Frequently filtered / sorted / indexed  → a real column + an incremental
 *   migration (`pnpm db:generate && pnpm db:migrate`). Existing rows are kept;
 *   new columns must be nullable or carry a default.
 * - Rarely read, non-critical, shape varies → `metadata` JSONB, no migration.
 */
export const SCHEMA_EXTENSION_NOTE =
  "Real columns for indexed data, JSONB for the long tail.";

export const bookReviewMeta = pgTable("book_review_meta", {
  commentId: uuid("comment_id").primaryKey().references(() => comments.id, { onDelete: "cascade" }),
  rating: integer("rating").notNull(),
  reviewTitle: text("review_title").notNull(),
  revision: bookRevision(),
  updatedAt: bookTimestamp("updated_at"),
}, (table) => [
  check("book_review_meta_valid", sql`${table.rating} BETWEEN 1 AND 5
    AND length(btrim(${table.reviewTitle})) BETWEEN 1 AND 40 AND ${table.revision} >= 1`),
]);

export const appManagerLinks = pgTable("app_manager_links", {
  id: uuid("id").defaultRandom().primaryKey(),
  managerId: uuid("manager_id").notNull().unique(),
  publicKey: text("public_key").notNull().unique(),
  pairingCodeHash: text("pairing_code_hash").notNull().unique(),
  endpointUrl: text("endpoint_url").notNull(),
  status: text("status", { enum: ["active", "disconnected", "disabled"] }).notNull(),
  lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
  pairedAt: timestamp("paired_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("app_manager_links_status_check", sql`${table.status} in ('active', 'disconnected', 'disabled')`),
  uniqueIndex("app_manager_links_active_unique").on(table.status).where(sql`${table.status} = 'active'`),
]);

export const installedApps = pgTable("installed_apps", {
  appId: text("app_id").primaryKey(),
  name: text("name").notNull(),
  version: text("version").notNull(),
  source: text("source", { enum: ["store", "developer", "trust-domain", "sideload"] }).notNull(),
  runtimeTier: text("runtime_tier", { enum: ["light", "container"] }).notNull(),
  status: text("status", { enum: ["pending_authorization", "active", "suspended", "revoked", "uninstalled"] }).notNull(),
  manifestHash: text("manifest_hash").notNull(),
  publicKey: text("public_key").unique(),
  secretHash: text("secret_hash"),
  allowedDomains: jsonb("allowed_domains").$type<string[]>().notNull().default([]),
  grantedScopes: jsonb("granted_scopes").$type<string[]>().notNull().default([]),
  ipcGrants: jsonb("ipc_grants").$type<unknown[]>().notNull().default([]),
  dashboardEntry: jsonb("dashboard_entry"),
  publicNamespace: text("public_namespace").unique(),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
}, (table) => [
  check("installed_apps_source_check", sql`${table.source} in ('store', 'developer', 'trust-domain', 'sideload')`),
  check("installed_apps_runtime_tier_check", sql`${table.runtimeTier} in ('light', 'container')`),
  check("installed_apps_status_check", sql`${table.status} in ('pending_authorization', 'active', 'suspended', 'revoked', 'uninstalled')`),
]);

export const appPageTemplates = pgTable("app_page_templates", {
  templateId: text("template_id").primaryKey(),
  appId: text("app_id").notNull().references(() => installedApps.appId, { onDelete: "cascade" }),
  label: text("label").notNull(),
  description: text("description"),
  yamlText: text("yaml_text").notNull(),
  contentHash: text("content_hash").notNull(),
  entryPath: text("entry_path").notNull(),
  status: text("status", { enum: ["active", "disabled"] }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("app_page_templates_app_idx").on(table.appId),
  check("app_page_templates_status_check", sql`${table.status} in ('active', 'disabled')`),
]);

export const appRateLimits = pgTable("app_rate_limits", {
  bucketKey: text("bucket_key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(1),
}, (table) => [
  index("app_rate_limits_window_idx").on(table.windowStart),
  check("app_rate_limits_count_check", sql`${table.count} > 0`),
]);
