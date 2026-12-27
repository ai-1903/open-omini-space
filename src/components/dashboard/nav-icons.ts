import type * as React from "react";

import {
  ActivityIcon,
  BarChart3Icon,
  BlocksIcon,
  BookHeartIcon,
  BookOpenIcon,
  BookPlusIcon,
  CalendarHeartIcon,
  BoxesIcon,
  LayoutGridIcon,
  LibraryIcon,
  CloudIcon,
  CodeIcon,
  ClockIcon,
  CompassIcon,
  CreditCardIcon,
  CrownIcon,
  DatabaseIcon,
  FeatherIcon,
  FileIcon,
  FilePlusIcon,
  FileTextIcon,
  FilesIcon,
  FingerprintIcon,
  FlagIcon,
  FolderIcon,
  HardDriveIcon,
  InboxIcon,
  LayersIcon,
  LayoutDashboardIcon,
  Link2Icon,
  CircleUserRoundIcon,
  LockIcon,
  MessageCircleIcon,
  MessageSquareIcon,
  MegaphoneIcon,
  MessageSquareWarningIcon,
  MessagesSquareIcon,
  MusicIcon,
  NewspaperIcon,
  PencilLineIcon,
  PaletteIcon,
  ImagesIcon,
  InfoIcon,
  PlusIcon,
  QuoteIcon,
  ReceiptTextIcon,
  ScrollTextIcon,
  SquarePenIcon,
  SearchIcon,
  StickyNoteIcon,
  TagsIcon,
  SettingsIcon,
  ShieldIcon,
  SlidersHorizontalIcon,
  UserCogIcon,
  UserPlusIcon,
  UserRoundIcon,
  UsersIcon,
  ZapIcon,
} from "lucide-react";

import type { AppIconName } from "@/lib/app-shell";
import type { IdentityIconName } from "@/lib/identity-console";
import type { NavIconName } from "@/lib/nav";
import type { SettingsIconName } from "@/lib/settings/registry";

export type NavIconComponent = React.ComponentType<{
  className?: string;
  "aria-hidden"?: boolean;
}>;

/**
 * Icon-name → component, the one place `lucide-react` is imported for
 * navigation.
 *
 * Kept apart from the registries on purpose. Both `lib/nav.ts` and
 * `lib/settings/registry.ts` are pure data read by server code and by the plain
 * Node seed script; giving them component references would drag a client
 * library into both.
 *
 * This module has no `"use client"` directive, and that is deliberate: it holds
 * no state, so a Server Component may import it and look up an icon to render.
 * The icons themselves are client components (lucide marks them so), which is
 * exactly what lets a server page render one.
 *
 * `Record<Name, NavIconComponent>` rather than a lookup function, so the compiler
 * rejects a name that has no icon the moment one is added to the union.
 */

export const NAV_ICONS: Record<NavIconName, NavIconComponent> = {
  dashboard: LayoutDashboardIcon,
  // 单页文稿：与「文章」的纸页形状区分，收起侧栏时仍分得开。
  pages: StickyNoteIcon,
  // 音符：音乐舱入口，与 App 内 home 用同一枚。
  music: MusicIcon,
  /*
    带心的书页：文娱志是收下来的作品记录。心形与书页合成一枚，把阅读物与影视、
    动漫、游戏放在同一个记号里；与文章的一页纸、随笔的羽毛笔在收起侧栏的宽度下也
    分得开。
  */
  romance: BookHeartIcon,
  // 调色板：页面设计入口，与设置组的「外观」同义。
  palette: PaletteIcon,
  // 纪念日与纪念碑：主侧边栏与 App 内一致使用同一枚。
  monument: CalendarHeartIcon,
  // 罗盘：旅行方向的记号，与「分类」「标签」等整理型图标区分得开。
  travel: CompassIcon,
  articles: FileTextIcon,
  "article-new": PlusIcon,
  /*
    羽毛笔：随笔是「非正式文稿」那一档。形状也必须与文章那个「一页纸」分得开 ——
    侧边栏收起时只剩图标，两个相近的形状在这一列里读不出区别。

    「新随笔」用带加号的那张纸，而不是与「新文章」同一个纯加号：两者在收起状态下
    会变成同一个记号，而它们属于不同的组、建的是不同的东西。
  */
  essays: FeatherIcon,
  "essay-new": FilePlusIcon,
  books: BookOpenIcon,
  "book-new": BookPlusIcon,
  series: LibraryIcon,
  shelves: LayoutGridIcon,
  // 闪电：`瞬息` 的字面意思就是「一眨眼之间」，而文章、评论那几个图标都不带这层时间感。
  moments: ZapIcon,
  comments: MessagesSquareIcon,
  category: TagsIcon,
  // 「文件」用 file 系（一叠纸），不是文件夹 —— 站主 2026-09-13 定。
  // 文件夹说的是「一个容器」，而这一组管的是**站点的资源文件本身**。
  files: FilesIcon,
  // 单张纸 —— 「文件 → 文件管理」。与上面那个「一叠纸」是同一个系列的一对：
  // 组是那一叠（站点的资源），子项是其中一张（一份附件）。
  file: FileIcon,
  album: ImagesIcon,
  avatar: UserRoundIcon,
  system: FolderIcon,
  // 指纹：身份中心管的是「你是谁」这件事本身。不用盾牌 —— ShieldIcon 已经是
  // 「设置 → 安全」那一项的图标，两处都用盾牌会让「安全」与「身份」在侧边栏里
  // 长得一样，而它们是两回事（一个是功能的安全策略，一个是账号体系）。
  identity: FingerprintIcon,
  settings: SettingsIcon,
  ai: ZapIcon,
  /*
    一叠盒子 —— 「App」父菜单。与设置里一组功能的图标同值（注册表 `id: "apps"`
    用的是 `boxes`）：两处指的是同一件事，即本站有哪些可选功能。刻意不用身份中心
    的积木图标，因为身份中心管的是「谁被允许接入本站」。
  */
  boxes: BoxesIcon,

  /*
    「用户」那一组。

    ⚠️ 两个「用户」图标是**刻意分开**的：`user-manage` 用带齿轮的那个人
    （管理动作），`users` 用并肩的两个人（这一组的名字与落地页）。
    一整组里出现两个一模一样的图标时，收起状态的侧边栏会变得没法读 ——
    而收起恰恰是这个分组最常被看到的样子（宽度只有 4.25rem，只剩图标）。

    评论用 `MessagesSquareIcon`（多个人在说话），消息管理用
    `MessageCircleIcon`（一对一的一条）。两者摆在同一列里，形状必须一眼分得开。
    举报和申诉用旗子：它是「往上递一件事」的那个动作，与内容治理同族。
  */
  users: UsersIcon,
  "user-new": UserPlusIcon,
  "user-manage": UserCogIcon,
  messages: MessageCircleIcon,
  reports: FlagIcon,
  /*
    两个链环 —— 「照片」与「统一身份中心」之间的那个 App 入口。
    用 `Link2` 而不是 `Link`：后者是一段带斜杠的示意文字，在 16px 下与
    `Unlink` / `Link2Off` 几乎分不出来，而这一项要表达的是「链出去的那些站」。
  */
  linker: Link2Icon,
  /*
    Air Data —— 一块磁盘。

    取磁盘而不是云：Air Data 管的是「字节落在哪儿」，覆盖面包含本机存储与将来的
    服务器存储池，云形图标会把范围说小。与「媒体」的 ImagesIcon、「文件管理」的
    FileIcon 在 16px 下也分得开。
  */
  storage: HardDriveIcon,
  /* 一段带引号的短文本 —— 一言的形态。 */
  "live-text": QuoteIcon,
  // 带叹号的对话框，用途是提问题。与不带叹号的消息图标是两回事。
  feedback: MessageSquareWarningIcon,
  /*
    云集成 —— 一片云。

    与 Air Data 的磁盘刻意不同：磁盘表达字节存储位置，云形表达外部服务接入配置。
    在收起侧栏的宽度下，两种形状容易区分。
  */
  cloud: CloudIcon,
  commerce: CreditCardIcon,
  columns: LayersIcon,
};

/**
 * 身份中心控制台的图标。
 *
 * 与上面两个同一套约定：`Record<Name, …>`，`lib/identity-console.ts` 里加一个
 * 分组而这里没跟上时，编译器会当场拦下 —— 那正是一次静默失效最便宜的发现时机。
 *
 * `security` 用盾牌（与「设置 → 安全」同义），`apps` 用积木（一堆可插拔的接入方），
 * `status` 用心电（在跑、通不通）。
 */
export const IDENTITY_ICONS: Record<IdentityIconName, NavIconComponent> = {
  dashboard: LayoutDashboardIcon,
  general: SlidersHorizontalIcon,
  security: ShieldIcon,
  apps: BlocksIcon,
  status: ActivityIcon,
};

export const SETTINGS_ICONS: Record<SettingsIconName, NavIconComponent> = {
  sliders: SlidersHorizontalIcon,
  palette: PaletteIcon,
  search: SearchIcon,
  "file-text": FileTextIcon,
  message: MessageSquareIcon,
  users: UsersIcon,
  // 一叠纸 —— 「设置 → 文件」那一组。与一级导航里那个「文件」同一个图标：
  // 两处指的是同一件事（站点的媒体资源），而它们分别出现在「有哪些功能」与
  // 「这些功能怎么配」两张地图上，图标对不上会让人以为后者管的是别的。
  files: FilesIcon,
  shield: ShieldIcon,
  lock: LockIcon,
  code: CodeIcon,
  // 指纹：与一级导航里那个「身份中心」同一选择，理由见 `NAV_ICONS.identity`
  // 上面那段注释 —— 「你是谁」与「允许你做什么」不该长得一样。
  fingerprint: FingerprintIcon,
  // 一叠盒子 —— 「设置 → App」那一组。**刻意与身份中心的 `apps`（积木）不同**：
  // 那一组管「谁被允许接入本站」，这一组管「本站自己有哪些可选功能」。
  boxes: BoxesIcon,
};

/**
 * App 内部导航的图标 —— 任意一个 App 的侧边栏都用这一张表。
 *
 * 与上面三张同一套约定（`Record<Name, …>`，编译器兜住漏配）。但**共享范围不同**：
 * 上面三张各自服务一处（主菜单 / 身份中心 / 设置），这一张服务**全部 App**。
 *
 * ⚠️ 所以这里的名字要**按语义**取，不要按某一个 App 的用词取。`categories` 而不是
 * 「linker-categories」：下一个 App 也会有一组分类，而它们该长得一样 —— 那正是
 * 「新 App 不该看起来像从别的网站长出来的」这条要求在图标上的样子。
 *
 * ⚠️ 也是因为这个，**不要在这里做「某个 App 的特殊图标」**。确实需要专属图标时，
 * 先把名字取得足够通用；取不通用，就是那个概念其实不该共用。
 */
export const APP_ICONS: Record<AppIconName, NavIconComponent> = {
  ai: ZapIcon,
  monument: CalendarHeartIcon,
  travel: CompassIcon,
  // 与主侧边栏该 App 入口同一枚：两处指同一批收藏记录。
  romance: BookHeartIcon,
  // 页面设计：与主侧边栏、设置组「外观」共用调色板。
  palette: PaletteIcon,
  music: MusicIcon,
  "insider-activity": NewspaperIcon,
  "insider-news": MegaphoneIcon,
  "all-submissions": FilesIcon,
  inbox: InboxIcon,
  drafts: PencilLineIcon,
  "recent-submissions": ClockIcon,
  "new-feedback": SquarePenIcon,
  // 单个人形的圆框。与主菜单里成排的 users 分得开：此处说的是「你的账号」。
  account: CircleUserRoundIcon,
  overview: LayoutDashboardIcon,
  // 与主侧边栏里那个 App 入口同一个图标：两处指的是同一批东西（链出去的那些站）。
  links: Link2Icon,
  // 一行行短文本 —— 与主菜单里那个 Live Text 入口区分：那个是「这一片」，
  // 这个是「里面的一条条内容」。
  texts: QuoteIcon,
  // 一摞待取用的目标 —— 存储目标列表。
  targets: DatabaseIcon,
  // 一块磁盘 —— 本机存储。与主菜单里 Air Data 的入口同一个图标，两处指的是同一件事。
  local: HardDriveIcon,
  // 标签 —— 与主菜单的「分类」同一个选择，理由同上。
  categories: TagsIcon,
  // 收件盘 —— 前台提交上来、等着处理的那些。
  applications: InboxIcon,
  settings: SettingsIcon,
  // 云集成 App 的落地页与内部导航：与主侧边栏入口同一枚云。
  cloud: CloudIcon,
  // 关于页：信息圆圈，与设置齿轮区分。
  info: InfoIcon,
  stats: BarChart3Icon,
  subscriptions: CrownIcon,
  payment: CreditCardIcon,
  rules: ScrollTextIcon,
  orders: ReceiptTextIcon,
};
