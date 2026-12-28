import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { ActivationPanel } from "@/components/dashboard/activation-panel";
import { BackgroundEditor } from "@/components/dashboard/background-editor";
import {
  ButterflyLock,
  type ButterflyLockState,
} from "@/components/dashboard/butterfly-lock";
import { ChangelogPanel } from "@/components/dashboard/changelog-panel";
import { ChromeLayoutPanel } from "@/components/dashboard/chrome-layout-panel";
import { ColorsPanel } from "@/components/dashboard/colors-panel";
import { CustomSettingsPanel } from "@/components/dashboard/custom-settings-panel";
import { HeroPanel } from "@/components/dashboard/hero-panel";
import { LoginScreenEditor } from "@/components/dashboard/login-screen-editor";
import { MaintenancePanel } from "@/components/dashboard/maintenance-panel";
import { SearchMiscPanel } from "@/components/dashboard/search-misc-panel";
import { StorageTargetsPanel } from "@/components/dashboard/storage-targets-panel";
import { PostsArticlePanel } from "@/components/dashboard/posts-article-panel";
import { ServerInfoPanel } from "@/components/dashboard/server-info-panel";
import { SettingsSectionForm } from "@/components/dashboard/settings-section-form";
import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import { ThemePanel } from "@/components/dashboard/theme-panel";
import { TrafficDashboard } from "@/components/dashboard/traffic-dashboard";
import { MediaExtensionEditor } from "@/components/dashboard/media-extension-editor";
import { Module } from "@/components/dashboard/module";
import { MediaPolicyEditor } from "@/components/dashboard/media-policy-editor";
import { SiteIconEditor } from "@/components/settings/site-icon-editor";
import { SocialEditor } from "@/components/dashboard/social-editor";
import { UpdatesPanel } from "@/components/dashboard/updates-panel";
import { resolveAppearanceFonts } from "@/lib/appearance";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { STORAGE_NAME } from "@/lib/brand";
import type { SiteSetting } from "@/lib/db/schema";
import { readEnvEntries } from "@/lib/env-file";
import { readSystemConfigEntries } from "@/lib/system-config";
import { CLOUD_APP_INTERNAL_KEY_PREFIXES } from "@/lib/cloud/settings";
import {
  SECRET_CONTROLS,
  descriptorsForSection,
  getGroup,
  getSection,
} from "@/lib/settings/registry";
import { isCustomCodeSetting } from "@/lib/settings/air-code";
import { getDevModeInfo } from "@/lib/services/dev-mode";
import { getTimeContext } from "@/lib/site-settings";
import { listSettings } from "@/lib/services/settings";
import { getRotationStatus } from "@/lib/services/key-rotation";
import {
  resolveUploadHints,
  type UploadHints,
} from "@/lib/services/media-policy";
import {
  getProtectionState,
  protectedFieldCatalog,
} from "@/lib/services/settings-encryption";
import {
  getStorageFallbackNotice,
  listStorageBackendsForAdmin,
} from "@/lib/services/storage-backends";
import { formatDateNumeric, serverTimeZone, type TimeContext } from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * One settings module — the page that actually holds the fields.
 *
 * Each module is its own route rather than a section of one long page. Grouping
 * them by scroll position read badly: the sidebar highlight moved on its own,
 * and a module's handful of settings sat somewhere in the middle of an
 * unrelated wall of fields.
 */

/**
 * 需要专门界面的模块：`group/section` → 渲染函数。
 *
 * 这些模块的值通用渲染器表达不了 —— 一个是五种类型的联合，一个是数据库里现造的
 * 行，三个是带嵌套字段的对象 —— 所以各有一个专门编辑器，也各是一张完整的表单。
 *
 * 用渲染函数而不是「组件表」，是因为几块的入参并不相同：背景编辑器要的是一个值的
 * 快照，自定义配置项要整份设置列表，外壳那一页要两者兼有。让每一格在闭包里自己
 * 适配，比强套一个统一形状再在壳里拆开更直接。
 *
 * 表放在模块级，所以每次渲染拿到的是同一批函数 —— 不存在把新建组件当成组件类型
 * 渲染的问题。
 */
/**
 * 面板能拿到的、不属于设置表的东西。
 *
 * ── 为什么是一个参数而不是各自 import ───────────────────────────────────
 * 这些取数要在服务端做，而面板是客户端组件 —— 它们只能由这一页读好了再递下去。
 * 做成一个统一的对象而不是给某一格单独开一个签名，是因为下面那张表是一张**同形状**
 * 的表：某一格有自己的取数需求时，加一个字段比换一种调用约定容易得多。
 *
 * 只有「维护和开发」用得上 `devMode`，其余面板在实现里少写一个参数即可 —— 少写的
 * 参数在 TypeScript 里是合法的，不需要占位。
 *
 * ── 代价 ────────────────────────────────────────────────────────────────
 * 每一次进设置页都会多问一句快照在不在。这是**一行** `select … limit 1`，而且不在
 * 开发模式时到此为止（`getDevModeInfo` 直接返回 null，不去算差异）—— 为省这一行而
 * 给某一格开一条特殊路径，只会让这张表的读法变得不一致。
 */
type PanelContext = {
  isAdmin: boolean;
  devMode: Awaited<ReturnType<typeof getDevModeInfo>>;
  /**
   * 格式化与解析时间所需的那一份上下文（含站点时区）。
   *
   * 面板是客户端组件，拿不到设置，所以由这一页读好递下去。**解析也必须用它** ——
   * 排期那几个输入框收的是不带时区的墙上时间，谁解释它，谁就决定了它指向哪一刻。
   * 曾经服务端按容器时区、面板按浏览器时区各解释一遍，于是预览说「处于维护时段」
   * 而服务端说不是。
   */
  time: TimeContext;
  /**
   * 「蝴蝶锁」的状态。**只有那一页有**，其余页是 `null`。
   *
   * 读它要扫一遍整张设置表，而那笔开销不该落在每一次进设置页的人身上 ——
   * 与 `devMode` 那条「代价可忽略所以无条件读」正相反。见页面里的取数处。
   */
  butterflyLock: ButterflyLockState | null;
  /**
   * 几处**上传说明**里那句「支持 X。单个文件不超过 Y。」
   *
   * ⚠️ 与 `butterflyLock` 同一条判据：**只有需要的那三页有**，其余是 `null`。
   *
   * ── 它为什么在这里 ──────────────────────────────────────────────────────
   * 那些说明以前把上限**写死在组件里**（站点图标那一页写着「不超过 1 MB」）。
   * 站长把上限改成 4 MB 之后，界面上那句话还在说 1 MB —— 那不是「文案有点旧」，
   * 是**界面在说一句与事实相反的话**。
   *
   * 现在它们与校验**同源**：两句话都来自 `resolveMediaPolicy()` 读的那一份设置。
   * 改一处，界面与校验一起变。措辞的写法只有一个地方（`uploadHint()`）。
   */
  mediaHints: UploadHints | null;
  /**
   * 存储目标页要的两样：目标列表，以及「关闭对象存储之后会怎样」的提示。
   *
   * 与 `butterflyLock` 同一条判据：只给设置里的存储目标页读，其余页是 `null`。
   * 面板是客户端组件，取数只能在本层做。
   */
  storageTargets: {
    rows: Awaited<ReturnType<typeof listStorageBackendsForAdmin>>;
    fallbackNotice: string;
  } | null;
};

/**
 * 蝴蝶锁那一页的取数。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它**把服务端的结构削成客户端要的形状**，而不是整份透过去
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 服务端那边 `RotationStatus` 带着「每一代各挂着几个值」的全表清点，而这一页
 * 只显示两样：**当前第几代**、**还有几个值没搬**。
 *
 * 把整份对象传过去，换来的是「服务端改一下结构就得回来改前端」——
 * 而多出来的那些字段没有一个会出现在屏幕上。
 * ⚠️ 顺带也是**别把 `keyId` 泄漏到浏览器**：它是内部代号，界面只用「第几代」。
 *
 * ⚠️ 保护级别与轮换**同一次读**：两者都要扫一遍设置表，分两次读等于扫两遍。
 * `settings` 已经在手上，传给它们都是白拿的（见 `getProtectionState` 的 `rows`）。
 */
async function butterflyLockState(
  settings: SiteSetting[],
): Promise<ButterflyLockState> {
  const [protection, rotation] = await Promise.all([
    getProtectionState(settings),
    getRotationStatus(undefined, settings),
  ]);

  return {
    level: protection.level,
    sealedCount: protection.sealedCount,
    /*
      受保护的数据类型目录。界面清单由此渲染，客户端不再写死 —— 注册表是本页
      与轮换清点、轮换重写共用的单一事实来源。
    */
    protectedFields: protectedFieldCatalog(),
    rotation: {
      currentGeneration: rotation.currentGeneration,
      staleCount: rotation.staleCount,
      totalSealed: rotation.totalSealed,
      retired: rotation.generations
        .filter((entry) => !entry.active)
        .map((entry) => ({
          generation: entry.generation,
          valueCount: entry.valueCount,
        })),
    },
  };
}

type PanelRenderer = (
  settings: readonly SiteSetting[],
  context: PanelContext,
) => ReactNode;

/**
 * 哪几页需要「上传说明」那几句话（`mediaHints`）。
 *
 * 它是一张显式清单而不是「按需读」的推导 —— 这三页各自有上传控件，而其余页没有。
 * 漏写一页的症状是那句说明**不见了**（组件收到 `null` 时不渲染），一眼能看出来。
 */
const NEEDS_UPLOAD_HINTS = new Set([
  "general/site-icon",
  "admin/login-background",
  "appearance/hero",
]);

/**
 * 比其余设置页**宽一档**的那几页（`max-w-5xl` 而不是 `max-w-3xl`）。
 *
 * 判据是「这一页有没有第二栏」：两栏要放得下，而正文那一栏还不能被压窄。名单是显式
 * 列出来的，不是按某个条件推的 —— 加一页就得想一次「它到底要不要这么宽」，而不是
 * 让它悄悄跟着某个泛化规则一起变宽。
 *
 * ⚠️ 加宽之后版心会超出「一行读起来舒服」的长度（正文一栏本身没变宽，变宽的是整个
 * 容器），所以**不要**为了「页面看起来空」把一页加进这里。
 */
const WIDE_SECTIONS = new Set<string>(["general/changelog"]);

const BESPOKE_PANELS: Record<string, PanelRenderer> = {
  /*
   * 通用 → 社交链接：一份清单，页脚显示全部、菜单栏挑一个。
   *
   * 单模块的一页，所以不套小标题 —— 那会与页面标题重复。
   */
  "general/social": (settings) => (
    <SocialEditor value={valueOf(settings, "appearance.social")} />
  ),

  /*
   * 开发者选项 → 自定义配置项：管理只存在于数据库里、没有任何声明支撑的行。
   *
   * 另外两组**在库里没有行**的只读项也在这一页：`.env` 里的环境变量，以及构建期注入
   * 的配置（版本号与依赖清单）。它们与自定义项挨着显示，因为「看配置项」是同一件事 ——
   * 分成两页会让同一类信息有两个住处，而站主还得先知道去哪个页面找。
   *
   * 两组拼在一起递给面板，而不是开两个 prop：在面板看来它们本来就是同一种条目，
   * 差别只有「出处」这一项（见 `SystemSourceId`）。
   */
  "developer/custom": (settings, context) => {
    /*
      Air Code 的总开关从「外观」移到本页：自定义代码与自定义配置项回答的是
      同一个问题，分成两处入口时要先知道去哪个页面找。面板仍由
      `CustomSettingsPanel` 管理数据库里的自定义键；`developer/custom` 分节里
      非 custom 控件的设置项（当前是 Air Code 的 JavaScript 开关）由通用表单渲染，
      与其余设置页共用保存路径。
    */
    const declared = descriptorsForSection("developer", "custom").filter(
      (descriptor) => descriptor.control !== "custom" &&
        (context.isAdmin || !isCustomCodeSetting(descriptor.key)),
    );

    return (
      <div className="space-y-10">
        <CustomSettingsPanel
          settings={[...settings]}
          systemEntries={[...readEnvEntries(), ...readSystemConfigEntries()]}
        />

        {declared.length === 0 ? null : (
          <Module title="前台扩展">
            <SettingsSectionForm
              descriptors={declared}
              settings={settings}
              serverZone={context.time.zone}
            />
          </Module>
        )}
      </div>
    );
  },

  /*
   * 开发者选项 → 维护和开发：维护页面的一整套呈现，以及开发模式。
   *
   * 开发模式那一块要看快照在不在（在就是在开发模式），所以这一页除了设置列表还要
   * 多问一句。`getDevModeInfo()` 同时把「改了多少项」算出来，Banner 与确认弹窗都要用。
   */
  "developer/maintenance": (settings, context) => (
    <MaintenancePanel
      settings={settings}
      devMode={context.devMode}
      time={context.time}
    />
  ),

  /*
   * 后台设置 → 仪表盘登录背景：五种类型的联合，通用渲染器只能给一个 JSON 文本框。
   */
  "admin/login-background": (settings, context) => (
    <BackgroundEditor
      value={valueOf(settings, "appearance.background")}
      hint={context.mediaHints?.background ?? null}
    />
  ),

  /*
   * 外观 → 显示布局：菜单栏布局与页脚布局。一页两块，由面板自己加小标题。
   */
  "appearance/layout": (settings) => (
    <ChromeLayoutPanel settings={settings} />
  ),

  /*
   * 外观 → 色彩：品牌色那一块是专属卡片，其余两块（前景色、语义色）仍交给通用
   * 渲染器 —— 理由写在 `components/dashboard/colors-panel.tsx` 的文件头。
   *
   * 一句话：通用渲染器是「一个控件对一个键」，而品牌色色卡一个控件要管三个键。
   */
  /*
   * 外观 → 主题：一组带预览的主题卡片。
   *
   * 专属面板的理由与色彩那一页同一条 —— 通用渲染器是「一个控件对一个键」，
   * 而这里要让站主**看见**每个主题长什么样，靠的是一个下拉框给不了的预览格。
   * 强度那两个键在这一页只作为隐藏输入提交，真正调它们的地方是主题的配置子页。
   */
  "appearance/theme": (settings) => <ThemePanel settings={settings} />,

  "appearance/colors": (settings) => <ColorsPanel settings={settings} />,

  /*
   * 外观 - 登录屏幕：单键的结构化配置，背景是一个六型联合，通用渲染器表达不了。
   */
  "appearance/login-screen": (settings) => (
    <LoginScreenEditor value={valueOf(settings, "appearance.loginScreen")} />
  ),

  /*
   * 外观：首页设计。首页 Hero 的形态、媒体与文字，顶部带一块实时示意图。
   * 同一页还有站长名片与多功能区两块，由 `HeroPanel` 一并渲染。
   */
  "appearance/hero": (settings, context) => (
    <HeroPanel settings={settings} hints={context.mediaHints} />
  ),

  /*
   * 通用 → 站点图标：两套配色 × 三个位置，六个上传位。
   */
  "general/site-icon": (settings, context) => (
    <SiteIconEditor
      value={valueOf(settings, "site.icons")}
      hint={context.mediaHints?.icon ?? null}
    />
  ),

  /*
   * 文件 → 媒体管理：六个上传通道各自的限制，加两个全局开关。
   *
   * ⚠️ 整页只有**一个**设置项（`files.mediaPolicy` 那一个 JSON），而它的形状通用
   * 渲染器表达不了 —— 尤其「一键应用全部配置」打开时要把其余通道**整块藏起来**。
   * 理由写在 `media-policy-editor.tsx` 的文件头。
   */
  "files/media": (settings) => (
    <MediaPolicyEditor value={valueOf(settings, "files.mediaPolicy")} />
  ),

  /*
   * 文件 → 媒体扩展：媒体以外的文件按扩展名决定收不收，后台与前台各一份。
   *
   * ⚠️ 与上面那一条**不是**同一件事的两半，是两个正交的轴：那一条按 MIME 管
   * 图片与视频，候选是一张封闭的格式表；这一条按扩展名管其余一切，候选是开放的。
   * 理由写在 `media-extension-editor.tsx` 与 `lib/settings/extensions.ts` 的文件头。
   */
  "files/extensions": (settings) => (
    <MediaExtensionEditor value={valueOf(settings, "files.mediaExtensions")} />
  ),

  /*
   * 搜索 → 其他搜索设置：三项设置之外，多一块索引面板。
   *
   * 那不是一个设置项 —— 它是动作与状态，没有可以保存的值。理由写在
   * `search-misc-panel.tsx` 的文件头。
   */
  "search/search-misc": (settings) => <SearchMiscPanel settings={settings} />,

  /*
   * 文章和作品 → 文章：字段本身是通用的，额外两样东西不是 —— 一个选项来自数据库的
   * 分类清单，和一个批量回填的按钮。所以这一页是通用表单外面套一层取数，而不是另起
   * 一套表单。
   */
  "posts/article-page": (settings) => (
    <PostsArticlePanel settings={settings} />
  ),

  /*
   * 下面三页都是只读的，不看设置表 —— 它们回答的是「这台机器现在是什么样」，而不是
   * 「站主希望它是什么样」。所以它们连 `settings` 参数都不接，在闭包里忽略掉。
   *
   * 放在这张表里而不是走通用表单：通用表单是「一组可编辑字段 + 保存按钮」，而这
   * 三页一个输入框都没有，硬套过去会渲染出一个永远处于「未改动」状态的保存栏。
   */
  /*
   * 文件分组的存储目标：Air Data 的落地页，用户 2026-10-15 要求从控制台的「文件」
   * 分组搬到设置里。面板与五个 server action 原样复用，一行未改。
   *
   * 与上面几页同一条路子：本页不看设置表，数据由页面在服务端读好递进来。
   *
   * 本机存储的说明来自搬迁前的 `/dashboard/air-data/local`，文案一字未改
   * —— 该说明无第二个去处，不搬过来就等于删掉。
   */
  "files/storage": (_settings, context) =>
    context.storageTargets === null ? null : (
      <div className="space-y-6">
        <StorageTargetsPanel
          rows={context.storageTargets.rows}
          fallbackNotice={context.storageTargets.fallbackNotice}
        />
        <p className="rounded-xl bg-card p-5 text-sm leading-relaxed text-muted-foreground">
          {STORAGE_NAME} 会将本机存储部分数据安全存储在软件运行的服务器上。
        </p>
      </div>
    ),

  "general/server": () => <ServerInfoPanel />,
  "general/updates": () => <UpdatesPanel />,
  "general/changelog": () => <ChangelogPanel />,
  "general/activation": () => <ActivationPanel />,

  /*
   * 隐私与安全性 → 蝴蝶锁：开启与关闭各是一次带副作用的操作，不是「改一个字段」。
   *
   * 转成高级要生成一枚恢复密钥**当场交给站长、只显示这一次**；转回标准要
   * **先验证恢复密钥**（而它会当场失效）。通用表单表达不了前者，也会把后者做成一个
   * 不起眼的开关 —— 而它实际上会让站长手上那枚救命的密钥失灵。
   *
   * ⚠️ `butterflyLock` 只有这一页非空，所以这里断言一下：拿到 `null` 说明
   * 这张表的 key 与页面里的取数判据对不上了，而那会是一个**空白页**（面板拿不到
   * 数据就没有可渲染的东西），不报错。让它当场说清楚比留一个白板好。
   */
  "security/encryption": (_settings, context) => {
    if (!context.butterflyLock) {
      throw new Error(
        "蝴蝶锁状态读取失败。",
      );
    }

    return <ButterflyLock state={context.butterflyLock} />;
  },
};

/** 按 key 取一行设置的原始值。查不到就是 `undefined`，解析器各自回退到默认值。 */
function valueOf(settings: readonly SiteSetting[], key: string): unknown {
  return settings.find((setting) => setting.key === key)?.value;
}

export async function generateMetadata(
  props: PageProps<"/dashboard/settings/[group]/[section]">,
): Promise<Metadata> {
  const { group, section } = await props.params;
  const meta = getGroup(group);
  const sectionMeta = meta ? getSection(meta.id, section) : undefined;

  return { title: sectionMeta?.label ?? "设置" };
}

export default async function SettingsSectionPage(
  props: PageProps<"/dashboard/settings/[group]/[section]">,
) {
  const { group, section } = await props.params;
  const searchParams = await props.searchParams;

  const meta = getGroup(group);
  if (!meta) notFound();

  const sectionMeta = getSection(meta.id, section);
  if (!sectionMeta) notFound();

  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  /*
    ⚠️「蝴蝶锁」的状态**只在这一页读**，不放进那个无条件的 `Promise.all`。

    它会 `listSettings()` 一次（整表），而除这一页之外没有任何一页用得上它 ——
    为了一次取数方便让**每一次进设置页**都多扫一遍整表，是笔不划算的账。

    （`devMode` 那一个不同：它是一次 `select … limit 1`，代价可忽略，所以无条件读。）
  */
  const [settings, devMode, time] = await Promise.all([
    listSettings(),
    getDevModeInfo(),
    getTimeContext(),
  ]);

  /*
    ⚠️「蝴蝶锁」的状态**只在这一页读**。

    它要扫一遍整张设置表，而除这一页之外没有任何一页用得上 —— 为了一次取数方便让
    **每一次进设置页**都多扫一遍，是笔不划算的账。而这里 `settings` 已经在手上了，
    传给它是白拿的（见 `getProtectionState` 的 `rows` 参数）。

    （`devMode` 那一个不同：它是一次 `select … limit 1`，代价可忽略，所以无条件读。）
  */
  const butterflyLock =
    meta.id === "security" && sectionMeta.id === "encryption"
      ? await butterflyLockState(settings)
      : null;

  /*
    几处上传说明。与上面那条同一条判据 —— 它会读三次策略，而设置页大多数模块
    与上传无关。要用的页面写在这张表里，而不是靠「反正也不贵」漫无目的地读。
  */
  const mediaHints = NEEDS_UPLOAD_HINTS.has(`${meta.id}/${sectionMeta.id}`)
    ? await resolveUploadHints()
    : null;

  /*
    服务器时区，只读一次。

    与上面那个 `time` 不是一回事：`time.zone` 是**站点**时区（设置里配的），而这个
    是**运行环境**的时区。「时区」那个字段要说清「留空时跟随的是哪个时区」，而它跟随
    的正是服务器所在的这个。
  */
  const serverZone = serverTimeZone();

  /*
    存储目标。与「蝴蝶锁」同一条判据：只给设置里的存储目标页读，取数读的是另一
    张表（`storage_backends`），不是设置表。
  */
  const storageTargets =
    meta.id === "files" && sectionMeta.id === "storage"
      ? {
          rows: await listStorageBackendsForAdmin(),
          fallbackNotice: getStorageFallbackNotice(),
        }
      : null;

  const panel = BESPOKE_PANELS[`${meta.id}/${sectionMeta.id}`];
  /*
    App 设置页不出现页面设计的重复项：旅闻的 hero 与右侧自定义、浪漫绮绘的设计
    七项都在各自 App 内的「页面设计」路由里编辑。按 block 过滤，描述符是否仍带
    分节都不影响。
  */
  const hiddenBlocks: ReadonlySet<string> =
    meta.id === "apps" && sectionMeta.id === "travel"
      ? new Set(["hero", "aside"])
      : meta.id === "apps" && sectionMeta.id === "romance"
        ? new Set(["design"])
        : new Set();
  const descriptors = descriptorsForSection(meta.id, sectionMeta.id).filter(
    (descriptor) =>
      descriptor.block === undefined || !hiddenBlocks.has(descriptor.block),
  );

  /*
    云集成的接入细节由 App 自身管理，不进系统设置。

    系统设置里的 App 分组只保留「开启、搜索、显示」此类总开关；天气/地图/影视的
    API Host、密钥、城市等具体配置统一在 `/dashboard/cloud` 的功能管理里。参照 iOS
    的分工：系统设置管理 App 的全局状态，App 自身设置留在 App 内。
  */
  let visibleDescriptors = descriptors.filter(
    (descriptor) =>
      !(meta.id === "apps" && sectionMeta.id === "cloud") ||
      !CLOUD_APP_INTERNAL_KEY_PREFIXES.some((prefix) =>
        descriptor.key.startsWith(prefix),
      ),
  );

  if (meta.id === "appearance" && sectionMeta.id === "effects") {
    const { latinFont } = resolveAppearanceFonts(
      Object.fromEntries(settings.map(({ key, value }) => [key, value])),
    );
    visibleDescriptors = visibleDescriptors.map((descriptor) =>
      descriptor.block === "fonts" ? { ...descriptor, default: latinFont } : descriptor,
    );
  }

  /*
    ══════════════════════════════════════════════════════════════════════════
      只写控件的值，必须在交给客户端组件**之前**抹掉
    ══════════════════════════════════════════════════════════════════════════
    `SettingsSectionForm` 是客户端组件，它的 props 会被序列化进 HTML（RSC 载荷）。
    把 `listSettings()` 的结果直接传下去，密钥就会跟着页面一起到浏览器 —— 而
    「输入框做成 type=password」只把它显示成圆点，值仍然在文档里，查看源代码或者读
    RSC 载荷都能拿到。**这一行才是真正的保证**，密码框不是。

    抹成空串而不是删掉那一行：组件靠 `settings` 找每个键的存值来决定初值，少一行与
    「有一行但是空的」在它那里的行为不同（前者会回退到注册表默认值）。

    抹掉之后界面就分不出「已设置」与「尚未设置」了，所以另外传一个**只含键名**的清单
    —— 那是一条布尔信息，不含任何可以拿来冒充密钥的东西。
  */
  /*
    密钥过滤按完整描述符集合做，不按页面上可见的子集。

    云集成页面隐藏了天气/地图/影视的分块，其中若干键是 secret 控件；只按可见项
    过滤会把隐藏密钥的值（密文）随 props 序列化进 RSC 载荷。密钥是否可见与是否下发
    是两项判断：不下发按全量判，显示与否才按可见项判。
  */
  const secretKeys = new Set(
    descriptors
      .filter((descriptor) => SECRET_CONTROLS.has(descriptor.control))
      .map((descriptor) => descriptor.key),
  );

  const clientSettings =
    secretKeys.size === 0
      ? settings
      : settings.map((setting) =>
          secretKeys.has(setting.key) ? { ...setting, value: "" } : setting,
        );

  /*
    哪些密钥已经配过了 —— 界面据此决定那一行的重置按钮能不能点。

    判据就是「是一个非空字符串」。它曾经是一道陷阱：`123123123` 这样的值读回来会变成
    数字（jsonb 被多解析了一层），于是这个判断把已配置的密钥滤掉，症状是「保存成功了，
    界面还显示未配置，而且重置按钮是禁用的」。根因已在 `lib/db/client.ts` 修掉。
  */
  const secretsSet = settings
    .filter(
      (setting) =>
        secretKeys.has(setting.key) &&
        typeof setting.value === "string" &&
        setting.value !== "",
    )
    .map((setting) => setting.key);

  /*
    推流优化在设置页内分两个视图：仪表盘（只读统计）与设置（现有 SEO 设置项）。
    视图由查询串切换，使用链接而不是本地状态：地址可直接分享，前进后退也能用。
  */
  const isTrafficSection = meta.id === "general" && sectionMeta.id === "seo";
  const trafficTab =
    isTrafficSection && searchParams?.tab === "dashboard" ? "dashboard" : "settings";

  return (
    <div
      className={cn(
        "mx-auto w-full space-y-8",
        WIDE_SECTIONS.has(`${meta.id}/${sectionMeta.id}`) || trafficTab === "dashboard"
          ? "max-w-5xl"
          : "max-w-3xl",
      )}
    >
      <header>
        <Link
          href={`/dashboard/settings/${meta.id}`}
          className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground max-lg:hidden"
        >
          <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          {meta.label}
        </Link>

        <h1 className="mt-4 text-2xl font-semibold tracking-tight">
          {sectionMeta.label}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {sectionMeta.description}
        </p>
      </header>

      {isTrafficSection ? (
        <SegmentedLinkTabs
          ariaLabel="推流优化视图"
          items={[
            {
              href: "/dashboard/settings/general/seo?tab=dashboard",
              label: "仪表盘",
              active: trafficTab === "dashboard",
            },
            {
              href: "/dashboard/settings/general/seo",
              label: "设置",
              active: trafficTab === "settings",
            },
          ]}
        />
      ) : null}

      {trafficTab === "dashboard" ? (
        <TrafficDashboard today={formatDateNumeric(new Date(), time)} />
      ) : panel ? (
        panel(settings, {
          isAdmin: auth.data.role === "admin",
          devMode,
          time,
          butterflyLock,
          mediaHints,
          storageTargets,
        })
      ) : (
        <SettingsSectionForm
          descriptors={visibleDescriptors}
          settings={clientSettings}
          serverZone={serverZone}
          secretsSet={secretsSet}
          /*
            只给需要预览的两组带预览。传的是字符串而不是组件 —— 理由写在
            `SettingsSectionForm` 那个 prop 的注释里：预览要跟着草稿走，
            而草稿在客户端那张表单里。
          */
          previewKind={
            section === "advanced-display"
              ? "loading"
              : meta.id === "identity" && section === "appearance"
                ? "identity-authorize"
                : undefined
          }
        />
      )}
    </div>
  );
}
