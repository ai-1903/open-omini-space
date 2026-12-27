import { NAV, navLeaves } from "@/lib/nav";
import {
  GROUPS,
  blocksForSection,
  sectionsForGroup,
} from "@/lib/settings/registry";

import { settingsBlockAnchor } from "./settings-anchor";

/**
 * 站点功能的词条 —— 搜索里那些「不是一个内容，而是一个地方」的结果。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它解决的是什么
 * ══════════════════════════════════════════════════════════════════════════
 * 搜索此前的每一条结果都是**内容**（文章、随笔、瞬息、照片）。于是「设置」这两个字
 * 在站里搜不到任何东西 —— 不是因为设置不存在，是因为它不是一篇内容。而一个人想找
 * 「RSS 在哪」「写文章从哪进」时，他做的事与搜索是一模一样的：敲几个字，等一个入口。
 *
 * 所以这里给索引补上第二类词条：**站点自己的功能**。它带一个 `url`、一个名字，
 * 以及一组同义的搜法（`keywords`）。
 *
 * ── 它与内容词条的关系：两个字段就分完了 ────────────────────────────────
 * 索引里那条记录多一个 `scope`（见 `document.ts`），取值两种：
 *
 *   `public`  —— 任何人搜得到。公开站的那几个页面。
 *   `editor`  —— 只有具备编辑权限的人搜得到。后台那些页面。
 *
 * ⚠️ **`editor` 那一条是「搜到了也没用」，不是「搜到了会泄密」。** 后台页面的地址
 * 不是秘密（`/dashboard` 是个人站的常识），而一个访客点进去只会被弹回登录页。
 * 所以这里挡的是**坏链接**，不是秘密。
 *
 * 两处不要混起来：真正的秘密按项目那条规矩办 —— **受保护的正文不进索引**，
 * 而不是进了索引再决定给不给（见 `document.ts` 里 `locked` 那一段）。
 * 功能词条没有正文，也就没有那类内容可保护，所以它走的是「查询时按角色筛」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么公开的那一份是手写的，后台那一份是从导航派生的
 * ══════════════════════════════════════════════════════════════════════════
 * 后台的页面清单**已经有一个单一来源**：`lib/nav.ts` 的 `NAV`。再抄一份的话，
 * 加一个后台页面而忘了更新这里，表现是「那个页面搜不到」—— 而没人会去数搜得到几个
 * 后台页面，所以那种缺失可以存在很久。派生就没有这个口子。
 *
 * 公开站没有这样一份清单可取：`lib/site-routes.ts` 是**路由的可见性表**（给 sitemap
 * 用的），它不是「有哪些功能」；而站点的导航栏是站主在后台配的、存在设置里，
 * 随时会变。所以公开那一份写在这里，并且由探针盯着它别烂掉 —— 探针会核对每一条
 * 的地址在 `SITE_ROUTES` 里真的存在（见 `scripts/probe-search.ts`）。
 *
 * ⚠️ 这个文件**必须是纯数据**（不 import `server-only`、不读库、不碰 React），
 * 理由与 `lib/nav.ts`、`labels.ts` 同一条：探针与客户端组件都要加载它。
 */

/** 一个功能词条属于谁看。 */
export type FeatureScope = "public" | "editor";

/** 索引里的一个功能词条。 */
export type SearchFeature = {
  /**
   * 稳定键。进索引时会带上 `feature:` 前缀（见 `document.ts`）。
   *
   * ⚠️ 它是**给人看的字符串**，不是行 id —— 内容那几种用的都是 uuid，而功能词条
   * 没有行，它对应的是一条写死在代码里的定义。用可读的键，是为了将来若要做
   * 「用户屏蔽了某个功能入口」这类功能时，那个键在库里是一眼看懂的。
   */
  id: string;
  /** 结果里显示的名字。 */
  title: string;
  /**
   * 除了名字之外还能搜到什么。
   *
   * ⚠️ 这是一串**空格分隔的词**，不是一句话 —— 它会与 `title` 一起进索引的同一个
   * `body` 字段，而分词器认的是字符本身。写成「用来看照片的地方」的话，「的」
   * 「地方」这些字会变成谁能命中的 token，噪音大于收益。
   */
  keywords: string;
  /** 站内路径。 */
  url: string;
  scope: FeatureScope;
};

/**
 * 公开站的功能入口。
 *
 * ── 收录的判据 ──────────────────────────────────────────────────────────
 * 一条词条要满足两条：**它是一个固定的地址**（不是某一条内容），而且**它是一个
 * 值得被找的地方**。按这两条，`/verify-email` 不收 —— 它是从邮件点进来的落点，
 * 没有人会去搜「验证邮箱」然后从这里进；`/categories/<slug>` 也不收，那些是内容
 * 聚合，搜索里已经有分类页那条路了。
 *
 * ── 名字用站点自己的说法 ────────────────────────────────────────────────
 * `title` 写「文章」「随笔」「瞬息」而不是「文章列表」「随笔列表」：搜索结果是给人
 * 点的，而站内导航上写的也是这几个词 —— 同一个地方在导航上叫一个名字、在搜索里叫
 * 另一个，是最容易让人以为它们是两个地方的做法。
 */
export const PUBLIC_FEATURES: readonly SearchFeature[] = [
  {
    id: "home",
    title: "首页",
    keywords: "home index start 主页 起点",
    url: "/",
    scope: "public",
  },
  {
    id: "posts",
    title: "文章",
    keywords: "posts articles 文章列表 归档 archive",
    url: "/posts",
    scope: "public",
  },
  {
    id: "essays",
    title: "随笔",
    keywords: "essays notes 随笔列表 笔记",
    url: "/essays",
    scope: "public",
  },
  {
    id: "trice",
    title: "瞬息",
    keywords: "trice moments 动态 时间流",
    url: "/trice",
    scope: "public",
  },
  {
    id: "gallery",
    title: "相册",
    keywords: "gallery photos 照片 图库 图片",
    url: "/gallery",
    scope: "public",
  },
  {
    id: "search",
    title: "搜索",
    keywords: "search find 找 检索",
    url: "/search",
    scope: "public",
  },
  /*
    ⚠️ 这一条是**整份清单里唯一一个不是页面**的地址 —— `/rss.xml` 是一个 route
    handler，它不在 `lib/site-routes.ts` 那张**页面**表里。

    探针的地址核对因此有一条明确的分界：带扩展名的地址按「资源」放过，其余必须在
    `SITE_ROUTES` 里查得到。这不是为了绕开那条断言 —— 它让「这是一个资源而不是
    页面」变成写下来的判断，而不是一个被漏掉的检查。
  */
  {
    id: "rss",
    title: "RSS 订阅",
    keywords: "rss feed atom 订阅 邮箱",
    url: "/rss.xml",
    scope: "public",
  },
];

/**
 * 后台的功能入口 —— **从 `NAV` 派生**，见文件头那段。
 *
 * ── 两条已知的取舍 ──────────────────────────────────────────────────────
 * 1. **带 `visibleWhen` 的项照收。** 那是「可选功能没启用时这一项不显示在侧边栏里」，
 *    而那些页面仍然真的存在（点进去是一个「去启用它」的空状态）。把它们排除掉需要
 *    在这里读设置，而这是一个纯数据模块 —— 为一个可以接受的噪音引入一次读库，
 *    换来的是「这条规则正确与否取决于读设置成功与否」这种更难查的失败。
 * 2. **`label` 原样用。** 侧边栏上写什么，搜索结果里就写什么。同一个地方两个名字，
 *    与上面 `PUBLIC_FEATURES` 那条同理。
 *
 * 📌 它是一个**函数**而不是一个常量：`NAV` 是常量，但把它摊平这件事有成本
 * （几十项），而只有真的要建索引时才需要付它。
 */
export function editorFeatures(): SearchFeature[] {
  return navLeaves(NAV).map((link) => ({
    /*
      ⚠️ 键取自 `href` 而不是 `label`：标签是可能改的（站主改措辞、翻译），而地址
      改了就意味着那个词条指向了别处 —— 那时它本来就该是一条新词条。
    */
    id: `nav${link.href}`,
    title: link.label,
    /*
      后台的搜索关键词补的是**公开站那边叫法**：站主想写文章时，脑子里想的是
      「写文章」，而侧边栏上那一项叫「新建文章」。两个词都要搜得到。
    */
    keywords: ADMIN_KEYWORDS[link.href] ?? "",
    url: link.href,
    scope: "editor",
  }));
}

/**
 * 设置词条：分组级与分节级各一条。
 *
 * 设置页地址结构固定：/dashboard/settings/<group> 是分组页，
 * /dashboard/settings/<group>/<section> 是分节页。两个层级各生成一条词条，编辑
 * 搜「设置」「时区」一类词时可直接得到入口。
 *
 * 隐藏分节不生成词条：sectionsForGroup 已按 SectionMeta.hidden 过滤。隐藏分节
 * 地址仍然可访问，但侧栏不列出；搜索给出该入口会让人误以为站点配置不一致。
 *
 * 只做分组与分节两级，不按设置项逐条生成：一个分节下的键有几十个，逐条生成会
 * 让搜索「设置」时被同一页的多个入口淹没。
 */
export function settingsEntries(): SearchFeature[] {
  const entries: SearchFeature[] = [];

  for (const group of GROUPS) {
    entries.push({
      id: `settings-group:${group.id}`,
      title: group.label,
      keywords: `settings 设置 ${group.id} ${group.description}`,
      url: `/dashboard/settings/${group.id}`,
      scope: "editor",
    });

    for (const section of sectionsForGroup(group.id)) {
      entries.push({
        id: `settings-section:${group.id}/${section.id}`,
        title: section.label,
        keywords: `settings 设置 ${group.label} ${section.description}`,
        url: `/dashboard/settings/${group.id}/${section.id}`,
        scope: "editor",
      });
    }
  }

  return entries;
}

/**
 * 设置分块词条：分节页面内每块一条入口。
 *
 * 分节级入口已由 settingsEntries 给出，此处只补页内分块。地址带锚点，点开直接落到
 * 对应卡片。块级词条补充的是分节级入口覆盖不到的信息：块名与块说明。
 *
 * 关键词不重复分组名称：同组各页的块都带组名时，搜组名会在同一页命中多条，结果被
 * 同一页的入口占满。
 *
 * 未声明分块的页面由 blocksForSection 给出 label 为空串的兜底块，跳过：该页已有
 * 分节级入口，再加一条同地址词条就是同一页两条命中。
 */
export function settingsBlockEntries(): SearchFeature[] {
  const entries: SearchFeature[] = [];

  for (const group of GROUPS) {
    for (const section of sectionsForGroup(group.id)) {
      for (const block of blocksForSection(group.id, section.id)) {
        if (block.label === "") continue;

        entries.push({
          id: `settings-block:${group.id}/${section.id}/${block.id}`,
          title: block.label,
          keywords: `settings 设置 ${section.label} ${block.label} ${block.description ?? ""}`,
          url: `/dashboard/settings/${group.id}/${section.id}#${settingsBlockAnchor(group.id, section.id, block.id)}`,
          scope: "editor",
        });
      }
    }
  }

  return entries;
}

/**
 * 后台若干入口的同义词。
 *
 * ⚠️ 它是**一张补丁表，不是一份清单** —— `editorFeatures()` 对没有条目的那些
 * href 给空串，所以这里漏掉一条不会少一个入口，只会少几个同义的搜法。这个区别
 * 值得写下来：一份「漏了就悄悄少一个功能」的表，与一份「漏了只是少几个词」的表，
 * 维护起来的心理成本完全不同。
 */
const ADMIN_KEYWORDS: Record<string, string> = {
  "/dashboard": "dashboard 后台 概览 admin",
  "/dashboard/articles": "posts 文章管理 写文章",
  "/dashboard/editor/new": "new post 写文章 新建文章 发布",
  "/dashboard/articles/categories": "categories 分类 栏目",
  "/dashboard/essays": "essays 随笔管理 写随笔",
  "/dashboard/essays/new": "new essay 写随笔 新建随笔",
  "/dashboard/essays/topics": "topics 专题 合集",
  "/dashboard/moments": "trice 瞬息 动态 说说",
  "/dashboard/comments": "comments 评论 审核",
  "/dashboard/users": "users 用户 账号 会员",
  "/dashboard/users/new": "new user 新建用户 加人",
  "/dashboard/users/manage": "manage users 用户管理 权限",
  "/dashboard/users/messages": "messages 消息 私信",
  "/dashboard/users/reports": "reports 举报 申诉",
  "/dashboard/photos": "media 媒体 图库",
  "/dashboard/files": "files 文件 上传",
  "/dashboard/gallery": "gallery photos 相册 照片",
  "/dashboard/linker": "linker 友链 友情链接 收藏",
  "/dashboard/live-text": "live text 一言 文字",
  "/dashboard/identity": "identity 身份中心 单点登录 sso oidc",
  "/dashboard/settings": "settings 设置 配置 选项 偏好",
};
