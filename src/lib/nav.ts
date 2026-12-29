/**
 * The dashboard navigation, as data.
 *
 * Before this, `sidebar-nav.tsx` held a flat array of four entries and no
 * notion of hierarchy — "文章" and "写文章" sat at the same level even though
 * one is a list and the other is an action on it. The tree below is the single
 * place that structure is declared; the sidebar renders it.
 *
 * Two deliberate constraints, both about keeping this module importable from
 * anywhere:
 *
 *   1. Icons are referenced by NAME, never as components. `lucide-react`'s
 *      barrel pulls in modules that carry `"use client"`, so importing it here
 *      would put this "pure data" file behind a client boundary and break any
 *      server-side caller. The name → component mapping lives in
 *      `components/dashboard/nav-icons.ts`.
 *
 *   2. Everything stays JSON-serialisable. React cannot pass a function from a
 *      Server Component to a Client Component, so a registry holding component
 *      references could never be handed across that boundary — which rules out
 *      reusing it for breadcrumbs or a server-rendered nav later.
 */

import { APPS } from "@/lib/app-shell";
import { IDENTITY_NAME } from "@/lib/brand";
import type { VisibleCondition } from "@/lib/settings/registry";

/** Icon names available to the navigation, resolved in `nav-icons.ts`. */
export type NavIconName =
  | "dashboard"
  | "articles"
  | "article-new"
  | "essays"
  | "essay-new"
  | "books"
  | "book-new"
  | "series"
  | "shelves"
  | "moments"
  | "comments"
  | "users"
  | "user-new"
  | "user-manage"
  | "messages"
  | "reports"
  | "category"
  | "files"
  | "file"
  | "album"
  | "avatar"
  | "system"
  | "identity"
  | "settings"
  /**
   * Air Data。主侧边栏的入口由 `lib/app-shell.ts` 的注册表派生，不在此处手写。
   *
   * 位置与 Linker、Live Text、FeedBack 三者不同：该入口位于「文件」分组内部，
   * 为该组末项。分组内的锚点由 `withAppEntries` 下探一层找到，见该函数注释。
   */
  | "storage"
  /** Linker。主侧边栏入口由 `lib/app-shell.ts` 的注册表派生。 */
  | "linker"
  /** Live Text。同上，入口也由那个注册表派生。 */
  | "live-text"
  /** FeedBack。同上。图标取带叹号的对话框，用途是提问题。 */
  | "feedback"
  /** The Monument。主侧边栏入口由 `lib/app-shell.ts` 注册表派生。 */
  | "monument"
  /** 旅闻纪行。同上。 */
  | "travel"
  /** 音乐舱。主侧边栏入口由 `lib/app-shell.ts` 注册表派生。 */
  | "music"
  /** 浪漫绮绘。主侧边栏入口由 `lib/app-shell.ts` 注册表派生。 */
  | "romance"
  /** 云集成。主侧边栏入口由 `lib/app-shell.ts` 注册表派生。 */
  | "cloud"
  /** 页面 App。独立根入口，不套 App 外壳。 */
  | "pages"
  /**
   * DEAR AI。独立的一级入口，不归任何分组。
   *
   * 图标取「星芒」：侧边栏里仅此一项表示「向远处取一个结果」，而星芒在 16px 下
   * 仍与文章、随笔、照片三枚分得开。
   */
  | "ai"
  /**
   * 「App」父菜单。
   *
   * 与设置里一组功能的图标同值（注册表的 `id: "apps"` 用的是 `boxes`）：两处指的
   * 是同一件事 —— 本站有哪些可选功能。刻意不用身份中心的积木图标，因为身份中心
   * 管的是「谁被允许接入本站」。
   */
  | "boxes"
  /** 订阅和支付。位于侧边栏「用户」之后、「文件」之前。 */
  | "commerce"
  /** 文章专栏。位于「文章」分组内。 */
  | "columns"
  /** 页面设计（旅闻 App 内部导航）。 */
  | "palette";

/**
 * 仅当这个条件成立时，这一项才出现在侧边栏里。
 *
 * ── 它服务的是「可选功能」这一类入口 ────────────────────────────────────
 * 后台里有一批**默认关闭、由站主按需启用**的功能。没有启用的时候，它的入口不该
 * 占着侧边栏一行：那一行点进去只会看到一个空页面，而侧边栏回答的是「这里现在
 * 有哪些东西可以走」。
 *
 * ── 为什么是数据而不是一个回调 ──────────────────────────────────────────
 * 与 `lib/settings/registry.ts` 里同名字段的一条理由：这个文件要保持 **JSON 可
 * 序列化**（React 不能把函数从服务端组件递给客户端组件），所以「读值、求值、
 * 过滤」整段发生在服务端（`lib/services/nav.ts`），这里只**声明依赖**。
 * 类型从注册表借，是为了让两处的条件写法只有一种 —— 用 `import type` 引入，
 * 编译期擦除，不会把注册表带进这个模块的运行时。
 *
 * ⚠️ **设置里的入口不适用这一条。** 未启用的 App 在「设置 → App」里照旧列着 ——
 * 那是**唯一**能把它们重新打开的地方，藏了就再也回不来了。
 */
export type NavVisibleWhen = VisibleCondition;

export type NavLink = {
  kind: "link";
  href: string;
  label: string;
  icon: NavIconName;
  /**
   * `exact` matches only the path itself; `prefix` also matches anything
   * nested beneath it. A section index page wants `prefix` so it stays lit
   * while you are inside one of its children.
   */
  match: "exact" | "prefix";
  /**
   * 停用侧边栏该条目的预取。
   *
   * 只有「渲染期间写库」的入口需要：Next 的 Link 进入视口就预取，而副作用发生在
   * 页面渲染里，用户没点也会多出一行。停用之后侧边栏不发预取请求。
   */
  noPrefetch?: boolean;
  fullDocument?: boolean;
  /** 见 `NavVisibleWhen`。不给表示这一项始终显示。 */
  visibleWhen?: NavVisibleWhen;
};

export type NavGroup = {
  kind: "group";
  id: string;
  label: string;
  icon: NavIconName;
  children: readonly NavLink[];
  /** 见 `NavVisibleWhen`。不给表示这一组始终显示。 */
  visibleWhen?: NavVisibleWhen;
};

export type NavNode = NavLink | NavGroup;

/**
 * First-level entries are categories, not pages.
 *
 * "文章" is a category holding two pages; "概览" and "设置" are single
 * destinations. Adding a page means adding a child here and nothing else — the
 * sidebar picks it up, and the longest-match rule below keeps exactly one entry
 * highlighted.
 */
/**
 * 导航树。
 *
 * ── 它为什么是静态的，而媒体分类不是 ────────────────────────────────────
 * 「文件 → 照片」是**功能**，不是数据。照片页里那些分类才是数据，它们以横向选项 Tab
 * 的形式出现在主区域顶部，**不进侧边栏**。
 *
 * 这条分工是刻意的。侧边栏回答的是「后台有哪些功能」，把一个功能的分类塞进二级菜单会
 * 同时踩两个坑：分类不是页面，它出现在导航里没有语义；而分类随时可以新增，侧边栏会跟着
 * 无限变长。
 */
const BASE_NAV: readonly NavNode[] = [
  {
    kind: "link",
    href: "/dashboard",
    label: "概览",
    icon: "dashboard",
    match: "exact",
  },
  {
    kind: "group",
    id: "articles",
    label: "文章",
    icon: "articles",
    children: [
      {
        kind: "link",
        href: "/dashboard/articles",
        label: "文章列表",
        icon: "articles",
        match: "prefix",
      },
      {
        kind: "link",
        href: "/dashboard/editor/new",
        label: "新文章",
        icon: "article-new",
        match: "exact",
        // 进页面就在服务端建一行草稿，所以不能预取。见 NavLink.noPrefetch。
        noPrefetch: true,
      },
      {
        kind: "link",
        href: "/dashboard/articles/columns",
        label: "专栏",
        icon: "columns",
        match: "prefix",
      },
      {
        kind: "link",
        href: "/dashboard/articles/categories",
        label: "分类",
        icon: "category",
        match: "exact",
      },
    ],
  },
  /*
    随笔。位置在**文章之后、瞬息之前** —— 三者是并列的内容类型，而随笔的篇幅与
    正式程度都在中间：文章最长、最正式，瞬息最短、最随手。

    三项：列表、新建、专题。专题排在最后 —— 它是配置，不是日常动作，与「文章 →
    分类」是同一个位置关系（那一组也是列表、新建、分类这个次序）。

    ⚠️ 「随笔列表」的 `match` 是 `prefix`，而 `/dashboard/essays/topics` 也以它
    开头。高亮的判定是**最长 href 胜**（`pickActiveHref`），所以停在专题页时高亮的
    是专题那一项而不是列表。这个依赖是有意的 —— 改动匹配规则时要一并考虑。
  */
  {
    kind: "group",
    id: "essays",
    label: "随笔",
    icon: "essays",
    children: [
      {
        kind: "link",
        href: "/dashboard/essays",
        label: "随笔列表",
        icon: "essays",
        match: "prefix",
      },
      {
        kind: "link",
        href: "/dashboard/essays/new",
        label: "新随笔",
        // 同一条理由：随笔入口也在渲染期间写库。
        noPrefetch: true,
        icon: "essay-new",
        match: "exact",
      },
      {
        kind: "link",
        href: "/dashboard/essays/topics",
        label: "专题",
        icon: "category",
        match: "exact",
      },
    ],
  },
  /*
    页面 App 的根入口。

    用户要求做成「随笔」下方的独立根菜单：页面与随笔并列，不归入任何分组。
    该入口无 App 外壳与内部二级导航，因此直接登记在 BASE_NAV，
    不注册到 `lib/app-shell.ts`。
  */
  {
    kind: "link",
    href: "/dashboard/pages",
    label: "页面",
    icon: "pages",
    match: "prefix",
  },
  /*
    瞬息的侧边栏位置：**文章之后、评论之前**。

    与设置那边同一个次序（注册表里写着「瞬息的设置组将来插在 posts 与 comments 之间」）。
    两处保持同样的次序不是为了好看 —— 侧边栏回答「有哪些功能」，设置回答「这些功能各自
    怎么配」，两边的顺序对不上时，找一项设置要多绕一次「它到底在哪一页」。

    ── 为什么它是一个 link 而不是 group ────────────────────────────────────
    文章那边是 group，因为「列表」与「写文章」是两个不同的去处。瞬息这边只有一处：
    `/dashboard/moments` 既是列表，也是入口；「新瞬息」是列表页上的一个按钮，点了直接
    进编辑器，不值得在侧边栏占一行。

    `match: "prefix"` 让编辑器（`/dashboard/moments/<id>/edit`）也把它点亮。文章那边
    的编辑器刻意什么都不点亮（它自己那条注释解释了原因：当时「文章列表」与它撞了）；
    这里没有第二个条目可撞，而「你正在编辑一条瞬息」本来就应该让「瞬息」这一项亮着。
  */
  {
    kind: "link",
    href: "/dashboard/moments",
    label: "瞬息",
    icon: "moments",
    match: "prefix",
  },
  /*
    评论是**一级入口**，不是「文章」下面的子项。

    它是独立的功能（将来要挂到瞬息、单页、成书上去），而且它有一个需要随时看到的数字：
    待审队列。藏在「文章 → 评论」下面，站主得先展开上一层才知道有没有东西要处理。
  */
  {
    kind: "link",
    href: "/dashboard/comments",
    label: "评论",
    icon: "comments",
    match: "prefix",
  },
  /*
    ── 用户 ────────────────────────────────────────────────────────────────

    位置：**「评论」之后、「文件」之前**（站主 2026-09-12 定）。评论与用户都是
    「人产生的东西」这一类 —— 评论是访客写的，用户是写评论的那些人。排在文件前面
    是因为文件是资源，与「谁在用这个站」不是一类。

    ── 为什么第一个子项是「用户概览」而不是「用户管理」 ────────────────────
    站主的话：「用户菜单的**根页面也是一个类似设置的功能落地页**」。
    参 `lib/settings/registry.ts` 与 `lib/identity-console.ts` 的先例 ——
    一个分组的标题要指向一个**真实存在的落地页**，而不是「碰巧排在第一位的那一项」。
    按 `NavGroupItem` 的渲染方式，分组的标题链接的就是 `children[0].href`，
    所以落地页必须是第一项，「用户管理」退到第二位。

    ⚠️ 这与「文章」那一组不同（那边第一项是列表，因为它没有落地页），
    与「文件」「设置」也不同 —— 后两个在一级里是 link 而不是 group。
    四种形状都是各按各的需要定的，别为了整齐把它们改成一样的。

    ── 四个子项各自的 `match` ──────────────────────────────────────────────
    「用户概览」用 `exact`：它是落地页，只在**恰好**那个地址上亮。用 prefix 的话
    它在任何子页面上都亮着，而一个永远亮着的「当前位置」等于没有当前位置。
    「用户管理」用 `prefix`：**编辑页**（`/dashboard/users/manage/<uid>/edit`）
    刻意不在侧边栏里占一格，但它属于用户管理，所以那一页上亮的是这一项。
    「新建用户」用 `exact` —— 它是编辑器，不是「新用户列表」。
  */
  {
    kind: "group",
    id: "users",
    label: "用户",
    icon: "users",
    children: [
      {
        kind: "link",
        href: "/dashboard/users",
        label: "用户概览",
        icon: "users",
        match: "exact",
      },
      {
        kind: "link",
        href: "/dashboard/users/new",
        label: "新建用户",
        icon: "user-new",
        match: "exact",
      },
      {
        kind: "link",
        href: "/dashboard/users/manage",
        label: "用户管理",
        icon: "user-manage",
        match: "prefix",
      },
      {
        kind: "link",
        href: "/dashboard/users/messages",
        label: "消息管理",
        icon: "messages",
        match: "exact",
      },
      {
        kind: "link",
        href: "/dashboard/users/reports",
        label: "举报和申诉",
        icon: "reports",
        match: "exact",
      },
    ],
  },
  {
    kind: "group",
    id: "files",
    label: "文件",
    icon: "files",
    children: [
      {
        kind: "link",
        href: "/dashboard/photos",
        /*
          ⚠️ 叫「媒体」，**不叫「照片」** —— 站主 2026-09-13 定。

          改名是因为两个入口真的在管两件事，而它们原先同名：

            「文件 → 媒体」（这里）    站点的**资源库** —— 所有上传的图与视频，
                                      不分类别、不参与策展，只管「磁盘上有什么」。
            一级的「照片」              **相册** —— 从资源里挑出来、加了标题与标签、
            （`/dashboard/gallery`）    有自己的瀑布流与详情的那一套。

          同名会让站长在「我要找那张图」时点错地方，而两次点击之后才发现 ——
          那时他会以为是自己记错了。
        */
        label: "媒体",
        icon: "album",
        // Prefix：点在某个分类的 Tab 上时，这一项仍然该亮着。
        match: "prefix",
      },
      {
        kind: "link",
        href: "/dashboard/files",
        /*
          ⚠️ 「文件管理」与「媒体」是**两页**，不是同一页的两个筛选项。

          它们回答两个问题：

            媒体（上面那一项）  「我的图与视频都有些什么」—— 一个**看**的地方。
            文件管理（这里）    「我传上来的附件都堆在哪儿」—— 一个**管**的地方。

          判据是 `kind`（「它是什么」：有没有一帧画面可以铺在网格上），与分类
          （「它是干什么用的」）是正交的两条轴。一个传错了分类的 `.zip` 仍然该在
          这里出现，所以这一页同时用着两者。

          📌 这一条 2026-09-16 才补上。在那之前这里写过一句「留给以后：文章附件、
          软件 release、用户自定义的 CSS / JS，得单独设计」—— 那个顾虑对「软件
          release」成立（它有版本号与说明，是另一套模型），对**附件**不成立：附件
          就是文件，它落在 `media` 表与 `files` 分类里，不需要新模型。

          而适龄与水印那两样在这一页是自然消解的，不是被特判掉的：适龄遮罩对
          **未定级**的项只有包装层、没有遮罩（见 `age-mask.tsx`），而附件本来就不
          会定级。
        */
        label: "文件管理",
        icon: "file",
        // 这一页没有下级路由（不像「媒体」下面按分类分 Tab），所以是精确匹配。
        match: "exact",
      },
    ],
  },
  /*
    ── 照片 ────────────────────────────────────────────────────────────────

    站主 2026-09-12：「在后台的侧边栏（**文件之外**）单独开一个『照片』功能」。

    ⚠️ 「文件之外」是字面意思：它**不在** `files` 分组里面，也不是那组的第三项。
    两者管的不是一回事 —— 「文件」是站点的**资源库**（照片、以后的附件与 release），
    「照片」是**相册**：从资源里挑出来、加了标题标签、有自己的瀑布流与灯箱的那一套。
    把一个策展功能塞进资源管理下面，会让「文件」那一组承诺一件它不做的事。

    位置紧挨在「文件」之后：两处找的是同一批东西（磁盘上的图），挨着走少绕一次。

    ── 为什么是 link 而不是 group ──────────────────────────────────────────
    与瞬息、身份中心同一个理由：它只指向一条路线（相册本身），
    「从相册里挑照片」是那一页上的一个按钮，不值得在侧边栏占一行。
  */
  {
    kind: "link",
    href: "/dashboard/gallery",
    label: "照片",
    icon: "album",
    match: "prefix",
  },
  /*
    统一身份中心。

    ── 为什么在这两个之间 ──────────────────────────────────────────────────
    它既不是内容功能（文章 / 瞬息 / 评论 / 文件），也不是「某个功能怎么配」。
    它和设置一样属于**站点的底座** —— 一个管账号本身，一个管站点本身。所以排在
    「文件」之后、「设置」之前，紧挨着它的同类。

    ── 为什么是 link 而不是 group ─────────────────────────────────────────
    与瞬息同一个理由。身份中心自己有整条二级侧边栏：进 `/dashboard/identity` 后
    整条侧边栏被替换掉（复刻设置系统的做法，见 `identity-nav.tsx`），所以在一级
    导航里它只需要一个入口。

    `prefix` 而非 `exact` —— 进到它任意一个子页时，这一项都该亮着。
  */
  /*
    DEAR AI 的入口由 `lib/app-shell.ts` 的注册表派生，此处不再单独写一条。
  */
  /*
    App 区域

    站主 2026-11-09 定：把原先在「照片」之后平铺的五个内建 App 收进一个父菜单
    （规格 §7.1 / D2）。

    为什么取静态的一棵树加空的 children：五个成员仍由 `lib/app-shell.ts` 的注册表
    派生（该处才是「一个 App 声明一次」的位置），`withAppEntries()` 按
    `mainEntry.parentGroup` 把入口填进来。此处只声明分组本身 —— 分组在树上的位置、
    标签与图标属于版面决定，不是某个 App 的属性；由第一个 App 声明分组会把「组在哪」
    绑到注册顺序上。

    children 在此是空数组，只在探针与 `visibleNav()` 之间短暂为真：`NAV` 是
    `withAppEntries()` 的返回值，五个入口已经填好；客户端拿到的 `visibleNav()` 还会
    按各自的开关再滤一遍，滤空的分组由 `filterNav()` 整体丢掉（见 `lib/services/nav.ts`），
    五个 App 全部关闭时不会留下一个点开即空的壳。

    位置：音乐舱之后、身份中心之前。Linker 与音乐舱的锚点因此顺延到 AI 之后
    （见 `lib/app-shell.ts` 两处 `mainEntry.after`）。
  */
  {
    kind: "group",
    id: "apps",
    label: "App",
    icon: "boxes",
    children: [],
  },
  {
    kind: "link",
    href: "/dashboard/identity",
    label: IDENTITY_NAME,
    icon: "identity",
    match: "prefix",
  },
  {
    kind: "link",
    href: "/dashboard/settings",
    label: "设置",
    icon: "settings",
    // Prefix, so it stays lit while inside any of the seven settings pages.
    match: "prefix",
  },
];

/**
 * 把各个 App 的主侧边栏入口插进上面那棵树。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么入口是派生的，而不是在这里再写一行
 * ══════════════════════════════════════════════════════════════════════════
 * 一个 App 有**两处**要在导航里露面：主侧边栏的那一行，与进到内部之后的整条
 * 侧边栏。两处分别手写，就会有两个真相 —— 而它们的失效方式很安静：改了一处、
 * 忘了另一处，症状是「点进去之后侧边栏没换」或者「换了但回不去」。
 *
 * 所以主侧边栏这一行由 `lib/app-shell.ts` 的声明派生。加一个 App 只改那一处，
 * 这里不用动 —— 这正是「接耦合」在这个文件上的含义。
 *
 * ── 插入位置 ─────────────────────────────────────────────────────────────
 * 由各自的 `mainEntry.after` 决定（值是主侧边栏里某个条目的 href）。锚点可以位于
 * 顶层，也可以位于某个分组的 `children` 内 —— 后者表示落在该分组内的某个位置，
 * Air Data 因此能排在「文件」分组的末尾，而不是另起一个顶层入口。
 * 锚点找不到时不插入，理由见 `AppShell.mainEntry.after` 的注释。
 *
 * ⚠️ 锚点是在**已经插好的结果**上找的，所以两个 App 声明同一个锚点时，后一个会
 * 排在先插入的那个之后。顺序确定，不依赖遍历次序的偶然 —— `APPS` 的数组顺序
 * 因此不参与位置判定。
 */
/**
 * 把一项插在锚点之后，返回新的树；锚点找不到时返回 `null`。
 *
 * 锚点可能位于顶层，也可能位于某个分组的 `children` 内。Air Data 的入口位于
 * 「文件」分组内部，因此后者为必需。两处均未命中时返回 `null`，由调用方保持
 * 「锚点找不到则不插入」的原语义。
 *
 * 分组内插入需要重建该分组节点：`BASE_NAV` 是只读数据，就地修改 `children`
 * 等于修改模块级常量，而该常量同时被其他调用方持有。
 */
function insertAfterAnchor(
  nodes: readonly NavNode[],
  anchorHref: string,
  entry: NavLink,
): readonly NavNode[] | null {
  const top = nodes.findIndex(
    (node) => node.kind === "link" && node.href === anchorHref,
  );

  if (top !== -1) {
    return [...nodes.slice(0, top + 1), entry, ...nodes.slice(top + 1)];
  }

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (!node || node.kind !== "group") continue;

    const child = node.children.findIndex((link) => link.href === anchorHref);
    if (child === -1) continue;

    const children = [
      ...node.children.slice(0, child + 1),
      entry,
      ...node.children.slice(child + 1),
    ];

    return [
      ...nodes.slice(0, index),
      { ...node, children },
      ...nodes.slice(index + 1),
    ];
  }

  return null;
}

/**
 * 把一项插在某个顶层分组的后面。
 *
 * 与 `insertAfterAnchor` 分开：锚点字符串可能同时是分组内某个子项的 href，此时
 * 前者会插进分组内部，而调用方要的是「整组之后」。分组 id 是稳定的代码标识
 * （`NavGroup.id`），用该标识定位不会与地址空间混淆。
 */
function insertAfterGroup(
  nodes: readonly NavNode[],
  groupId: string,
  entry: NavLink,
): readonly NavNode[] | null {
  const index = nodes.findIndex(
    (node) => node.kind === "group" && node.id === groupId,
  );

  if (index === -1) return null;

  return [...nodes.slice(0, index + 1), entry, ...nodes.slice(index + 1)];
}

/**
 * 把一项追加到某个顶层分组的末尾，返回新的树；分组不存在时返回 `null`。
 *
 * 与两个 `insertAfter*` 同一个形状：不改动传入的数组与分组对象。`BASE_NAV` 是
 * 模块级只读常量，就地改 `children` 会污染所有持有者。
 */
function appendToGroup(
  nodes: readonly NavNode[],
  groupId: string,
  entry: NavLink,
): readonly NavNode[] | null {
  const index = nodes.findIndex(
    (node) => node.kind === "group" && node.id === groupId,
  );

  if (index === -1) return null;

  const group = nodes[index];
  if (!group || group.kind !== "group") return null;

  return [
    ...nodes.slice(0, index),
    { ...group, children: [...group.children, entry] },
    ...nodes.slice(index + 1),
  ];
}

/** 一个 App 在主侧边栏里的入口行。显隐条件与匹配方式在两种落点上完全一致。 */
function appEntry(app: (typeof APPS)[number]): NavLink {
  return {
    kind: "link",
    href: app.basePath,
    label: app.mainEntry.label,
    icon: app.mainEntry.icon,
    // prefix：进入任意子页时，入口都保持点亮。
    match: "prefix",
    /*
      可选 App 的显隐条件由 `enabledSettingKey` 派生，优先于
      `mainEntry.visibleWhen`。

      若由每个 App 各自书写该条件，六个 App 即六处
      `{ key: "apps.x.enabled", equals: true }`；写错一个键名的表现是「开关打开了、
      侧边栏里仍然不出现入口」，两侧看起来都正常。改为派生之后，键名只在注册表里
      出现一次。
    */
    visibleWhen: app.enabledSettingKey
      ? { key: app.enabledSettingKey, equals: true }
      : app.mainEntry.visibleWhen,
  };
}

function withAppEntries(base: readonly NavNode[]): readonly NavNode[] {
  let nodes: readonly NavNode[] = [...base];

  /*
    两遍，而不是一遍。

    第一遍只处理落在一级里的 App（`after` / `afterGroup`），第二遍把父菜单里的成员
    追加进各自的组。合并成一遍也能执行，但结果依赖 `APPS` 的数组顺序先把组内成员排在
    后面；该次序仅偶然成立，不是由代码保证的。分组本身来自 `BASE_NAV`，两遍走完之后
    组内次序只由 `APPS` 的顺序决定。
  */
  for (const app of APPS) {
    if (app.mainEntry.parentGroup) continue;

    const next = app.mainEntry.afterGroup
      ? insertAfterGroup(nodes, app.mainEntry.afterGroup, appEntry(app))
      : app.mainEntry.after
        ? insertAfterAnchor(nodes, app.mainEntry.after, appEntry(app))
        : null;

    // 锚点不在，宁可不出现也不挪到末尾。见 `AppShell.mainEntry.after`。
    if (next === null) continue;

    nodes = next;
  }

  for (const app of APPS) {
    const groupId = app.mainEntry.parentGroup;
    if (!groupId) continue;

    const next = appendToGroup(nodes, groupId, appEntry(app));

    // 组不在，与「锚点不在」同一条处置：宁可不出现，也不另起一个位置。
    if (next === null) continue;

    nodes = next;
  }

  return nodes;
}

export const NAV: readonly NavNode[] = withAppEntries(BASE_NAV);

/** Every navigable entry, with groups flattened away. */
export function navLeaves(nodes: readonly NavNode[] = NAV): NavLink[] {
  return nodes.flatMap((node) =>
    node.kind === "link" ? [node] : [...node.children],
  );
}

export function isLinkActive(pathname: string, link: NavLink): boolean {
  if (link.match === "exact") return pathname === link.href;

  // Compared against `href + "/"` rather than a bare `startsWith(href)`, so
  // `/dashboard/settings-archive` does not light up `/dashboard/settings`.
  return pathname === link.href || pathname.startsWith(`${link.href}/`);
}

/**
 * The single link that should be marked as the current page.
 *
 * Longest href wins, so exactly one entry is highlighted even when two of them
 * match. The case that motivated it: the article editor used to live at
 * `/dashboard/articles/<id>/edit`, which matched "文章列表" (prefix on
 * `/dashboard/articles`) at the same time as it matched nothing else — so the
 * sidebar claimed you were on the list while you were writing.
 *
 * Moving the editor to its own route removed that overlap entirely, and the
 * editor is now highlighted by nothing, which is the point: it is a module, not
 * a destination in the tree. The rule stays anyway — it is what keeps "exactly
 * one active entry" true as more entries are added, rather than something that
 * happens to hold today.
 */
export function pickActiveHref(
  pathname: string,
  leaves: readonly NavLink[] = navLeaves(),
): string | null {
  let best: NavLink | null = null;

  for (const link of leaves) {
    if (!isLinkActive(pathname, link)) continue;
    if (best === null || link.href.length > best.href.length) best = link;
  }

  return best?.href ?? null;
}

/** Whether any child of this group is the current page. */
export function isGroupActive(pathname: string, group: NavGroup): boolean {
  return group.children.some((child) => isLinkActive(pathname, child));
}

/* -------------------------------------------------------------------------- */
/* Which sidebar is showing                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 某一个 App 自己的那一层侧边栏。
 *
 * ⚠️ **是一个字符串而不是一个枚举成员。** 枚举成员要在**这个文件**里逐个列举，
 * 而 App 是注册进来的 —— 每加一个 App 都回来改这里，就等于把「加一个 App 只改
 * `lib/app-shell.ts`」这句话作废。带前缀的字符串让层级仍然是**可比较、可存进
 * 客户端状态**的普通值，同时把「有哪些 App」这件事留在注册表里。
 *
 * 前缀而不是裸 id：将来若有一个 App 的 id 恰好叫 `settings`，裸 id 会让它和设置
 * 那一层撞上，而那种冲突在类型上完全看不出来。
 */
/**
 * 后台外壳能显示的三类侧边栏。
 *
 * `"main"` 是上面那棵树。其余两类都**不是**它的分支 —— 它们把整列换掉，一层
 * 一层往下（见 `settings-nav.tsx`、`identity-nav.tsx`）。
 *
 * ⚠️ **App 曾经是第四类，现在不是了。** App 的导航渲染在它自己的主空间里，
 * 不占用这一列 —— 见 `components/dashboard/app-frame.tsx` 的文件头。
 */
export type SidebarLevel = "main" | "settings" | "identity";

/**
 * Where a URL says the reader is, in sidebar terms.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  Why this is a pure function of the pathname while the shell keeps state
 * ══════════════════════════════════════════════════════════════════════════
 * 侧边栏和主空间是**分开判定**的：「返回」只把侧边栏退回上一层，右侧主空间一行都
 * 不重载，因此那次操作**不产生导航**。既然不导航，pathname 就不会变 —— 所以这一层
 * 真相只能由调用方持有（`dashboard-shell.tsx` 里的 `levelOverride`），这里给出的是
 * **默认值**，不是最终答案。
 *
 * `settings`、`identity` 与每个 App 都是整棵子树，所以「那一段本身」和「它下面的
 * 任何东西」都算。`startsWith(root + "/")` 里那个斜杠是防撞车用的 —— 没有它，
 * `/dashboard/settings-archive` 会点亮设置侧边栏。判据与 `isLinkActive` 同款。
 *
 * ── 顺序 ─────────────────────────────────────────────────────────────────
 * 设置与身份中心在前，App 在后。三者互不重叠（`check:routes` 会挡下地址空间
 * 的重叠），所以这个顺序只在**真的撞上**时才起作用 —— 那时先命中的是硬编码的
 * 那两个，而不是某个后注册的 App。这是有意的：一个 App 不该因为先被遍历到就把
 * 设置系统抢走。
 */
export function sidebarLevelFor(pathname: string): SidebarLevel {
  if (isWithin(pathname, "/dashboard/settings")) return "settings";
  if (isWithin(pathname, "/dashboard/identity")) return "identity";

  /*
    ⚠️ **App 不在这里。**

    它们一度各占一层，进到某一片地址空间就把主侧边栏整条换掉。现在不是了：App 的
    导航渲染在它自己的主空间里（见 `components/dashboard/app-frame.tsx`），主侧边栏
    始终是下面这棵树。所以从 URL 推导层级时，App 那一片给出的就是 `"main"`。

    📌 但「当前在哪一个 App 里」这个问题仍然有人要回答 —— 那一处用
    `appForPathname()`（`lib/app-shell.ts`），它按注册表查，加一个 App 不改任何代码。
  */
  return "main";
}

/** `pathname` is `root` itself, or something nested under it. */
function isWithin(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}
