/**
 * App 外壳 —— 后台里「一个 App 自己那一摊」的通用形状。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它解决的是什么
 * ══════════════════════════════════════════════════════════════════════════
 * 统一身份中心与设置系统各自手写了一套「整条侧边栏被替换掉」的导航
 * （`identity-nav.tsx` / `settings-nav.tsx`）。两套的骨架逐字同构，差别只在
 * 别人写死在里面的那棵树。
 *
 * 而可选功能是一批**同一种形状**的东西：每个 App 有自己的一片地址空间、自己的
 * 内部导航、自己的设置页。照那两处的样子再抄一份，第三个 App 就要抄第三份 ——
 * 到那时「某个 App 少了一个返回按钮」这类差异会散在各自的副本里，谁也说不清
 * 哪一份才是对的。
 *
 * 所以这里把它抽成**数据**：注册一个 `AppShell`，主侧边栏的入口、进到内部之后
 * 的整条侧边栏、返回的方向，全部由这一份声明派生。**没有分支判断哪个 App** ——
 * 那是「接耦合」在这件事上的具体含义。
 *
 * ── 加一个 App = 在 `APPS` 里加一条 ─────────────────────────────────────
 * 不需要改 `nav.ts`、`dashboard-shell.tsx` 或任何组件。将来官方扩展与插件注册的
 * 也是这个类型 —— 所以这里**只放形状，不放任何 App 自己的业务**。
 *
 * ⚠️ 三条约束，与 `lib/nav.ts` 那两条同源（那个文件的头部解释了理由）：
 *
 *   1. **必须是纯数据。** 它会被服务端组件、客户端组件、探针脚本同时加载，
 *      不能 import `server-only` / React / zod / lucide。
 *   2. **图标用名字引用，不用组件。** `lucide-react` 的 barrel 里带着
 *      `"use client"`，import 它会把这份「纯数据」推到客户端边界之后。
 *      名字到组件的映射在 `components/dashboard/nav-icons.ts`。
 *   3. **保持 JSON 可序列化。** 服务端组件不能把函数递给客户端组件。
 *
 * 📌 **App 的名字从这里取，别处不要再写一遍** —— `APP_NAMES`
 * （`lib/apps.ts`）是那六个可选功能 App 的名字，这里的 `name` 是它在外壳里的
 * 显示名。两者指的是同一件事时，用 `APP_NAMES` 的值，不要另起一个写法。
 */

import { APP_NAMES } from "@/lib/apps";
import { ROMANCE_LOG_NAME } from "@/lib/brand";
import { AI_APP_SHELLS, AI_ENTRY_ANCHOR } from "@/lib/ai-app-shell";
import type { NavIconName } from "@/lib/nav";
import type { NavVisibleWhen } from "@/lib/nav";

/**
 * App 内部导航可用的图标名。
 *
 * 与 `NavIconName` 是两个联合类型，刻意不合并。后者管的是后台的主侧边栏，前者管的是
 * 某个 App 的内部。合并会让「主菜单里能用的图标」与「App 里能用的」互相牵制：主菜单
 * 新增一个图标，所有 App 的图标名字面量都要重新校验一遍。
 */
export type AppIconName =
  | "overview"
  | "links"
  | "categories"
  | "applications"
  | "texts"
  | "settings"
  /** DEAR AI 的落地页与内部导航。 */
  | "ai"
  /** Air Data 的存储目标列表。 */
  | "targets"
  /** Air Data 的本机存储。 */
  | "local"
  /* FeedBack 七项内部导航用的图标名。取值按语义取，不按页面顺序。 */
  | "insider-activity"
  | "insider-news"
  | "all-submissions"
  | "inbox"
  | "drafts"
  | "recent-submissions"
  | "new-feedback"
  /** The Monument 的落地页与内部导航。 */
  | "monument"
  /** 旅闻纪行的落地页与内部导航。 */
  | "travel"
  /** 音乐舱的落地页与内部导航。 */
  | "music"
  /** 浪漫绮绘的落地页与内部导航。 */
  | "romance"
  /** 云集成的落地页与内部导航。 */
  | "cloud"
  /** 关于页。 */
  | "info"
  /** 页面设计（旅闻 App 内的设计页）。 */
  | "palette"
  /** 订阅和支付内部导航图标。 */
  | "stats"
  | "subscriptions"
  | "payment"
  | "rules"
  | "orders"
  /**
   * FeedBack 面板的落地页图标。
   *
   * 入口是「账户」，不在下面 `nav` 的七项里：进去之后显示当前登录的账号与登出
   * 按钮。面板其余几项都要先有账号才有意义，所以账户不与之并列。
   */
  | "account";

export type AppNavLink = {
  kind: "link";
  href: string;
  label: string;
  icon: AppIconName;
  /** 与 `lib/nav.ts` 的同名字段同义：`prefix` 让子页面也点亮这一项。 */
  match: "exact" | "prefix";
};

/**
 * App 内部导航目前只有一层。
 *
 * ⚠️ **这不是「暂时只有一层」。** 主侧边栏需要分组，是因为它要同时回答「有哪些
 * 功能」与「这些功能各分几块」。App 内部回答的是同一个问题的一个子集 —— 再嵌套
 * 一层，读者要展开两次才看得到一个地址，而那正是这套「整条替换」要避免的事。
 *
 * 确实需要分组的 App 应当先问「这些条目能不能减少」，而不是先给导航加一层。
 */
export type AppNavNode = AppNavLink;

/**
 * 一个 App 的外壳声明。
 *
 * @typeParam 无 —— 这是一份**运行时被遍历**的数据，泛型在这里没有表达力。
 */
export type AppShell = {
  /** 标识符。与 `lib/apps.ts` 的 `AppId` 同值时表示它是那六个里的一个。 */
  id: string;
  /** 显示名。中文界面文案，用于导航的无障碍标签。 */
  name: string;
  /** 这一片地址空间的根。子页面都是它的后代，没有例外。 */
  basePath: string;
  /**
   * App 内部的落地页。必须真的存在于 `nav` 里，或者是一个有独立页面的地址。
   *
   * `icon` 可省。省了的话，图标从 `nav` 里同地址的一条取回来（见 app-nav.tsx）；
   * 落地页不在 `nav` 里时（FeedBack 即如此：入口不在七项之中）无可取来源，
   * 该行会空着一个图标位，看起来像漏画了。
   */
  home: { href: string; label: string; icon?: AppIconName };
  /**
   * App 的启用开关。给出后，主侧边栏对应行只在设置为真时出现（沿用
   * `mainEntry.visibleWhen` 的机制，在此处统一生成条件，免得每个 App 各写一遍
   * 而写错键名；键名错误的症状是开关已打开但侧边栏仍不出现）。
   *
   * 不给该键表示该 App 不受站主开关控制：主侧边栏里一直有该项。FeedBack 即如此，
   * 有无由产物本身决定，见下方 FeedBack 段落。
   *
   * 值为 `false` 时只隐藏入口，不隐藏设置页。设置页是重新打开该功能的唯一位置，
   * 隐藏之后无法恢复（与 `lib/nav.ts` 的 `NavVisibleWhen` 同一条）。
   */
  enabledSettingKey?: string;
  /**
   * 这个 App 自己的设置页 —— **它所有的配置都住在这里，不占用全局的设置页**。
   *
   * ⚠️ 路径必须在 `basePath` 之下（探针会核对）。理由不是整齐：App 的设置页放在
   * 自己的地址空间里，才能保证「进到这一片之后侧边栏换成它自己的」这条规则连续 ——
   * 一个跳出去的设置页会让侧边栏在中途变回主菜单，而看起来像走错了地方。
   */
  settings?: { href: string; label: string };
  /** 主侧边栏那一行的入口。 */
  mainEntry: {
    label: string;
    icon: NavIconName;
    /**
     * 插在这一项之后 —— 值是**主侧边栏里某个条目的 href**。
     *
     * ⚠️ 找不到锚点时**这一项不插入**，而不是退到末尾。理由：位置是站主定的
     * （「照片」和「统一身份中心」之间），悄悄挪到别处比不出现更难发现。
     * 锚点消失多半意味着主菜单被重构过，那时应当被看见。
     *
     * 与 `afterGroup` 二选一：需要落在某个顶层分组之后时用 `afterGroup`。
     */
    after?: string;
    /**
     * 插在某顶层分组之后 —— 值是 `NavGroup.id`（例如 `essays`）。
     *
     * 分组内子项的 href 大多以分组首项命名（`/dashboard/essays` 同时是分组首项），
     * 用 href 做锚点会落进分组内部；要落在整组之后就用本字段。
     */
    afterGroup?: string;
    /**
     * 落在某个父菜单里 —— 值是 `NavGroup.id`（例如 `apps`）。
     *
     * 给了本字段就忽略 `after` / `afterGroup`：组内次序由 `APPS` 的数组顺序决定，
     * 而不是由「A 插在 B 之后」的链条。链条在组内会失去意义 —— 一个组只有一层，
     * 任何成员的自由度仅剩「之后」的锚点，而多余的锚点与真实位置不一致时，不会有
     * 任何一处报错。
     *
     * 分组本身声明在 `lib/nav.ts`（位置、标签、图标是版面决定，不是某个 App 的
     * 属性）；此处只声明「我属于该分组」。
     */
    parentGroup?: string;
    /** 见 `NavVisibleWhen`。不给表示始终显示。 */
    visibleWhen?: NavVisibleWhen;
  };
  /**
   * App 自套外框，后台外壳不再代劳。
   *
   * 不给表示外壳按地址自动套上 AppFrame（Linker 与 Live Text 都是如此，两者并无
   * 「不该有导航列」的时刻）。给了则表示该 App 的主空间要按请求决定画不画导航列。
   *
   * 什么时候需要：登录闸。面板在未登录时不该露出自身的导航，一整列点进去全是要登录
   * 才看得到的东西，先摆出来是误导。而外壳是客户端组件、读不到服务端的会话，所以
   * 该判断只能由 App 侧做。
   *
   * 此字段是声明，不是「外壳里判一下是不是 FeedBack」。外壳照旧并无任何 App 专属
   * 分支：加一个 App 仍然只改本文件。
   */
  selfFramed?: boolean;
  /** App 内部的导航。顺序即渲染顺序。 */
  nav: readonly AppNavNode[];
};

/* -------------------------------------------------------------------------- */
/* Linker                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * MT Linker —— 友情链接管理。
 *
 * 地址：`/dashboard/linker`。主侧边栏的位置是站主定的 —— **「照片」和
 * 「统一身份中心」之间**，所以锚点是 `/dashboard/gallery`。
 *
 * 内部导航为四项，对应站主要求里的动作，而非参考实现的页面划分：
 *
 *   - `概览`       —— 本片区的家。待审数量、失联数量在此汇总。
 *   - `链接`       —— 新建 / 修改 / 删除 / 批量删除 / 查询 / 检查连通性，集中一处。
 *                     参考实现把「申请」与「管理」分成两页，而两者操作同一张表；
 *                     分成两页会让「申请是否通过」需要在两处各查一遍。站主要求
 *                     合并两页，链接页用分段选择器切换「链接 / 申请」。
 *   - `分类`       —— 站主要求「分类名可自定义」，因此需要可增删改的去处。
 *   - `自定义设置` —— 站主要求的屏蔽域名单配置。放在该 App 的侧边栏内，
 *                     不占用主侧边栏，也不混进全局设置。
 *
 * 顺序：动作在前、配置在后。`分类`排在`链接`之后，与主侧边栏里
 * 「文章列表 → 分类」「随笔列表 → 专题」是同一条次序。
 *
 * 0.40 起 Linker 可关闭：`apps.linker.enabled` 为假时主侧边栏入口隐藏，两个前台
 * 页面模板由注册表判为不可用，已引用页面显示功能关闭提示。设置页不受开关影响，
 * 站主仍可进入并重新打开。
 */
const LINKER: AppShell = {
  id: "linker",
  name: "Linker",
  basePath: "/dashboard/linker",
  home: { href: "/dashboard/linker", label: "概览" },
  /* 键名与 `lib/settings/registry.ts` 注册的 `apps.linker.enabled` 一致。 */
  enabledSettingKey: "apps.linker.enabled",
  mainEntry: {
    label: "Linker",
    icon: "linker",
    after: AI_ENTRY_ANCHOR,
  },
  nav: [
    {
      kind: "link",
      href: "/dashboard/linker",
      label: "概览",
      icon: "overview",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/linker/links",
      label: "链接",
      icon: "links",
      match: "prefix",
    },
    {
      kind: "link",
      href: "/dashboard/linker/categories",
      label: "分类",
      icon: "categories",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/linker/settings",
      label: "自定义设置",
      icon: "settings",
      match: "exact",
    },
  ],
};

/* -------------------------------------------------------------------------- */
/* Live Text                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Live Text —— 一言。
 *
 * 站点可开关的 App 都带 `enabledSettingKey`：关闭之后主侧边栏里不再有该入口。
 *
 * 内部导航为两项
 *
 *   `一言`  —— 增删改查与详情编辑，也是进入该 App 的落地页。
 *              概览页已取消：条数在列表页已经可见，单独一页只多一次点击。
 *              旧地址 `/dashboard/live-text` 重定向到一言列表页。
 *   `设置`  —— 默认头像、以及将来那些只影响这一片的配置。
 *              ⚠️ **它住在这里，不住在全局的「设置」里** —— 这一片的配置
 *              只有这一片关心，而站主是在看这一片的时候想起「那个要改」的。
 *
 * ⚠️ 前台那个总结页面挂在 `/says`（可被站主改，见 `lib/site-paths.ts`），
 * **与这里的 `/dashboard/live-text/texts` 是两回事** —— 一个给访客翻，一个给站主管。
 */
const LIVE_TEXT: AppShell = {
  id: "liveText",
  name: APP_NAMES.liveText,
  basePath: "/dashboard/live-text",
  home: { href: "/dashboard/live-text/texts", label: "一言", icon: "texts" },
  /*
    ⚠️ 这个键名必须与 `lib/settings/registry.ts` 里注册的那一项一致 ——
    探针会拿两边对账。写错的表现是「开关打开了、侧边栏还是不出现」。
  */
  enabledSettingKey: "apps.liveText.enabled",
  settings: { href: "/dashboard/live-text/settings", label: "设置" },
  mainEntry: {
    label: APP_NAMES.liveText,
    icon: "live-text",
    parentGroup: "apps",
  },
  nav: [
    {
      kind: "link",
      href: "/dashboard/live-text/texts",
      label: "一言",
      icon: "texts",
      match: "prefix",
    },
    {
      kind: "link",
      href: "/dashboard/live-text/settings",
      label: "设置",
      icon: "settings",
      match: "exact",
    },
  ],
};

/* The Monument */

/**
 * The Monument 纪念日。
 *
 * 可选 App：由 `apps.monument.enabled` 控制主侧边栏入口的显隐。位置在 Live Text
 * 之后（非核心功能排在核心内容之后，不抢随笔与文章的位置），所以用
 * `after: "/dashboard/live-text"`。
 *
 * 内部导航只有两项：总览与设置。纪念日的增删改在总览页内完成，不另开一层列表页。
 */
const MONUMENT: AppShell = {
  id: "monument",
  name: APP_NAMES.monument,
  basePath: "/dashboard/monument",
  home: { href: "/dashboard/monument", label: "总览", icon: "monument" },
  enabledSettingKey: "apps.monument.enabled",
  settings: { href: "/dashboard/monument/settings", label: "设置" },
  mainEntry: {
    label: APP_NAMES.monument,
    icon: "monument",
    parentGroup: "apps",
  },
  nav: [
    {
      kind: "link",
      href: "/dashboard/monument",
      label: "总览",
      icon: "overview",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/monument/settings",
      label: "设置",
      icon: "settings",
      match: "exact",
    },
  ],
};

/* 旅闻纪行 */

/**
 * 旅闻纪行（旅迹与见证）。
 *
 * 可选 App：由 `apps.travel.enabled` 控制入口显隐。锚点是 The Monument 的入口，
 * 两者相邻构成「随笔」之后的 App 区。
 */
const TRAVEL: AppShell = {
  id: "travel",
  name: APP_NAMES.travel,
  basePath: "/dashboard/travel",
  home: { href: "/dashboard/travel", label: "总览", icon: "travel" },
  enabledSettingKey: "apps.travel.enabled",
  settings: { href: "/dashboard/travel/settings", label: "设置" },
  mainEntry: {
    label: APP_NAMES.travel,
    icon: "travel",
    parentGroup: "apps",
  },
  nav: [
    {
      kind: "link",
      href: "/dashboard/travel",
      label: "总览",
      icon: "overview",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/travel/design",
      label: "页面设计",
      icon: "palette",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/travel/settings",
      label: "设置",
      icon: "settings",
      match: "exact",
    },
  ],
};

/*
  音乐舱
*/

/**
 * 音乐舱。
 *
 * 可选 App：由 `apps.music.enabled` 控制主侧边栏入口的显隐。内部导航为总览与设置；
 * 播放器与前台接入不在本轮范围，前台播放器读取走数据契约 `musicTrack`。
 */
const MUSIC: AppShell = {
  id: "music",
  name: APP_NAMES.music,
  basePath: "/dashboard/music",
  home: { href: "/dashboard/music", label: "总览", icon: "music" },
  enabledSettingKey: "apps.music.enabled",
  settings: { href: "/dashboard/music/settings", label: "设置" },
  mainEntry: {
    label: APP_NAMES.music,
    icon: "music",
    after: "/dashboard/linker",
  },
  nav: [
    {
      kind: "link",
      href: "/dashboard/music",
      label: "总览",
      icon: "overview",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/music/settings",
      label: "设置",
      icon: "settings",
      match: "exact",
    },
  ],
};

/*
  浪漫绮绘
*/

/**
 * 浪漫绮绘（影视、小说、动漫与游戏收藏）。
 *
 * 可选 App：由 `apps.romance.enabled` 控制主侧边栏入口的显隐。内部导航三项：
 * 总览（控制台首页）、文娱志（集合管理）、设置。主侧边栏位置在音乐舱之后，
 * 属于非核心功能区。
 */
const ROMANCE: AppShell = {
  id: "romance",
  name: APP_NAMES.romance,
  basePath: "/dashboard/romance",
  home: { href: "/dashboard/romance", label: "总览", icon: "romance" },
  enabledSettingKey: "apps.romance.enabled",
  settings: { href: "/dashboard/romance/settings", label: "设置" },
  mainEntry: {
    label: APP_NAMES.romance,
    icon: "romance",
    parentGroup: "apps",
  },
  nav: [
    {
      kind: "link",
      href: "/dashboard/romance",
      label: "总览",
      icon: "overview",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/romance/collection",
      label: ROMANCE_LOG_NAME,
      icon: "romance",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/romance/design",
      label: "页面设计",
      icon: "palette",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/romance/data",
      label: "数据",
      icon: "targets",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/romance/settings",
      label: "设置",
      icon: "settings",
      match: "exact",
    },
  ],
};

/*
  云集成
*/

/**
 * 云集成。气象、地图与影视三类外部服务的配置入口。
 *
 * 可选 App：由 `apps.cloud.enabled` 控制主侧边栏入口的显隐。位置在浪漫绮绘之后，
 * 与其它可选 App 同属非核心功能区。
 *
 * 内部导航两项：功能管理与关于。功能管理复用设置系统的分块表单，配置值登记在
 * `apps/cloud` 分节；关于页使用通用关于组件，只呈现图标、名称、版本与版权。
 *
 * 云集成不提供前台展示面。`searchApp` / `searchContent` 两项照注册表惯例登记，
 * 供将来接入前台搜索时使用；当前不产生搜索结果。
 */
const CLOUD: AppShell = {
  id: "cloud",
  name: APP_NAMES.cloud,
  basePath: "/dashboard/cloud",
  home: { href: "/dashboard/cloud", label: "功能管理", icon: "cloud" },
  enabledSettingKey: "apps.cloud.enabled",
  mainEntry: {
    label: APP_NAMES.cloud,
    icon: "cloud",
    parentGroup: "apps",
  },
  nav: [
    {
      kind: "link",
      href: "/dashboard/cloud",
      label: "功能管理",
      icon: "cloud",
      match: "exact",
    },
    {
      kind: "link",
      href: "/dashboard/cloud/about",
      label: "关于",
      icon: "info",
      match: "exact",
    },
  ],
};

/**
 * 全部已注册的 App 外壳。
 *
 * ⚠️ **顺序在这里无意义。** 主侧边栏的位置由各自 `mainEntry.after` 决定，
 * App 内部导航的顺序由各自的 `nav` 决定。这里的次序只影响遍历（例如探针的
 * 报错顺序），别依赖它。
 */
export const APPS: readonly AppShell[] = [
  ...AI_APP_SHELLS,
  LINKER,
  LIVE_TEXT,
  MONUMENT,
  TRAVEL,
  MUSIC,
  ROMANCE,
  CLOUD,

];

/* -------------------------------------------------------------------------- */
/* 查询                                                                        */
/* -------------------------------------------------------------------------- */

export function appShell(id: string): AppShell | undefined {
  return APPS.find((app) => app.id === id);
}

/** `pathname` 落在哪一个 App 的地址空间里，不落在任何一个里时是 `null`。 */
export function appForPathname(pathname: string): AppShell | null {
  /*
    前缀判定带那个斜杠，理由与 `lib/nav.ts` 的 `isWithin` 相同：
    没有它，`/dashboard/linkerfoo` 会落进 `/dashboard/linker` 这片地址空间。
  */
  return (
    APPS.find(
      (app) =>
        pathname === app.basePath || pathname.startsWith(`${app.basePath}/`),
    ) ?? null
  );
}

/** 一个 App 的全部条目，分组在这里不存在，所以只是展开。 */
export function appNavLinks(app: AppShell): AppNavLink[] {
  return [...app.nav];
}

/**
 * 这一条链接此刻该不该亮。
 *
 * 判据与 `lib/nav.ts` 的 `isLinkActive` **逐字相同** —— 两处刻意不共用实现：
 * 那边是主侧边栏的规则（分组、最长匹配胜），这里是 App 内部的规则（一层、无竞争）。
 * 将来其中一边改了，另一边不该被无声地带着走。
 */
export function isAppLinkActive(pathname: string, link: AppNavLink): boolean {
  if (link.match === "exact") return pathname === link.href;

  return pathname === link.href || pathname.startsWith(`${link.href}/`);
}

/**
 * App 内部此刻该点亮的那一条。
 *
 * ⚠️ 与主侧边栏不同，这里**不取最长匹配胜**：一层之内，两条 `prefix` 条目互相
 * 覆盖是我们自己写错了导航，而不是需要一条规则去裁决的情形。所以按顺序返回第一个
 * 命中的 —— 写错时的表现变成「总是亮靠前那一条」，比「亮哪一条取决于 href 长度」
 * 容易看出来。
 */
export function appActiveHref(app: AppShell, pathname: string): string | null {
  for (const link of app.nav) {
    if (isAppLinkActive(pathname, link)) return link.href;
  }

  return null;
}
