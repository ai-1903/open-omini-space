/**
 * The settings registry — the single source of truth for every setting.
 *
 * Before this file existed, one setting's metadata was spread across six places:
 * `settingValueEditors` (validation), `EDITOR_KEYS` and `LABELS` (the form),
 * `DEFAULT_SETTINGS` (the seed), `PUBLIC_KEYS` (public reads), and two hardcoded
 * rules inside `saveSettingsAction`. Adding a setting meant editing all six, and
 * missing one failed silently. Now there is one entry per setting and everything
 * else is derived from it — see `schema.ts` for the Zod derivation and the
 * `*()` helpers at the bottom of this file for the rest.
 *
 * This module is deliberately PURE DATA. It must not import `server-only`,
 * `zod`, React, or `lucide-react`, because three very different runtimes load it:
 *
 *   - the seed script, which is plain Node (`pnpm db:seed`)
 *   - client components, which render the form controls
 *   - server pages, which read defaults and public keys
 *
 * Pulling `zod` in here would drag it into the client bundle; pulling in
 * `lucide-react` would drag icon components into the Node script. Icons are
 * therefore referenced by *name* and resolved in `components/dashboard/nav-icons.ts`.
 */

/* -------------------------------------------------------------------------- */
/* Core types                                                                 */
/* -------------------------------------------------------------------------- */

import {
  DEFAULT_LOADER_GLOW,
  DEFAULT_LOADER_STYLE,
  DEFAULT_QUOTE_MAX_LENGTH,
  LOADER_GLOW_CEILING,
  LOADER_GLOW_PRESETS,
  LOADER_STYLES,
  QUOTE_MAX_LENGTH_CEILING,
  QUOTE_MAX_LENGTH_FLOOR,
} from "@/lib/settings/loading";
import { IS_INSIDER } from "@/lib/channel";
import {
  ASSIST_VERIFY_DEFAULTS,
  ASSIST_VERIFY_SETTING_KEYS,
} from "./assist-verify";
import {
  DEFAULT_FOOTER,
  DEFAULT_NAV,
  DEFAULT_SITE_ICONS,
  DEFAULT_SOCIAL,
} from "./chrome";
import {
  AGE_RATINGS,
  DEFAULT_AGE_RATING,
  DEFAULT_MAINTENANCE_ICON,
  MAINTENANCE_ICONS,
  MAX_AUTO_EXPIRE_CATEGORIES,
  type MaintenanceSchedule,
} from "./content";
import {
  COMMENT_MODERATION_MODES,
  DEFAULT_COMMENT_COPY,
  DEFAULT_COMMENT_LIMIT_DEPTH,
  DEFAULT_COMMENT_MODERATION_MODE,
  DEFAULT_COMMENT_PAGE_SIZE,
  DEFAULT_MAX_COMMENT_DEPTH,
  MAX_COMMENT_DEPTH,
  MAX_COMMENT_PAGE_SIZE,
  MIN_COMMENT_DEPTH,
  MIN_COMMENT_PAGE_SIZE,
} from "./comments";
/*
  ⚠️ `COMMENT_IMAGE_SIZE_UNITS` / `DEFAULT_COMMENT_IMAGE_MAX_*` /
  `*_COMMENT_IMAGE_MAX_SIZE` **不在上面那一块里了**（2026-09-12）。

  评论配图的大小现在是「文件 → 媒体管理」那个策略对象的一部分
  （`files.mediaPolicy` 的 `channels.commentImage`）。那几个常量、连同
  `commentImageMaxBytes()` / `commentImageSizeLabel()` / `commentImageSizeUnitValue()`
  与 `CommentImageSizeUnit` 类型，**已经随这次迁移从 `settings/comments.ts` 删掉** ——
  留着它们会让下一个人以为还有东西在读。
*/
/*
  ⚠️ 这一组只 import 一个东西（2026-09-12）。

  「媒体管理」那一页是 `control: "custom"` 的**单个**设置项，它的默认值就是整个
  策略对象；格式候选、通道清单、取值范围全部住在 `./files` 里，由定制编辑器与
  `services/media-policy.ts` 各自读取 —— 注册表这里一个都不需要。
*/
import { DEFAULT_HOMEPAGE, HOMEPAGE_KEY } from "./homepage";
import { DEFAULT_POLICY } from "./files";
import { DEFAULT_EXTENSION_POLICY } from "./extensions";
import {
  COVER_PLACEHOLDER_MODES,
  DEFAULT_COVER_PLACEHOLDER_MODE,
  MAX_COVER_PRESETS,
} from "./covers";
import { APP_NAMES } from "@/lib/apps";
import { ARTICLE_LICENSES, DEFAULT_ARTICLE_LICENSE } from "@/lib/license";
import {
  THEME_INTENSITY_DEFAULT,
  THEME_INTENSITY_MAX,
  THEME_PRESETS,
} from "@/lib/theme/presets";
import { IDENTITY_NAME, LOCK_NAME, PROJECT_NAME, STORAGE_NAME } from "@/lib/brand";
import { DEFAULT_HERO } from "./hero";
import { DEFAULT_HOME_MODULES } from "./home-modules";
import { DEFAULT_ROMANCE_DESIGN } from "./romance-design";
import {
  CLOUD_FEATURE_ORDER_OPTIONS,
  CLOUD_MAP_DEFAULTS,
  CLOUD_SETTING_KEYS,
  CLOUD_WEATHER_DEFAULTS,
  DEFAULT_CLOUD_FEATURE_ORDER,
  MAP_PROVIDERS,
  WEATHER_PROVIDERS,
} from "@/lib/cloud/settings";
import {
  DEFAULT_LOCATION_ENABLED,
  LOCATION_SETTING_KEYS,
} from "@/lib/location/settings";
import { DEFAULT_TRAVEL_HERO } from "./travel-hero";
import { DEFAULT_LOGIN_SCREEN } from "./login-screen";
import { DEFAULT_PROFILE } from "./profile";
import {
  DEFAULT_NOT_FOUND_DESCRIPTION,
  DEFAULT_NOT_FOUND_TITLE,
  DEFAULT_SEARCH_DISPLAY,
  DEFAULT_SEARCH_HISTORY_ENABLED,
  DEFAULT_SEARCH_HISTORY_LIMIT,
  DEFAULT_SEARCH_MATCH_SCOPE,
  DEFAULT_SEARCH_PAGE_SIZE,
  DEFAULT_SEARCH_PLACEHOLDER,
  DEFAULT_SEARCH_SORT,
  SEARCH_DISPLAYS,
  SEARCH_HISTORY_LIMITS,
  SEARCH_MATCH_SCOPES,
  SEARCH_PAGE_SIZES,
  SEARCH_PLACEHOLDER_MAX,
  SEARCH_RATE_LIMIT_MAX,
  SEARCH_RATE_LIMIT_MIN,
  SEARCH_SORT_MODES,
} from "./search";
import {
  DEFAULT_SEARCH_RATE_IP_LIMIT,
  DEFAULT_SEARCH_RATE_SERVER_LIMIT,
  DEFAULT_SEARCH_RATE_USER_LIMIT,
} from "./search";
/*
  安全那几份也是纯数据（`lib/security/` 下的 providers / features / settings 都不 import
  zod、React 或 `server-only`），所以可以安全地在这里引用 —— 这个模块会被种子脚本
  加载，而种子跑在纯 Node 下。

  ⚠️ 不要从这里 import `lib/security/` 里**除这三个之外**的任何东西：`policy.ts`、
  `context.ts`、`verifiers.ts`、`challenge-runner.ts`、`risk.ts` 全在 `server-only`
  后面，而 `context.ts` 还 import 了 `next/headers`。种子脚本引入它们会直接崩。
*/
import {
  MAX_RISK_THRESHOLD,
  MIN_RISK_THRESHOLD,
  PROTECTED_FEATURES,
} from "@/lib/security/features";
import { CAPTCHA_PROVIDERS } from "@/lib/security/providers";
import {
  SECURITY_DEFAULTS,
  SECURITY_SETTING_KEYS,
} from "@/lib/security/settings";
import { NEW_BADGE_DAYS, RELATIVE_DATE_DAYS } from "@/lib/time";
import {
  BRAND_PRESETS,
  FOREGROUND_MODES,
  NEUTRAL_PRESET,
  RADIUS_LEVELS,
  SEMANTIC_TOKENS,
} from "./theme";
import {
  BACKDROP_MODES,
  BACKDROP_OPACITY_MAX,
  BACKDROP_OPACITY_MIN,
  DEFAULT_BACKDROP,
  DEFAULT_MASK_COLOR,
  MASK_ANGLE_MAX,
  MASK_ANGLE_MIN,
  MASK_BLUR_MAX,
  MASK_BLUR_MIN,
  MASK_OPACITY_MAX,
  MASK_OPACITY_MIN,
  MASK_SATURATION_MAX,
  MASK_SATURATION_MIN,
  MASK_STYLES,
} from "./backdrop";
import {
  DEFAULT_NAV_STYLE,
  NAV_IMAGE_OPACITY_MAX,
  NAV_IMAGE_OPACITY_MIN,
} from "./nav-style";
import {
  AIR_CODE_JS_DEFAULT,
  AIR_CODE_JS_KEY,
  AIR_CODE_MAX_LENGTH,
  CUSTOM_CSS_KEY,
  CUSTOM_JS_KEY,
} from "./air-code";

export type Json =
  string | number | boolean | null | Json[] | { [key: string]: Json };

/**
 * Who may read a setting. Replaces the old `is_public` boolean, which could only
 * express two of these four states.
 *
 * - `system`    — visible to the system domain and the setting's own domain.
 *                 Used by the app's own plumbing (e.g. the init flag).
 * - `private`   — only the owning domain. Never leaves the server for the
 *                 browser.
 * - `protected` — readable by any dashboard/backend domain, but never
 *                 broadcast to the browser.
 * - `public`    — readable by everything, front and back, and published to the
 *                 browser. This is the only value that reaches client bundles,
 *                 so it is the one to think about before choosing it.
 *
 * Only `public` is enforced today (it is the read filter for public pages). The
 * other three are all "server-side only", which is the safe default; the finer
 * per-domain resolution arrives with the developer-options work.
 */
export const EXPOSURES = ["system", "private", "protected", "public"] as const;

export type Exposure = (typeof EXPOSURES)[number];

/**
 * The top-level settings categories. Each one is a route.
 *
 * ── 顺序就是侧边栏的顺序 ────────────────────────────────────────────────
 * 这张联合类型的书写顺序不影响界面（界面读的是 `GROUPS`），但两处保持同样的次序能省掉
 * 一次「这个组到底在哪一页」的来回确认。`comments` 紧跟在 `posts` 之后是有意的：
 * 评论挂在文章下面，设置里也该挨着。
 *
 * 「瞬息」的设置**没有**成为独立的一组。这里曾经写着「将来插在 `posts` 与
 * `comments` 之间」，站主 2026-09-11 改成了另一条：它是 `posts` 组里的一节
 * （见 `SECTIONS.posts` 里那条注释）。留着这句话是为了让下一个人知道那个念头**被
 * 考虑过并且被否了**，而不是没被想到 —— 否则他会照着一段过期的话再改回去。
 */
export type SettingGroupId =
  | "general"
  | "appearance"
  | "search"
  | "posts"
  | "comments"
  | "files"
  | "users"
  | "security"
  | "identity"
  | "apps"
  | "admin"
  | "developer";

/**
 * Which control renders this setting, and therefore how a submitted string is
 * coerced back to its declared type. See `formSchemaFor` in `./schema`.
 *
 * `image` is a `text` field with an upload button beside it. The value is
 * still just a URL string — the control differs, not the type — which is why
 * it shares `stringSchema` with `text` rather than needing its own validation.
 *
 * `checkbox-list` stores an **array of strings** — the one control whose value is
 * not a scalar. Its choices usually come from the database rather than from the
 * registry (which categories exist is not a fact the registry knows), so the
 * form takes them as a `dynamicOptions` prop; see `settings-section-form.tsx`.
 *
 * `custom` means "this value has a shape the generic renderer cannot express" —
 * it gets a read-only placeholder for now and a bespoke editor later.
 */
export type Control =
  | "text"
  /**
   * 一个**只写**的字符串：密码框，存进去之后再也不回显。
   *
   * ══════════════════════════════════════════════════════════════════════
   *  它和 `text` 的三处差别，每一处都是必须的
   * ══════════════════════════════════════════════════════════════════════
   *   1. **值绝不进浏览器。** `initialValues` 对它永远给空串，而且设置页在把
   *      `settings` 交给客户端组件之前会把它的值抹掉 —— 那个组件是客户端组件，
   *      props 会被序列化进 HTML。**只把输入框做成 `type="password"` 是不够的**：
   *      那样密钥仍然在 HTML 里，只是显示成圆点。
   *   2. **留空表示不修改。** 提交空串时保存那一步跳过这个键，库里原来的值原样留着。
   *      这一条是必需的：表单永远渲染空框，若把空串当「清空」，那每次保存这一块都会
   *      把密钥抹掉。
   *   3. **清空走另一条路。** 它由 `clearSettingSecretAction` 单独处理（站主定的：
   *      点按钮 → 弹窗确认 → **即时生效**），**不经过保存表单**。所以那个空框只有
   *      「不修改」一个含义。
   *
   *      ⚠️ 这里曾经有过第三种做法：给只写字段带一个隐藏的「清除」信号字段，因为
   *      「不修改」与「清空」在表单里都是空框、分不开。那个论证只在**两条语义挤进
   *      同一个提交**时才成立 —— 分路之后它就不需要了，字段已删。留下这段是为了让
   *      下一个人知道那条路被走过、并且被否了，而不是没想到。
   *
   * ── 为什么不做成 `text` + 一个 `constraints.secret: true` ────────────────
   * 那三处差别要分别落在四个地方（初值、渲染、保存、设置页的 props 过滤），而
   * 四处各自判一次 `constraints.secret` 迟早会漏一处 —— 漏掉第 1 处就是密钥进
   * HTML。做成一种控件之后，那四处判的都是同一个东西。
   */
  | "secret"
  | "textarea"
  | "number"
  /**
   * 数字，但给的是一个可以在轨道上拖的滑动条，旁边还有一个能直接敲的输入框。
   *
   * 值是整数，与 `number` 完全同一种（共用 `numberBounds` 的 `min` / `max`），
   * 不同的只是怎么让人选。所以它不是一个新类型，而是 `number` 的另一种呈现。
   *
   * ── 什么时候用它，什么时候用 `number` ──────────────────────────────────
   * 用它的时候是「这个数的**量感**比精确值重要」：0 到 100 的百分比，拖一下就大致
   * 知道停在哪里，而敲数字得先想清楚要几。用 `number` 的时候是「必须精确、且范围
   * 大到拖动没有意义」：超时秒数、每页条数。
   *
   * ── 与 `steps` 的区别（两者都画成滑条，值不是同一种）────────────────────
   * `steps` 的值是**枚举**，取自它自己的 `options`，滑条只是把那一列档位摆成一条
   * 刻度；这一种的值是一个**连续区间里的整数**，滑条直接对应数值本身。
   *
   * ── 为什么两处输入要联动 ────────────────────────────────────────────────
   * 滑条与输入框写的是同一个值，由外层同一份草稿驱动，所以拖了滑条输入框就变、
   * 敲了输入框滑条就移。只留一处的话，要么没法精调，要么没法快速扫过区间。
   *
   * 还要吃 `constraints.presets`（可选）：一排定点按钮，点一下直接跳到那个值。
   * 它只是**快捷方式**，不限制可选的取值 —— 与 `color` 的 `swatches` 同一条规矩，
   * 存下来的始终是数值本身，而不是第几个按钮。
   */
  | "number-slider"
  | "boolean"
  | "select"
  | "steps"
  | "color"
  | "image"
  | "checkbox-list"
  | "json"
  /**
   * 一个 IANA 时区名。值仍然是字符串（与 `text` 共用一套校验），不同的是控件：
   * 一个常用时区的下拉框加一个文本框 —— 下拉只是帮你写入那个字符串的**辅助**，
   * 承担提交的始终是文本框。见 `TimezoneField`。
   */
  | "timezone"
  /**
   * 一组图片地址，渲染成方形网格，可增可删。
   *
   * 值就是一个 `string[]`，与 `checkbox-list` 同类；不同的是它排的是**图**而不是
   * 复选项，所以每一格要预览、要能单独移除，添加走媒体选择器（那里面也能上传）。
   *
   * ── 为什么是一等的控件，而不是 `custom` + 单独一个面板 ──────────────────
   * `custom` 是「通用渲染器表达不了」，它的值是**一整块**由专用编辑器负责的东西，因此
   * 它不出现在通用表单里、也不参与表单提交。而这个值就是一个 `string[]`，与
   * `checkbox-list` 同一种，通用渲染器完全能提交它 —— 缺的只是「怎么显示」。
   *
   * 做成一等的控件，它就和别的字段一起提交、一起校验，也不必为它单开一个页面。
   *（多条保存栏本身**不是**理由：那是分块想要的效果，见 `BLOCKS`。）
   */
  | "media-list"
  /**
   * 单选。值是字符串，与 `select` 同一种，区别在**怎么让人选**。
   *
   * 三五个选项、每项还需要一句说明时用这个：下拉框收起之后只剩选中那一项的文字，
   * 而「这三档分别是什么意思」是要在读到的当下比较的，不是选完再回想。选项的
   * `description` 会渲染在标签下面（`select` 忽略它）。
   */
  | "radio"
  /**
   * 有序多选。值是一个 `string[]`，与 `checkbox-list` 同一种，但**顺序有意义**：
   * 排在前面的优先级更高。
   *
   * ══════════════════════════════════════════════════════════════════════
   *  为什么不能是「卡片多选 + 一个 radio 选默认」
   * ══════════════════════════════════════════════════════════════════════
   * 那是最先想到的做法，而它撞在两个东西上：
   *
   *   1. **`visibleWhen` 表达不了「至少选了两个」。** 它的形状是 `{ key, equals }`
   *      —— 单键、单值、严格相等，是一个**等值**判断。而「选了两个以上才显示默认项」
   *      是一个**数量**判断。要支持它得改那个被全站设置项共用的机制。
   *   2. **它允许一个自相矛盾的状态**：「默认用 A」而 A 没被启用。这需要两个控件
   *      保持同步（或者加一条只在保存时才发作的校验），而同步是会漏的。
   *
   * 一个有序列表把「启用哪些」与「默认哪个」压成**同一个值**：第一项就是默认首选。
   * 那个矛盾状态在数据结构层面不存在，不需要任何校验去维持。
   *
   * ── 与 `checkbox-list` 的分工 ────────────────────────────────────────────
   * `checkbox-list` 的选项通常来自数据库（分类、标签），语义是**集合** —— 顺序由
   * 服务端排序决定，用户选的是「包不包含」。这个的选项来自代码里的注册表，语义是
   * **序列** —— 用户选的是「以什么顺序尝试」。两者不是同一种东西，不该复用。
   */
  | "sortable-list"
  | "custom";

/**
 * 值是一个数组、而不是单个字符串的控件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它存在是因为「多值」这件事漏一处就会**静默**出错
 * ══════════════════════════════════════════════════════════════════════════
 * 保存设置的那段代码要把提交上来的值还原成声明的类型。它原来只看 `checkbox-list`
 * 一种（`descriptor.control === "checkbox-list" ? 数组 : 最后那个字符串`），而
 * `media-list` **本来就是多值提交**（它的表单 schema 有和 `checkbox-list` 一模一样
 * 的空串哨兵过滤）—— 于是「预设封面」提交上来的数组被折叠成**一个字符串**，再喂给
 * 期望数组的 schema，**永远校验失败**。
 *
 * 它一直没暴露，是因为那一项只在「无封面占位 = 使用预设图」时才渲染。
 *
 * 所以判断改成查这张集合：**新增一个数组型控件时，只要在这里登记，保存那段代码就
 * 自动认得它**，不必再去改一个藏在别的文件里的三元表达式。
 */
export const MULTI_VALUE_CONTROLS: ReadonlySet<Control> = new Set<Control>([
  "checkbox-list",
  "media-list",
  "sortable-list",
]);

/**
 * 值**绝不能进浏览器**的控件。
 *
 * ── 为什么是一个集合，而不是四处各写一次 `=== "secret"` ────────────────────
 * 目前只有一种，所以用等值判断也能跑。但「密钥不进 HTML」这件事要靠**四处**共同保证
 * （初值不给、渲染不回显、保存留空跳过、设置页传 props 前抹掉），四处各判一次的话，
 * 哪天有人加第二种只写控件就会漏掉其中一处 —— 而漏掉「设置页抹掉」那一处的后果是
 * **密钥被序列化进 HTML**，功能测试完全看不出来。
 *
 * 用一个集合让那四处判的是同一个东西。
 */
export const SECRET_CONTROLS: ReadonlySet<Control> = new Set<Control>([
  "secret",
]);

/*
  这里曾经有一个 `SECRET_CLEAR_SUFFIX` / `secretClearFieldName`，用来给只写字段传一个
  「清除」信号。**已经删掉了** —— 站主指出那个前提本来就不该成立。

  当时的论证是「表单永远渲染空框，所以『不修改』与『清空』提交上来的都是空串，
  分不开」。那话本身没错，但它只在**两条语义挤在同一个提交里**的前提下才成立。
  站主把重置改成「点按钮 → 弹窗确认 → 即时生效」之后，「清空」根本不经过表单 ——
  表单里那个空框**只剩一个含义**（不修改），那个信号字段就没有存在的理由了。

  教训留在这儿：一个「必须多带一个字段才分得清」的设计，往往说明两条不同的路被挤进了
  同一个提交。分路之后两边都会简单下来。
*/

/** One choice in a `select`, or one row in a `checkbox-list`. */
export type SelectOption = {
  value: string;
  label: string;
  /**
   * `checkbox-list` only: how deep this choice sits in a hierarchy, so the list
   * can indent it. Ignored by every other control.
   */
  depth?: number;
  /**
   * 一句话说明这一项是什么。目前只有 `radio` 渲染它（下拉框里放不下第二行）；
   * 别的控件忽略。
   */
  description?: string;
};

/**
 * 一项设置显示与否所依据的条件。见 `SettingDescriptor.visibleWhen`。
 *
 * 判断的**只有前置项的值**，与当前这一项自己的值无关 —— 这是有意的：
 * 「另一项满足什么条件时我才出现」是字段之间的从属关系，而它已经足够表达
 * 设置页上实际出现的那些依赖。
 */
export type VisibleCondition =
  { key: string; equals: Json } | { key: string; in: readonly Json[] };

export type SettingDescriptor = {
  /** Dotted, namespaced key. Must satisfy `SETTING_KEY_PATTERN`. */
  key: string;
  /** Which category page it lives on. */
  group: SettingGroupId;
  /**
   * 页内的哪一块。**只在 `BLOCKS` 为这一页声明了块时才有意义**（见那张表）。
   *
   * 一块 = 一张卡片 + 一个独立表单 + 一条自己的粘性保存栏。页码分块的目的是让一页里
   * 的几件事各自可见：一页挤十几项时，那个「保存设置」到底保存了哪些东西是看不出来的。
   */
  block?: string;
  /**
   * Which anchor within that page. Must be one of `SECTIONS[group]`.
   *
   * **不给**表示这一项声明在注册表里，但不出现在任何设置页面上。那是系统内部
   * 状态的位置：它需要一个描述项来写明它是什么、暴露域是什么，需要被 `getDescriptor`
   * 认出来（否则它会掉进「自定义配置项」的列表里，变成一条可以删的东西），但它没有
   * 任何可编辑的字段，也就没有理由占一个页面。
   *
   * `descriptorsForSection` 按相等匹配，所以没给 `section` 的描述项天然不会被任何
   * 页面取到。
   */
  section?: SectionId;
  label: string;
  description?: string;
  control: Control;
  /** Value used by the seed and as the fallback when a row is missing. */
  default: Json;
  exposure: Exposure;
  /**
   * 本项的生效值由代码钉死，站主改不动。
   *
   * 与「界面上禁用」不是一回事。禁用只管住鼠标：Base UI 的 Switch 一旦禁用就不提交
   * 值，而保存环节对「一个值都没提交」的键是直接跳过的。于是库里存着 false 时界面会
   * 显示成关，且没有任何一处报错。所以钉死要在三个地方同时成立：
   *
   *   显示   表单渲染初值时用 default，不看库里一行
   *   保存   不管提交了什么（哪怕没提交）都写 default
   *   读取   交给调用方之前用 default 覆盖
   *
   * 三处都读同一个字段，改的时候一起改。
   *
   * 值恒等于 default，所以没有第二处地方要跟着改：钉死一个开关，就是把该项声明成
   * `default: true` 再加本行。
   *
   * 通道不同会给出不同的 locked（见 `admin.experienceProgram`），而探针用 tsx 直接跑、
   * 没有 Next 构建，读到的通道恒为正式版。所以探针钉的是机制（三处都认该字段），
   * 不是某一次构建的取值。
   */
  locked?: boolean;
  /**
   * The registration domain this setting belongs to. Reserved for the developer
   * options work; declared now so the descriptor shape does not have to change
   * later. Defaults to the built-in domain.
   */
  domain?: string;
  /** `"code"` for entries declared here, `"custom"` for admin-created ones. */
  source?: "code" | "custom";
  /** Bounds enforced by the derived validator. */
  constraints?: {
    /** Numbers: inclusive lower bound. */
    min?: number;
    /** Numbers: inclusive upper bound. */
    max?: number;
    /**
     * `number-slider`：滑条每动一格跳过多少个单位。默认 1。
     *
     * 它只影响**滑条的手感**，不参与校验 —— 校验始终按 `min` / `max` 的整数区间判。
     * 两者分开是对的：站主完全可以敲一个不在步长上的值（滑条跳不到，输入框敲得到），
     * 而那不该被拒。要限制取值集合就该用 `steps`，不是把步长当规则用。
     */
    step?: number;
    /**
     * `number-slider`：滑条下面那排定点按钮，按给定的顺序渲染。
     *
     * 只是一条**快捷方式** —— 与 `color` 的 `swatches` 同一条规矩：存下来的始终是
     * 数值本身，而不是「第几个按钮」。所以按钮上写的（10%）与存下的（10）之间
     * 没有映射表，改按钮文案不会动到任何已存的值。
     *
     * ⚠️ 不校验这些值落不落在 `min` / `max` 里 —— 越界的定点按钮是**注册表写错**，
     * 由 `probe-settings-defaults.ts` 抓，而不是由运行时静默忽略。
     */
    presets?: readonly number[];
    /**
     * `number-slider`：数值后面跟的单位，例如 `%`。
     *
     * 它只影响**显示**（输入框后缀、定点按钮的文案、无障碍的读法），存下来的仍是
     * 裸数字。「50%」与「50」在库里是同一个值 —— 把单位写进值里会让它变成字符串，
     * 从此这一项再也不能参与任何数值比较。
     */
    unit?: string;
    /** Strings: maximum length after trimming. */
    maxLength?: number;
    /** Strings: reject an empty value. Off by default, because blank is a
     *  legitimate value for most descriptive fields. */
    required?: boolean;
    /**
     * 字符串：填了的话必须匹配这个模式。**空值一律放行** —— 见
     * `lib/settings/schema.ts` 的 `stringSchema` 里那段理由。
     *
     * `regex` 是**字符串**而不是 `RegExp`：这个文件是纯数据，种子脚本与客户端
     * 组件都会加载它，而 JSON 里没有正则这个类型。
     *
     * ⚠️ 与 `required` 是两条独立的规则，各管各的：`required` 管「不能为空」，
     * 这条管「非空时长什么样」。要「必填且格式对」就两条一起写。
     */
    pattern?: { regex: string; message: string };
    /**
     * `color`：允许空值。
     *
     * 默认**不允许** —— 已有的每一个颜色设置都必然有一个具体色值。而有一类颜色
     * 是「留空 = 跟随别处」（身份中心的强调色：留空 = 跟随站点主题），那种项要显式
     * 写这一条。完整理由见 `lib/settings/schema.ts` 的 `colorSchema`。
     */
    allowEmpty?: boolean;
    /** `select` and `steps`: the permitted choices, in order. */
    options?: readonly SelectOption[];
    /**
     * `checkbox-list`: how many choices may be selected at once.
     *
     * A defensive bound, not a product rule — the value is an array written into
     * JSONB, and without a ceiling a tampered request could store an arbitrarily
     * long one.
     */
    maxItems?: number;
    /**
     * `color`: swatches offered above the picker, as a quick way to reach a
     * known palette. A shortcut only — the stored value is always the hex the
     * admin ends up with, never an index into this list. Labels become the
     * swatch's tooltip, which is the only naming a colour that never renders as
     * text can have.
     */
    swatches?: readonly SelectOption[];
  };
  /**
   * Whether `seedDefaults()` emits a row for this key. Set `false` for values
   * the application writes itself — seeding `false` over an existing `true`
   * would be wrong, and `onConflictDoNothing` only protects the first run.
   */
  seed?: boolean;
  /**
   * 只有当**同一页的另一个设置项**取到某个值时，这一项才显示。
   *
   * ── 为什么是数据而不是一个函数 ──────────────────────────────────────────
   * 这个文件是纯数据，要被种子脚本、客户端组件和服务端页面同时加载。塞一个谓词函数
   * 进来会让它不可序列化，也会让「这一项依赖哪一项」这件事从声明变成需要读代码才知道。
   *
   * ── 两种形状，取哪一种取决于判断的性质 ─────────────────────────────────
   * - `{ key, equals }` —— **等值**判断：前置项恰好是这一个值时显示。
   * - `{ key, in }` —— **集合**判断：前置项落在这一组值里的任意一个时显示。
   *   它的用途是「或」。例如某一项的显示条件是「效果选了降饱和**或**单色调」，
   *   而一项只有一个 `visibleWhen`，用 `equals` 表达不了两个取值。
   *
   * 求值一律走 `conditionHolds()`，**不要在消费点自己写比较** —— 页面与探针各写一次
   * 就会漏一处，而症状是「探针说没问题、页面上那一项不出现」，两边看起来都像对的。
   *
   * 被隐藏的字段不会渲染，也就不参与提交 —— 于是「改了总开关但没重新选分类」不会把
   * 已存的分类清单清空，而是原样留着。这是想要的行为：开关来回拨动不该丢数据。
   */
  visibleWhen?: VisibleCondition;
  /**
   * 跨字段必填：当**另一个字段**提交上来的值等于 `equals` 时，本项不能为空。
   *
   * 「为空」按控件的值来定：清单类是空数组，字符串是空串。
   *
   * ── 为什么它不在 schema 里 ──────────────────────────────────────────────
   * `formSchemaFor` 是逐字段的，一项看不到另一项。而这条规则天然是两项之间的事
   * （「选了预设图」× 「一张预设图都没有」），所以它只能声明在能同时看到两者的那一层：
   * 写入口读的是整份表单。判断时直接读另一个键在 `FormData` 里的值，而不是等所有字段
   * 都解析完 —— 后者要把写入挪到第二轮，而那会改掉「一个字段出错不影响别的字段」这条
   * 既有语义。
   */
  requiredWhen?: { key: string; equals: Json; message: string };
};

/** Icon names for the settings sidebar, resolved in `nav-icons.ts`. */
export type SettingsIconName =
  | "sliders"
  | "palette"
  | "search"
  | "file-text"
  | "message"
  /**
   * 文件夹 —— 「文件」这一组。
   *
   * 与一级导航里那个「文件」用**同一个图标**（`NavIconName` 的 `files` 也是它）：
   * 两处指的是同一件事（站点的媒体资源），而它们分别出现在「后台有哪些功能」与
   * 「这些功能怎么配」两张地图上 —— 对不上的图标会让人以为后者管的是别的东西。
   */
  | "files"
  | "users"
  | "shield"
  | "lock"
  | "code"
  /**
   * 指纹 —— 统一身份中心。
   *
   * ⚠️ 它与 `lock`（隐私与安全性）**必须不同**。站主 2026-09-12 指出两处原来
   * 都用锁：身份中心管的是「**你是谁**」，而安全性管的是「**允许你做什么**」，
   * 是两件事。同一个图标会让它们在侧边栏里看起来是同一个东西。
   *
   * （同一条理由 `lib/nav.ts` 那边也写过一次：一级导航里「身份中心」用指纹而
   * 不是盾牌，因为盾牌已经是「设置 → 安全」。两处保持同一个选择。）
   */
  | "fingerprint"
  /**
   * 一叠盒子 —— 「设置 → App」那一组。
   *
   * 与身份中心控制台里的 `apps`（接入方）**刻意用不同的图标**：那一组管的是
   * 「谁被允许接入本站」，这一组管的是「本站自己有哪些可选功能」。两者都叫 apps
   * 只是英文词撞了，指的不是一回事，图标一样会让人以为它们相关。
   */
  | "boxes";

/* -------------------------------------------------------------------------- */
/* Structure: groups and their sections                                       */
/* -------------------------------------------------------------------------- */

export type SectionMeta = {
  id: string;
  label: string;
  /** One line, shown on the category's overview next to the link. */
  description: string;
  /**
   * 这一节**暂时不列出来**（2026-09-18 站主定）。
   *
   * ⚠️ 它只挡「列出来」，不挡访问：那一页的地址仍然打得开、它的设置项仍然注册着。
   * 这么分是因为**收起与删掉是两件事**：删掉的话，将来放回来时那些键要重新注册一遍，
   * 而注册表里键的顺序、默认值、暴露级别都得再核一次。收起只是不画它。
   *
   * 📌 站主当次的口径：那五个 App 都还没实现，站上也没有运行中的老站点，所以
   * 不存在「已经把值存进去了、收起之后看不见」这种损失。
   */
  hidden?: true;
};

/**
 * Declared explicitly rather than derived from the descriptors, because a group
 * may have sections with no settings yet. Every declared section is a real page
 * with its own route, and the category overview links to each one — so a
 * section with nothing in it still shows a placeholder rather than vanishing.
 *
 * Descriptors reference these ids; the global `SectionId` union below catches
 * typos at compile time.
 */
export const SECTIONS: Record<SettingGroupId, readonly SectionMeta[]> = {
  general: [
    {
      id: "site-icon",
      label: "站点图标",
      description: "浏览器标签页、导航栏与页脚所使用的图标。",
    },
    {
      id: "basics",
      label: "基础功能设置",
      /* ⚠️ 这句原先还写着「与页脚附注」—— 那条设置项 2026-09-18 已经删掉（并进了
         页脚的备案区），说明文字要跟着走，否则它对着站主指一个不存在的东西。 */
      description: "站点名称与标语。",
    },
    {
      id: "time",
      label: "时间和地区",
      description: "时区、时间写法与 UTC 的呈现。",
    },
    {
      id: "social",
      label: "社交链接",
      description: "站点使用的社交链接。",
    },
    {
      id: "seo",
      label: "推流优化",
      description: "搜索引擎优化与站点流量分析。",
    },
    {
      id: "server",
      label: "关于此服务器",
      description: "运行环境的软硬件信息与数据库连接状态。",
    },
    {
      id: "updates",
      label: "软件更新",
      description: "检查并安装新版本，选择更新通道。",
    },
    {
      id: "changelog",
      label: "更新日志",
      description: "各版本的变更记录。",
    },
    {
      id: "activation",
      label: "激活",
      description: "查看当前软件版本与社区版授权状态。",
    },
    {
      /*
        ⚠️ 它排在**最后**（2026-09-18 站主定）。

        该节是几份要读的文稿，与前面「改一个开关就完事」的设置不是一类。
        夹在中间时，站主要找「更新日志」得跨过它 —— 而一条长到要滚动的入口摆在
        路中间，读起来像路被挡了一下。

        说明文字不逐份列名字：篇目随通道不同（内测版多一份内测许可协议），
        写死会在一侧撒谎。
      */
      id: "legal",
      label: "法律与监管",
      description: "本站点的法律文稿与开放源代码许可说明。",
    },
  ],
  appearance: [
    {
      id: "theme",
      label: "主题",
      description: "安装、切换和修改页面的主题配置。",
    },
    {
      id: "effects",
      label: "外观效果",
      description: "设置访客的默认外观与站点英文字体。",
    },
    {
      id: "advanced-display",
      label: "高级显示效果",
      description: "模糊效果、骨架屏与组件圆角。",
    },
    {
      id: "colors",
      label: "色彩",
      description: "全站品牌色与语义色。",
    },
    {
      id: "layout",
      label: "显示布局",
      description: "菜单栏的滚动行为与页脚内容。",
    },
    {
      id: "hero",
      label: "首页设计",
      description: "首页首屏、站长名片与多功能区的呈现。",
    },
    {
      id: "gallery",
      label: "相册",
      description: "照片瀑布流与照片详情的呈现方式。",
    },
    {
      id: "login-screen",
      label: "登录屏幕",
      description: "独立登录页的排版、图标与背景。",
    },
  ],
  search: [
    {
      id: "search-box",
      label: "搜索框",
      description: "搜索框的占位符与输入行为。",
    },
    {
      id: "history",
      label: "搜索历史",
      description: "本地搜索记录的保留策略。",
    },
    {
      id: "not-found",
      label: "404 页面",
      description: "404 页面的呈现内容。",
    },
    {
      id: "search-misc",
      label: "其他搜索设置",
      description: "结果的排序方式与匹配范围。",
    },
  ],
  posts: [
    {
      id: "list",
      label: "列表",
      description: "列表的分页、摘要与加载方式。",
    },
    {
      id: "article-page",
      label: "文章页",
      description: "文章页的封面位置与正文呈现。",
    },
    {
      id: "posts-misc",
      label: "其他文章设置",
      description: "其余与文章相关的开关项。",
    },
    /*
      「瞬息」挂在「文章和作品」下面，是站主 2026-09-11 定下的位置。

      ── 与注册表另一处注释的关系 ────────────────────────────────────────────
      这张文件上面（`SettingGroupId` 那一段）曾经写着「瞬息将来插在 posts 与
      comments 之间」——那句话**已经不作数了**。现在它是 `posts` 组里的一节，与
      「列表」「文章页」「其他文章设置」并列。改这条的不是谁的手滑，是站主的决定：
      「瞬息」是他做内容的地方之一，而设置是按**在哪里用**归置的，不是按表结构。

      ── 为什么键名还是 `trice.*` 而不是 `posts.trice*` ──────────────────────
      因为 `group` 不由键前缀推导（见下面 `SETTINGS` 开头那段）。键名的第一段说的是
      **谁拥有这个值**，而这几项属于瞬息这个功能；`posts.tricePerPage` 会让将来把
      这一节整个挪走时留下一个撒谎的键名。`site.title` 住在 `general` 组是同一条。
    */
    {
      id: "trice",
      label: "瞬息",
      description: "瞬息动态功能配置。",
    },
    {
      id: "essay",
      label: "随笔",
      description: "随笔内容和默认元数据配置。",
    },
  ],
  comments: [
    {
      id: "general",
      label: "常规",
      description: "评论审核策略和常规设置。",
    },
    {
      id: "participation",
      label: "额外功能",
      description: "管理匿名评论和悄悄话。",
    },
    {
      id: "display",
      label: "高级设置",
      description: "配置评论功能的层级和加载。",
    },
    {
      id: "copy",
      label: "页面设计",
      description: "评论区页面的标题与提示文字。",
    },
  ],
  /*
    ══════════════════════════════════════════════════════════════════════════
      文件 —— 站主 2026-09-12 新开的一组
    ══════════════════════════════════════════════════════════════════════════
    它排在「评论」之后、「用户」之前。

    ── 为什么要开这一组，而不是把它挂在各个用途下面 ────────────────────────
    上传限制以前**散在三个地方**：`site-assets.ts` 里三个硬编码常量、
    `avatars.ts` 里一个，以及评论那一节的两项设置。站主 2026-09-12 的要求是
    「让所有的文件上传限制都可以在这里修改」—— 因为「我的站能传多大的图」是一个
    **站点级策略**，不是「评论这个功能的一个选项」。它回答的是「这台服务器收什么」，
    与「谁能评论」不是同一类问题。

    ── ⚠️ 评论那一节原来的「媒体上传」被**删掉**了 ────────────────────────
    它的两项（配图大小与单位）迁到了这一组下的同一节里。留着那一节的话，同一个数字
    会有两个入口，而「改一处忘一处不会有任何提示」正是最难收拾的那种债。
    站主 2026-09-12 定的也是「**统一迁移过来**」。

    📌 一个 section 空了就该删 —— 那一节现在一条设置项都没有，留着它只会在
    评论的设置页上多出一个点进去只有占位文字的空页。
  */
  files: [
    {
      id: "media",
      label: "媒体管理",
      description: "媒体资源的上传管理和限制。",
    },
    {
      id: "extensions",
      label: "媒体扩展",
      description: "媒体以外的文件，按扩展名决定是否接收。",
    },
    {
      /*
        存储目标。用户 2026-10-15 要求把该项从控制台的「文件」分组搬到设置里，
        位置就在「媒体扩展」下方 —— 前者管「哪些文件收得下」，后者管「收下来的
        文件放到哪里」，读起来是一条线。

        本节不注册设置项（`SETTINGS` 里一条都无）：存储目标住在另一张表里，由列表
        界面直接增改，不经过设置表。分节 id 仍要登记，否则该页打不开。
      */
      id: "storage",
      label: STORAGE_NAME,
      description: "上传的文件按列表次序落在启用的目标上。全部停用时落在本机存储。",
    },
  ],
  users: [
    {
      id: "registration",
      label: "注册",
      description: "注册的开放状态与默认角色。",
    },
    {
      id: "permissions",
      label: "权限",
      description: "角色可执行操作的限制。",
    },
    {
      id: "misc",
      label: "其他",
      description: "登录入口等其余设置。",
    },
    {
      id: "assist-verify",
      label: "信息辅助验证",
      description: "找回密码时信息辅助验证失败后的提示语。",
    },
  ],
  security: [
    /*
      位置服务排在第一位：属于一级隐私策略中站主最常调整的一项，进入该组时先看到
      授权状态，再往下才是验证与日志。
    */
    {
      id: "location",
      label: "位置服务",
      description: "浏览器定位与地图数据的授权记录。",
    },
    {
      id: "captcha",
      label: "安全验证",
      description: "配置站点安全验证功能。",
    },
    {
      id: "risk",
      label: "风险评估",
      description: "通过行为评估实现智能风控。",
    },
    {
      id: "log",
      label: "系统日志",
      description: "查看行为日志、系统日志与操作日志。",
    },
    /*
      「蝴蝶锁」是这个功能的**产品名**。

      ⚠️ 面向用户的一切文案都用它 —— 标题、说明、按钮、错误消息。
      「加密数据」只是**它做什么**的描述，不是它的名字；两者混用会让同一件事
      在两个地方叫两个名字，而用户没有办法知道它们是同一件事。

      ⚠️ 但**代码里的标识符仍然叫 `encryption`**（section id、`security.encryption.*`
      那几个键名、服务层的函数名）。理由是站主自己那条规矩的另一面：
      **键名是接口** —— 改了它等于把已经写进库里的值作废。名字与标识符分开，
      是「产品可以改名、数据不必迁移」的那条分界线。
    */
    {
      id: "encryption",
      label: LOCK_NAME,
      description: `${PROJECT_NAME} 使用${LOCK_NAME}保护站点数据。`,
    },
    {
      id: "email",
      label: "邮箱验证",
      description: "通过邮件确认邮箱地址的有效性。",
    },
    {
      id: "outbound",
      label: "外链检测",
      description: "指向其它站点的链接先经过本站的中转页，再决定放行还是拦截。",
    },
  ],
  identity: [
    {
      id: "branding",
      label: "基础文本",
      description: `${IDENTITY_NAME}对外呈现的名字与链接。`,
    },
    {
      id: "appearance",
      label: "外观设计",
      description: "授权页与同意页的呈现方式。",
    },
    {
      id: "binding",
      label: "账号绑定",
      description: `老账号与${IDENTITY_NAME}之间的绑定策略。`,
    },
  ],
  /*
    六个 App 各占一页。

    ── 为什么 Outline 只有一项也单独一页 ────────────────────────────────────
    它只有一个开关，很容易被并进别处去省一行。但**每一页对应一个将来会长大的功能**：
    音乐舱、The Monument 这些都会各自继续加设置项，Outline 也会。把它并进别的 App
    会让「这个 App 的设置在哪」没有一致的答案，而那种不一致要等加第二项时才暴露。
  */
  apps: [
    {
      id: "music",
      label: APP_NAMES.music,
      description: "全站悬浮的音乐播放器。",
    },
    {
      id: "monument",
      label: APP_NAMES.monument,
      description: "纪念日浮窗胶囊。",
    },
    {
      id: "travel",
      label: APP_NAMES.travel,
      description: "旅迹与见证。",
    },
    {
      id: "live-text",
      label: APP_NAMES.liveText,
      description: "一言，以及自动轮转。",
    },
    {
      id: "outline",
      label: APP_NAMES.outline,
      description: "个人空间轮廓和大纲。",
      hidden: true,
    },
    {
      id: "romance",
      label: APP_NAMES.romance,
      description: "影视、小说、动漫与游戏的收藏记录。",
    },
    {
      id: "cloud",
      label: APP_NAMES.cloud,
      description: "气象、地图与影视外部服务的接入配置。",
    },
    /*
      Linker 归入本节，与上面六个一样由站主决定启用与否。

      0.40 起 Linker 增加 `apps.linker.enabled`：关闭后主侧边栏入口隐藏，两个
      前台页面模板由注册表判为不可用，已引用页面显示功能关闭提示。
    */
    {
      id: "linker",
      label: "Linker",
      description: "友情链接和收藏链接管理。",
    },
  ],
  admin: [
    {
      id: "dashboard",
      label: "仪表盘",
      description: "仪表盘的版本与天气展示。",
    },
    {
      id: "login-background",
      label: "仪表盘登录背景",
      description: "后台登录页的背景样式。",
    },
    {
      id: "admin-misc",
      label: "其他后台设置",
      description: "仅在后台可见的内容。",
    },
    {
      id: "reset",
      label: "还原",
      description: "将设置或整个站点还原至初始状态。",
    },
  ],
  developer: [
    {
      id: "custom",
      label: "自定义配置项",
      description: "站点自定义的键值配置。",
    },
    {
      id: "maintenance",
      label: "维护和开发",
      description: "维护模式与开发模式。",
    },
  ],
} as const satisfies Record<SettingGroupId, readonly SectionMeta[]>;

/** Every declared section id, anywhere. Used to type `descriptor.section`. */
export type SectionId = (typeof SECTIONS)[SettingGroupId][number]["id"];

export type BlockMeta = {
  id: string;
  label: string;
  /** 一句话说明这一块管的是什么。可以没有 —— 块名自己说清楚了就不写。 */
  description?: string;
};

/**
 * 页面内的分块：`"<group>/<section>"` → 这一页的块，按显示顺序。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要有这一层
 * ══════════════════════════════════════════════════════════════════════════
 * 一页上挤十几项时，底部那条「保存设置」保存了哪些东西是看不出来的 —— 尤其当它们
 * 分属几件不相干的事（这一页有多少篇、这几句话怎么写、没有封面画什么）。分块之后
 * 每块有自己的表单与保存栏：改哪一块就只提交哪一块，保存栏也跟着那一块走。
 *
 * 多条保存栏会各自停在它所在块的底部，下一块的从下面浮上来 —— 这不是需要避免的
 * 副作用，是分块想要的效果：**当前在改哪一块，那一条就在眼前**。
 *
 * ── 与 `SECTIONS` 的关系 ────────────────────────────────────────────────
 * 两者是同一件事的两个粒度：`SECTIONS` 决定导航里有哪些项、各是一个页面；块是页面
 * **内部**的划分，不进导航。所以块比 section 细，也比 section 随意 —— 一个页面觉得
 * 该分了就在这张表里加一条，不影响任何路由。
 *
 * ── 没声明的页面 ────────────────────────────────────────────────────────
 * 表里查不到的页面就是**一整块**（没有小标题），也就是这一层出现之前的行为。于是
 * 不必一次改完所有页面：碰到哪一页觉得该分了，就为它加一条。
 */
export const BLOCKS = {
  "appearance/effects": [
    { id: "theme-mode", label: "默认外观" },
    { id: "fonts", label: "字体设置" },
  ],
  /*
    通用 对应 推流优化（0.40 由「SEO 配置」更名）。

    两张卡：`passive` 是站点自身产出、搜索引擎读取的元数据（标题、描述、关键词、
    分享卡片、是否收录）；`enhanced` 是接入第三方统计与站长平台后主动推出去的流量。
    两者的方向相反（一个等着被读、一个主动推送），所以是两块而不是一张长表单。

     块 id 是字段引用的接口，改该等于把已有描述符的 block 变成认不出的值。
  */
  "general/seo": [
    {
      id: "passive",
      label: "被动推流",
      description: "搜索引擎与社交平台读取的站点元数据。",
    },
    {
      id: "enhanced",
      label: "增强推流",
      description: "接入第三方统计与站长平台，主动推送与统计流量。",
    },
  ],
  /*
    外观 → 高级显示效果 → 加载。

    这一块是**同一张表单里的一段**，不是另一页。它上面那几项（模糊、骨架屏、
    圆角）改的是「页面长什么样」，而这一块改的是「页面还没出来时长什么样」——
    两者都在高级显示效果这一类里，分开成两页只会让站主在两处之间来回找。
  */
  "appearance/advanced-display": [
    {
      id: "loading",
      label: "加载",
      description: "配置站点默认加载行为。",
    },
  ],

  /*
    搜索 → 搜索框。分两块：入口长什么样，以及每分钟允许搜多少次。

    这两件事没有共同点 —— 前者是外观，后者是一道闸。放在同一张表单里的话，
    改一句提示文字会连带把限流的开关也提交一遍，而**那道闸的当前状态**
    恰好是站主最需要一眼看清的东西之一。
  */
  "search/search-box": [
    {
      id: "rate",
      label: "搜索频率限制",
      description: "限制搜索频率以保护服务器资源。",
    },
  ],

  /*
    App 的几页。分块的理由与别处相同：一页里挤着十几项时，「保存设置」到底保存了
    哪些东西是看不出来的（见 `BLOCKS` 上面那段）。

    六页里有五页分块，形状也一致 —— 先是「这个 App 在搜索里怎么出现」，再是
    「它在页面上怎么显示 / 有哪些功能」。之所以不抽成一份共用声明：块的 id 会被
    字段引用，共用一份意味着某一页想加一块就得先拆开，而那笔账在加第一块时就还。

    The Monument 多一块「主题」，因为它的呈现形态（胶囊 / Toast / Banner）与
    「显示在哪里」是两件事：后者决定出现在哪一页，前者决定它长什么样。
  */
  "apps/music": [
    {
      id: "enable",
      label: "启用",
      description: "配置音乐舱是否启用。",
    },
    {
      id: "search",
      label: "搜索",
      description: "允许音乐舱及其内容被搜索。",
    },
    {
      id: "display",
      label: "显示",
      description: "允许音乐舱在页面上显示。",
    },
  ],
  "apps/monument": [
    {
      id: "enable",
      label: "启用",
      description: "配置纪念日功能是否启用。",
    },
    {
      id: "search",
      label: "搜索",
      description: "允许 The Monument 及其内容被搜索。",
    },
    {
      id: "display",
      label: "显示",
      description: "允许 The Monument 在页面上显示。",
    },
    {
      id: "theme",
      label: "主题",
      description: "纪念日的呈现形态。",
    },
  ],
  "apps/travel": [
    {
      id: "enable",
      label: "启用",
      description: "配置旅闻纪行是否启用。",
    },
    {
      id: "ticket",
      label: "车票列表",
      description: "车票列表区块的标题。",
    },
    {
      id: "path",
      label: "公开地址",
      description: "旅闻纪行在前台的根地址。",
    },
    {
      id: "search",
      label: "搜索",
      description: "允许旅闻纪行及其内容被搜索。",
    },
    {
      id: "feature",
      label: "功能",
      description: "旅闻纪行的功能开关（当前无可配置项）。",
    },
  ],
  "apps/live-text": [
    {
      id: "enable",
      label: "启用",
      description: "配置 Live Text 是否启用。",
    },
    {
      id: "search",
      label: "搜索",
      description: "允许 Live Text 及其内容被搜索。",
    },
    {
      id: "feature",
      label: "功能",
      description: "配置 Live Text 的呈现与互动。",
    },
  ],
  "apps/romance": [
    {
      id: "enable",
      label: "启用",
      description: "配置浪漫绮绘是否启用。",
    },
    {
      id: "path",
      label: "公开地址",
      description: "浪漫绮绘在前台的根地址。",
    },
    {
      id: "search",
      label: "搜索",
      description: "允许浪漫绮绘及其内容被搜索。",
    },
    {
      id: "feature",
      label: "功能",
      description: "配置浪漫绮绘的呈现与互动。",
    },
  ],
  /*
    云集成按「一类集成一块」切：启用、搜索、气象、地图、影视、顺序。三类集成各有
    独立密钥与地址，挤在一张表单里无法只看其中一类。
  */
  "apps/cloud": [
    {
      id: "enable",
      label: "启用",
      description: "配置云集成是否启用。",
    },
    {
      id: "search",
      label: "搜索",
      description: "允许云集成及其内容被搜索。",
    },
    {
      id: "weather",
      label: "气象",
      description: "和风天气的接入配置。",
    },
    {
      id: "map",
      label: "地图",
      description: "地图服务的接入配置。",
    },
    {
      id: "media",
      label: "影视",
      description: "TMDB 的接入配置。",
    },
    {
      id: "order",
      label: "顺序",
      description: "三类集成的启用与呈现顺序。",
    },
  ],
  /*
    Linker 分三块，划分依据是使用对象：

      enable 站主决定该功能是否启用。
      apply  给外面来申请的人看：表单上方的一段须知。
      self   给对面站主复制：本站的标题、链接、图标、描述、标语。

    三块之间无共同点，放在同一表单里会让「保存设置」保存了什么看不出来
    （与别处分块同一条理由）。

    两个前台地址（`paths` 块）在 0.40 起退役，地址随页面记录管理。
  */
  "apps/outline": [
    {
      id: "enable",
      label: "启用",
      description: "配置 Outline 是否启用。",
    },
  ],
  "apps/linker": [
    {
      id: "enable",
      label: "启用",
      description: "配置 Linker 是否启用。",
    },
    {
      id: "apply",
      label: "申请页",
      description: "链接申请页面设计。",
    },
    {
      id: "self",
      label: "获取本站链接",
      description: "供对方站点取用的站点信息。",
    },
  ],

  /*
    瞬息这一页只有五个设置项，分两块：管列表怎么显示的、管页面上那几句话怎么写的。
    与 `posts/list` 同一个切法 —— 两者是同一类页面（一个内容流 + 一段开场白），
    分块的理由也一样：一块保存不会顺手把另一块的值写回去。
  */
  /*
    外观 → 色彩。分两块，**不含品牌色** —— 品牌色那一块是专属卡片
    （`components/dashboard/colors-panel.tsx`），因为它的色卡一个控件要管
    `brandLight` / `brandDark` 两个键，通用渲染器是一个控件对一个键。
    这里只声明它下面那两块。
  */
  "appearance/colors": [
    {
      id: "foreground",
      label: "前景色",
      description: "配置品牌色的前景色样式。",
    },
    {
      id: "semantic",
      label: "语义色",
      description: "提示、成功、警告、危险等语义颜色设置。",
    },
  ],
  "posts/trice": [
    {
      id: "display",
      label: "列表显示",
      description: "时间流一次显示多少条。",
    },
    {
      id: "copy",
      label: "页面设计",
      description: "瞬息页面的标题与提示文字。",
    },
  ],
  "posts/list": [
    {
      id: "display",
      label: "列表显示",
      description: "文章列表设置。",
    },
    {
      id: "copy",
      label: "页面设计",
      description: "文章列表页的标题与提示文字。",
    },
    {
      id: "cover",
      label: "封面",
      description: "文章列表封面设计。",
    },
  ],
} as const satisfies Record<string, readonly BlockMeta[]>;

/**
 * 一个页面的块。没声明过就是一块无名块 —— 调用方不必区分「没声明」与「只声明了一块」。
 */
export function blocksForSection(
  group: string,
  section: string,
): readonly BlockMeta[] {
  const declared = (BLOCKS as Record<string, readonly BlockMeta[]>)[
    `${group}/${section}`
  ];

  return declared ?? [{ id: "", label: "" }];
}

export type GroupMeta = {
  id: SettingGroupId;
  label: string;
  icon: SettingsIconName;
  description: string;
};

/** The categories, in sidebar order. */
export const GROUPS = [
  {
    id: "general",
    label: "通用",
    icon: "sliders",
    description: "站点标识、基础开关、SEO 与运行环境。",
  },
  {
    id: "appearance",
    label: "外观",
    icon: "palette",
    description: "主题色、显示效果、布局与首页样式。",
  },
  {
    id: "search",
    label: "搜索",
    icon: "search",
    description: "站内搜索的行为与呈现。",
  },
  {
    id: "posts",
    label: "文章和作品",
    icon: "file-text",
    description: "文章列表与文章页的呈现方式。",
  },
  /*
    评论紧跟在「文章和作品」之后，不是它下面的一节。

    评论是**功能**，不是文章的一种显示方式：它有自己的表、自己的服务层、自己的前台
    界面，将来还要挂到瞬息、单页、成书与 Wiki 上去。挂在 `posts` 下面会把「评论只能
    用在文章上」这件事写进界面的层级里，而那不是事实。
  */
  {
    id: "comments",
    label: "评论",
    icon: "message",
    description: "评论、审核策略与评论区设计。",
  },
  /*
    文件排在「评论」之后、「用户」之前。

    ── 为什么是这里 ────────────────────────────────────────────────────────
    它服务于**所有**内容生产（文章配图、瞬间附件、评论配图、站点资源），所以它该在
    那些内容分组**之后**、在「用户」这类主体策略**之前** —— 读起来是「有哪些内容 →
    这些内容用什么文件 → 谁在写」，而不是把一份资源管理插在功能中间。

    ── 与一级导航那个「文件」不是一回事 ────────────────────────────────────
    一级导航的「文件」是**媒体库界面**（照片、以后还有附件与 release）；
    这一组是那些上传的**策略**：收不收、收多大、收哪些格式。两处的图标相同
    （这是同一件事的两面），但位置无关 —— 设置系统的分组顺序与侧边栏无关。
  */
  {
    id: "files",
    label: "文件",
    icon: "files",
    description: "配置文件上传白名单和大小限制。",
  },
  {
    id: "users",
    label: "用户",
    icon: "users",
    description: "注册策略与默认权限。",
  },
  /*
    隐私与安全性排在「用户」之后、「后台设置」之前。

    它和 `users` 一样是**一级策略**（谁被允许做什么），而不是某个功能的呈现方式，
    所以不该藏在别的组下面。而 `admin` 讲的是仪表盘自身、`developer` 是最底层的工具，
    都不该排在一条全局安全策略之上。
  */
  {
    id: "security",
    label: "隐私与安全性",
    icon: "lock",
    description: "安全验证、风险评分和访客行为日志。",
  },
  /*
    统一身份中心排在「隐私与安全性」之后、「后台设置」之前。

    它和 `security` 一样是**一级策略**（谁被允许做什么），而不是某个功能的呈现方式。
    站主把它当成一个**几乎独立的模块**看（原话：「主身份中心和站点本身是两个几乎
    独立的模块，身份中心在未来需要解耦」），所以它在这里有自己的位置 ——
    而不是塞进 `security` 当一节。

    ⚠️ **这里只有它的「策略」**。身份中心的**控制台界面**在 `/dashboard/identity`
    那套自己的二级侧边栏里（站主单独要的），不在这份注册表的 `SECTIONS` 之下。
    两处的分工是「值」「界面」分离：这一页放开关，控制台放管理功能。

  */
  {
    id: "identity",
    label: IDENTITY_NAME,
    icon: "fingerprint",
    description: `站点作为${IDENTITY_NAME}时的品牌、外观与账号绑定策略。`,
  },
  /*
    App 排在「统一身份中心」之后、「后台设置」之前。

    ── 为什么在这个位置 ────────────────────────────────────────────────────
    它是一批**可选功能**：默认全关，由站主按需打开。所以它既不是一级策略
    （那几条在它前面），也不是后台自身的配置（那在它后面）—— 它是「这个站点
    还有哪些东西可以打开」，读起来正好落在「你是谁 → 你能做什么 → 你还能开什么 →
    这套后台自己怎么配」这条线上。

    ── 为什么是一组、而不是各占一组 ────────────────────────────────────────
    六个 App 之间没有从属关系，但它们的设置项形状高度一致（启用、搜索可见性、
    前台显示）。分成六组会让侧边栏多出六行长得很像的条目，而它们要回答的是同一个
    问题：**要开哪一个**。摆在一起才看得出「这些是可以互相替换着开的」。
  */
  {
    id: "apps",
    label: "App",
    icon: "boxes",
    description: "可选应用配置项。",
  },
  {
    id: "admin",
    label: "后台设置",
    icon: "shield",
    description: "仪表盘自身的配置与危险操作。",
  },
  {
    id: "developer",
    label: "开发者选项",
    icon: "code",
    description: "自定义配置项、维护模式与开发模式。",
  },
] as const satisfies readonly GroupMeta[];
/*
  设置组必须一个不漏地出现在 `GROUPS` 里。

  往 `SettingGroupId` 加成员却忘了往 `GROUPS` 加条目时，导航里会静默缺一项（页面 URL
  仍然可达，界面上看不出少了什么）。下面一段编译期断言在新增组时直接让 typecheck 报错。
  反方向本来就挡着：`GroupMeta["id"]` 的类型是 `SettingGroupId`，写一个联合里不存在的 id，
  satisfies 当场编译不过。
  `GROUPS` 不能写成 readonly GroupMeta[] 注解：注解会把每个 id 拓宽成 SettingGroupId，
  取出来的就永远是全集，断言变空话。必须 as const。
*/
type MissingSettingGroupId = Exclude<SettingGroupId, (typeof GROUPS)[number]["id"]>;
type AssertNoMissingGroup<T extends never> = T;
type GroupsCoverAllIds = AssertNoMissingGroup<MissingSettingGroupId>;

export function getGroup(id: string): GroupMeta | undefined {
  return GROUPS.find((group) => group.id === id);
}

/**
 * 某一个分组下面**能列出来的**那几节。
 *
 * ⚠️ 标了 `hidden` 的不在这里 —— 但 `getSection()` 仍然找得到它们，所以它们的地址
 * 照旧打得开。见 `SectionMeta.hidden` 那段。
 */
export function sectionsForGroup(
  group: SettingGroupId,
): readonly SectionMeta[] {
  return SECTIONS[group].filter((section) => section.hidden !== true);
}

/** One section of one category, or undefined if the URL does not name one. */
export function getSection(
  group: SettingGroupId,
  section: string,
): SectionMeta | undefined {
  return SECTIONS[group].find((candidate) => candidate.id === section);
}

/* -------------------------------------------------------------------------- */
/* The registry                                                               */
/* -------------------------------------------------------------------------- */

export const APPEARANCE_FONT_FIELDS = [
  { key: "appearance.headingFont", label: "标题字体", description: "前台标题使用的英文字体。" },
  { key: "appearance.bodyFont", label: "正文字体", description: "前台正文和界面使用的英文字体。" },
  { key: "appearance.dashboardFont", label: "后台字体", description: "控制台标题、正文和界面使用的英文字体。" },
] as const;

const LATIN_FONT_OPTIONS = [
  { value: "lexend", label: "Lexend Deca" },
  { value: "system", label: "系统字体" },
  { value: "inter", label: "Inter" },
  { value: "ibm-plex-sans", label: "IBM Plex Sans" },
  { value: "outfit", label: "Outfit" },
] as const;

/**
 * Every built-in setting.
 *
 * Keys are dotted and namespaced by area, but note that the `group` is NOT
 * derived from the key prefix — `site.title` lives under `general`, and
 * `appearance.background` lives under `admin` because the only thing that
 * consumes it is the dashboard login screen. The old code used
 * `key.split(".")[0]`, which filed `site.title` under a category called "site"
 * that does not exist.
 */
export const SETTINGS: readonly SettingDescriptor[] = [
  /* ------------------------------- general ------------------------------- */
  {
    key: "site.title",
    group: "general",
    section: "basics",
    label: "站点名称",
    description: "呈现于页头、页脚及浏览器标题。",
    control: "text",
    default: "Omini Space",
    exposure: "public",
    // A blank site name would leave the header and footer with no label, so
    // this is the one descriptive field that may not be empty.
    constraints: { maxLength: 100, required: true },
  },
  {
    key: "site.tagline",
    group: "general",
    section: "basics",
    label: "站点标语",
    description: "呈现于首页横幅。",
    control: "text",
    default: "Building things, mostly on the web.",
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  /*
    ⚠️ 这里原本有一条 `site.footerNote`（一行纯文本，默认写着「Next.js · Base UI ·
    Postgres」，渲染在页脚右下角）。2026-09-18 删掉了 —— 它被 `appearance.footer`
    的 `legal` 取代，因为那个位置要能带链接与图标，而一行纯文本表达不了。

    **没有写数据迁移**：管理员明确当前没有运行中的老站点，直接取代即可。
    删一条设置项时顺手看一遍它的消费者，这个项目里那一课已经上过一次。
  */
  {
    key: "site.url",
    group: "general",
    section: "basics",
    label: "站点地址",
    description:
      "站点的对外完整地址，须以 http:// 或 https:// 开头。用于生成规范链接与社交预览地址。",
    control: "text",
    /*
      ⚠️ 这个默认值是一个**占位**，装好之后由初始化向导写成真实地址。

      ── 它曾经是 `http://localhost:5500`（2026-09-13 改掉）─────────────
      5500 是**正式测试栈**的端口。而 OOBE 在此之前从来不写 `site.url`
      （见 `lib/services/setup.ts` 的 `setSiteUrl`），所以这个默认值就是
      实际生效的值 —— 于是**一台跑在 6600 的开发栈，对外地址指向的是另一个
      栈**，而统一身份中心的自调用会照它把浏览器送过去。

      换成 3000：那是应用在容器里**真正监听**的端口（`Dockerfile` 里
      `ENV PORT=3000`）。仍然是个占位，但至少不会再指向另一个站点。
      没有请求上下文、又读不到这个设置时，`resolveIssuer()` 还会退回请求
      自己的 origin —— 那条兜底比这里任何一个写死的值都准。
    */
    default: "http://localhost:3000",
    exposure: "public",
    constraints: { maxLength: 200, required: true },
  },
  {
    key: "site.language",
    group: "general",
    section: "basics",
    label: "站点语言",
    // 这个值会原样写进 <html lang>。搜索引擎与读屏软件据此判断页面语言，
    // 写错的代价是「英文页面被当成中文」这类持续性的误判。
    description: "页面对外声明的语言。影响搜索引擎与读屏软件的语言判断。",
    control: "select",
    default: "zh-CN",
    exposure: "public",
    constraints: {
      options: [
        { value: "zh-CN", label: "简体中文" },
        { value: "zh-TW", label: "繁體中文" },
        { value: "en", label: "English" },
        { value: "ja", label: "日本語" },
      ],
    },
  },
  /* ------------------- general · 时间和地区 ------------------- */
  {
    key: "site.timezone",
    group: "general",
    section: "time",
    label: "站点时区",
    /*
      留空是有语义的状态（跟随服务器），不是没填。所以 description 要说出来，
      而校验也放行空串 —— 见 `schema.ts` 里 `timeZoneSchema` 的说明。
    */
    description: "时间的解析与呈现所用的时区。留空时跟随服务器时区。",
    control: "timezone",
    default: "",
    exposure: "public",
  },
  {
    key: "site.hour12",
    group: "general",
    section: "time",
    label: "12 小时制",
    // 说出「不带上午/下午」——那是个会被当成 bug 的意外，而它是有意为之。
    description: "时间的写法由 14:04 变为 2:04，不带上午与下午的标记。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "site.showUtc",
    group: "general",
    section: "time",
    label: "同时显示 UTC 时间",
    description: "前台在时刻后附上对应的 UTC 时间。",
    control: "boolean",
    default: false,
    exposure: "public",
  },

  {
    key: "site.description",
    group: "general",
    section: "seo",
    block: "passive",
    label: "站点描述",
    description: "用于 meta description 与社交预览。常用长度为 80 至 160 个字符。",
    control: "textarea",
    default:
      "A personal corner of the internet — notes, pictures, and the occasional experiment.",
    exposure: "public",
    constraints: { maxLength: 300 },
  },
  {
    key: "site.keywords",
    group: "general",
    section: "seo",
    block: "passive",
    label: "站点关键词",
    description: "以逗号分隔的关键词列表。留空则不输出。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  {
    key: "seo.shareImage",
    group: "general",
    section: "seo",
    block: "passive",
    label: "分享预览图",
    description: "链接被分享至社交平台时显示的图像。常用尺寸为 1200×630。",
    control: "image",
    default: "",
    exposure: "public",
  },
  {
    key: "seo.cardType",
    group: "general",
    section: "seo",
    block: "passive",
    label: "预览卡片样式",
    description: "预览卡片的形态。大图卡片需要先设置「分享预览图」。",
    control: "select",
    default: "summary_large_image",
    exposure: "public",
    constraints: {
      options: [
        { value: "summary_large_image", label: "大图卡片" },
        { value: "summary", label: "小卡片" },
      ],
    },
  },
  {
    key: "seo.indexable",
    group: "general",
    section: "seo",
    block: "passive",
    label: "允许搜索引擎收录",
    description:
      "停用后，页面将请求搜索引擎不予收录。已收录的页面不会立即消失。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  /*
    增强推流（0.40）。

    三个第三方平台的凭据。三个平台凭据的暴露级别不一样，此差异是刻意的：

      Google Analytics  Measurement ID 会写进页面脚本，本来就是公开的
      百度站长          token 写进 meta 标签，同样是公开的
      Bing Webmaster    API Key 只在服务端调用，绝不能出浏览器

    所以前两项 `public`、第三项 `secret` + `private`。把三个都做成 secret 会让前两项
    无法被前台读取；都做成 public 又会让 Bing 的密钥进 HTML。
  */
  {
    key: "seo.enhanced.googleAnalytics",
    group: "general",
    section: "seo",
    block: "enhanced",
    label: "Google Analytics",
    description: "Measurement ID（G- 开头）。留空则不加载统计脚本。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 64 },
  },
  {
    key: "seo.enhanced.baiduToken",
    group: "general",
    section: "seo",
    block: "enhanced",
    label: "百度站长",
    description: "站点验证 token，写入页面 head 的 meta 标签。留空则不输出。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 128 },
  },
  {
    key: "seo.enhanced.bingApiKey",
    group: "general",
    section: "seo",
    block: "enhanced",
    label: "Bing Webmaster API Key",
    description: "仅服务端使用，用于向 Bing 提交页面地址。保存之后不再显示。",
    control: "secret",
    default: "",
    exposure: "private",
    constraints: { maxLength: 200 },
  },
  {
    key: "site.icons",
    group: "general",
    section: "site-icon",
    label: "站点图标",
    description: "浏览器标签页、导航栏与页脚所使用的图标。",
    control: "custom",
    default: DEFAULT_SITE_ICONS,
    exposure: "public",
  },
  {
    key: "system.updateChannel",
    group: "general",
    section: "updates",
    label: "更新通道",
    // stable / developer / public_beta。由后台「软件更新」那一页写入，
    // 而**能不能选**由当前授权档位决定 —— 只有正式版、高级版、特别版有这个选项。
    description: "站点收取更新的通道。由后台「软件更新」页写入。",
    control: "text",
    default: "stable",
    exposure: "system",
    /*
      ⚠️ `seed: false`，与 `system.initializationId` 同一条理由：**这个值是程序
      自己写的，不是配置项。**

      要播种的话，`seedDefaults()` 会在每次安装时写下一行 `"stable"`；那本身无害，
      但它会让「这一行是用户选的」与「这一行是装上就有」分不开 —— 而这一页要显示的
      正是「你选的通道是哪个」。
    */
    seed: false,
  },

  /* -------------------------------- posts -------------------------------- */
  {
    key: "posts.perPage",
    group: "posts",
    section: "list",
    block: "display",
    label: "每页文章数",
    description: "公开列表页每页的文章数量。",
    control: "number",
    default: 10,
    exposure: "public",
    constraints: { min: 1, max: 100 },
  },
  {
    key: "posts.showExcerpts",
    group: "posts",
    section: "list",
    block: "display",
    label: "列表显示摘要",
    description: "在公开列表的标题下方显示摘要。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "posts.relativeDates",
    group: "posts",
    section: "list",
    block: "display",
    label: "列表显示自然时间",
    // 阈值从 `lib/time.ts` 插进来，不写死数字 —— 文案里的「3 天」和真正生效的那个
    // 数必须是同一个来源，否则改了一处而另一处还说着旧数。
    description: `发布不足 ${RELATIVE_DATE_DAYS} 天的文章显示「2 天前」，逾期显示日期。`,
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "posts.newBadge",
    group: "posts",
    section: "list",
    block: "display",
    label: "最新文章显示「新」徽标",
    description: `发布不足 ${NEW_BADGE_DAYS} 天的文章在列表中带一个「新」标记。`,
    control: "boolean",
    default: false,
    exposure: "public",
  },
  /*
    下面四项是列表页的界面文案。

    ── 为什么这些字要变成设置项 ────────────────────────────────────────────
    「文章」这个词未必是每个站主想要的：有人写笔记、有人写日记、有人把这一页当作
    「作品」。它们是纯展示文字，改它们不该需要动源码。

    ── 为什么不给副标题也加一项 ────────────────────────────────────────────
    副标题现在读的是站点的「站点描述」，那已经是一个设置项了。再加一个列表专用的
    副标题，等于同一句话有两个来源，而它们迟早会漂移。
  */
  {
    key: "posts.listEyebrow",
    group: "posts",
    section: "list",
    block: "copy",
    label: "列表眉标",
    description: "列表页标题上方的短标签。留空时不呈现。",
    control: "text",
    default: "写作",
    exposure: "public",
    constraints: { maxLength: 20 },
  },
  {
    key: "posts.listTitle",
    group: "posts",
    section: "list",
    block: "copy",
    label: "列表标题",
    description: "列表页的标题，同时用作浏览器标签页标题。",
    control: "text",
    default: "文章",
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "posts.listEmptyText",
    group: "posts",
    section: "list",
    block: "copy",
    label: "空列表文案",
    description: "列表页没有已发布文章时呈现的文案。",
    control: "textarea",
    default: "还没有已发布的文章。",
    exposure: "public",
    constraints: { maxLength: 120 },
  },
  {
    key: "posts.listEmptyLink",
    group: "posts",
    section: "list",
    block: "copy",
    label: "空列表链接",
    description: "空列表文案下方链接所显示的文字。",
    control: "text",
    default: "打开管理面板",
    exposure: "public",
    constraints: { maxLength: 20 },
  },
  {
    key: "posts.listDescription",
    group: "posts",
    section: "list",
    block: "copy",
    label: "列表描述",
    description: "列表页标题下方那段话。留空时不呈现。",
    control: "textarea",
    default:
      "A personal corner of the internet — notes, pictures, and the occasional experiment.",
    exposure: "public",
    constraints: { maxLength: 300 },
  },
  {
    key: "posts.newBadgeTrailing",
    group: "posts",
    section: "list",
    block: "display",
    label: "「新」徽标排在时间之后",
    description: "排在之后时徽标位置固定；排在之前时位置随时间长短浮动。",
    control: "boolean",
    default: true,
    exposure: "public",
    // 徽标本身关着时这一项没有意义，收起来免得让人以为它在起作用。
    visibleWhen: { key: "posts.newBadge", equals: true },
  },
  {
    key: "posts.coverPlaceholderMode",
    group: "posts",
    section: "list",
    block: "cover",
    label: "无封面占位",
    description: "文章没有封面时，列表左侧呈现什么。",
    /*
      三选一，用单选列表而不是下拉：三档的区别要靠那几句说明来分辨，而下拉框收起之后
      只剩选中那一项的文字 —— 「显示默认图」和「使用预设图」光看标签是分不清的。
    */
    control: "radio",
    default: DEFAULT_COVER_PLACEHOLDER_MODE,
    exposure: "public",
    constraints: {
      options: COVER_PLACEHOLDER_MODES.map((mode) => ({
        value: mode.id,
        label: mode.label,
        description: mode.description,
      })),
    },
  },
  {
    key: "posts.coverPresets",
    group: "posts",
    section: "list",
    block: "cover",
    label: "预设封面",
    description: "「无封面占位」选「使用预设图」时，占位图从本项清单中取一张。",
    control: "media-list",
    default: [],
    exposure: "public",
    constraints: { maxItems: MAX_COVER_PRESETS },
    // 只有选了「使用预设图」才出现。另外两档下它是一堆不会生效的图。
    visibleWhen: { key: "posts.coverPlaceholderMode", equals: "preset" },
    /*
      这两项之间的规则。写在「预设封面」上而不是「无封面占位」上，因为空的是这一项 ——
      错误挂在真正缺东西的那个字段上，界面才指得准。
    */
    requiredWhen: {
      key: "posts.coverPlaceholderMode",
      equals: "preset",
      message: "启用「使用预设图」时至少需要一张预设封面。",
    },
  },
  {
    /*
      0.40 更名（站主要求）：「封面显示在最上方」对应「优化封面显示布局」。

       键名与存储形状不变（仍是 `posts.coverOnTop`，语义仍是「优先把封面放前面」），
      所以不需要迁移。改的只是站主看到的说法 —— 原先该句描述的是「封面在标题之上」，
      而实际效果是封面夹在「标题组件（标题、信息、分类标签）」与「提示条/正文」之间
      的两个位置之一。说法与效果不符时，站主调不出他想要的样子。
    */
    key: "posts.coverOnTop",
    group: "posts",
    section: "article-page",
    label: "优化封面显示布局",
    description:
      "开启后封面显示在标题、信息与分类标签之后、提示之前；关闭时显示在提示与正文之间。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "posts.autoLicense",
    group: "posts",
    section: "article-page",
    label: "自动启用版权声明",
    description: "新建文章自动启用版权声明。既有文章不受影响。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "posts.defaultLicense",
    group: "posts",
    section: "article-page",
    label: "默认启用的版权声明许可",
    /*
      ⚠️ 文案要说清它与上面那个开关的关系，否则站主会把两件事看成一件事：
      那个开关决定「新建时**要不要**附声明」，这一项决定「附的话是**哪一份**」。
    */
    description:
      "「自动启用版权声明」启用时，新建文章默认采用的许可。既有文章不受影响。",
    control: "select",
    default: DEFAULT_ARTICLE_LICENSE,
    exposure: "public",
    constraints: {
      /*
        ⚠️ 这一列出自 `lib/license.ts` —— 选项与渲染用的名字、说明是**同一份数据**。
        另抄一遍的话，加了协议只改一处，而另一处不会报错、只会少一个选项。
      */
      options: ARTICLE_LICENSES.map((item) => ({
        value: item.value,
        label: item.label,
      })),
    },
    /*
      ⚠️ 只在「自动启用版权声明」打开时出现。

      关着的时候它没有任何读取方 —— 而一个「改了不生效」的设置项比一个看不见的更糟：
      站主会以为自己配好了，接着发现新建的文章还是旧的默认值。这是项目里那条
      「没有读取方的设置项不要注册」的同一条判断，只是这里用 `visibleWhen` 表达。
    */
    visibleWhen: { key: "posts.autoLicense", equals: true },
  },
  {
    key: "posts.autoWatermark",
    group: "posts",
    section: "article-page",
    label: "自动启用水印",
    description: "新建文章自动启用访客水印。既有文章不受影响。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "posts.autoAgeRating",
    group: "posts",
    section: "article-page",
    label: "自动适龄",
    description: "新建文章自动采用的年龄限制档位。全龄段表示不作标记。",
    control: "select",
    default: DEFAULT_AGE_RATING,
    exposure: "public",
    constraints: {
      options: AGE_RATINGS.map((rating) => ({
        value: rating.id,
        label: rating.label,
      })),
    },
  },
  {
    key: "posts.autoExpireEnabled",
    group: "posts",
    section: "article-page",
    label: "自动设置文章有效期",
    // 「80 天」来自需求，是发布之后内容开始过时的经验值。写成数字常量在代码里
    // （见 `AUTO_EXPIRE_DAYS`），描述里说清楚，改的时候只有一处。
    description: "启用后，文章发布时自动生成有效期，取值为发布日加 80 天。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "posts.autoExpireCategories",
    group: "posts",
    section: "article-page",
    label: "按分类自动设置有效期",
    description: "仅对所选分类下的文章生成有效期。",
    control: "checkbox-list",
    default: [],
    exposure: "public",
    constraints: { maxItems: MAX_AUTO_EXPIRE_CATEGORIES },
    // 总开关打开时规则已经覆盖全部文章，这份清单不再起作用 —— 与其显示一个不生效的
    // 选择框，不如收起它，并在开关的说明里讲清楚为什么。
    visibleWhen: { key: "posts.autoExpireEnabled", equals: false },
  },

  /* -------------------------------- trice -------------------------------- */
  /*
    瞬息（前台在 `/trice`）的设置。

    ── 键名是 `trice.*`，但住在「文章和作品」组里 ──────────────────────────
    这两件事不矛盾，见文件开头那段：`group` 不由键前缀推导。键名的第一段说的是
    **谁拥有这个值** —— 这几项属于瞬息这个功能，不属于文章。

    ── 全部是 `public` ─────────────────────────────────────────────────────
    与文章列表那几项一样：它们由前台页面在**服务端**读来渲染（标题、空态文案、
    每页条数），所以必须进得了 `PUBLIC_KEYS`（那是由 `exposure === "public"` 派生
    的）。评论那一组全是 `protected` 是因为它们的值只影响服务端的判断、从不写成
    页面上的字，这里不是那种情况。
  */
  {
    key: "trice.perPage",
    group: "posts",
    section: "trice",
    block: "display",
    label: "每页条数",
    description: "时间流一次显示多少条。",
    control: "number",
    default: 20,
    exposure: "public",
    /*
      上限比文章列表那档（100）低。

      文章列表一屏十条、每条带封面与摘要，一百条已经是超长的滚动；而瞬息每条只有
      一段短文字，一百条会连成一个几乎读不到头的流。20 是「一屏能扫完、又不用马上
      点一次」的量级 —— 列表页的「继续加载」就按这个数往外放（见
      `listPublishedMomentsPage` 与 `components/site/load-more-link.tsx`）。
    */
    constraints: { min: 1, max: 50 },
  },
  {
    key: "trice.title",
    group: "posts",
    section: "trice",
    block: "copy",
    label: "页面标题",
    description: "时间流的标题，同时用作浏览器标签页标题。",
    control: "text",
    default: "瞬息",
    exposure: "public",
  },
  {
    key: "trice.eyebrow",
    group: "posts",
    section: "trice",
    block: "copy",
    label: "眉标",
    description: "标题上方的短标签。留空则不显示。",
    control: "text",
    // 与「文章和作品 → 列表」的眉标同一套语义：空串是**合法值**，表示不要它。
    default: "",
    exposure: "public",
  },
  {
    key: "trice.description",
    group: "posts",
    section: "trice",
    block: "copy",
    label: "页面说明",
    description: "标题下方的说明文字。留空则不显示。",
    control: "text",
    default: "",
    exposure: "public",
  },
  {
    key: "trice.emptyText",
    group: "posts",
    section: "trice",
    block: "copy",
    label: "空列表文案",
    description: "一条已发布的瞬息都没有时显示的说明。",
    control: "text",
    default: "还没有公开的瞬息。",
    exposure: "public",
  },

  /* -------------------------------- essay -------------------------------- */
  /*
    随笔（前台在 `/essays`）的设置。

    ── 键名是 `essay.*`，但住在「文章和作品」组里 ──────────────────────────
    与上面瞬息那一组同一条道理：键名的第一段说的是**谁拥有这个值**，
    而它住在 `posts` 组下面是因为它属于「文章和作品」这一类内容。两件事不矛盾。

    ── 文案那几项全部是 `public` ───────────────────────────────────────────
    它们由前台页面在**服务端**读来渲染（标题、空态文案、每页条数），
    所以要进得了 `PUBLIC_KEYS`。`show*` 那几个同理：它们决定渲染什么，
    不是服务端的判断依据。
  */
  {
    key: "essay.perPage",
    group: "posts",
    section: "essay",
    block: "display",
    label: "每页条数",
    description: "时间线和专题每页显示的随笔数。随笔首页另显示最新一篇。",
    control: "number",
    default: 10,
    exposure: "public",
    /*
      默认值是 10，不是瞬息那一档的 20。前台原先硬编码 `ESSAYS_PER_PAGE = 10`，
      而那个常量的注释写着随笔「低频且逐篇读」，一页放太多会让人读不完 ——
      把那个数原样搬来当默认值，于是不改设置的话行为与从前一样。

      ⚠️ 这条注释是写在这个键上、而 `ESSAYS_PER_PAGE` 已经删掉的，所以两边不会
      各说各话；改这个默认值之前先想清楚为什么当初是 10。
    */
    constraints: { min: 1, max: 50 },
  },
  {
    key: "essay.title",
    group: "posts",
    section: "essay",
    block: "copy",
    label: "页面标题",
    description: "随笔列表页的标题，同时用作浏览器标签页标题。",
    control: "text",
    default: "随笔",
    exposure: "public",
  },
  {
    key: "essay.eyebrow",
    group: "posts",
    section: "essay",
    block: "copy",
    label: "眉标",
    description: "标题上方的短标签。留空则不显示。",
    control: "text",
    // 与「文章和作品 → 列表」的眉标同一套语义：空串是**合法值**，表示不要它。
    default: "",
    exposure: "public",
  },
  {
    key: "essay.description",
    group: "posts",
    section: "essay",
    block: "copy",
    label: "页面说明",
    description: "标题下方的说明文字。留空则不显示。",
    control: "text",
    /*
      默认值是从前台原先硬编码的那一段搬来的。

      随笔页在成为设置项之前，那一行是写死在 JSX 里的。设一个空默认值的话，
      升级之后页面上会少一句话，而站主并没有改过任何设置 —— 默认值要与它
      取代的那个硬编码值一致，这是这一类「把常量变成设置项」的通用判据。
    */
    default: "介于文章与瞬息之间的中长篇文稿。",
    exposure: "public",
  },
  {
    key: "essay.emptyText",
    group: "posts",
    section: "essay",
    block: "copy",
    label: "空列表文案",
    description: "一条已发布的随笔都没有时显示的说明。",
    control: "text",
    default: "还没有公开的随笔。",
    exposure: "public",
  },
  {
    key: "essay.showMood",
    group: "posts",
    section: "essay",
    block: "display",
    label: "显示心情",
    description: "在随笔列表、专题页和详情页显示心情。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "essay.showWeather",
    group: "posts",
    section: "essay",
    block: "display",
    label: "显示天气",
    description: "在随笔列表、专题页和详情页显示天气。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "essay.showBookmark",
    group: "posts",
    section: "essay",
    block: "display",
    label: "显示书签",
    description: "在随笔列表、专题页和详情页显示书签。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "essay.showTopics",
    group: "posts",
    section: "essay",
    block: "display",
    label: "显示专题",
    description: "在随笔条目与详情页显示所属专题。",
    control: "boolean",
    default: true,
    exposure: "public",
  },

  /* ------------------------------ appearance ----------------------------- */
  {
    key: "appearance.themeMode",
    group: "appearance",
    section: "effects",
    block: "theme-mode",
    label: "默认外观",
    description: "访客首次访问时的外观。",
    control: "select",
    default: "system",
    exposure: "public",
    constraints: {
      options: [
        { value: "system", label: "跟随系统" },
        { value: "light", label: "浅色" },
        { value: "dark", label: "深色" },
      ],
    },
  },
  {
    key: "appearance.latinFont",
    group: "appearance",
    label: "英文字体",
    description: "标题、正文和后台字体未配置时沿用此值。",
    control: "select",
    default: "lexend",
    exposure: "public",
    constraints: { options: LATIN_FONT_OPTIONS },
  },
  ...APPEARANCE_FONT_FIELDS.map((field): SettingDescriptor => ({
    ...field,
    group: "appearance",
    section: "effects",
    block: "fonts",
    control: "select",
    default: "lexend",
    exposure: "public",
    // 保持未配置状态，升级后继续沿用旧键。
    seed: false,
    constraints: { options: LATIN_FONT_OPTIONS },
  })),
  {
    key: "appearance.monoFont",
    group: "appearance",
    section: "effects",
    block: "fonts",
    label: "等宽字体",
    control: "select",
    default: "default",
    exposure: "public",
    constraints: {
      options: [
        { value: "default", label: "默认（SF Mono / Menlo，IBM Plex Mono 兜底）" },
        { value: "ibm-plex-mono", label: "统一（IBM Plex Mono）" },
      ],
    },
  },
  {
    key: "appearance.blurEnabled",
    group: "appearance",
    section: "advanced-display",
    label: "半透明模糊",
    description: "页头、侧边栏与弹窗的毛玻璃效果。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: AIR_CODE_JS_KEY,
    group: "developer",
    section: "custom",
    label: "执行自定义 JavaScript",
    description: "启用后，自定义 JavaScript 与 Air Code 脚本可在前台运行。默认关闭。",
    control: "boolean",
    default: AIR_CODE_JS_DEFAULT,
    /*
      public：前端用 `getCommittedSettingValue` 读取已发布值；该值本身不是秘密，
      而前台注入决策需要该值与实际生效版本一致。真正的执行边界在服务层
      `getAirCodeForPath`（关闭时 JavaScript 一律不返回）。
    */
    exposure: "public",
  },
  {
    key: CUSTOM_CSS_KEY,
    group: "developer",
    section: "custom",
    label: "自定义 CSS",
    description: "输入前台样式。留空并保存可移除。",
    control: "textarea",
    default: "",
    exposure: "private",
    constraints: {
      maxLength: AIR_CODE_MAX_LENGTH,
      pattern: { regex: "^(?![\\s\\S]*</[sS][tT][yY][lL][eE])[\\s\\S]*$", message: "请输入 CSS 源码，省略 style 标签。" },
    },
  },
  {
    key: CUSTOM_JS_KEY,
    group: "developer",
    section: "custom",
    label: "自定义 JavaScript",
    description: "输入可信的浏览器脚本，脚本可访问访客当前页面及同源功能。留空并保存可移除。",
    control: "textarea",
    default: "",
    exposure: "private",
    constraints: { maxLength: AIR_CODE_MAX_LENGTH },
  },
  {
    key: "apps.sitenotes.enabled",
    group: "developer",
    section: "custom",
    label: "启用站点说明插件",
    description: "启用后可在页面编辑器选择站点说明或使用规则模板，并为页面设置地址。",
    control: "boolean",
    default: false,
    exposure: "private",
  },
  {
    key: "appearance.theme",
    group: "appearance",
    section: "theme",
    label: "主题",
    description: "选中项右侧的格子中呈现预览。",
    control: "select",
    default: "void",
    exposure: "public",
    constraints: {
      options: THEME_PRESETS.map((preset) => ({
        value: preset.id,
        label: preset.name,
      })),
    },
  },
  {
    key: "appearance.themeIntensityLight",
    group: "appearance",
    section: "theme",
    label: "浅色模式强度",
    description: `0 到 ${THEME_INTENSITY_MAX}。数值越高，底色与卡片彩光越明显。`,
    control: "number-slider",
    default: THEME_INTENSITY_DEFAULT.light,
    exposure: "public",
    constraints: {
      min: 0,
      max: THEME_INTENSITY_MAX,
      step: 1,
      presets: [6, 12, 18],
      unit: "%",
    },
    /*
      ⚠️ 条件由**哪些预设可配置**算出来，不写死 "morning"。

      写死的话，将来加一个可配置的主题就要回来改这一行，而漏改的表现是「新主题
      没有强度可调」—— 一个看起来很怪、但要翻到这里才知道原因的现象。
    */
    visibleWhen: {
      key: "appearance.theme",
      in: THEME_PRESETS.filter((preset) => preset.configurable).map(
        (preset) => preset.id,
      ),
    },
  },
  {
    key: "appearance.themeIntensityDark",
    group: "appearance",
    section: "theme",
    label: "深色模式强度",
    description: "同一份强度在深色底上呈现更重。取值通常低于浅色模式。",
    control: "number-slider",
    default: THEME_INTENSITY_DEFAULT.dark,
    exposure: "public",
    constraints: {
      min: 0,
      max: THEME_INTENSITY_MAX,
      step: 1,
      presets: [3, 6, 10],
      unit: "%",
    },
    visibleWhen: {
      key: "appearance.theme",
      in: THEME_PRESETS.filter((preset) => preset.configurable).map(
        (preset) => preset.id,
      ),
    },
  },
  /*
    ── 尘世主题（0.40 新增）

    该批只在选中「尘世」时才有意义，所以每一条都带 `visibleWhen`。默认值一律取
    「不改变画面」的该档（无背景、无遮罩、不模糊、饱和度不变、导航栏四项留空），
    于是选中尘世的一瞬间页面与空域完全相同 —— 该默认状态为站主明确要求。

    取值域、默认值与 CSS 变量名都在 `./backdrop.ts` 与 `./nav-style.ts` 里，此处只
    负责把相关项登记成设置项；读取侧的容错在 `lib/appearance.ts`。

     导航栏四项用 `constraints.allowEmpty`：空串 = 跟随主题默认，不是黑色。
    写一个具体值就意味着覆盖，此正是「留空」要表达的反面。
  */
  {
    key: "appearance.backdropMode",
    group: "appearance",
    section: "theme",
    label: "全站背景样式",
    description: "用图片或视频铺满全站背景。默认不铺背景资源。",
    control: "select",
    default: DEFAULT_BACKDROP.mode,
    exposure: "public",
    constraints: {
      options: BACKDROP_MODES.map(({ id, label }) => ({ value: id, label })),
    },
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.backdropImage",
    group: "appearance",
    section: "theme",
    label: "背景图片",
    description: "全站背景使用的图片。",
    control: "image",
    default: DEFAULT_BACKDROP.image,
    exposure: "public",
    visibleWhen: { key: "appearance.backdropMode", equals: "image" },
  },
  {
    key: "appearance.backdropVideo",
    group: "appearance",
    section: "theme",
    label: "背景视频",
    description: "全站背景使用的视频。循环、静音播放。",
    control: "image",
    default: DEFAULT_BACKDROP.video,
    exposure: "public",
    visibleWhen: { key: "appearance.backdropMode", equals: "video" },
  },
  {
    key: "appearance.backdropOpacity",
    group: "appearance",
    section: "theme",
    label: "背景资源透明度",
    description: "背景图片或视频的不透明度。100 为原样。",
    control: "number-slider",
    default: DEFAULT_BACKDROP.opacity,
    exposure: "public",
    constraints: {
      min: BACKDROP_OPACITY_MIN,
      max: BACKDROP_OPACITY_MAX,
      step: 1,
      presets: [25, 50, 75, 100],
      unit: "%",
    },
    visibleWhen: {
      key: "appearance.backdropMode",
      in: ["image", "video"],
    },
  },
  {
    key: "appearance.maskStyle",
    group: "appearance",
    section: "theme",
    label: "背景遮罩样式",
    description: "盖在背景资源上的一层膜：纯色填充或按角度渐变。",
    control: "select",
    default: DEFAULT_BACKDROP.maskStyle,
    exposure: "public",
    constraints: {
      options: MASK_STYLES.map(({ id, label }) => ({ value: id, label })),
    },
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.maskColor",
    group: "appearance",
    section: "theme",
    label: "背景遮罩颜色",
    description: "遮罩使用的颜色。渐变样式下该同时是起点色。",
    control: "color",
    default: DEFAULT_MASK_COLOR,
    exposure: "public",
    visibleWhen: {
      key: "appearance.maskStyle",
      in: ["solid", "gradient"],
    },
  },
  {
    key: "appearance.maskOpacity",
    group: "appearance",
    section: "theme",
    label: "背景遮罩透明度",
    description: "遮罩的浓度。渐变样式下与颜色叠加，透明端由该浓度换算。",
    control: "number-slider",
    default: DEFAULT_BACKDROP.maskOpacity,
    exposure: "public",
    constraints: {
      min: MASK_OPACITY_MIN,
      max: MASK_OPACITY_MAX,
      step: 1,
      presets: [25, 50, 75],
      unit: "%",
    },
    visibleWhen: {
      key: "appearance.maskStyle",
      in: ["solid", "gradient"],
    },
  },
  {
    key: "appearance.maskAngle",
    group: "appearance",
    section: "theme",
    label: "背景遮罩角度",
    description: "渐变的方向。0 度向上，顺时针增加。",
    control: "number-slider",
    default: DEFAULT_BACKDROP.maskAngle,
    exposure: "public",
    constraints: {
      min: MASK_ANGLE_MIN,
      max: MASK_ANGLE_MAX,
      step: 1,
      presets: [0, 90, 180, 270],
      unit: "°",
    },
    visibleWhen: { key: "appearance.maskStyle", equals: "gradient" },
  },
  {
    key: "appearance.maskBlur",
    group: "appearance",
    section: "theme",
    label: "背景遮罩叠层 · 高斯模糊",
    description: "对背景图片或视频做模糊。0 为不模糊。",
    control: "number-slider",
    default: DEFAULT_BACKDROP.blur,
    exposure: "public",
    constraints: {
      min: MASK_BLUR_MIN,
      max: MASK_BLUR_MAX,
      step: 1,
      presets: [0, 5, 10, 20],
      unit: "px",
    },
    visibleWhen: {
      key: "appearance.backdropMode",
      in: ["image", "video"],
    },
  },
  {
    key: "appearance.maskSaturation",
    group: "appearance",
    section: "theme",
    label: "背景遮罩叠层 · 饱和度",
    description: "背景图片或视频的饱和度。100 为原样，0 为灰度。",
    control: "number-slider",
    default: DEFAULT_BACKDROP.saturation,
    exposure: "public",
    constraints: {
      min: MASK_SATURATION_MIN,
      max: MASK_SATURATION_MAX,
      step: 1,
      presets: [0, 50, 100, 150],
      unit: "%",
    },
    visibleWhen: {
      key: "appearance.backdropMode",
      in: ["image", "video"],
    },
  },
  {
    key: "appearance.navBackground",
    group: "appearance",
    section: "theme",
    label: "导航栏基础背景",
    description: "前台导航栏常规状态下的底色。留空则跟随主题。",
    control: "color",
    default: DEFAULT_NAV_STYLE.background ?? "",
    exposure: "public",
    constraints: { allowEmpty: true },
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.navForeground",
    group: "appearance",
    section: "theme",
    label: "导航栏前景",
    description: "前台导航栏文字与图标的颜色。留空则跟随主题。",
    control: "color",
    default: DEFAULT_NAV_STYLE.foreground ?? "",
    exposure: "public",
    constraints: { allowEmpty: true },
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.navHoverBackground",
    group: "appearance",
    section: "theme",
    label: "导航栏悬停背景",
    description: "悬停在导航项上时的底色。留空则跟随主题。",
    control: "color",
    default: DEFAULT_NAV_STYLE.hoverBackground ?? "",
    exposure: "public",
    constraints: { allowEmpty: true },
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.navHoverForeground",
    group: "appearance",
    section: "theme",
    label: "导航栏悬停前景",
    description: "悬停在导航项上时的文字与图标颜色。留空则跟随主题。",
    control: "color",
    default: DEFAULT_NAV_STYLE.hoverForeground ?? "",
    exposure: "public",
    constraints: { allowEmpty: true },
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.navImage",
    group: "appearance",
    section: "theme",
    label: "导航栏背景图",
    description: "自动填充导航栏里搜索图标左侧的空白。",
    control: "image",
    default: DEFAULT_NAV_STYLE.image,
    exposure: "public",
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.navImageOpacity",
    group: "appearance",
    section: "theme",
    label: "导航栏背景图透明度",
    description: "背景图的不透明度。100 为原样。",
    control: "number-slider",
    default: DEFAULT_NAV_STYLE.imageOpacity,
    exposure: "public",
    constraints: {
      min: NAV_IMAGE_OPACITY_MIN,
      max: NAV_IMAGE_OPACITY_MAX,
      step: 1,
      presets: [25, 50, 75, 100],
      unit: "%",
    },
    visibleWhen: { key: "appearance.theme", equals: "mortal" },
  },
  {
    key: "appearance.skeletonEnabled",
    group: "appearance",
    section: "advanced-display",
    label: "骨架屏",
    description: "内容就绪前显示占位块。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "appearance.loaderStyle",
    group: "appearance",
    section: "advanced-display",
    block: "loading",
    label: "加载动画样式",
    description: "页面等待数据时，屏幕中心呈现的动画样式。",
    control: "steps",
    default: DEFAULT_LOADER_STYLE,
    exposure: "public",
    constraints: {
      options: LOADER_STYLES.map(({ id, label }) => ({ value: id, label })),
    },
  },
  {
    key: "appearance.loadingBar",
    group: "appearance",
    section: "advanced-display",
    block: "loading",
    label: "加载进度条",
    description: "页面顶部显示的加载进度指示。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "appearance.loadingQuote",
    group: "appearance",
    section: "advanced-display",
    block: "loading",
    label: "加载时显示一言",
    description: "从一言中随机取一句。停用后呈现固定的默认内容。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "appearance.loadingGlow",
    group: "appearance",
    section: "advanced-display",
    block: "loading",
    label: "辉光强度",
    description: "动画底层光晕的浓度。取值 0 时无光晕。",
    /*
      ⚠️ 用 `number-slider` 而不是 `number`：这一个值是**连续调**的，一路拖过去
      看着它变才调得准；一个数字输入框要来回改好几遍才找得到感觉。

      那几个 `presets` 就是底下那排默认值快捷键 —— 由 `NumberSlider` 自己渲染，
      不需要这一项单独做。
    */
    control: "number-slider",
    default: DEFAULT_LOADER_GLOW,
    exposure: "public",
    constraints: {
      min: 0,
      max: LOADER_GLOW_CEILING,
      step: 1,
      unit: "%",
      presets: LOADER_GLOW_PRESETS,
    },
  },
  {
    key: "appearance.loadingBrandColor",
    group: "appearance",
    section: "advanced-display",
    block: "loading",
    label: "加载动画应用品牌色",
    description: "停用后使用黑白，与站点品牌色无关。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "appearance.loadingQuoteMaxLength",
    group: "appearance",
    section: "advanced-display",
    block: "loading",
    label: "一言长度上限",
    description: "取正文不超过设定字数的条目。出处不计入。",
    control: "number",
    default: DEFAULT_QUOTE_MAX_LENGTH,
    exposure: "public",
    constraints: {
      min: QUOTE_MAX_LENGTH_FLOOR,
      max: QUOTE_MAX_LENGTH_CEILING,
      step: 1,
    },
  },
  {
    key: "appearance.radius",
    group: "appearance",
    section: "advanced-display",
    label: "组件圆角",
    description: "按钮、输入框、卡片等组件的圆角大小。",
    // A slider with detents rather than a dropdown: the five steps differ only
    // in degree, and seeing them laid out in order is the whole point.
    control: "steps",
    default: "medium",
    exposure: "public",
    constraints: {
      options: RADIUS_LEVELS.map(({ id, label }) => ({ value: id, label })),
    },
  },
  {
    key: "appearance.brandLight",
    group: "appearance",
    section: "colors",
    label: "浅色模式品牌色",
    description: "浅色模式下按钮、链接与焦点环的颜色。",
    control: "color",
    default: NEUTRAL_PRESET.light,
    exposure: "public",
    constraints: {
      swatches: BRAND_PRESETS.map(({ label, light }) => ({
        value: light,
        label,
      })),
    },
  },
  {
    key: "appearance.brandDark",
    group: "appearance",
    section: "colors",
    label: "深色模式品牌色",
    description: "深色模式下的品牌色，通常比浅色模式更亮。",
    control: "color",
    default: NEUTRAL_PRESET.dark,
    exposure: "public",
    constraints: {
      swatches: BRAND_PRESETS.map(({ label, dark }) => ({
        value: dark,
        label,
      })),
    },
  },
  /*
    ⚠️ 这两个**不出现在任何通用表单里** —— `appearance/colors` 整页是专属面板
    （见 `app/settings/[group]/[section]/page.tsx` 的 `BESPOKE_PANELS`）。

    保留它们在这里，是因为注册表是「这个键是什么」的**唯一**来源：值要走
    `valueSchemaFor()` 校验、元数据要在写库时带过去、`probe-settings-defaults`
    要确认它们入种。少了描述项，那一对色值就成了一条「自定义配置项」，
    在开发者页面里可以被删掉。

    色卡那一行的定义在 `theme.ts` 的 `BRAND_SWATCHES`，与这里没有第二份。
  */
  {
    key: "appearance.brandLinked",
    group: "appearance",
    section: "colors",
    label: "同调品牌色",
    description: "深色模式使用与浅色模式相同的品牌色。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  /*
    前景色的两组三选一。

    站主 2026-09-13 划的边界：**只作用于品牌色作背景时的前景**（按钮、链接）。
    语义色的前景与全站的深浅模式仍然自动 —— 那是 `theme.ts` 里
    `contrastForeground()` 的事，没有被这两个设置接管。
  */
  {
    key: "appearance.foregroundLight",
    group: "appearance",
    section: "colors",
    label: "浅色模式前景色",
    description: "浅色模式下品牌色上的文字使用什么颜色。",
    control: "radio",
    default: "auto",
    block: "foreground",
    exposure: "public",
    constraints: {
      options: FOREGROUND_MODES.map(({ value, label, description }) => ({
        value,
        label,
        description,
      })),
    },
  },
  {
    key: "appearance.foregroundDark",
    group: "appearance",
    section: "colors",
    label: "深色模式前景色",
    description: "深色模式下品牌色上的文字使用什么颜色。",
    control: "radio",
    default: "auto",
    block: "foreground",
    exposure: "public",
    constraints: {
      options: FOREGROUND_MODES.map(({ value, label, description }) => ({
        value,
        label,
        description,
      })),
    },
  },
  /*
    六个语义色是同构的 —— 都是「颜色」控件、都在同一个分类、除名称与默认值外
    没有区别。统一生成，逐条抄一遍只会多出六处可能与 theme.ts 里那份对不上的
    键名。
  */
  ...SEMANTIC_TOKENS.map(({ key, label, description, default: colour }) => ({
    key,
    group: "appearance" as const,
    section: "colors" as const,
    label,
    description,
    control: "color" as const,
    default: colour,
    exposure: "public" as const,
  })),

  /*
    站点外壳的三项 —— 导航栏、页脚、社交链接。

    它们的值有形状（一串链接、一个带嵌套字段的对象），通用渲染器表达不了，所以标
    `custom`：各自在 `components/dashboard/` 下有专门编辑器，保存统一走
    `lib/actions/structured.ts` 那一个 Action。

    三项都归在 `layout` 这一个 section 下，因为它们说的是同一件事的三个面 —— 站点
    的外壳长什么样。默认值来自 `./chrome`，那里也是它们类型与形状的定义处。
  */
  {
    key: "appearance.nav",
    group: "appearance",
    section: "layout",
    label: "导航栏",
    description: "顶部导航的链接、滚动行为与社交入口。",
    control: "custom",
    default: DEFAULT_NAV,
    exposure: "public",
  },
  /*
    二级导航栏的总闸。与上面一项同节 —— 两者说的是同一个位置上两条横栏的两件事。

    本项还会把文章页与随笔页的一级菜单栏钉成「静态」，是读者看得见的副作用，所以
    说明里要写出来，不能只写「启用二级导航栏」。判据与读取在 `lib/settings/sub-nav.ts`。
  */
  {
    key: "appearance.subNav",
    group: "appearance",
    section: "layout",
    label: "在部分页面启用二级导航栏",
    description:
      "文章页与随笔页的顶部显示本篇的标题、浏览量、点赞与评论入口，一级导航栏在这两页固定在最顶部。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: HOMEPAGE_KEY,
    group: "appearance",
    section: "hero",
    label: "首页模式",
    description: "使用经典首页或选择一个已发布的页面。",
    control: "custom",
    default: DEFAULT_HOMEPAGE,
    exposure: "public",
  },
  {
    key: "appearance.hero",
    group: "appearance",
    section: "hero",
    label: "首页 Hero",
    description: "首页首屏的形态、媒体与文字。",
    control: "custom",
    default: DEFAULT_HERO,
    exposure: "public",
  },
  {
    key: "appearance.profile",
    group: "appearance",
    section: "hero",
    label: "站长",
    description: "首页站长名片的内容。",
    control: "custom",
    default: DEFAULT_PROFILE,
    exposure: "public",
  },
  {
    /*
      首页多功能区：一份有序模块列表。值是 JSON 数组，顺序即前台渲染顺序；
      每一项带自身配置。形状与默认顺序见 `lib/settings/home-modules.ts`，
      编辑器见 `components/dashboard/home-modules-editor.tsx`。
    */
    key: "appearance.homeModules",
    group: "appearance",
    section: "hero",
    label: "多功能区",
    description: "首页标题、文章列表、相册、动态等模块的顺序与内容。",
    control: "custom",
    default: DEFAULT_HOME_MODULES,
    exposure: "public",
  },
  {
    key: "appearance.footer",
    group: "appearance",
    section: "layout",
    label: "页脚",
    description:
      "页脚的站名、描述、链接、版权文案、显示模式与备案区域。版权文案可使用 {year} 与 {site_name}。",
    control: "custom",
    default: DEFAULT_FOOTER,
    exposure: "public",
  },
  {
    /*
      ── 相册 ──────────────────────────────────────────────────────────────

      ⚠️ 它管的是**显示**，不是「照片是不是 iPhone 拍的」—— 那个结论永远由 EXIF 决定，
      这个开关只决定要不要把它说出来。所以关掉它不会让任何数据消失，
      详情面板里的「相机」那一行照旧。
    */
    key: "appearance.showShotOn",
    group: "appearance",
    section: "gallery",
    label: "显示拍摄设备",
    description:
      "在 Apple 设备拍摄的照片上显示「Shot on iPhone」或「Shot on iPad」。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  /*
    独立登录页。

    值与形状见 `lib/settings/login-screen.ts`，编辑器是 `appearance/login-screen`
    页面的专属面板：背景是一个六型联合，通用渲染器给不出可用的控件。
  */
  {
    key: "appearance.loginScreen",
    group: "appearance",
    section: "login-screen",
    label: "登录屏幕",
    description: "独立登录页的排版、图标、页脚与背景。",
    control: "custom",
    default: DEFAULT_LOGIN_SCREEN,
    exposure: "public",
  },
  /*
    社交链接归「通用」而不是「外观」：它是一份内容清单，不是一种呈现方式 —— 页脚
    与顶栏都只是消费它的地方。原先放在 `appearance` 下是因为先有了呈现的位置才有的
    这份数据，顺序反了。

    键名仍叫 `appearance.social` 而没有跟着改成 `site.social`：改键要连带一次数据
    迁移，而注册表本来就允许键前缀与分类不一致 —— `appearance.background` 就一直
    住在「后台设置」下，理由写在文件开头。
  */
  {
    key: "appearance.social",
    group: "general",
    section: "social",
    label: "社交链接",
    description: "站点使用的社交链接。页脚全部显示，顶栏可选其一。",
    control: "custom",
    default: DEFAULT_SOCIAL,
    exposure: "public",
  },

  /* -------------------------------- search ------------------------------- */
  /*
    搜索的四组设置，对应「搜索」分组下的四个子页面。

    ⚠️ 这个分组与它的四个子页面**早就存在**（标题与说明都写在文件开头的 GROUPS /
    SECTIONS 里），而设置项一直到 2026-09-14 才补上 —— 在那之前点进去是四个空页。

    这些项全是 `public`：页头、搜索页、404 页都要读它们，而后台没有任何一项是自己
    消费的。
  */
  {
    key: "search.display",
    group: "search",
    section: "search-box",
    label: "菜单栏入口",
    description:
      "搜索入口在菜单栏上的呈现方式。仅影响电脑端；移动端始终是一个图标，点击后进入搜索页。",
    control: "radio",
    default: DEFAULT_SEARCH_DISPLAY,
    exposure: "public",
    constraints: {
      /*
        从 `SEARCH_DISPLAYS` 现推，不在这里重抄一份。

        重抄的代价不是多写几行，而是**加一种形态时后台看不到它**：那份字面量不会跟
        着变，而这个设置项照旧能保存 —— 于是新形态永远选不出来，也没有任何东西会报错。
      */
      options: SEARCH_DISPLAYS.map((display) => ({
        value: display.id,
        label: display.label,
        description: display.description,
      })),
    },
  },
  {
    key: "search.placeholder",
    group: "search",
    section: "search-box",
    label: "搜索提示",
    description:
      "呈现于搜索框中。可使用 {site.domain} 与 {site.title} 两个占位符。",
    control: "text",
    default: DEFAULT_SEARCH_PLACEHOLDER,
    exposure: "public",
    constraints: { maxLength: SEARCH_PLACEHOLDER_MAX },
  },
  {
    key: "search.rateUserEnabled",
    group: "search",
    section: "search-box",
    block: "rate",
    label: "限制每位访客的次数",
    description:
      "未登录时按设备计算，登录后按账号计算。超过后该访客暂时无法搜索。",
    control: "boolean",
    default: false,
    // 只在服务端参与判定，前台拿到的已经是判定结果（见 rate-limit.ts）。
    exposure: "protected",
  },
  {
    key: "search.rateUserLimit",
    group: "search",
    section: "search-box",
    block: "rate",
    label: "每分钟次数",
    description:
      "一次搜索记一次，以回车提交为准，与命中条数无关。",
    control: "number",
    default: DEFAULT_SEARCH_RATE_USER_LIMIT,
    exposure: "protected",
    constraints: { min: SEARCH_RATE_LIMIT_MIN, max: SEARCH_RATE_LIMIT_MAX },
  },
  {
    key: "search.rateIpEnabled",
    group: "search",
    section: "search-box",
    block: "rate",
    label: "限制单个网络出口",
    description:
      "同一个 IP 网段合并计算。以网段为准，不使用完整地址。",
    control: "boolean",
    default: false,
    exposure: "protected",
  },
  {
    key: "search.rateIpLimit",
    group: "search",
    section: "search-box",
    block: "rate",
    label: "每分钟次数",
    description:
      "默认值为每位访客档的三倍。一个出口可能对应一间办公室或一层楼的 NAT。",
    control: "number",
    default: DEFAULT_SEARCH_RATE_IP_LIMIT,
    exposure: "protected",
    constraints: { min: SEARCH_RATE_LIMIT_MIN, max: SEARCH_RATE_LIMIT_MAX },
  },
  {
    key: "search.rateServerEnabled",
    group: "search",
    section: "search-box",
    block: "rate",
    label: "限制整台服务器",
    description:
      "所有请求共用一个配额。本项限制的是请求总量。",
    control: "boolean",
    default: false,
    exposure: "protected",
  },
  {
    key: "search.rateServerLimit",
    group: "search",
    section: "search-box",
    block: "rate",
    label: "每分钟次数",
    description: "前两档各自合规的访客，其请求总量仍可能触及本档。",
    control: "number",
    default: DEFAULT_SEARCH_RATE_SERVER_LIMIT,
    exposure: "protected",
    constraints: { min: SEARCH_RATE_LIMIT_MIN, max: SEARCH_RATE_LIMIT_MAX },
  },
  {
    key: "search.historyEnabled",
    group: "search",
    section: "history",
    label: "记录搜索历史",
    description:
      "在访客的浏览器本地保存最近的搜索词，并呈现在搜索页上。停用后既有记录将被清除。",
    control: "boolean",
    default: DEFAULT_SEARCH_HISTORY_ENABLED,
    exposure: "public",
  },
  {
    key: "search.historyLimit",
    group: "search",
    section: "history",
    label: "保留条数",
    description: "搜索页最多呈现的历史条数。超出后最旧的一条被丢弃。",
    control: "select",
    // 存字符串 —— 见 `lib/settings/search.ts` 里 `pageSizeOf` 上面那段。
    default: String(DEFAULT_SEARCH_HISTORY_LIMIT),
    exposure: "public",
    constraints: {
      // `select` 的值从表单回来时是字符串，所以这里也得是字符串。
      options: SEARCH_HISTORY_LIMITS.map((limit) => ({
        value: String(limit),
        label: `${limit} 条`,
      })),
    },
  },
  {
    key: "search.notFoundTitle",
    group: "search",
    section: "not-found",
    label: "标题",
    description: "找不到页面时呈现的标题。",
    control: "text",
    default: DEFAULT_NOT_FOUND_TITLE,
    exposure: "public",
    constraints: { maxLength: 60 },
  },
  {
    key: "search.notFoundDescription",
    group: "search",
    section: "not-found",
    label: "说明",
    description: "标题下方的一句说明。留空则不呈现。",
    control: "text",
    default: DEFAULT_NOT_FOUND_DESCRIPTION,
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  {
    key: "search.notFoundSearch",
    group: "search",
    section: "not-found",
    label: "呈现搜索框",
    description: "在 404 页面上呈现搜索框。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "search.sort",
    group: "search",
    section: "search-misc",
    label: "结果排序",
    description: "搜索结果的排列依据。",
    control: "radio",
    default: DEFAULT_SEARCH_SORT,
    exposure: "public",
    constraints: {
      options: SEARCH_SORT_MODES.map((mode) => ({
        value: mode.id,
        label: mode.label,
        description: mode.description,
      })),
    },
  },
  {
    key: "search.matchScope",
    group: "search",
    section: "search-misc",
    label: "匹配范围",
    description: "一次搜索在哪些字段里找。",
    control: "radio",
    default: DEFAULT_SEARCH_MATCH_SCOPE,
    exposure: "public",
    constraints: {
      options: SEARCH_MATCH_SCOPES.map((scope) => ({
        value: scope.id,
        label: scope.label,
        description: scope.description,
      })),
    },
  },
  {
    key: "search.pageSize",
    group: "search",
    section: "search-misc",
    label: "每页条数",
    description: "搜索结果一次呈现多少条。「继续加载」每次再加这么多。",
    control: "select",
    default: String(DEFAULT_SEARCH_PAGE_SIZE),
    exposure: "public",
    constraints: {
      options: SEARCH_PAGE_SIZES.map((size) => ({
        value: String(size),
        label: `${size} 条`,
      })),
    },
  },

  /* ------------------------------- comments ------------------------------ */
  /*
    评论的设置全部是 `protected`，没有一个 `public`。

    `public` 的含义是「发布到浏览器」—— 它是公开页面批量读取时唯一的筛选条件。而这些
    值只是前台在**服务端**渲染时用来决定「显示表单还是显示『评论已关闭』」「这条评论
    打不打『审核中』徽标」的，客户端拿到的是渲染结果与几个 props，不是这些键本身。

    标成 `public` 不会立刻出错，但会把它们塞进每个访客的首屏载荷里，而那是收不回来的：
    一旦有组件开始依赖它，把它改回 `protected` 就得先改那个组件。同 `maintenance.enabled`。
  */
  {
    key: "comments.enabled",
    group: "comments",
    section: "general",
    label: "启用评论",
    description: "停用后，全站不再接受新评论，既有评论照常显示。",
    control: "boolean",
    default: true,
    exposure: "protected",
  },
  {
    key: "comments.moderation",
    group: "comments",
    section: "general",
    label: "审核策略",
    /*
      用单选列表而不是下拉：三档的区别全在那几句说明里，而「先发后审」与「不审核」
      光看标签是分不清的（两者的前台可见性完全一样，差别在新评论的初始状态）。
    */
    description: "新评论是否需要人工审核。",
    control: "radio",
    default: DEFAULT_COMMENT_MODERATION_MODE,
    exposure: "protected",
    constraints: {
      options: COMMENT_MODERATION_MODES.map((mode) => ({
        value: mode.id,
        label: mode.label,
        description: mode.description,
      })),
    },
  },
  {
    key: "comments.allowAnonymous",
    group: "comments",
    section: "participation",
    label: "允许匿名评论",
    description:
      "停用后只有登录用户能评论。匿名评论的昵称与邮箱始终必填，邮箱不会公开。",
    control: "boolean",
    default: true,
    exposure: "protected",
  },
  {
    key: "comments.whisperEnabled",
    group: "comments",
    section: "participation",
    label: "启用悄悄话",
    description:
      "登录用户可以发起仅其本人与站长可见的对话。停用后入口不再出现。",
    control: "boolean",
    default: true,
    exposure: "protected",
  },
  {
    key: "comments.limitDepth",
    group: "comments",
    section: "display",
    label: "限制回复层级",
    /*
      默认关着。理由：评论树的实际用途是「两个人把一个问题说清楚」，那种对话经常积累
      几十条来回，而层数上限恰好会在最需要继续的时候把它掐断 —— 表现还是「回复报错」，
      读者只会以为站点坏了。见 `settings/comments.ts` 里那一段。
    */
    description: "停用时回复可以任意嵌套。",
    control: "boolean",
    default: DEFAULT_COMMENT_LIMIT_DEPTH,
    exposure: "protected",
  },
  {
    key: "comments.maxDepth",
    group: "comments",
    section: "display",
    label: "最大回复层级",
    /*
      「0」是合法值，所以说明里要写清楚它是什么意思 —— 一个数值设置取到 0 时，读的人
      很容易以为那等于「不限」或者「没设置」，而在这里它恰好相反，是最严格的一档。
    */
    description: "0 表示回复平铺，不嵌套。",
    control: "number",
    default: DEFAULT_MAX_COMMENT_DEPTH,
    exposure: "protected",
    constraints: { min: MIN_COMMENT_DEPTH, max: MAX_COMMENT_DEPTH },
    // 只有打开了限制才显示 —— 关着的时候这个数是「不生效但已保存」的，
    // 摆在那里只会让人以为限制正开着。
    visibleWhen: { key: "comments.limitDepth", equals: true },
  },
  {
    key: "comments.pageSize",
    group: "comments",
    section: "display",
    label: "每段加载条数",
    description:
      "每次「加载更多」新增的顶层评论数。每棵对话的回复同时呈现。",
    control: "number",
    default: DEFAULT_COMMENT_PAGE_SIZE,
    exposure: "protected",
    constraints: { min: MIN_COMMENT_PAGE_SIZE, max: MAX_COMMENT_PAGE_SIZE },
  },
  /* ── 文件 → 媒体管理 ──────────────────────────────────────────────────
     ⚠️ 这一整页只有**一个**设置项（`control: "custom"`），它的值是整个策略的 JSON。

     ── 为什么不是四十个键 ──────────────────────────────────────────────────
     六个通道 × 七个字段 = 四十二条。做成四十二个设置键的话，注册表里会多出一整段
     同构的样板（每加一个通道要改七处），而且**「一键应用全部配置」那个 Toggle
     根本表达不出来** —— 它不是「某个键等于某个值」，而是「这些通道现在都按相册那套
     算，但各自的值还留着，关掉就恢复」。

     所以它走 `site.icons` 那条路：一个 JSON 值 + 页面里硬编码挂载的定制编辑器。
     形状在 `lib/settings/files.ts` 定义，读的那一侧是 `lib/services/media-policy.ts`，
     编辑界面是 `components/dashboard/media-policy-editor.tsx`。

     📌 这一页的视图由 `PANELS` 表里 `"files/media"` 那一条接管 —— 通用表单不会
     渲染它（一个只会显示「这段 JSON 有 N 个键」的占位框，不如交给定制组件）。
  */
  {
    key: "files.mediaPolicy",
    group: "files",
    section: "media",
    label: "上传策略",
    description:
      "每个上传通道的大小上限、格式白名单与黑名单，以及是否接收视频。",
    control: "custom",
    default: DEFAULT_POLICY,
    /*
      `protected` 而不是 `public`：这些值决定**服务端收不收这个文件**，
      前台不需要知道 —— 它只会照着自己那一份提示语行事（那句话由服务端算好递下去）。
    */
    exposure: "protected",
  },
  /* ── 文件 → 媒体扩展 ──────────────────────────────────────────────────
     与上面那一条同一套写法（一个 JSON 值 + 定制编辑器），理由也同一条。

     ⚠️ 但它与「媒体管理」管的是**两件不同的事**，不是一个东西的两半：
     那一条按 MIME 管媒体（图片、视频），候选是一张封闭的格式表；
     这一条按**扩展名**管媒体以外的一切，而那一头列不完，所以允许站主自己敲。

     📌 形状与收敛在 `lib/settings/extensions.ts`，判定在 `lib/media-extensions.ts`，
     编辑界面是 `components/dashboard/media-extension-editor.tsx`。
  */
  {
    key: "files.mediaExtensions",
    group: "files",
    section: "extensions",
    label: "扩展名名单",
    description:
      "后台上传与前台访客上传各一份白名单与黑名单。空白名单表示不限制。",
    control: "custom",
    default: DEFAULT_EXTENSION_POLICY,
    // 同 `files.mediaPolicy`：判定在服务端，前台不需要拿到名单本身。
    exposure: "protected",
  },
  {
    key: "comments.title",
    group: "comments",
    section: "copy",
    label: "评论区标题",
    control: "text",
    default: DEFAULT_COMMENT_COPY.title,
    exposure: "protected",
    constraints: { maxLength: 40, required: true },
  },
  {
    key: "comments.emptyText",
    group: "comments",
    section: "copy",
    label: "空评论区文案",
    description: "一条评论都还没有时呈现的文案。",
    control: "textarea",
    default: DEFAULT_COMMENT_COPY.emptyText,
    exposure: "protected",
    constraints: { maxLength: 120 },
  },
  {
    key: "comments.closedText",
    group: "comments",
    section: "copy",
    label: "评论关闭时的文案",
    description: "取代评论输入框呈现。",
    control: "text",
    default: DEFAULT_COMMENT_COPY.closedText,
    exposure: "protected",
    constraints: { maxLength: 120 },
  },
  {
    key: "comments.pendingNotice",
    group: "comments",
    section: "copy",
    label: "待审核提示",
    description: "提交后处于审核中时呈现给提交者的提示。",
    control: "textarea",
    default: DEFAULT_COMMENT_COPY.pendingNotice,
    exposure: "protected",
    constraints: { maxLength: 200 },
  },
  {
    key: "comments.anonymousNotice",
    group: "comments",
    section: "copy",
    label: "匿名提示",
    description: "匿名评论表单上关于邮箱的提示。",
    control: "text",
    default: DEFAULT_COMMENT_COPY.anonymousNotice,
    exposure: "protected",
    constraints: { maxLength: 120 },
  },

  /* -------------------------------- users -------------------------------- */
  {
    key: "users.allowRegistration",
    group: "users",
    section: "registration",
    label: "开放注册",
    description: "停用后，前台不再接受新账号注册。既有账号不受影响。",
    control: "boolean",
    default: true,
    // Public so the sign-in dialog can hide its register tab. A tab that is
    // guaranteed to fail is worse than no tab; the real gate is server-side.
    exposure: "public",
  },
  {
    key: "users.defaultRole",
    group: "users",
    section: "registration",
    label: "新账号默认角色",
    description: "注册成功后自动授予的角色。不追溯既有账号。",
    control: "select",
    default: "user",
    // Internal policy. The browser has no use for it — `registerAction` reads it
    // server-side — so it never leaves the server.
    exposure: "system",
    constraints: {
      options: [
        { value: "user", label: "订阅者（仅可阅读）" },
        { value: "editor", label: "编辑（可撰写并管理文章）" },
        { value: "admin", label: "管理员（完全控制）" },
      ],
    },
  },

  {
    key: "users.loginDialogEnabled",
    group: "users",
    section: "misc",
    label: "启用登录窗",
    description:
      "打开后，站内的登录与注册在弹出窗口中完成；关闭后，全部登录在独立登录页进行。",
    control: "boolean",
    default: true,
    exposure: "public",
  },

  /*
    「信息辅助验证」的失败提示。

    本轮只做提示语一项。该验证方式本身尚未实现，因此此处不设开关：节里只有一句话
    可改，摆一个控制不了任何东西的开关只会让人以为该处有功能。

    `exposure: "public"` 与 `users.loginDialogEnabled` 同一理由：该句显示在找回密码
    流程页上，属于访客界面，需要能被前台读到。
  */
  {
    key: ASSIST_VERIFY_SETTING_KEYS.failureMessage,
    group: "users",
    section: "assist-verify",
    label: "验证失败提示",
    description:
      "找回密码时选择「信息辅助验证」后显示的提示语。该验证方式尚未实现，本项仅决定提示内容。",
    control: "textarea",
    default: ASSIST_VERIFY_DEFAULTS.failureMessage,
    exposure: "public",
    constraints: { maxLength: 200, required: true },
  },

  /* ------------------------------- security ------------------------------ */
  /*
    ══════════════════════════════════════════════════════════════════════════
      隐私与安全性
    ══════════════════════════════════════════════════════════════════════════

    ── 全部是 `protected`，没有一个 `public` ────────────────────────────────
    与 `maintenance.enabled` 同一条理由：这些值**决定服务端的行为**，前台不需要知道
    「站点的验证码配了几家」或者「评论的阈值是几分」。siteKey 不是秘密，但它也没有
    必要广播到每一页的载荷里 —— 渲染验证控件时由服务端把它作为 prop 递下去就够。

    ── 键名从 `lib/security/settings.ts` 来，不在这里重写 ───────────────────
    服务端读设置（`policy.ts`）与这里写设置项必须指向**同一个键**。这里重写一遍的话，
    改键名时只改一处，症状是「后台能存、前台上报的那个键没人读」—— 保存看起来成功了。

    ── 配置项收在各自的开关下面 ────────────────────────────────────────────
    总开关关着时看不见提供方、密钥与入口开关；评分关着时看不见阈值。理由与
    `posts.newBadgeTrailing` 那里一样：开关关着时那一项没有意义，摆在那里只会让人
    以为它在起作用。
  */

  {
    key: SECURITY_SETTING_KEYS.captchaEnabled,
    group: "security",
    section: "captcha",
    label: "启用人机验证",
    /*
      出厂**关着**是刻意的：出厂时没有配置任何提供方，所以「开着但不校验」与「关着」
      行为完全一样，区别只在站主会不会以为站点被保护了。见 `lib/security/settings.ts`。
    */
    description:
      "总开关。停用时各入口开关均不生效，访客也不会被要求验证。",
    control: "boolean",
    default: SECURITY_DEFAULTS.captchaEnabled,
    exposure: "protected",
  },
  {
    key: SECURITY_SETTING_KEYS.providers,
    group: "security",
    section: "captcha",
    label: "验证服务与优先级",
    /*
      一句话说清「第一项就是默认首选」，因为那正是这个控件与多选框的区别 ——
      不说的话，看到一列可勾选的东西的人不会想到顺序有意义。
    */
    description:
      "选择要启用的服务，用上下按钮调整顺序。排在最前面的优先使用，不可用时自动切换至下一项。",
    control: "sortable-list",
    default: [...SECURITY_DEFAULTS.providers],
    exposure: "protected",
    constraints: {
      // 上限就是目录里有几家 —— 加一家提供方时它自动跟着变。
      maxItems: CAPTCHA_PROVIDERS.length,
      options: CAPTCHA_PROVIDERS.map((provider) => ({
        value: provider.id,
        label: provider.label,
        description: provider.description,
      })),
    },
    visibleWhen: { key: SECURITY_SETTING_KEYS.captchaEnabled, equals: true },
  },
  /*
    三家的公钥与密钥，从目录**循环生成**，而且**一家挨着一家**。

    ══════════════════════════════════════════════════════════════════════════
      为什么是成对的，而不是「三个公钥一排、三个密钥一排」
    ══════════════════════════════════════════════════════════════════════════
    站主指出的：Site Key 与它对应的 Secret 是**同一件东西的两半**，配置时也总是一起
    填（在 Cloudflare 后台同一个页面上下两行）。分成两组的话，填的时候要在两处之间
    来回跳，而两边都用「Turnstile …」开头 —— 很容易把 B 家的密钥填进 A 家那一行。

    顺序由**目录的顺序**决定，所以这里用 `flatMap` 而不是两次 `map`：一户两行，是
    「这家提供方需要填什么」这件事的自然形状。加一家提供方仍然是加目录里的一条。

    ── 两半的 exposure 不同，那是刻意的 ────────────────────────────────────
    公钥是 `protected`（后台读得到、不必给前台）；密钥是 `private`，而且理由更硬 ——
    它一旦离开服务端就等于泄露。真正保证它不外流的是 `SECRET_CONTROLS` 那四处
    （见那个常量上的说明），以及设置页在把 `settings` 交给客户端组件之前的抹除；
    exposure 本身只在公开读路径上被强制执行。
  */
  ...CAPTCHA_PROVIDERS.flatMap((provider): SettingDescriptor[] => [
    {
      key: provider.siteKeySetting,
      group: "security",
      section: "captcha",
      label: provider.siteKeyLabel,
      description: provider.siteKeyDescription,
      control: "text",
      default: "",
      exposure: "protected",
      constraints: { maxLength: 200 },
      visibleWhen: {
        key: SECURITY_SETTING_KEYS.captchaEnabled,
        equals: true,
      },
    },
    {
      key: provider.secretSetting,
      group: "security",
      section: "captcha",
      label: provider.secretLabel,
      description: provider.secretDescription,
      control: "secret",
      default: "",
      exposure: "private",
      constraints: { maxLength: 200 },
      visibleWhen: {
        key: SECURITY_SETTING_KEYS.captchaEnabled,
        equals: true,
      },
    },
  ]),
  {
    key: SECURITY_SETTING_KEYS.silent,
    group: "security",
    section: "captcha",
    label: "优先使用静默验证",
    /*
      说清「对有静默档的服务才有影响」—— 极验没有无感档，打开这一项对它不起作用。
      不说明的话，站主会以为勾了就万事大吉，然后在极验那一侧看到用户仍要滑动。
    */
    description:
      "支持的验证服务将尽量不要求访客操作。没有静默模式的服务不适用。",
    control: "boolean",
    default: SECURITY_DEFAULTS.silent,
    exposure: "protected",
    visibleWhen: { key: SECURITY_SETTING_KEYS.captchaEnabled, equals: true },
  },
  {
    key: SECURITY_SETTING_KEYS.allowWhenUnavailable,
    group: "security",
    section: "captcha",
    label: "验证服务都不可用时放行",
    /*
      这一项默认关着，而它的说明必须写清后果 —— 打开它等于承认「把服务打挂」
      是一条可行的路。这是这个组里唯一一个「打开会变弱」的开关，值得说透。
    */
    description:
      "停用时，所有验证服务均不可达将拦下提交。启用后放行：验证服务不可用即可绕过验证。",
    control: "boolean",
    default: SECURITY_DEFAULTS.allowWhenUnavailable,
    exposure: "protected",
    visibleWhen: { key: SECURITY_SETTING_KEYS.captchaEnabled, equals: true },
  },
  ...PROTECTED_FEATURES.map((feature): SettingDescriptor => ({
    key: feature.enabledSetting,
    group: "security",
    section: "captcha",
    label: `${feature.label}时验证`,
    description: feature.description,
    control: "boolean",
    default: false,
    exposure: "protected",
    visibleWhen: { key: SECURITY_SETTING_KEYS.captchaEnabled, equals: true },
  })),

  {
    key: SECURITY_SETTING_KEYS.riskEnabled,
    group: "security",
    section: "risk",
    label: "启用风险评估",
    /*
      「与上面那些开关相互独立」这句话必须写。站主原话里把这个功能叫「智能强制验证」，
      而它的用法正是「入口开关全关掉、只靠分数挡人」—— 不说的话没人会想到那样配。
    */
    description:
      "按访客的历史行为评分，分数低的访客在各入口被强制验证。与入口开关相互独立，入口全部停用时仍然生效。",
    control: "boolean",
    default: SECURITY_DEFAULTS.riskEnabled,
    exposure: "protected",
  },
  ...PROTECTED_FEATURES.map((feature): SettingDescriptor => ({
    key: feature.thresholdSetting,
    group: "security",
    section: "risk",
    label: `${feature.label}的阈值`,
    description: "分数低于阈值时该入口强制验证，无论入口开关是否启用。",
    control: "number",
    default: feature.thresholdFallback,
    exposure: "protected",
    constraints: { min: MIN_RISK_THRESHOLD, max: MAX_RISK_THRESHOLD },
    visibleWhen: { key: SECURITY_SETTING_KEYS.riskEnabled, equals: true },
  })),

  {
    key: SECURITY_SETTING_KEYS.logEnabled,
    group: "security",
    section: "log",
    label: "记录行为日志",
    /*
      出厂**开着**（与总开关相反）：它只记录，不制造「已经被保护」的错觉。
      另外它也是评分的数据来源 —— 关掉它等于把评分的基础抽掉，所以要说明。
    */
    description:
      "记录与评估所依据的行为。停用后不再产生新记录，风险评估将失去依据；既有记录保留至过期。",
    control: "boolean",
    default: SECURITY_DEFAULTS.logEnabled,
    exposure: "protected",
  },

  /* ------------------------------- 邮箱验证 ------------------------------- */
  /*
    📌 这十条都是 `exposure: "protected"`（密码那条是 `private`），不是 `public`：
    它们描述的是**这台服务器怎么发信**，与访客无关，把它播给前台等于把内部配置
    摊在浏览器里。

    ⚠️ 四个开关出厂全关，与「SMTP 一项都没配」是配套的：没配的时候「开着验证」与
    「关着」行为一样，而一个写着「已启用」的开关会让站主以为那件事在生效。
  */
  {
    key: SECURITY_SETTING_KEYS.emailHost,
    group: "security",
    section: "email",
    label: "SMTP 服务器",
    description: "发送验证邮件的服务器地址。",
    control: "text",
    default: SECURITY_DEFAULTS.emailHost,
    exposure: "protected",
    constraints: { maxLength: 200 },
  },
  {
    key: SECURITY_SETTING_KEYS.emailPort,
    group: "security",
    section: "email",
    label: "端口",
    description: "SMTP 服务器的端口。587 通常配 STARTTLS，465 配隐式 TLS。",
    control: "number",
    default: SECURITY_DEFAULTS.emailPort,
    exposure: "protected",
    constraints: { min: 1, max: 65535 },
  },
  {
    key: SECURITY_SETTING_KEYS.emailSecure,
    group: "security",
    section: "email",
    label: "隐式 TLS",
    description: "连接建立时即加密。端口 465 时启用，587 时停用。",
    control: "boolean",
    default: SECURITY_DEFAULTS.emailSecure,
    exposure: "protected",
  },
  {
    key: SECURITY_SETTING_KEYS.emailUser,
    group: "security",
    section: "email",
    label: "账户",
    description: "登录 SMTP 服务器使用的账户名。",
    control: "text",
    default: SECURITY_DEFAULTS.emailUser,
    exposure: "protected",
    constraints: { maxLength: 200 },
  },
  {
    key: SECURITY_SETTING_KEYS.emailPassword,
    group: "security",
    section: "email",
    label: "密码",
    description: "登录 SMTP 服务器使用的密码。保存之后不再显示。",
    control: "secret",
    default: SECURITY_DEFAULTS.emailPassword,
    exposure: "private",
    constraints: { maxLength: 200 },
  },
  {
    key: SECURITY_SETTING_KEYS.emailFrom,
    group: "security",
    section: "email",
    label: "发件人",
    description: "收件人看到的发件人地址。留空时使用「账户」的取值。",
    control: "text",
    default: SECURITY_DEFAULTS.emailFrom,
    exposure: "protected",
    constraints: { maxLength: 200 },
  },
  {
    key: SECURITY_SETTING_KEYS.emailVerifyOnRegister,
    group: "security",
    section: "email",
    label: "注册时验证",
    description: "注册之后向填写的邮箱发送一封验证邮件。",
    control: "boolean",
    default: SECURITY_DEFAULTS.emailVerifyOnRegister,
    exposure: "protected",
  },
  {
    key: SECURITY_SETTING_KEYS.emailVerifyOnReset,
    group: "security",
    section: "email",
    label: "找回密码时验证",
    description: "找回密码时向邮箱发送一封验证邮件。",
    control: "boolean",
    default: SECURITY_DEFAULTS.emailVerifyOnReset,
    exposure: "protected",
  },
  {
    key: SECURITY_SETTING_KEYS.emailVerifyOnChange,
    group: "security",
    section: "email",
    label: "更改邮箱时验证",
    description: "更换邮箱地址时向新地址发送一封验证邮件。",
    control: "boolean",
    default: SECURITY_DEFAULTS.emailVerifyOnChange,
    exposure: "protected",
  },
  {
    key: SECURITY_SETTING_KEYS.emailRequireOnRegister,
    group: "security",
    section: "email",
    label: "强制注册时验证",
    /*
      ⚠️ 这一句要说清它与上面「注册时验证」的**程度差别** —— 两个开关挨着放、名字又像，
      不写明白的话站主会以为它们是同一件事的两个说法。
    */
    description:
      "注册后须先完成邮箱验证，方可使用账号的完整功能。严格程度高于「注册时验证」，后者仅决定是否发送验证邮件。",
    control: "boolean",
    default: SECURITY_DEFAULTS.emailRequireOnRegister,
    exposure: "protected",
  },

  /*
    自助找回密码的四项流程参数，收在「找回密码时验证」下面：开关关着时无意义。

    位数与有效期是一对：位数越多、有效期越短，在线穷举的窗口越小，而用户要抄的
    字符越多。错误次数上限是该链路唯一一道针对「码被猜」的闸，不可省略。
  */
  {
    key: SECURITY_SETTING_KEYS.emailRecoveryCodeLength,
    group: "security",
    section: "email",
    label: "验证码位数",
    description: "找回密码时邮件中验证码的字符个数。",
    control: "number",
    default: SECURITY_DEFAULTS.emailRecoveryCodeLength,
    exposure: "protected",
    constraints: { min: 4, max: 8 },
    visibleWhen: { key: SECURITY_SETTING_KEYS.emailVerifyOnReset, equals: true },
  },
  {
    key: SECURITY_SETTING_KEYS.emailRecoveryCodeTtlSeconds,
    group: "security",
    section: "email",
    label: "验证码有效期",
    description: "验证码从发出起可以使用的时长，单位为秒。",
    control: "number",
    default: SECURITY_DEFAULTS.emailRecoveryCodeTtlSeconds,
    exposure: "protected",
    constraints: { min: 60, max: 3600 },
    visibleWhen: { key: SECURITY_SETTING_KEYS.emailVerifyOnReset, equals: true },
  },
  {
    key: SECURITY_SETTING_KEYS.emailRecoveryTicketTtlSeconds,
    group: "security",
    section: "email",
    label: "验证通过后的操作时限",
    description: "身份验证通过后，可以继续设置新密码的时长，单位为秒。",
    control: "number",
    default: SECURITY_DEFAULTS.emailRecoveryTicketTtlSeconds,
    exposure: "protected",
    constraints: { min: 60, max: 3600 },
    visibleWhen: { key: SECURITY_SETTING_KEYS.emailVerifyOnReset, equals: true },
  },
  {
    key: SECURITY_SETTING_KEYS.emailRecoveryMaxAttempts,
    group: "security",
    section: "email",
    label: "验证码错误次数上限",
    description: "验证码连续输错的次数达到该值时失效，需要重新申请。",
    control: "number",
    default: SECURITY_DEFAULTS.emailRecoveryMaxAttempts,
    exposure: "protected",
    constraints: { min: 1, max: 20 },
    visibleWhen: { key: SECURITY_SETTING_KEYS.emailVerifyOnReset, equals: true },
  },

  /*
    「验证码重发限制」与其下方的间隔。

    间隔摆在开关下面，与本页其余配置项同一规矩：关闭时该项无意义。
    语义：开关开启时，找回密码第二步提供「重新发送」，两次之间至少隔该间隔；
    关闭时不提供重发入口，服务端也拒绝该动作。

    该间隔取代本链路上的 60 秒通用冷却（取代，不取更严的一侧）。取更严的话，
    出厂 30 秒永远不生效，本项就成了改了看不出差别的假开关；同理，站主把间隔
    调到 90 秒也不会有任何效果。每日 5 封的上限不受影响。
  */
  {
    key: SECURITY_SETTING_KEYS.emailResendEnabled,
    group: "security",
    section: "email",
    label: "验证码重发限制",
    description:
      "找回密码时允许重新发送验证码，两次重发之间按下面的间隔等待。关闭后不提供重发。",
    control: "boolean",
    default: SECURITY_DEFAULTS.emailResendEnabled,
    exposure: "protected",
    visibleWhen: { key: SECURITY_SETTING_KEYS.emailVerifyOnReset, equals: true },
  },
  {
    key: SECURITY_SETTING_KEYS.emailRecoveryResendIntervalSeconds,
    group: "security",
    section: "email",
    label: "邮箱验证码重发间隔",
    description: "两次重新发送之间需要等待的秒数。",
    control: "number",
    default: SECURITY_DEFAULTS.emailRecoveryResendIntervalSeconds,
    exposure: "protected",
    constraints: { min: 10, max: 3600 },
    visibleWhen: { key: SECURITY_SETTING_KEYS.emailResendEnabled, equals: true },
  },

  /*
    ── 外链检测 ────────────────────────────────────────────────────────────

    ⚠️ 这一组**默认关着**。它改变的是每一次点击外链的结果，而一个站主没打开过的站
    不该在用户点第一个外链时撞上一个中转页。

    ── 白名单排在前 ────────────────────────────────────────────────────────
    与判定的优先顺序一致：两个名单都命中的域名放行。摆在前面的那一个应当是赢的那一个
    —— 反过来摆的话，站主看到的是「我明明把它加进白名单了，怎么还是被拦」。
  */
  {
    key: SECURITY_SETTING_KEYS.outboundEnabled,
    group: "security",
    section: "outbound",
    label: "启用外链检测",
    description:
      "打开后，站内指向其它站点的链接会在新标签页里先经过本站的中转页。同一个域名每次都会检查。",
    control: "boolean",
    default: SECURITY_DEFAULTS.outboundEnabled,
    exposure: "protected",
  },
  {
    key: SECURITY_SETTING_KEYS.outboundWhitelist,
    group: "security",
    section: "outbound",
    label: "豁免的域名",
    /*
      一句话说清它与下面那个名单的优先关系 —— 那正是「白名单优先」这条规则的界面
      落点，不说的话站主会以为两个名单是互斥的。
    */
    description:
      "一行一个。这里的域名直接跳转。同一个域名同时出现在两个名单里时，以这一份为准。",
    control: "textarea",
    default: SECURITY_DEFAULTS.outboundWhitelist,
    exposure: "protected",
    constraints: { maxLength: 4000 },
  },
  {
    key: SECURITY_SETTING_KEYS.outboundBlacklist,
    group: "security",
    section: "outbound",
    label: "拦截的域名",
    description:
      "一行一个。进入这些域名的链接会显示安全提示，而不是继续跳转。",
    control: "textarea",
    default: SECURITY_DEFAULTS.outboundBlacklist,
    exposure: "protected",
    constraints: { maxLength: 4000 },
  },

  /* 位置服务 */
  /*
    位置服务的两个设置项。

    「启用集成定位」是页面级总开关：未启用时，位置服务页盖蒙版并显示启用提示。
    授权记录用 `custom` 控件：通用渲染器表达不了「每个 App × 每种能力 × 结果」的
    清单，页面由静态路由 `/dashboard/settings/security/location` 接管。
  */
  {
    key: LOCATION_SETTING_KEYS.enabled,
    group: "security",
    section: "location",
    label: "启用集成定位",
    description: "启用后，位置服务页可申请浏览器定位与地图数据。",
    control: "boolean",
    default: DEFAULT_LOCATION_ENABLED,
    exposure: "protected",
  },
  {
    key: LOCATION_SETTING_KEYS.grants,
    group: "security",
    section: "location",
    label: "定位授权记录",
    description: "记录各 App 对定位与地图能力的授权结果。",
    control: "custom",
    default: [],
    exposure: "protected",
    seed: false,
  },

  /* --------------------------------- apps -------------------------------- */
  /*
    六个可选 App 的设置项。

    ── 全部默认关闭 ────────────────────────────────────────────────────────
    `enabled` 一律 false。这批功能的定位是「默认关闭、由站主按需启用」，装好一个新
    站点之后，前台不该突然多出一个播放器或一串纪念日效果。

    子项默认值分两类
    搜索与内容呈现默认打开：站主启用 App 时，希望功能立刻可用。会改变页面观感的项
    默认保守：全站浮窗与 0 级纪念日效果默认关闭，需要站主在同一页显式打开。

    ── 全部 `public` ───────────────────────────────────────────────────────
    这些开关决定前台画什么、搜索里出现什么，所以前台必须读得到。它们不含任何敏感
    信息 —— 与之相对，凭据一类的东西在 `protected` 或 `private`，见身份中心那几节。
  */
  {
    key: "apps.music.enabled",
    group: "apps",
    section: "music",
    block: "enable",
    label: `启用「${APP_NAMES.music}」`,
    description: "启用后，前台可以播放音乐。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.music.searchApp",
    group: "apps",
    section: "music",
    block: "search",
    label: "在搜索中显示 App",
    description: `${APP_NAMES.music}自身作为一条搜索结果出现。`,
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.music.searchContent",
    group: "apps",
    section: "music",
    block: "search",
    label: "在搜索中显示内容",
    description: "曲目、歌单等 App 内的内容参与搜索。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.music.homePanel",
    group: "apps",
    section: "music",
    block: "display",
    label: "在首页显示面板",
    description: "首页呈现一个可直接播放的面板。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.music.sitePlayer",
    group: "apps",
    section: "music",
    block: "display",
    label: "在全站显示播放器",
    description: "离开首页后播放器仍留在页面上，切换页面不中断播放。",
    control: "boolean",
    default: false,
    exposure: "public",
  },

  {
    key: "apps.monument.enabled",
    group: "apps",
    section: "monument",
    block: "enable",
    label: `启用「${APP_NAMES.monument}」`,
    description: "启用后，前台可以显示纪念日。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.monument.searchApp",
    group: "apps",
    section: "monument",
    block: "search",
    label: "在搜索中显示 App",
    description: `${APP_NAMES.monument}自身作为一条搜索结果出现。`,
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.monument.searchContent",
    group: "apps",
    section: "monument",
    block: "search",
    label: "在搜索中显示内容",
    description: "纪念日及其说明参与搜索。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.monument.homeCapsule",
    group: "apps",
    section: "monument",
    block: "display",
    label: "在首页显示胶囊浮窗",
    description: "首页呈现一个可展开的胶囊，显示最近的纪念日。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.monument.siteCapsule",
    group: "apps",
    section: "monument",
    block: "display",
    label: "在全站显示胶囊浮窗",
    description: "离开首页后胶囊仍留在页面上。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.monument.homeEffect",
    group: "apps",
    section: "monument",
    block: "display",
    label: "在首页应用 0 级纪念日效果",
    description: "首页在 0 级纪念日当天套用「0 级纪念日效果」所选项。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.monument.siteEffect",
    group: "apps",
    section: "monument",
    block: "display",
    label: "在全站应用 0 级纪念日效果",
    description: "全站在 0 级纪念日当天套用「0 级纪念日效果」所选项。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.monument.effect",
    group: "apps",
    section: "monument",
    block: "display",
    label: "0 级纪念日效果",
    description: "0 级纪念日当天，页面呈现的方式。",
    control: "radio",
    default: "none",
    exposure: "public",
    constraints: {
      options: [
        {
          value: "none",
          label: "无效果",
          description: "页面照常呈现。",
        },
        {
          value: "desaturate",
          label: "降低饱和度",
          description: "画面的颜色变淡，变化程度可调。",
        },
        {
          value: "mono",
          label: "单色调",
          description: "画面呈现为灰度。",
        },
      ],
    },
  },
  {
    key: "apps.monument.desaturation",
    group: "apps",
    section: "monument",
    block: "display",
    label: "降低饱和度",
    description: "0 不改变画面，100 呈现为灰度。",
    control: "number-slider",
    default: 50,
    exposure: "public",
    constraints: {
      min: 0,
      max: 100,
      step: 1,
      presets: [10, 25, 50, 75],
      unit: "%",
    },
    /*
      只在选了「降低饱和度」时出现。

      两种效果都要它 —— 单色调是 100 的极端情况，那时这一项没有意义，所以
      条件里没有它。这与「隐藏的字段不提交、已存的值原样留着」是同一条：
      从「单色调」切回「降低饱和度」时，之前拖到的那个数还在。
    */
    visibleWhen: { key: "apps.monument.effect", equals: "desaturate" },
  },
  {
    key: "apps.monument.effectDuration",
    group: "apps",
    section: "monument",
    block: "display",
    label: "纪念日效果持续时间",
    description: "效果持续多久，以及这期间是否允许操作页面。",
    control: "radio",
    default: "always",
    exposure: "public",
    constraints: {
      options: [
        {
          value: "always",
          label: "全天访问生效",
          description: "当天每一次访问都套用效果。",
        },
        {
          value: "ten-seconds-lock",
          label: "仅 10 秒并控制屏幕",
          description: "只呈现 10 秒，这期间暂时不接受操作。",
        },
        {
          value: "ten-seconds",
          label: "仅 10 秒",
          description: "只呈现 10 秒，页面始终可以操作。",
        },
      ],
    },
    /*
      两种改画面的效果都要它；「无效果」时这一项没有意义，所以用集合判断 ——
      一个字段只能有一个 `visibleWhen`，等值判断表达不了两个取值。
    */
    visibleWhen: {
      key: "apps.monument.effect",
      in: ["desaturate", "mono"],
    },
  },
  {
    key: "apps.monument.style",
    group: "apps",
    section: "monument",
    block: "theme",
    label: "显示样式",
    description: "纪念日在前台的呈现形态。",
    control: "radio",
    default: "capsule",
    exposure: "public",
    constraints: {
      options: [
        {
          value: "capsule",
          label: "顶部胶囊浮窗",
          description: "固定在页面顶部，可展开。",
        },
        {
          value: "toast",
          label: "轻提示",
          description: "从角落浮出，一段时间后自动消失。",
        },
        {
          value: "banner",
          label: "横幅区",
          description: "占据页面顶部的一条横幅。",
        },
      ],
    },
  },

  {
    key: "apps.travel.enabled",
    group: "apps",
    section: "travel",
    block: "enable",
    label: `启用「${APP_NAMES.travel}」`,
    description: "启用后，前台可以查看旅迹与见证。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.travel.publicPath",
    group: "apps",
    section: "travel",
    block: "path",
    label: "公开地址",
    description:
      "旅闻纪行在前台的根地址，例如 /travel。只能是一段小写路径，不能与保留前缀、页面地址或另一个 App 的根地址冲突。",
    control: "text",
    default: "/travel",
    exposure: "public",
    constraints: { maxLength: 80 },
  },
  {
    key: "apps.travel.ticketSectionTitle",
    group: "apps",
    section: "travel",
    block: "ticket",
    label: "车票列表标题",
    description: "列表页车票区块的标题。",
    control: "text",
    default: "大地纪行",
    exposure: "public",
    constraints: { maxLength: 80 },
  },
  {
    key: "apps.travel.nextStopLabel",
    group: "apps",
    section: "travel",
    block: "aside",
    label: "下一站标签",
    description: "详情页右侧「下一站」区块的标签文字。留空则不显示该区块。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "apps.travel.nextStopValue",
    group: "apps",
    section: "travel",
    block: "aside",
    label: "下一站数值",
    description: "「下一站」标签旁的文字，例如目的地名称。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 120 },
  },
  {
    key: "apps.travel.nextStopImage",
    group: "apps",
    section: "travel",
    block: "aside",
    label: "右侧自定义图片",
    description: "详情页右侧的图片。留空则不显示。",
    control: "image",
    default: "",
    exposure: "public",
  },
  {
    key: "apps.travel.nextStopPrimaryTitle",
    group: "apps",
    section: "travel",
    block: "aside",
    label: "主目的地标题",
    description:
      "列表页看板右侧第一张目的地卡片的标题。留空时回退到「下一站数值」。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 120 },
  },
  {
    key: "apps.travel.nextStopPrimaryCaption",
    group: "apps",
    section: "travel",
    block: "aside",
    label: "主目的地副标题",
    description: "第一张目的地卡片标题下的说明，例如距离或出发日期。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  {
    key: "apps.travel.nextStopSecondaryTitle",
    group: "apps",
    section: "travel",
    block: "aside",
    label: "次目的地标题",
    description: "第二张目的地卡片的标题。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 120 },
  },
  {
    key: "apps.travel.nextStopSecondaryCaption",
    group: "apps",
    section: "travel",
    block: "aside",
    label: "次目的地副标题",
    description: "第二张目的地卡片标题下的说明，例如距离或出发日期。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: { maxLength: 200 },
  },

  {
    key: "apps.travel.heroEyebrow",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "眉题",
    description: "列表页顶部的第一行小字。可使用 {year} 占位符。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.eyebrow,
    exposure: "public",
    constraints: { maxLength: 120 },
  },
  {
    key: "apps.travel.heroTitle",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "主标题",
    description: "列表页顶部的主标题。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.title,
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  {
    key: "apps.travel.heroDescription",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "说明",
    description: "年份进度下方的说明。可使用 {daysPassed} 与 {daysLeft} 占位符。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.description,
    exposure: "public",
    constraints: { maxLength: 300 },
  },
  {
    key: "apps.travel.heroBackground",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "顶部背景图",
    description: "列表页顶部的背景图。留空则不设置背景。",
    control: "image",
    default: DEFAULT_TRAVEL_HERO.background,
    exposure: "public",
  },
  {
    key: "apps.travel.heroBoardLabel",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "看板标签",
    description: "统计看板左上角的标签文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.boardLabel,
    exposure: "public",
    constraints: { maxLength: 60 },
  },
  {
    key: "apps.travel.heroBoardCaption",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "看板副标题",
    description: "统计看板标签旁的辅助文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.boardCaption,
    exposure: "public",
    constraints: { maxLength: 120 },
  },
  {
    key: "apps.travel.heroBoardNote",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "看板尾注",
    description: "统计看板底部的说明文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.boardNote,
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  {
    key: "apps.travel.heroStatTicketsLabel",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "旅程统计标签",
    description: "统计看板里「段旅程」该项的标签文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.statTicketsLabel,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "apps.travel.heroStatRegionsLabel",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "地区统计标签",
    description: "统计看板里「个地区」该项的标签文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.statRegionsLabel,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "apps.travel.heroStatCountriesLabel",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "国家统计标签",
    description: "统计看板里「个国家或地区」该项的标签文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.statCountriesLabel,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "apps.travel.heroShowBoard",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "显示统计看板",
    description: "关闭后列表页不显示统计看板整块。",
    control: "boolean",
    default: DEFAULT_TRAVEL_HERO.showBoard,
    exposure: "public",
  },
  {
    key: "apps.travel.heroShowProgress",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "显示年份进度",
    description: "显示进度条与「今年已过」该项天数说明。",
    control: "boolean",
    default: DEFAULT_TRAVEL_HERO.showProgress,
    exposure: "public",
  },
  {
    key: "apps.travel.heroShowStats",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "显示统计数值",
    description: "显示旅程、地区与国家三组统计数值。",
    control: "boolean",
    default: DEFAULT_TRAVEL_HERO.showStats,
    exposure: "public",
  },

  {
    key: "apps.travel.heroTrackLabel",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "银轨铺设标签",
    description: "统计看板里「银轨铺设」一行的标签文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.trackLabel,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "apps.travel.heroTrackValue",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "银轨铺设数值",
    description: "银轨铺设标签旁显示的值，例如 23,500km。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.trackValue,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "apps.travel.heroPlanetsLabel",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "已解锁星球标题",
    description: "统计看板里星球标签组的标题文字。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.planetsLabel,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: "apps.travel.heroPlanets",
    group: "apps",
    section: "travel",
    block: "hero",
    label: "已解锁星球标签组",
    description:
      "统计看板里显示的星球标签，逗号分隔；页面设计面板支持逐项添加、移除与拖拽排序。留空则不显示标签组。",
    control: "text",
    default: DEFAULT_TRAVEL_HERO.planets,
    exposure: "public",
    constraints: { maxLength: 300 },
  },

  {
    key: "apps.travel.searchApp",
    group: "apps",
    section: "travel",
    block: "search",
    label: "在搜索中显示 App",
    description: `${APP_NAMES.travel}自身作为一条搜索结果出现。`,
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.travel.searchContent",
    group: "apps",
    section: "travel",
    block: "search",
    label: "在搜索中显示内容",
    description: "旅迹与见证参与搜索。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.liveText.enabled",
    group: "apps",
    section: "live-text",
    block: "enable",
    label: "启用 Live Text",
    description: "启用后，前台可以显示与浏览一言。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.liveText.searchApp",
    group: "apps",
    section: "live-text",
    block: "search",
    label: "在搜索中显示 App",
    description: "Live Text 自身作为一条搜索结果出现。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.liveText.searchContent",
    group: "apps",
    section: "live-text",
    block: "search",
    label: "在搜索中显示内容",
    description: "一言及其详情参与搜索。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.liveText.homeScreen",
    group: "apps",
    section: "live-text",
    block: "feature",
    label: "在首页屏幕显示 Live Text",
    description: "首页呈现一块持续轮转的短文本。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.liveText.openDetail",
    group: "apps",
    section: "live-text",
    block: "feature",
    label: "Live Text 支持打开为详情",
    description: "点击一言可展开详情。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.outline.enabled",
    group: "apps",
    section: "outline",
    block: "enable",
    label: "启用 Outline",
    description: "启用后，前台可以显示文章大纲。",
    control: "boolean",
    default: false,
    exposure: "public",
  },

  {
    key: "apps.romance.enabled",
    group: "apps",
    section: "romance",
    block: "enable",
    label: `启用「${APP_NAMES.romance}」`,
    description: "启用后，前台可以查看收藏记录。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.romance.publicPath",
    group: "apps",
    section: "romance",
    block: "path",
    label: "公开地址",
    description:
      "浪漫绮绘在前台的根地址，例如 /romance。只能是一段小写路径，不能与保留前缀、页面地址或另一个 App 的根地址冲突。",
    control: "text",
    default: "/romance",
    exposure: "public",
    constraints: { maxLength: 80 },
  },
  {
    key: "apps.romance.searchApp",
    group: "apps",
    section: "romance",
    block: "search",
    label: "在搜索中显示 App",
    description: `${APP_NAMES.romance}自身作为一条搜索结果出现。`,
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.romance.searchContent",
    group: "apps",
    section: "romance",
    block: "search",
    label: "在搜索中显示内容",
    description: "收藏记录参与搜索。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "apps.romance.categories",
    group: "apps",
    section: "romance",
    block: "feature",
    label: "启用功能",
    description: "要收录的内容分类。未选择的分类不在前台呈现。",
    control: "checkbox-list",
    default: ["movie", "novel", "anime", "game"],
    exposure: "public",
    constraints: {
      options: [
        { value: "movie", label: "影视" },
        { value: "novel", label: "小说" },
        { value: "anime", label: "动漫" },
        { value: "game", label: "游戏" },
      ],
    },
  },
  {
    key: "apps.romance.tags",
    group: "apps",
    section: "romance",
    block: "feature",
    label: "启用「标签」",
    description:
      "每条记录可以附加的标签。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.romance.rating",
    group: "apps",
    section: "romance",
    block: "feature",
    label: "启用星级",
    description: "每条记录可以标注星级。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "apps.romance.progress",
    group: "apps",
    section: "romance",
    block: "feature",
    label: "启用状态和进度",
    description: "每条记录可以标注状态（在看、看完等）与进度。",
    control: "boolean",
    default: false,
    exposure: "public",
  },

  /*
    浪漫绮绘「页面设计」。七项不在设置页渲染（block 未写进 BLOCKS），只由 App 内
    `/dashboard/romance/design` 页面消费；设置页需要按 `block === "design"` 过滤。
  */
  {
    key: "apps.romance.designTitle",
    group: "apps",
    section: "romance",
    block: "design",
    label: "页面标题",
    description: "文娱志页面的大标题。",
    control: "text",
    default: DEFAULT_ROMANCE_DESIGN.title,
    exposure: "public",
    constraints: { maxLength: 80 },
  },
  {
    key: "apps.romance.designSubtitle",
    group: "apps",
    section: "romance",
    block: "design",
    label: "副标题",
    description: "标题下方的补充文字。留空则不显示。",
    control: "text",
    default: DEFAULT_ROMANCE_DESIGN.subtitle,
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  {
    key: "apps.romance.designEyebrow",
    group: "apps",
    section: "romance",
    block: "design",
    label: "眉题",
    description: "标题上方的小字。",
    control: "text",
    default: DEFAULT_ROMANCE_DESIGN.eyebrow,
    exposure: "public",
    constraints: { maxLength: 80 },
  },
  {
    key: "apps.romance.designCopyMovies",
    group: "apps",
    section: "romance",
    block: "design",
    label: "影视区导语",
    description: "影视分类上方的说明文字。",
    control: "textarea",
    default: DEFAULT_ROMANCE_DESIGN.copyMovies,
    exposure: "public",
    constraints: { maxLength: 300 },
  },
  {
    key: "apps.romance.designCopyBooks",
    group: "apps",
    section: "romance",
    block: "design",
    label: "小说区导语",
    description: "小说分类上方的说明文字。",
    control: "textarea",
    default: DEFAULT_ROMANCE_DESIGN.copyBooks,
    exposure: "public",
    constraints: { maxLength: 300 },
  },
  {
    key: "apps.romance.designCopyAnime",
    group: "apps",
    section: "romance",
    block: "design",
    label: "动漫区导语",
    description: "动漫分类上方的说明文字。",
    control: "textarea",
    default: DEFAULT_ROMANCE_DESIGN.copyAnime,
    exposure: "public",
    constraints: { maxLength: 300 },
  },
  {
    key: "apps.romance.designCopyGames",
    group: "apps",
    block: "design",
    label: "游戏区导语",
    description: "游戏分类上方的说明文字。",
    control: "textarea",
    default: "按键与屏幕之间，留下来的通关记忆。",
    exposure: "public",
    constraints: { maxLength: 300 },
  },
  {
    key: "apps.romance.designTheme",
    group: "apps",
    section: "romance",
    block: "design",
    label: "页面主题",
    description: "文娱志整体的视觉主题。",
    control: "radio",
    default: DEFAULT_ROMANCE_DESIGN.theme,
    exposure: "public",
    constraints: {
      options: [
        { value: "modern", label: "现代" },
        { value: "isekai", label: "异次元" },
        { value: "world", label: "世界" },
      ],
    },
  },

  /* 云集成 */
  /*
    云集成的设置项。

    前三项与其它可选 App 同形（启用、搜索可见性两档），后面按三类集成分段。密钥
    使用 `secret` 控件：表单只提交新值，库里的旧值不回显，读取只在服务端发生。
  */
  {
    key: CLOUD_SETTING_KEYS.enabled,
    group: "apps",
    section: "cloud",
    block: "enable",
    label: `启用「${APP_NAMES.cloud}」`,
    description: "启用后，主侧边栏出现云集成入口，功能管理页可配置外部集成。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: CLOUD_SETTING_KEYS.searchApp,
    group: "apps",
    section: "cloud",
    block: "search",
    label: "在搜索中显示 App",
    description: `${APP_NAMES.cloud}自身作为一条搜索结果出现。`,
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: CLOUD_SETTING_KEYS.searchContent,
    group: "apps",
    section: "cloud",
    block: "search",
    label: "在搜索中显示内容",
    description: "云集成的配置内容参与搜索。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: CLOUD_SETTING_KEYS.order,
    group: "apps",
    section: "cloud",
    block: "order",
    label: "集成顺序",
    description: "三类集成在功能管理页的显示顺序。第一项为默认首选。",
    control: "sortable-list",
    default: [...DEFAULT_CLOUD_FEATURE_ORDER],
    exposure: "protected",
    constraints: { options: CLOUD_FEATURE_ORDER_OPTIONS },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.enabled,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "启用「集成气象」",
    description: "启用后，站点可读取和风天气的实时天气与预报。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: CLOUD_SETTING_KEYS.weather.provider,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "气象服务",
    description: "气象数据的提供方。",
    control: "select",
    default: CLOUD_WEATHER_DEFAULTS.provider,
    exposure: "protected",
    constraints: { options: WEATHER_PROVIDERS },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.apiHost,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "API Host",
    description:
      "和风天气控制台的设置页中的 API Host，形如 xxxx.qweatherapi.com。每个账号独立分配，需原样复制。",
    control: "text",
    default: CLOUD_WEATHER_DEFAULTS.apiHost,
    exposure: "protected",
    constraints: { maxLength: 300 },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.developerId,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "开发者 ID（iss）",
    description: "和风天气控制台的设置页中的开发者 ID，Q 开头的十位编号。",
    control: "text",
    default: CLOUD_WEATHER_DEFAULTS.developerId,
    exposure: "protected",
    constraints: { maxLength: 40 },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.projectId,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "项目 ID（sub）",
    description: "和风天气控制台的项目管理中的项目 ID。",
    control: "text",
    default: CLOUD_WEATHER_DEFAULTS.projectId,
    exposure: "protected",
    constraints: { maxLength: 60 },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.credentialId,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "凭据 ID（kid）",
    description: "控制台里 JWT 凭据的 ID，用于 JWT 头部。",
    control: "text",
    default: CLOUD_WEATHER_DEFAULTS.credentialId,
    exposure: "protected",
    constraints: { maxLength: 60 },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.privateKey,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "Ed25519 私钥",
    description:
      "与上传到和风天气控制台的公钥配对的私钥。可粘贴 PEM 全文或单行 base64；仅保存在服务端。",
    control: "secret",
    default: CLOUD_WEATHER_DEFAULTS.privateKey,
    exposure: "protected",
    constraints: { maxLength: 4000 },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.browserLocation,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "跟随浏览器位置",
    description:
      "打开仪表盘天气时申请浏览器定位，用当前坐标向和风天气反查城市；拒绝或失败时使用默认城市。",
    control: "boolean",
    default: CLOUD_WEATHER_DEFAULTS.browserLocation,
    exposure: "protected",
  },
  {
    key: CLOUD_SETTING_KEYS.weather.location,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "默认城市编号",
    description: "和风天气 LocationID。未指定地点时读取该城市的天气。",
    control: "text",
    default: CLOUD_WEATHER_DEFAULTS.location,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: CLOUD_SETTING_KEYS.weather.locationName,
    group: "apps",
    section: "cloud",
    block: "weather",
    label: "默认城市名称",
    description: "天气组件展示的位置名称，不参与外部请求。",
    control: "text",
    default: CLOUD_WEATHER_DEFAULTS.locationName,
    exposure: "public",
    constraints: { maxLength: 40 },
  },
  {
    key: CLOUD_SETTING_KEYS.map.enabled,
    group: "apps",
    section: "cloud",
    block: "map",
    label: "启用「集成地图」",
    description: "启用后，位置网关可执行地理编码与逆地理编码。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: CLOUD_SETTING_KEYS.map.provider,
    group: "apps",
    section: "cloud",
    block: "map",
    label: "地图服务",
    description: "地图数据的提供方。接口地址随所选服务自动切换。",
    control: "select",
    default: CLOUD_MAP_DEFAULTS.provider,
    exposure: "protected",
    constraints: { options: MAP_PROVIDERS },
  },
  {
    key: CLOUD_SETTING_KEYS.map.apiKey,
    group: "apps",
    section: "cloud",
    block: "map",
    label: "API 密钥",
    description: "高德地图 Web 服务密钥；选择 OpenMap 时不需要。仅保存在服务端。",
    control: "secret",
    default: "",
    exposure: "protected",
    constraints: { maxLength: 200 },
    visibleWhen: {
      key: CLOUD_SETTING_KEYS.map.provider,
      equals: "amap",
    },
  },
  {
    key: CLOUD_SETTING_KEYS.map.securityKey,
    group: "apps",
    section: "cloud",
    block: "map",
    label: "安全密钥",
    description:
      "与 Web 服务 Key 配对，控制台「应用管理」内「我的应用」可复制；仅高德需要。",
    control: "secret",
    default: CLOUD_MAP_DEFAULTS.securityKey,
    exposure: "protected",
    constraints: { maxLength: 200 },
    visibleWhen: {
      key: CLOUD_SETTING_KEYS.map.provider,
      equals: "amap",
    },
  },
  {
    key: CLOUD_SETTING_KEYS.media.enabled,
    group: "apps",
    section: "cloud",
    block: "media",
    label: "启用「集成影视」",
    description: "启用后，影视检索可读取 TMDB 的作品资料。",
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: CLOUD_SETTING_KEYS.media.apiKey,
    group: "apps",
    section: "cloud",
    block: "media",
    label: "API 密钥",
    description: "TMDB 的 API 密钥。仅保存在服务端。",
    control: "secret",
    default: "",
    exposure: "protected",
    constraints: { maxLength: 200 },
  },

  /* -------------------------------- linker ------------------------------- */

  /*
    Linker 与其余可选 App 同一形状：第一项是启用开关。关闭后，两个前台页面
    不可用，后台侧边栏入口按 `app-shell.ts` 的 `enabledSettingKey` 隐藏；
    设置页仍可进入，以便重新打开。

    两个前台地址（`linker.path.index` / `linker.path.apply`）在 0.40 起退役：
    友链页与申请页由页面记录承载，地址在「页面」里管理。Rosetta 迁移读取两个旧值
    创建页面，随后删除（pt/rosetta）。
  */
  {
    key: "apps.linker.enabled",
    group: "apps",
    section: "linker",
    block: "enable",
    label: "启用友情链接",
    description: "关闭后，友链页与友链申请页在前台不可用。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    /*
      Live Text 的地址项也注册于此处，尽管该 App 的设置在自身侧边栏里。

      理由是设置值存在哪与界面显示在哪是两件事：注册表管理「键存在、类型、
      暴露域」，而 App 的设置页负责「站主在哪修改」。不注册时
      `getSlotPath()` 读到无人认领的键，表现是站主配置后前台仍用默认地址。
    */
    key: "liveText.path.index",
    group: "apps",
    section: "live-text",
    label: "一言页地址",
    description:
      "一言页面的地址。保存时与站点已有的每一个地址比对，冲突时不予保存。",
    control: "text",
    default: "/says",
    exposure: "public",
  },
  {
    key: "linker.apply.notice",
    group: "apps",
    section: "linker",
    block: "apply",
    label: "申请须知",
    description:
      "显示在申请表单上方。支持 Markdown 与站点变量。",
    control: "textarea",
    default:
      "提交之前，请先在贵站添加本站链接。\n\n本站会核对提交上来的地址是否可访问，无法访问的链接不会被收录。",
    exposure: "public",
  },
  {
    key: "linker.self.name",
    group: "apps",
    section: "linker",
    block: "self",
    label: "站点名称",
    description:
      "提供给对方站点的名称。可使用站点变量，默认取站点自身的名称。",
    control: "text",
    default: "{site.title}",
    exposure: "public",
  },
  {
    key: "linker.self.url",
    group: "apps",
    section: "linker",
    block: "self",
    label: "站点链接",
    description:
      "提供给对方站点的地址。可使用站点变量，默认取站点自身的地址。",
    control: "text",
    default: "{site.url}",
    exposure: "public",
  },
  {
    key: "linker.self.description",
    group: "apps",
    section: "linker",
    block: "self",
    label: "站点描述",
    description:
      "与「站点标语」是两个不同的设置。站点描述通常是一段较长的介绍。",
    control: "text",
    default: "{site.description}",
    exposure: "public",
  },
  {
    key: "linker.self.slogan",
    group: "apps",
    section: "linker",
    block: "self",
    label: "站点标语",
    description:
      "与「站点描述」是两个不同的设置。站点标语通常是一句话。",
    control: "text",
    default: "{site.slogan}",
    exposure: "public",
  },
  {
    key: "linker.self.icon.light",
    group: "apps",
    section: "linker",
    block: "self",
    label: "浅色图标",
    description: "浅色模式下提供给对方的图标地址。默认取站点图标。",
    control: "text",
    default: "{site.icon.light}",
    exposure: "public",
  },
  {
    key: "linker.self.icon.dark",
    group: "apps",
    section: "linker",
    block: "self",
    label: "深色图标",
    description: "深色模式下提供给对方的图标地址。默认取站点图标。",
    control: "text",
    default: "{site.icon.dark}",
    exposure: "public",
  },

  /* -------------------------------- admin -------------------------------- */
  {
    key: "admin.dashboard.version",
    group: "admin",
    section: "dashboard",
    label: "仪表盘版本",
    description: "选择后台概览使用新版内容大屏还是经典版。默认新版。",
    control: "radio",
    default: "v2",
    exposure: "system",
    constraints: {
      options: [
        {
          value: "v2",
          label: "新版内容大屏",
          description: "今日数据、写作节律、今日流量、近期回声与天气。",
        },
        {
          value: "classic",
          label: "经典版",
          description: "统计卡、最近编辑、站点设置与项目公告，移动端显示功能宫格。",
        },
      ],
    },
  },
  {
    key: "admin.dashboard.weather",
    group: "admin",
    section: "dashboard",
    label: "在仪表盘显示天气",
    description: "在新版概览右上角显示当前天气，悬停展开可见体感、湿度与未来几日。需要先在云集成中启用并配好气象服务。",
    control: "boolean",
    default: false,
    exposure: "system",
  },
  {
    key: "appearance.background",
    group: "admin",
    section: "login-background",
    label: "仪表盘登录背景",
    description: "后台登录页的背景。",
    // Structured value: the generic renderer cannot express it yet, so it gets
    // a read-only placeholder until its bespoke editor lands.
    control: "custom",
    default: {
      type: "image",
      value: "/images/bg.jpg",
      position: "center",
      size: "cover",
    },
    exposure: "public",
  },
  {
    key: "admin.maintenanceNote",
    group: "admin",
    section: "admin-misc",
    label: "维护备注",
    description: "仅在后台可见的内部备注。",
    control: "textarea",
    default: "",
    // The one built-in setting that is not published to the browser. It exists
    // to keep the non-public path exercised.
    exposure: "system",
    constraints: { maxLength: 500 },
  },
  /*
    「用户体验计划」／「内部测试体验计划」。

    同一个键，两条通道两种样子（管理员 2026-09-20 定）：

      正式版   一个普通的开关，站主自己决定
      内测版   恒为开启且不可关

    内测版一侧的依据，是内测协议、隐私政策与内测体验须知里都已经写明的内容，所以在
    内测版上本项没有第二个答案 —— 见 `SettingDescriptor.locked` 的三处钉死。

    消费方（内测期间上报运行日志）另排一轮，本轮只落本项本身。
  */
  {
    key: "admin.experienceProgram",
    group: "admin",
    section: "admin-misc",
    label: IS_INSIDER ? "内部测试体验计划" : "用户体验计划",
    description: IS_INSIDER
      ? "内测期间会上报运行日志与使用情况，用于定位问题与改进产品。本项在内测版中始终开启，内测协议与内测体验须知中已作说明。"
      : "开启后会上报运行情况与使用数据，用于改进产品。",
    control: "boolean",
    default: true,
    exposure: "system",
    locked: IS_INSIDER,
  },

  /* ------------------------ developer · 维护和开发 ------------------------ */
  {
    key: "maintenance.enabled",
    group: "developer",
    section: "maintenance",
    label: "启用维护模式",
    description: "启用后，访客呈现维护页面，管理员不受影响。",
    control: "boolean",
    default: false,
    // 网络这一侧是本站在回答访客，不是内部状态，所以不送到浏览器 —— 遮罩由服务端
    // 渲染，前端没有需要它的地方。
    exposure: "protected",
  },
  {
    key: "maintenance.schedule",
    group: "developer",
    section: "maintenance",
    label: "定期开启维护模式",
    description: "启用后，设定时段内自动进入维护。",
    control: "custom",
    default: {
      enabled: false,
      start: "",
      end: "",
    } satisfies MaintenanceSchedule,
    exposure: "protected",
  },
  {
    key: "maintenance.title",
    group: "developer",
    section: "maintenance",
    label: "维护模式标题",
    // 无描述：字段名已经说完了。见 `docs/copy-style.md` 二之四。
    control: "text",
    default: "站点维护中",
    exposure: "protected",
    constraints: { maxLength: 60, required: true },
  },
  {
    key: "maintenance.icon",
    group: "developer",
    section: "maintenance",
    label: "维护模式图标",
    // 同上：图上写着选什么，不需要再解释一遍。
    control: "select",
    default: DEFAULT_MAINTENANCE_ICON,
    exposure: "protected",
    constraints: { options: MAINTENANCE_ICONS },
  },
  {
    key: "maintenance.message",
    group: "developer",
    section: "maintenance",
    label: "维护模式文案",
    description: "留空时不呈现。",
    control: "textarea",
    default: "站点正在更新，稍后恢复。",
    exposure: "protected",
    constraints: { maxLength: 300 },
  },
  /*
    这里**没有** `devMode.enabled`。

    开发模式开着是什么意思，由 `dev_snapshot` 里有没有行说了算 —— 见
    `services/dev-mode.ts`。再存一个布尔设置就是第二个真相来源，而它一定会漂移：
    应用或放弃会删掉快照，但那个布尔值不会跟着改回去，于是它说「开着」而实际已经关了。
    而且没有任何东西读它，所以漂移永远没人发现。

    删掉它而不是留着不用：一条只写不读的设置迟早会有人以为它是权威。
  */

  /* ------------------------- 无页面的系统内部状态 ------------------------- */
  {
    key: "system.initialized",
    group: "developer",
    // 没有 `section`：初始化状态没有任何可编辑的字段，而「系统信息」那一页已经
    // 去掉了。留着这条描述项是为了让它继续被 `getDescriptor` 认出来 —— 否则它会
    // 掉进「自定义配置项」的列表里，被当成一条可以删掉的自定义项。
    label: "初始化状态",
    description: "通常无需手动修改。",
    control: "custom",
    default: false,
    exposure: "system",
    // Written by the setup flow, never by the seed: seeding `false` on a fresh
    // database is redundant, and on a live one it would be actively wrong.
    seed: false,
  },

  /* ----------------- 统一身份中心的模式（无页面，界面在它自己的控制台）----------------- */
  /*
    ⚠️ 这两条**没有 `section`** —— 与上面 `system.initialized` 是同一个机制。

    模式开关的**界面不在设置页**，在「统一身份中心」控制台的自定义面板里
    （`/dashboard/identity`，那套侧边栏是站主单独要的，与设置的那套分开）。
    但**值仍然走设置系统**：默认值、落库、暴露域、以及 `getSettingValue()`
    的读取路径都由注册表这一条给出 —— 否则就得自己再写一套存储，
    而那是第二个真相来源。

    判据是「这一项有没有可编辑的**字段**」。模式开关的字段有，但它属于控制台
    那套布局，不属于通用设置表单；所以它不该出现在设置侧边栏里。

    ── ⚠️ 这里**刻意没有** `identity.mode.bindingGraceDays` ──────────────────
    站主 2026-09-12 定：宽限天数（默认 30，单位固定为天）留在**代码常量**里
    （`lib/identity/binding.ts` 的 `BINDING_GRACE_DAYS`），暂不开修改入口。

    它和这里的「无页面」不是一回事：这两条是「注册了、界面在别处」，
    那一条是「**没注册**」。别把它顺手补进来 —— 补了就有两个真相来源
    （常量与设置行），而它们一定会漂移。
  */
  /* ------------------------- 基础文本（有页面）------------------------- */
  {
    key: "identity.branding.displayName",
    group: "identity",
    section: "branding",
    label: "显示名",
    description: "对外呈现的名字，可与「iCerya ID」不同。",
    control: "text",
    default: "iCerya ID",
    exposure: "public",
    constraints: { maxLength: 40, required: true },
  },
  {
    key: "identity.branding.logoUrl",
    group: "identity",
    section: "branding",
    label: "图标",
    description: "授权页与同意页上的标识。留空则用站点图标。",
    control: "image",
    default: "",
    exposure: "public",
  },
  {
    key: "identity.branding.description",
    group: "identity",
    section: "branding",
    label: "描述",
    description: "同意页顶部的说明文字。",
    control: "textarea",
    default: "",
    exposure: "public",
    constraints: { maxLength: 200 },
  },
  {
    key: "identity.branding.termsUrl",
    group: "identity",
    section: "branding",
    label: "服务条款链接",
    description: "留空则不显示服务条款链接。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: {
      pattern: {
        // 只认 https：这几条链接会出现在授权页上，而那一页的访客是**别人**。
        // 一个 http 的条款页会让他们在「要不要信任这个站」的那一屏上看到浏览器
        // 的安全警告，而这恰好是最不该出现它的地方。
        regex: "^https://",
        message: "请填写以 https:// 开头的地址，或留空。",
      },
    },
  },
  {
    key: "identity.branding.privacyUrl",
    group: "identity",
    section: "branding",
    label: "隐私政策链接",
    description: "留空则不显示隐私政策链接。",
    control: "text",
    default: "",
    exposure: "public",
    constraints: {
      pattern: {
        regex: "^https://",
        message: "请填写以 https:// 开头的地址，或留空。",
      },
    },
  },

  /* ------------------------- 外观设计（有页面）------------------------- */
  {
    key: "identity.appearance.layout",
    group: "identity",
    section: "appearance",
    label: "授权页布局",
    description: "卡片居中，或品牌区与表单左右分栏。",
    control: "select",
    default: "centered",
    exposure: "private",
    constraints: {
      options: [
        { value: "centered", label: "居中卡片" },
        { value: "split", label: "左右分栏" },
      ],
    },
  },
  {
    key: "identity.appearance.theme",
    group: "identity",
    section: "appearance",
    label: "界面主题",
    description:
      "授权页的结构风格。现代简约、经典、二次元三选一，差别在排版与控件形状，不只在配色。",
    control: "select",
    default: "modern",
    exposure: "private",
    constraints: {
      options: [
        { value: "modern", label: "现代简约" },
        { value: "classic", label: "经典" },
        { value: "anime", label: "二次元" },
      ],
    },
  },
  {
    key: "identity.appearance.showBranding",
    group: "identity",
    section: "appearance",
    label: "显示站点标识",
    description: "在授权页上呈现图标与显示名。",
    control: "boolean",
    default: true,
    exposure: "public",
  },
  {
    key: "identity.appearance.accentColor",
    group: "identity",
    section: "appearance",
    label: "强调色",
    description: "主按钮与链接的颜色。留空则跟随站点主题。",
    control: "color",
    default: "",
    exposure: "public",
    constraints: { allowEmpty: true },
  },
  {
    key: "identity.appearance.backgroundImage",
    group: "identity",
    section: "appearance",
    label: "背景图",
    description: "授权页的背景。留空则用默认的渐变。",
    control: "image",
    default: "",
    exposure: "public",
  },
  {
    key: "identity.appearance.footerNote",
    group: "identity",
    section: "appearance",
    label: "页脚附注",
    description: "授权页底部一行小字。",
    control: "textarea",
    default: "",
    exposure: "public",
    constraints: { maxLength: 120 },
  },

  /* --------------- 模式开关（**没有 section** —— 见下面那段说明）--------------- */
  {
    key: "identity.mode.enabled",
    group: "identity",
    label: `启用${IDENTITY_NAME}`,
    description:
      "启用后，站点既是身份源，也是其第一个客户端。从站模式下，老账号须在宽限期内完成绑定。",
    control: "boolean",
    default: false,
    exposure: "private",
  },
  {
    /*
      站主 2026-09-18 定：「开启后站内的所有登录、注册、账号管理功能自动使用统一
      身份中心，无需用户手动点击和跳转」，照 Apple ID 在 Apple 自家产品里的那种做法
      —— 直接呈现为「使用 iCerya ID 登录」。

      ⚠️ 它与上面那个总开关**不是一件事**。总开关管「这一套功能开不开」，
      这一条管「开的那一套在登录页上是不是首选」—— 关着时用户仍能从那个次要入口
      走身份中心，只是本地账号仍是默认那条路。

      ⚠️ 身份中心关着、或者这条路当下走不通（没有远端 / 自调用三件套没建全）时，
      这一条**不起作用** —— 那种情况下入口本身是 `null`，不该为了「主要方式」
      去造一个点下去必然失败的按钮。
    */
    key: "identity.mode.primary",
    group: "identity",
    label: "作为主要登录方式",
    description: `启用后，前台登录与注册默认使用${IDENTITY_NAME}。`,
    control: "boolean",
    default: false,
    exposure: "public",
  },
  {
    key: "identity.mode.role",
    group: "identity",
    label: `${IDENTITY_NAME}角色`,
    description: `主站：站点即身份源。从站：站点接入另一台${IDENTITY_NAME}。仅在总开关启用时有效。`,
    control: "select",
    default: "hub",
    exposure: "private",
    constraints: {
      options: [
        { value: "hub", label: "主站（Hub）" },
        { value: "spoke", label: "从站（Spoke）" },
      ],
    },
  },
  /*
    --------------- 主站的「登录窗即身份表单」--------------
    ⚠️ 与上面两条同一个做法：注册在这里是为了「值住哪儿」，界面在
    `/dashboard/identity/general/mode`。它的**完整理由**（为什么主站才需要它、
    为什么它不要求自调用）写在 `lib/identity/mode.ts` 的 `inlineLogin` 上，
    这里不复述。
  */
  {
    key: "identity.mode.inlineLogin",
    group: "identity",
    label: "登录窗即身份表单",
    description:
      `启用后，站内登录窗即为${IDENTITY_NAME}的登录与注册表单，不再呈现「使用${IDENTITY_NAME}登录」按钮。仅主站模式有效。`,
    control: "boolean",
    default: false,
    exposure: "private",
  },

  /*
    --------------- 第二因素的两个**总开关**（没有 section —— 界面在控制台）---------

    ⚠️ 与 `identity.mode.*` 同一个做法：注册在这里是为了「值住哪儿」，
    **界面在 `/dashboard/identity/security/{2fa,passkey}`** 那两块自定义面板上
    （通用表单表达不了「关掉它对已经开了的人意味着什么」那段说明）。
    所以这两条**从不出现在任何设置页上**。

    ── 语义（站主 2026-09-13 定）────────────────────────────────────────────
    **关闭 = 全站不再要求这一枚第二因素，含已经开了的人。**
    凭据**保留**（重新打开就恢复），只是不再被要求、也不能新开。

    ⚠️ 所以关掉它的那一刻，所有开着 2FA 的账号都退回「只靠口令」——
    这是站主明确选的，不是实现顺手做的。那一页上必须把这件事说清楚。
  */
  {
    key: "identity.mfa.totpEnabled",
    group: "identity",
    label: "双重验证",
    description: "停用后，全站不再要求一次性验证码，含已启用的账号。凭据保留。",
    control: "boolean",
    /*
      ⚠️ 缺省是**开**。这个功能今天就在跑（前台「账户安全」页可以开启它），
      所以「没有这一行」必须等于「照旧」—— 缺省成 `false` 会在升级的那一刻
      把所有人的第二因素悄悄停掉。
    */
    default: true,
    exposure: "private",
  },
  {
    key: "identity.mfa.passkeyEnabled",
    group: "identity",
    label: "Passkey",
    description: "停用后，全站不再要求 Passkey，含已登记的凭据。凭据保留。",
    control: "boolean",
    default: true,
    exposure: "private",
  },
  {
    key: "identity.binding.graceEnabled",
    group: "identity",
    section: "binding",
    label: "留出绑定缓冲期",
    description:
      "启用后，未绑定的老账号自首次登录起开始倒计时，到期前照常使用。停用则从站模式下未绑定的账号立即被要求绑定。",
    control: "boolean",
    default: true,
    exposure: "private",
  },

  /*
    ⚠️ 这里原来有「加密数据」那一组的三条描述符（`security.encryption.enabled` /
    `.wrappedKey` / `.recoveryWrappedKey`），2026-09-12 删掉了。

    它们**刻意都没有 `section`**（因此从不出现在任何设置页上），只负责「值住哪儿」——
    因为那一页是一块自定义面板：通用表单表达不了「转成高级时把恢复密钥显示一次」
    这类带副作用的动作。

    现在连「值住哪儿」这一层也不需要了：钥匙统一住在密钥环（`keyring_entries`），
    而保护级别就是 `data` 那一代的 `wrap_kind` —— **不另存一行设置**。
    存了就有两个真相，而它们迟早会不一致。
  */

  /* ---------------- 蝴蝶锁 · 解锁页那一段路径（**没有 section**）---------------- */
  {
    key: "security.encryption.unlockPath",
    group: "security",
    // 没有 `section`：它的界面就是解锁页本身，不经过通用表单。
    label: `${LOCK_NAME} · 解锁路径`,
    description: `锁定状态下后台唯一仍可呈现的地址。由「${LOCK_NAME}」自动生成，解锁成功后即更换，无需手动修改。`,
    /*
      ⚠️ **必须是 `text`，不能是 `secret`。**

      锁定的定义就是「服务端读不出密文」，而解锁页要先读到这一段路径才知道
      该不该把自己渲染出来 —— 用 `secret` 的话加密层会把它封装成密文，
      于是**锁定时根本读不出来**，解锁页永远打不开。那是一个自锁的死循环。
    */
    control: "text",
    default: "",
    exposure: "private",
  },
];

export const SETTINGS_BY_KEY: ReadonlyMap<string, SettingDescriptor> = new Map(
  SETTINGS.map((descriptor) => [descriptor.key, descriptor]),
);

export function getDescriptor(key: string): SettingDescriptor | undefined {
  return SETTINGS_BY_KEY.get(key);
}

/** The descriptors belonging to one category, in declaration order. */
export function descriptorsForGroup(
  group: SettingGroupId,
): readonly SettingDescriptor[] {
  return SETTINGS.filter((descriptor) => descriptor.group === group);
}

/** The descriptors belonging to one section of one category. */
export function descriptorsForSection(
  group: SettingGroupId,
  section: string,
): readonly SettingDescriptor[] {
  return SETTINGS.filter(
    (descriptor) =>
      descriptor.group === group && descriptor.section === section,
  );
}

/**
 * 未声明 section 的描述项。
 *
 * 相关值只供 App 内「页面设计」页消费：需要描述符做校验与保存，但设置页不应出现，
 * 也不该提供编辑入口。未声明 section 的描述项不会被任何设置页取到。
 */
export function detachedDescriptors(
  group: SettingGroupId,
): readonly SettingDescriptor[] {
  return SETTINGS.filter(
    (descriptor) =>
      descriptor.group === group && descriptor.section === undefined,
  );
}

/**
 * 一个 `visibleWhen` 条件在当前这组值之下成立吗。
 *
 * ── 为什么要有这个函数，而不是在两处各写一遍 ────────────────────────────
 * 它有两个消费点：设置页（按当前**草稿**求值，于是显隐跟着输入实时变化）与
 * `scripts/probe-settings-defaults.ts`（校验被依赖的 key 真的存在）。
 * 两者判断的是同一件事，各写一遍就会在加第三种形状时漏掉一处 —— 那种漏法的症状
 * 是「探针说没问题、页面上那一项不出现」，而两边单独看都像是对的。
 *
 * `values` 只要求「能按键取到值」，因为两处拿到的容器不同：页面那边是
 * `Record<string, Json>`（已按注册表补过默认值），探针那边可能是稀疏的。
 * 取不到时一律按「条件不成立」处理 —— 那正是「值还没选」应有的语义。
 *
 * ⚠️ `in` 用的是严格相等，因此它**只适用于标量值**的前置项（`select` / `radio` /
 * `steps` / `boolean` 这类）。前置项要是多选（`checkbox-list` 那类数组值），
 * 严格相等比的是引用，永远不成立。那种依赖需要另一种表达，别硬套。
 */
export function conditionHolds(
  condition: VisibleCondition,
  values: Readonly<Record<string, Json | undefined>>,
): boolean {
  const current = values[condition.key];

  if ("in" in condition) {
    return condition.in.some((candidate) => candidate === current);
  }

  return current === condition.equals;
}

/** Settings that may be sent to the browser on public pages. */
export function publicKeys(): string[] {
  return SETTINGS.filter((descriptor) => descriptor.exposure === "public").map(
    (descriptor) => descriptor.key,
  );
}

/** The shape the seed script inserts. Mirrors `NewSiteSetting`. */
export type SeedDefault = {
  key: string;
  value: Json;
  category: SettingGroupId;
  description: string | undefined;
  exposure: Exposure;
};

/**
 * Default rows for the seed, derived from the registry.
 *
 * Replaces the array that used to be private to `db/seed.ts`. Inserted with
 * `onConflictDoNothing`, so re-running never clobbers an admin's edits.
 */
export function seedDefaults(): SeedDefault[] {
  return SETTINGS.filter((descriptor) => descriptor.seed !== false).map(
    (descriptor) => ({
      key: descriptor.key,
      value: descriptor.default,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
    }),
  );
}
