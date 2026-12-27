/**
 * 搜索的纯数据与默认值。
 *
 * 与 `chrome.ts` 同一条分界：纯数据、类型与默认值在这里，加校验的那一半在
 * `lib/validation/search.ts`。理由见 `chrome.ts` 的开头 —— 注册表必须保持零依赖，
 * 而它要加载这个模块。
 *
 * ⚠️ 设置项**不住在 `appearance` 下**。注册表里早就有一个 `search` 分组，它的四个
 * 子页面（搜索框、搜索历史、404 页面、其他搜索设置）在很长一段时间里是空的占位 ——
 * 这个文件补的正是那里。唯一的例外见 `SEARCH_DISPLAYS` 上面那段。
 */

/**
 * 菜单栏右侧那个搜索入口的三种形态。
 *
 * `id` 会写进配置并被渲染层用来选实现，因此改名等于破坏已有数据；`label` 与
 * `description` 只用于后台的选项界面。
 *
 * ── 「不显示」为什么留着 ────────────────────────────────────────────────
 * 它不是「关掉搜索」—— `/search` 一直都在，移动端也永远直接进那个页面。它管的是
 * **桌面端菜单栏上要不要摆一个入口**。站主可能觉得页头本来就够挤了，或者搜索只是
 * 给自己用的。
 */
export const SEARCH_DISPLAYS = [
  {
    id: "hidden",
    label: "不显示",
    description: "菜单栏不呈现搜索入口。搜索页仍然可以访问。",
  },
  {
    id: "icon",
    label: "仅图标",
    description: "呈现为一个放大镜按钮，点击后展开输入框。",
  },
  {
    id: "field",
    label: "带搜索框",
    description: "直接呈现输入框，输入时向左展开。",
  },
] as const;

export type SearchDisplay = (typeof SEARCH_DISPLAYS)[number]["id"];

/*
  默认「仅图标」。

  这个功能是在站点已经上线之后加的，而「带搜索框」会让页头右侧**变宽**：菜单项会被
  往左挤，窄一点的窗口下还可能压到站名。默认值不该在没人要求的时候改动既有布局 ——
  想要那个输入框的话，后台切一下就是了。
*/
export const DEFAULT_SEARCH_DISPLAY: SearchDisplay = "icon";

/**
 * 搜索框里那句提示文字。
 *
 * 它同时是**空状态下的唯一说明** —— 那个输入框旁边没有「搜索」二字，站主又不一定
 * 用中文界面，所以提示文字本身得说清楚这是干什么的。默认值因此写成一句完整的话，
 * 而不是「关键词」那种标签式的短词。
 */
export const DEFAULT_SEARCH_PLACEHOLDER = "搜索 {site.domain}。";

/**
 * 提示文字的长度上限。
 *
 * 80 是**渲染**上的约束，不是数据上的：提示文字显示在菜单栏那个输入框里，而它旁边
 * 还有菜单项。再长的话框会撑宽，或者文字被截断成半句 —— 两种都比一句短提示更糟。
 */
export const SEARCH_PLACEHOLDER_MAX = 80;

/**
 * 提示文字里可以用的模板变量。
 *
 * ⚠️ **与页脚那套（`{year}` / `{site_name}`）是两套名字**，这不是笔误。页脚那两个是
 * 更早的一批，而它们要改就得连带一次数据迁移 —— 两个设置项各自带着自己的 token 清单，
 * 术语表由各自的编辑器呈现，站主看不到第三处会有歧义。
 *
 * `{site.domain}` 取自 `site.url` 的**主机名**，不是整条地址：`site.url` 是
 * `https://icerya.space`，而提示文字里要的是 `icerya.space`。取值在
 * `expandSearchText` 里做，见那里的说明。
 */
export const SEARCH_TOKENS = ["{site.domain}", "{site.title}"] as const;

/**
 * 从站点地址里取出用于展示的主机名。
 *
 * 解析不了时回退成原串的去掉协议前缀版本 —— 站主可能把 `site.url` 填成了
 * `icerya.space`（没有协议），而那正是 `URL` 构造器会抛错的输入。这种时候把原样
 * 的字符串交出去，比抛错或者显示一个空框都好：提示文字里出现一个不完美的域名，
 * 比整条提示消失要好得多。
 */
export function domainOf(url: string): string {
  const trimmed = url.trim();

  if (trimmed === "") return "";

  try {
    return new URL(trimmed).host;
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }
}

/**
 * 把提示文字里的占位符替换成实际值。
 *
 * 与 `expandFooterText` 一样在**服务端**展开，展开结果作为文本节点交给 React，
 * 会被自动转义 —— 这里因此没有 XSS 面，也就不需要任何转义处理。
 */
export function expandSearchText(
  text: string,
  values: { title: string; url: string },
): string {
  return text
    .replace(/\{site\.domain\}/g, domainOf(values.url))
    .replace(/\{site\.title\}/g, values.title);
}

/* -------------------------------------------------------------------------- */
/* 搜索历史                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 搜索页最多记住多少条。
 *
 * ⚠️ 它是**浏览器本地**的事情（`localStorage`），与站点数据库无关 —— 也就是每个
 * 访客各存各的，站主看不到任何人的搜索记录。默认开着，因为它只在那个访客自己的
 * 浏览器里生效，而「刚才搜过什么」是搜索页最有用的一条线索。
 *
 * 关掉它之后，本地已有的记录**会在下一次访问时被清掉**（见 `lib/search/history.ts`）——
 * 一个「不再记录」的开关如果留下旧数据，那与它字面上的承诺不符。
 */
export const SEARCH_HISTORY_LIMITS = [5, 8, 12, 20] as const;
export const DEFAULT_SEARCH_HISTORY_LIMIT = 8;
export const DEFAULT_SEARCH_HISTORY_ENABLED = true;

/*
  ⚠️ 这两个数（以及下面的每页条数）在**设置里存的是字符串**。

  项目里所有 `select` 控件的取值都是字符串 —— 表单回来的是 `FormData` 里的文本，
  而注册表的 options 也照那个形状写（见 `AGE_RATINGS`、`identity.mode.role`）。
  所以常量在这里是数字（渲染与计算要用数），进注册表时 `String()` 一次，读出来时
  用下面两个函数转回去。

  两个方向的转换都必须收口在这一个文件里：散在调用点上的话，某处忘了转，表现是
  「排序对了但条数不对」或者反过来，而那种错看起来像取数出了问题。
*/

/** 从设置里读回每页条数。认不出时给默认值。 */
export function pageSizeOf(stored: unknown): number {
  const parsed = Number(stored);
  return (SEARCH_PAGE_SIZES as readonly number[]).includes(parsed)
    ? parsed
    : DEFAULT_SEARCH_PAGE_SIZE;
}

/** 从设置里读回历史保留条数。认不出时给默认值。 */
export function historyLimitOf(stored: unknown): number {
  const parsed = Number(stored);
  return (SEARCH_HISTORY_LIMITS as readonly number[]).includes(parsed)
    ? parsed
    : DEFAULT_SEARCH_HISTORY_LIMIT;
}

/* -------------------------------------------------------------------------- */
/* 404 页面                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 找不到页面时说什么。
 *
 * 默认那句不解释原因（不说「可能已被删除」），只说「这个地址没有内容」并指路 ——
 * 读者此刻要的是下一步去哪，而不是一次推测。
 */
export const DEFAULT_NOT_FOUND_TITLE = "未找到此页面";
export const DEFAULT_NOT_FOUND_DESCRIPTION =
  "此地址没有对应的内容。可以返回首页，或使用搜索框查找。";

/* -------------------------------------------------------------------------- */
/* 结果的排序与匹配范围                                                        */
/* -------------------------------------------------------------------------- */

export const SEARCH_SORT_MODES = [
  {
    id: "relevance",
    label: "相关性优先",
    description: "按匹配程度排序。标题命中的排在正文命中的前面。",
  },
  {
    id: "recent",
    label: "最新优先",
    description: "按发布时刻由近及远排序，不看匹配程度。",
  },
] as const;

export type SearchSortMode = (typeof SEARCH_SORT_MODES)[number]["id"];

export const DEFAULT_SEARCH_SORT: SearchSortMode = "relevance";

/**
 * 一次搜索在哪些字段里找。
 *
 * 「仅标题」不是「搜得更准」的选项，而是**搜得更少**的：正文里提到某个词的文章不会
 * 出现。它的用途是当语料变大之后，只想找那篇标题就叫这个的。
 */
export const SEARCH_MATCH_SCOPES = [
  {
    id: "all",
    label: "标题与正文",
    description: "正文里提到也算命中。",
  },
  {
    id: "title",
    label: "仅标题",
    description: "只在标题里匹配。正文中提及的项不计入，结果数量更少。",
  },
] as const;

export type SearchMatchScope = (typeof SEARCH_MATCH_SCOPES)[number]["id"];

export const DEFAULT_SEARCH_MATCH_SCOPE: SearchMatchScope = "all";

/**
 * 结果页一次给多少条，以及「继续加载」每次加多少。
 *
 * ⚠️ 它同时是**递增量**：继续加载一次就是再加一页。两者用一个数而不是两个，是因为
 * 「一页 20 条、继续加载一次加 50 条」那种组合读起来像精心调过，其实只是两个数字
 * 各自默认值撞在了一起。
 */
export const SEARCH_PAGE_SIZES = [10, 20, 30] as const;
export const DEFAULT_SEARCH_PAGE_SIZE = 20;

/** 一页最多能要到多少条。地址栏里的值会被压到这个上限。 */
export const SEARCH_PAGE_SIZE_MAX = 50;

/* -------------------------------------------------------------------------- */
/* 搜索频率限制                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 限流的窗口：一分钟。
 *
 * ⚠️ 它是**固定**的，不是设置项。管理员要的是「一分钟内 X 次」，三个维度共用同一个
 * 窗口 —— 开成可配的话，后台会有三个独立的窗口长度，而「为什么这条限制和我设的
 * 不一样」会变成一个要逐项对照才能回答的问题。
 */
export const SEARCH_RATE_WINDOW_MS = 60_000;

/**
 * 三个维度的默认次数。
 *
 * ⚠️ 它们**只在开关打开之后才生效** —— 三个开关默认全关。所以这里的数值是「打开时
 * 的起点」，不是「现在的行为」。
 *
 * ── 为什么三个数差这么多 ────────────────────────────────────────────────
 * 它们挡的不是同一件事：
 *
 *   每位访客 10 次   一个人一分钟里认真搜十次已经很多了（搜索通常越搜越窄，
 *                   十次之内要么找到了要么放弃了）。这个数小是**故意的**。
 *   单个 IP 30 次    一个 IP 后面可能是一间办公室、一所学校的机房、或者一层楼的
 *                   NAT。按人头的数直接乘以 3 才不至于把一屋子人当成一个人在刷。
 *   服务器 120 次    它挡的是总量。取 4 倍于 IP 那一档，意味着「四个满负荷的 IP」
 *                   才会碰到它 —— 正常情况下永远碰不到，碰到的都是异常流量。
 */
export const DEFAULT_SEARCH_RATE_USER_LIMIT = 10;
export const DEFAULT_SEARCH_RATE_IP_LIMIT = 30;
export const DEFAULT_SEARCH_RATE_SERVER_LIMIT = 120;

/** 次数上限。上下界都在这里，注册表的 constraints 与后台的提示共用它。 */
export const SEARCH_RATE_LIMIT_MIN = 1;
export const SEARCH_RATE_LIMIT_MAX = 600;
