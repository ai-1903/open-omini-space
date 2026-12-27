import type { CSSProperties, ReactNode } from "react";

import { headers } from "next/headers";
import { unauthorized } from "next/navigation";
import { connection } from "next/server";

import { DeletionCancelledGate } from "@/components/account/deletion-cancelled-gate";
import { AuthSync } from "@/components/auth/auth-sync";
import { BindingGate } from "@/components/identity/binding-gate";
import { OutboundProvider } from "@/components/outbound-context";
import { RealtimeProvider } from "@/components/realtime/realtime-provider";
import { SiteFooter } from "@/components/site-footer";
import { InboundVisitBeacon } from "@/components/site/inbound-visit-beacon";
import { MonumentEffect } from "@/components/site/monument-effect";
import {
  MusicPlayer,
  type FloatingMusicTrack,
} from "@/components/site/music-player";
import { MonumentNotice } from "@/components/site/monument-notice";
import { MortalBackdrop } from "@/components/site/mortal-backdrop";
import { SiteHeader } from "@/components/site-header";
import { AirCode } from "@/components/site/air-code";
import { isAirCodeSurface } from "@/lib/settings/air-code";
import { MaintenanceNotice } from "@/components/site/maintenance-notice";
import { MaintenanceScreen } from "@/components/site/maintenance-screen";
import { NavPinWatcher } from "@/components/site/nav-pin-watcher";
import { getAppearance } from "@/lib/appearance";
import { canEdit } from "@/lib/auth/guard";
import { getMaintenanceState, getUpcomingMaintenance } from "@/lib/maintenance";
import { outboundPolicy } from "@/lib/outbound-policy";
import { NAV_HEIGHTS } from "@/lib/settings/nav-layout";
import { isLocked, readMigrationPendingMarker } from "@/lib/services/settings-encryption";
import { getNav } from "@/lib/site-settings";
import {
  getMonumentDayState,
  getMonumentDisplayConfig,
} from "@/lib/services/monument";
import {
  getMusicDisplayConfig,
  listMusicTracks,
} from "@/lib/services/music";
import {
  getAirCodeForPath,
} from "@/lib/services/air-code";
import { navStyleCss } from "@/lib/settings/nav-style";
import { themeSupportsCustomSurface } from "@/lib/theme/presets";
import { PATHNAME_HEADER } from "@/proxy";

/**
 * 公开站点的外壳。**两个路由组共用**：`(site)` 与 `(search)`。
 *
 * 它管的不只是页头页脚 —— 前面那几道关卡（蝴蝶锁、维护模式）以及几个 Provider 都
 * 在这里。那些**搜索页一样要过**：维护模式下搜索页当然也该被拦住，
 * 锁定的时候它当然也不该渲染出一个空壳。所以抽出来共用，而不是让搜索页绕开。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  `chrome` 是什么
 * ══════════════════════════════════════════════════════════════════════════
 * `chrome` 为真时渲染**常规的**页头页脚；为假时两者都不渲染。
 *
 * 搜索页要的正是「假」—— 它整站模仿搜索引擎的形态，而搜索引擎的首页上没有导航栏。
 * 但**关卡一个不少**，也从这里过。
 *
 * ⚠️ 页脚与页头是**一起**被这个开关控制的，因为它们都是「站点外壳」的一部分。结果页
 * 要保留页脚而不要页头，那是它的**页面**决定 —— 它自己渲染 `<SiteFooter />`，
 * 不走这个开关。见 `(search)/search/page.tsx` 顶部那段说明。
 */

/**
 * 一个路由组的外壳。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  页头页脚为什么在这里，而不是每个页面各写一遍
 * ══════════════════════════════════════════════════════════════════════════
 * 搬进路由组之前，首页 `/`、`/posts` 列表、文章页三处各自 import 了一整套 —— 页头页脚
 * 开始由设置驱动之后，那意味着同一份配置要在三个地方各读一遍，任何一次「改了某一页忘了
 * 另一页」都会表现为一个前后不一致的站点。
 *
 * 路由组带圆括号，所以在 URL 上不占任何一段。
 *
 * ── 不接管 `<main>` ────────────────────────────────────────────────────
 * 首页是 `max-w-5xl`；列表页是 `max-w-3xl`；文章页是 `max-w-[60.5rem]`（正文 920px）。
 * 宽度归各页面自己管，外壳只负责页头与页脚 —— 顺手把版心也收到这里，等于要为一个当前
 * 并不存在的统一宽度做决定。
 *
 * 事实上这个宽度已经是**故意不统一**的：文章页要的是好读的正文，列表页要的是给以后的
 * 侧边栏留位置。把它们收成一处，等于每次都强迫这两个目的做同一个决定。
 */
export async function SiteShell({
  chrome,
  children,
}: {
  /** 渲染常规的页头页脚。搜索页传 `false` —— 它有自己的头部形态。 */
  chrome: boolean;
  children: ReactNode;
}) {
  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 让整个前台退出静态生成 —— 不写这一句，**正式镜像根本构建不出来**
    ══════════════════════════════════════════════════════════════════════════

    2026-09-12 实测撞到：在容器里 `pnpm build` 挂在

        Error occurred prerendering page "/"
        Error: DATABASE_URL is not set.

    而**在宿主上构建是过的** —— 因为宿主的 `.env` 指向开发库，构建时真去连了它。

    ── 根因 ────────────────────────────────────────────────────────────────
    下面那句 `isLocked()` **要读库**（判据在密钥环里，那是库里的几行）。
    没有这一句 `connection()` 时，Next 会在构建期**预渲染** `/` ——
    于是「构建」这一步就需要一个数据库连接。

    ⚠️ 这在**开发栈上完全看不出来**（那儿永远有库），而在正式镜像里必然失败：
    构建阶段的容器里没有 `.env`，也没有库可连。**同一族坑的第三次**
    （前两次见 `co-work.md` 坑 1、坑 2：连接池、`public/` 快照）。

    📌 与 `dashboard/layout.tsx` 里那句是**同一个理由的两种表现** ——
    那边的注释写的是「否则会把页面固化成『未登录』的快照」。两者都要：
    **布局层一旦读库，它就是动态的，而动态必须说出来。**
  */
  await connection();

  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 蝴蝶锁锁定 —— 这一句必须在**一切之前**
    ══════════════════════════════════════════════════════════════════════════

    「锁定」的含义是**服务端手上没有能打开数据的钥匙**（高级保护 + 重启之后）。
    所以它不是一个「要不要显示某个提示」的选择 —— 下面每一行读设置的地方在锁定时
    都会**抛错**，而抛在一个布局里，访客看到的会是一个 500。

    ── 为什么用 `unauthorized()` 而不是渲染一页锁屏 ─────────────────────────
    因为那件事**必须表现为错误**：`unauthorized()` 会中断渲染，交给
    `app/unauthorized.tsx` 去画，而响应状态码是 **401**。渲染一页 200 的
    「本站停止服务」对人和对爬虫是两件事 —— 后者会把它当成一个正常页面收进去。

    ⚠️ 它**永不返回**（抛一个特殊的信号），所以下面那些代码在锁定状态下根本不会跑。

    ── 为什么不在 `proxy.ts` 里拦 ────────────────────────────────────────────
    那一层**不读数据库**（见它的文件头），而「锁没锁」的判据在密钥环里 ——
    那是库里的几行。中间件读不到，也不该读。
  */
  if (await isLocked()) unauthorized();

  /*
    未锁定、但库里还有旧形态的值没迁完：前台同样停止服务。

    用户 2026-10-15：「在用户首次解锁蝴蝶锁后暂时不解除前站锁定。」所以本支与
    上面该支的表现相同 —— 401 与「本站停止服务」，而不是照常放行。

    此处只读标记，不执行判定器。读的是一行设置（有缓存），而判定器是逐域的
    存在性查询 —— 存在访客路径上等于给公开站点加回归。标记由解锁动作或后台门槛
    写下；行不存在（全新安装、从未进过后台）时按「无需更新」处理。

    顺序不能与上面该句互换：锁定时读设置会抛，而 `isLocked()` 是内存判定。
  */
  if ((await readMigrationPendingMarker()) === true) unauthorized();

  const pathname = (await headers()).get(PATHNAME_HEADER) ?? "/";

  /*
    维护模式在这里拦截，而不是在根布局。

    ── 为什么不在根布局 ────────────────────────────────────────────────────
    根布局还罩着 `/oobe`（初始化向导）与 `/dashboard`。前者的职责正是把站点从「什么都
    没有」变成「可以用」，把它也挡掉就等于维护模式会把还没装完的站点彻底锁死；后者
    本来就只有管理员进得去，而管理员正是维护模式**不该**拦的人。

    ── 管理员豁免 ──────────────────────────────────────────────────────────
    没有这一条，打开维护模式之后站主自己也进不去 —— 而关掉它的开关就在站内。
  */
  /*
    两个提示各管一段时间，而且互斥：维护开始前 24 小时内挂横幅，开始之后换整屏维护页。
    同时出现的话，访客会看到「本站即将维护」压在「正在维护」的页面上。
  */
  const [maintenance, upcoming, editor] = await Promise.all([
    getMaintenanceState(),
    getUpcomingMaintenance(),
    canEdit("site"),
  ]);

  if (maintenance && !editor) {
    return <MaintenanceScreen state={maintenance} />;
  }

  /*
    横幅不给管理员看。

    这条提示的对象是访客 —— 它说的是「你可能会访问不了」。管理员不受维护影响（上面
    那个 `editor` 分支就是为此存在的），给他看一条不适用于自己的通知只会让他在排查
    「为什么别人打不开」时先怀疑自己。
  */
  const showNotice = upcoming !== null && !editor;

  const nav = await getNav();

  /*
    外观与 Air Code。外观读取经 `cache()`，同一次请求内多处调用只读一次库。

    Air Code 由本外壳投递：本组件是前台唯一外壳，`(site)` 与 `(search)` 两组共用，
    `/dashboard`、`/oobe`、`/api` 不经过此处，满足「只在前台、唯一注入点、控制台不
    加载」三条边界。JavaScript 是否执行由服务层按站点开关
    `appearance.airCodeScript` 判定，开关关闭时 `js` 为空数组；渲染层的条件只有
    「按数组原样输出」。

    注意布局在客户端导航时会被复用：投递内容停留在首次加载时计算的结果。页面作用域
    的代码在整页加载时按当前地址计算，客户端切换页面后不重新计算，下一次整页加载才
    更新；全局作用域不受影响。
  */
  const [appearance, airCode] = await Promise.all([
    getAppearance(),
    getAirCodeForPath(isAirCodeSurface(pathname) ? pathname : "/"),
  ]);

  /*
    尘世主题的全站背景、遮罩与导航栏自定义。

    生效条件由 `themeSupportsCustomSurface` 给出（主题预设模块的行为数据），渲染层
    不写主题 id 字面量。
  */
  const customSurface = themeSupportsCustomSurface(appearance.tint.presetId);
  const navStyle = customSurface ? appearance.navStyle : null;
  const navStyleVars = navStyle ? navStyleCss(navStyle) : {};

  /*
    纪念日。展示配置先读一次：该功能未启用时不再查询当天命中的条目。
    命中判断使用站点时区，由服务层完成，渲染层不自行比较日期。
  */
  const monumentConfig = await getMonumentDisplayConfig();
  const monumentState = monumentConfig.enabled
    ? await getMonumentDayState()
    : null;
  const monumentEntries = monumentState?.entries ?? [];
  const monumentOnHome = pathname === "/";
  const monumentShowNotice =
    monumentEntries.length > 0 &&
    (monumentOnHome ? monumentConfig.homeCapsule : monumentConfig.siteCapsule);
  const monumentShowEffect =
    monumentState?.zeroLevelActive === true &&
    (monumentOnHome ? monumentConfig.homeEffect : monumentConfig.siteEffect);

  /*
    音乐舱的全站播放器。功能未启用或未开启「全站播放器」时连曲目都不读取；
    两个开关默认关闭，多数站点的页面上不应为此多付一次查询。
  */
  const musicConfig = await getMusicDisplayConfig();
  const musicTracks: FloatingMusicTrack[] =
    musicConfig.enabled && musicConfig.sitePlayer
      ? (await listMusicTracks({ enabledOnly: true })).map((track) => ({
          id: track.id,
          title: track.title,
          artist: track.artist,
          album: track.album,
          audioUrl: track.audioUrl,
          cover: track.cover,
          durationSeconds: track.durationSeconds,
          lyrics: track.lyrics,
        }))
      : [];

  /*
    外链检测的两条设置，**在这一层读一次**，往下用 context 发。

    这一层是前台唯一的入口（两个路由组都从这里过），所以它是「读一次」能得到
    保证的那一层。往下每一处再各读一次的话，同一个页面上几十个链接就是几十次
    读库 —— 而那些答案全都一样。

    ⚠️ 只传这两个字段，不把整份策略发下去。策略里还有两个域名清单，而客户端
    组件要它们没有用：**名单决定的是「到了中转页之后放不放行」，那件事在中转页
    发生**，不在链接上。把名单也发过去，等于让每个页面都多背一段可能几十行的文本。
  */
  const outbound = await outboundPolicy();

  return (
    <OutboundProvider value={{ enabled: outbound.enabled, siteUrl: outbound.siteUrl }}>
    <div
      data-nav-custom-bg={navStyle?.background ? "" : undefined}
      data-nav-custom-fg={navStyle?.foreground ? "" : undefined}
      data-nav-custom-hover={
        navStyle?.hoverBackground || navStyle?.hoverForeground
          ? ""
          : undefined
      }
      className="flex min-h-dvh flex-col"
      /*
        `--site-header-h` 是给全屏区块算「一屏还剩多少」用的（首页的 Hero）。
        搜索页没有常规页头，那个变量在那里没有消费者 —— 但留着它也无害，
        而且比在这里分支更简单：一个变量算错的代价，比一条「这个布局的 CSS 变量
        在另一条分支上不存在」的规则要小得多。
      */
      style={
        {
          /*
            高度按后台设置算，不按本页实际生效的一档。

            两者只在文章页与随笔页会分岔（一级菜单栏被钉成静态），而两个页面都没有
            全屏区块，本变量没有消费者。反过来，如果按实际生效的一档算，布局被复用
            时就会拿上一页的答案去量首页的第一屏。

            `--subnav-h` 不在本层公布：由各页面在自己的根节点上给，理由同上。布局
            答不了路径相关的题。
          */
          "--site-header-h": NAV_HEIGHTS[nav.behavior],
          ...navStyleVars,
        } as CSSProperties
      }
    >
      {/*
        尘世主题的全站背景与遮罩。固定定位，位于负层，正文外壳不建立新的层叠上下文。
      */}
      {customSurface ? <MortalBackdrop backdrop={appearance.backdrop} /> : null}

      <AirCode {...airCode} initialPath={pathname} />

      {showNotice ? <MaintenanceNotice upcoming={upcoming} /> : null}

      {/*
        绑定缓冲期的弹窗。它绝大多数时候渲染 `null`（不是刚登录就一次库都不查），
        所以放在这一层没有代价 —— 见 `binding-gate.tsx` 顶部为什么是这两个布局、
        以及**为什么不能**挂到根布局。
      */}
      <BindingGate />

      {/*
        注销冷静期被这次登录撤销了的话，说一句。同样绝大多数时候渲染 `null`。

        与上面那条并列的理由也一样：它是一次性的、登录之后才有话可说，而挂在这一层
        才覆盖前台两个路由组（常规站点与搜索页）。见 `deletion-cancelled-gate.tsx`。
      */}
      <DeletionCancelledGate />

      {/*
        实时通知的订阅方。它渲染 `null` —— 存在的意义只是那一个 effect。

        挂在这一层而不是根布局，是因为它只该服务于前台访客：后台与身份中心不订阅，
        否则管理员每保存一次设置都会在自己那个页面上收到一条由自己触发的通知。
      */}
      <RealtimeProvider />

      {/*
        「别的标签页里登录状态变了」—— 这一页跟着刷一次。同样渲染 `null`。

        与上面那条并列的理由也一样：它只服务于前台访客。后台不挂，因为后台自己有
        会话过期那条路（见 `admin-login.tsx`），而两套一起上只会让退出这件事在
        两个地方各响一次。
      */}
      <AuthSync />

      {/*
        菜单栏底色的滚动档位。渲染 `null`，存在的意义只是那一个 effect ——
        与上面几个并列的理由相同。WebKit 上它自己会退出，那一支走 CSS 动画。
      */}
      <NavPinWatcher />

      {/*
        入站信标：前台每次进入页面写一条匿名统计。只在本外壳内挂载，控制台与协议
        端点不经过此处，因此不会误发。
      */}
      <InboundVisitBeacon />

      {/*
        0 级纪念日的整页效果。渲染为 null，只负责按设置修改 body 滤镜。
      */}
      {monumentShowEffect ? (
        <MonumentEffect
          effect={monumentConfig.effect}
          desaturation={monumentConfig.desaturation}
          duration={monumentConfig.effectDuration}
        />
      ) : null}

      {/*
        纪念日提示。三种形态：顶部通栏在页头之前，胶囊与卡片为固定定位。
      */}
      {monumentShowNotice && monumentConfig.style === "banner" ? (
        <MonumentNotice entries={monumentEntries} style="banner" />
      ) : null}

      {chrome ? <SiteHeader /> : null}

      {monumentShowNotice && monumentConfig.style !== "banner" ? (
        <MonumentNotice entries={monumentEntries} style={monumentConfig.style} />
      ) : null}

      {/*
        `flex-1` 就是「页脚贴底」的全部实现：内容不足一屏时它吃掉剩余空间、把页脚
        推到视口底部；内容超过一屏时它自然增高、页脚跟着内容走。**它不是 `fixed`**。

        ⚠️ 这一层包裹是为了给 `children` 一个 flex 身份；页面自己的版心
        （`mx-auto max-w-*`）不受影响。**别把它换成 `h-full` 或固定高度** ——
        长文章靠的就是这里能自由增长。
      */}
      <div className="flex-1">{children}</div>

      {chrome ? <SiteFooter /> : null}

      {/*
        全站悬浮播放器。固定定位，不参与文档流；曲目为空（未启用、未开启全站播放器、
        或没有启用中的曲目）时不渲染。
      */}
      <MusicPlayer tracks={musicTracks} />
    </div>
    </OutboundProvider>
  );
}
