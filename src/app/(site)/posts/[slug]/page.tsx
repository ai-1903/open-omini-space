import {
  ArrowLeftIcon,
  ClockIcon,
  InfoIcon,
  LinkIcon,
  QuoteIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Markdown } from "@/components/markdown";
import { ContentBody } from "@/components/site/content-body";
import { currentViewer } from "@/components/site/comment-viewer";
import { LinkIconScope } from "@/components/site/link-icon-scope";
import { AgeMask } from "@/components/media/age-mask";
import { Banner, BannerStack, type BannerTone } from "@/components/site/article-banner";
import { ArticleComments } from "@/components/site/article-comments";
import { ArticleLicense } from "@/components/site/article-license";
import { ArticleToc } from "@/components/site/article-toc";
import { ArticleTocMobile } from "@/components/site/article-toc-mobile";
import { ArticleWatermark } from "@/components/site/article-watermark";
import { ShareButton } from "@/components/site/share-button";
import { LikeButton } from "@/components/site/like-button";
import { likedByViewer } from "@/components/site/like-viewer";
import { PostNav } from "@/components/site/post-nav";
import { ViewCounter } from "@/components/site/view-counter";
import { Separator } from "@/components/ui/separator";
import { getCurrentUser } from "@/lib/auth/session";
import { readPublishedArticleAccess } from "@/lib/modules/commerce-core-seam";
import { SUBNAV_HEIGHT } from "@/lib/settings/nav-layout";
import { get } from "@/lib/data";
import { ARTICLE } from "@/lib/data/collections";
import { countComments } from "@/lib/services/comments";
import { ageRatingMeta, customBannerMeta } from "@/lib/settings/content";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";
import { seoDescriptionOf, seoTitleOf } from "@/lib/seo";
import { getArticlePresentation } from "@/lib/site-article";
import { subNavEnabled } from "@/lib/settings/sub-nav";
import { formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * Public article detail.
 *
 * 数据走 `get(ARTICLE, slug)` —— 它只返回已发布的行（行级过滤写在 `adapters.ts`
 * 的 SQL 里），所以草稿 URL 与不存在的 URL 一样 404，访客分不出草稿存在与否。
 *
 * ⚠️ `generateMetadata` 与页面体各调一次 `get`，但外面包了 React 的 `cache()` ——
 * 一次渲染只查一次库。
 *
 * Next 16: `params` is a Promise and must be awaited, and `notFound()` signals
 * by throwing, so it is never wrapped in try/catch.
 *
 * 页头页脚不在这里 —— 它们由 `(site)/layout.tsx` 提供。
 *
 * ── 版面自上而下 ────────────────────────────────────────────────────────
 *   返回链接、标题组、封面（开启「优化封面显示布局」时）、一叠提示、正文、版权声明
 *
 * ── 那一叠提示的顺序 ────────────────────────────────────────────────────
 *   过期提醒 → 延伸阅读 → 技术参与说明 → 适龄提示 → 自定义横幅 → 摘要
 *
 * 「过期」排在最前，因为它是读者决定要不要继续读下去之前就该知道的；「延伸阅读」与
 * 「技术参与说明」挨着，是因为后者说的正是「这篇是怎么来的」，与前者的语境一致；
 * 「适龄」靠近正文 —— 它是一道进门前的提示，隔得越远越像走过场；「摘要」压在最后，
 * 因为它是这篇文章的引子，紧挨着正文才读得顺。
 *
 * 返回链接独立在最上面的原因：
 * 返回链接曾位于标题组内部。0.40 调整封面落点之后，封面不再覆盖该链接；「返回」
 * 与「阅读正文」属两类动作，因此返回链接仍不属于标题组，而是页面的首个元素。
 *
 * 0.40 的封面位置
 * 「优化封面显示布局」开启：封面在标题组（标题、信息、分类标签）与提示条之间；
 * 关闭：封面在提示条与正文之间。两种落点都不越过返回链接。
 */


/**
 * 水印上的那行字。
 *
 * 未登录时只有 IP。取 `x-forwarded-for` 的第一段（最靠近客户端的那一跳）——
 * **它在反向代理后面是可伪造的**，所以这是给顺手转发的人一点心理成本，不是取证手段。
 * 拿不到就退化成一句不带地址的说明，而不是显示一个空白水印。
 */
async function watermarkText(): Promise<string> {
  const headerList = await headers();

  const forwarded = headerList.get("x-forwarded-for");
  const ip =
    forwarded?.split(",")[0]?.trim() ||
    headerList.get("x-real-ip") ||
    "未知地址";

  const user = await getCurrentUser("site");

  return user ? `${ip} · ${user.username}` : ip;
}

export async function generateMetadata(
  props: PageProps<"/posts/[slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const [article, config] = await Promise.all([get(ARTICLE, slug), getSiteConfig()]);

  if (!article) return { title: "未找到" };

  return {
    /*
      ⚠️ `absolute` 是必须的，不是保险。

      根布局有一条 `template: "%s · 站点名"`，它会**无条件**套在所有子页面的标题上。
      而这里的值已经是**完整**的页面标题了（「标题 - 站点名」，作者手填的那份也是
      同一个形状）。不用 absolute 的话两条路都会多出一个站点名后缀。
    */
    title: {
      absolute: seoTitleOf({
        seoTitle: article.seoTitle,
        title: article.title,
        siteTitle: config.title,
      }),
    },
    description: seoDescriptionOf({
      seoDescription: article.seoDescription,
      excerpt: article.excerpt,
      plainText: article.plainText,
    }),
  };
}

export default async function ArticlePage(props: PageProps<"/posts/[slug]">) {
  const { slug } = await props.params;
  /*
    评论读 `?comments=N`，其中 N 是**当前加载了多少条顶层评论**（一个窗口大小，不是页码）。

    参数名带前缀而不是直接叫 `page`：将来文章正文自己也可能分页，那时两个 `page` 会打架，
    而「谁的页」是一个从名字上就该看得出来的问题。

    坏值一律落回默认段：不是数字（`NaN`）、小数、负数或 0 都不报错 —— 一个被手改过的
    地址不该让页面 500，而「从头开始」是唯一不会让人困惑的降级方式。上限由服务层再挡
    一道（它才是真正决定查多少的地方）。
  */
  const requested = Number((await props.searchParams).comments);
  const commentLimit =
    Number.isFinite(requested) && requested >= 1 ? Math.floor(requested) : undefined;

  const viewer = await getCurrentUser("site");
  const [metadataArticle, reading] = await Promise.all([
    get(ARTICLE, slug),
    readPublishedArticleAccess({ slug }, viewer?.id ?? null),
  ]);
  if (!metadataArticle || !reading) notFound();
  const article = { ...metadataArticle, content: reading.content, contentFormat: reading.contentFormat };

  /*
    ⚠️ 点赞数来自契约（），而「这个访客赞过没有」要**另外问一次** ——
    那是请求级的事实，不在这篇文章的数据里（同一篇文章对两个访客的答案不同）。
  */
  const liked = await likedByViewer({ kind: "article", id: article.id });

  /*
    评论数。二级导航右侧该项要用到。

    与 `ArticleComments` 内部算的是同一个问题，两次 COUNT 之间不共享 —— 写成两份是
    有意的：把数值从上面传下去，就要让评论区多收一个「已经算好了」的入参，而评论区在
    瞬息页也要能用。计数走的是索引，代价小。

    视角必须与评论区一致 —— 该数说的是「读者真的能看到多少条」。
  */
  const [presentation, config, time, commentCount] = await Promise.all([
    getArticlePresentation(article),
    getSiteConfig(),
    getTimeContext(),
    currentViewer().then((viewer) => countComments(article.id, viewer)),
  ]);

  /* 二级导航栏的总开关。site-shell 已经问过一次，cache() 兜住了第二次查询。 */
  const subNav = await subNavEnabled();

  const ageMeta = ageRatingMeta(article.ageRating);
  const mark = await watermarkText();

  const showMlNotice = presentation.mlNotice.trim() !== "";

  /*
    分段入场的顺序号，经 .article-enter 换算为延迟（见 globals.css）。数值表达
    阅读顺序：标题、元信息、封面、提示、正文。

    封面有两个落点（由 优化封面显示布局 开关决定），提示与正文的顺序随之变化，
    因此两个序号由 coverOnTop 计算，不在两处各写一次。
  */
  const bannerOrder = config.coverOnTop ? 3 : 2;
  const bodyOrder = config.coverOnTop ? 4 : 3;

  /** 把顺序号写入 CSS 变量；换算公式只在样式表中。 */
  const enterOrder = (order: number) =>
    ({ "--article-enter-order": order }) as CSSProperties;

  /*
    外面一层全宽容器，不要删。

    `PostNav` 要 sticky，而 `position: sticky` 只在包含块范围内偏移 —— 父元素不够高
    就完全不吸顶，症状看起来像「sticky 没生效」。另外顶部的分割线要能拉通整屏，
    放进下面 max-w 的 main 里永远做不到。
  */
  /*
    `--subnav-h` 在页面一层公布，不在外壳里公布。

    外壳是布局，客户端导航时 Next 复用上一次的渲染结果，布局读到的路径会停在进入
    站点时的页面；由此算出的高度是上一页的答案（从列表页进来时是 `0px`，二级导航栏
    会塌成两条边框）。页面每次都重新渲染，读到的必是当前页。

    变量置于根节点上，以下两处消费者继承得到：二级导航栏自己的高度，以及右侧固定
    目录的定位偏移。
  */
  return (
    <div
      data-page-enter="off"
      className="w-full"
      style={{ "--subnav-h": subNav ? SUBNAV_HEIGHT : "0px" } as CSSProperties}
    >
      {/*
        水印是 `fixed` 的，所以放在 `main` 外面 —— 它不参与文档流，也不该被版心
        的容器裁掉。
      */}
      {article.watermark ? <ArticleWatermark text={mark} /> : null}

      {/*
        目录也是 `fixed` 的，同样放在 `main` 外面。它自己会找 `[data-article-content]`，
        所以放在这里不影响它读到正文。
      */}
      <ArticleToc />

      {/*
        窄屏三级导航。渲染在页面根部，视觉上贴在二级导航下缘：只在正文进入视口后
        出现，目录面板浮在正文之上，不占文档流。
      */}
      {subNav ? <ArticleTocMobile /> : null}

      {/*
        二级导航栏。位置在一级菜单栏与正文之间 —— 一级菜单栏这两页不吸顶，会随页面
        滚走，读者读进去之后顶上留下的就是这一条。

        总开关关着时整条不渲染，一级菜单栏也就照后台那份滚动行为设置走（两件事由
        site-shell.tsx 一处决定，不在这里各判一次）。
      */}
      {subNav ? (
        <PostNav
          titleFusion
          title={article.title}
          viewCount={article.viewCount}
          like={{
            target: { kind: "article", id: article.id },
            initialLiked: liked,
            initialCount: article.likeCount,
          }}
          commentCount={commentCount}
        />
      ) : null}

      {/*
        版心 60.5rem（968px），减去 `sm:px-6` 的两侧 24px，正文可见宽度是 920px。
        写 60.5rem 而不是一个整数，正是因为要的是**正文** 920：容器宽度里含内边距，
        按容器凑整数会让正文差 48px。

        ── 为什么只有文章页是宽的 ────────────────────────────────────────────
        `/posts` 与 `/categories/[slug]` 仍然是 `max-w-3xl`（48rem）。这两个列表页
        以后可能要挂侧边栏，版心得留出让位的余地；文章的正文是要读的，宽一点更舒展。
        两边目的不同，所以不追求全站一个宽度 —— 这也正是宽度归各页面自己管的原因
        （见 `(site)/layout.tsx` 那节）。

        ⚠️ 改这个数要同时改 `article-toc.tsx` 的定位偏移，否则目录会压住正文。
      */}
      <main className="mx-auto w-full max-w-(--article-page-width) px-4 sm:px-6">
        <article className="pt-14 sm:pt-20">
          <Link
            href="/posts"
            className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
            全部文章
          </Link>

          <header className="pb-8 text-center">
            {/*
              `data-article-title` 是二级导航标题显隐的测量标记：脚本用 Range 取该标题
              的文字外框，判断「标题是否已被导航完全盖住」。h1 本身不再被脚本移动或缩放，
              只随页面自然滚出（见 post-nav.tsx 与 globals.css 的 .subnav-title-fusion）。
            */}
            <h1
              data-article-title
              className="article-enter mt-5 text-balance text-center text-3xl font-semibold tracking-tight sm:text-4xl"
              style={enterOrder(0)}
            >
              {article.title}
            </h1>

            {/*
              基本元信息一行：日期、分类、标签、阅读、点赞、分享。

              0.40 起分类与标签不再画胶囊 —— 一行纯文字里它们是「归类」，不是一排
              按钮。分类仍是链接：它是分类页唯一的入口；标签不是，它没有对应页面，
              做成可点的样子等于指向一个不存在的地址。

              窄屏允许换行（flex-wrap），不把这一行压到读不清。
            */}
            <div
              className="article-enter mt-4 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 text-xs text-muted-foreground"
              style={enterOrder(1)}
            >
              <time
                dateTime={article.publishedAt ?? undefined}
                className="text-[11px] uppercase tracking-[0.14em]"
              >
                {article.publishedAt
                  ? formatDate(new Date(article.publishedAt), time)
                  : ""}
              </time>

              {presentation.categories.map((category) => (
                <MetaItem key={category.id}>
                  <Link
                    href={`/categories/${category.slug}`}
                    className="whitespace-nowrap underline-offset-4 transition-colors hover:text-foreground hover:underline"
                  >
                    {category.name}
                  </Link>
                </MetaItem>
              ))}

              {presentation.tags.length > 0 ? (
                <MetaItem>
                  <span className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
                    {presentation.tags.map((tag) => (
                      <span key={tag.id} className="whitespace-nowrap">
                        {tag.name}
                      </span>
                    ))}
                  </span>
                </MetaItem>
              ) : null}

              {presentation.mlKind === "assisted" ? (
                <MetaItem>共创</MetaItem>
              ) : null}

              <MetaItem>
                <span className="text-[11px]">
                  <ViewCounter slug={article.slug} initial={article.viewCount} />
                </span>
              </MetaItem>

              {/*
                点赞。与日期、阅读数同一行 —— 它是这一篇的「动作」之一。

                ⚠️ 数值与「亮不亮」都在服务端取好，所以首屏就是对的 ——
                不会先画成一个空的心、再跳成实的。
              */}
              <MetaItem>
                <span className="text-[11px]">
                  <LikeButton
                    target={{ kind: "article", id: article.id }}
                    initialLiked={liked}
                    initialCount={article.likeCount}
                  />
                </span>
              </MetaItem>

              {/*
                分享。传的是 `path` 而不是绝对地址：绝对地址在点击那一刻由
                `ShareButton` 自己用 `window.location.origin` 拼。服务端不需要知道
                自己对外是什么域名（见那个组件的说明）。
              */}
              <MetaItem>
                <ShareButton
                  path={`/posts/${article.slug}`}
                  title={article.title}
                />
              </MetaItem>
            </div>
          </header>

          {/*
            「优化封面显示布局」开启时的落点：标题组（标题、信息、分类标签）与提示条
            之间 —— 封面属于这篇文章，不该压在最上面的返回链接之上，也不该越过提示
            直接贴着正文。

            `mb-8` 与提示条自己的间距相叠是刻意的：两者分别是「封面与提示」和「提示与
            正文」的间隔，用同一个尺度。
          */}
          {config.coverOnTop && presentation.cover ? (
            <div className="article-enter mb-8" style={enterOrder(2)}>
              <ArticleCover cover={presentation.cover} />
            </div>
          ) : null}

          {/*
            ── 一叠提示 ────────────────────────────────────────────────────
            条目之间一道分割线，语气只由图标与图标颜色承担 —— 没有底色，也没有侧边粗线。
            详见 `article-banner.tsx` 开头的说明。

            没有「标题」了 —— 每条提示只剩图标与正文。图标已经说明了性质，标题只是把
            同一件事又说了一遍，而一叠五六条时那多出来的五六行字是实打实的噪音。
          */}
          <div
            className="article-enter-fade mb-8"
            style={enterOrder(bannerOrder)}
          >
            <BannerStack>
            {presentation.expired ? (
              <Banner tone="warning" icon={<ClockIcon className="size-4" />}>
                {article.expiresAt
                  ? `这篇文章可能已经过时。内容有效期至 ${formatDate(new Date(article.expiresAt), time)}，其中的信息可能已发生变化。`
                  : "这篇文章可能已经过时，其中的信息可能已发生变化。"}
              </Banner>
            ) : null}

            {presentation.related.length > 0 ? (
              <Banner tone="info" icon={<LinkIcon className="size-4" />}>
                {/*
                  行内的一句话 + 一串链接，而不是一个列表跟在标题后面。「延伸阅读：」
                  只是这句话的开头，不是一个标题 —— 去掉标题之后，提示条里剩下的就该
                  是一段能直接读下来的文字。
                */}
                <p>
                  延伸阅读：
                  <span className="ml-1.5 inline-flex flex-wrap gap-x-3 gap-y-1 align-middle">
                    {presentation.related.map((item) => (
                      <Link
                        key={item.id}
                        href={`/posts/${item.slug}`}
                        className="underline underline-offset-4 transition-colors hover:text-foreground"
                      >
                        {item.title}
                      </Link>
                    ))}
                  </span>
                </p>
              </Banner>
            ) : null}

            {showMlNotice ? (
              <Banner tone="neutral" icon={<InfoIcon className="size-4" />}>
                {presentation.mlNotice}
              </Banner>
            ) : null}

            {/* 全龄段不提示 —— 它的说明文案本身就是空串。 */}
            {article.ageRating !== "all" ? (
              <Banner
                tone={ageTone(ageMeta.tone)}
                icon={<TriangleAlertIcon className="size-4" />}
              >
                {ageMeta.notice}
              </Banner>
            ) : null}

            {presentation.banner ? (
              <Banner
                tone={customBannerMeta(presentation.banner.type).tone}
                icon={<InfoIcon className="size-4" />}
              >
                {presentation.banner.content}
              </Banner>
            ) : null}

            {article.excerpt ? (
              <Banner tone="neutral" icon={<QuoteIcon className="size-4" />}>
                <span className="text-pretty">{article.excerpt}</span>
              </Banner>
            ) : null}
            </BannerStack>
          </div>

          <Separator />

          {/*
            ⚠️ 这里原本写着「Rendered to HTML during SSR — raw Markdown never
            reaches the browser on this route」，那句话现在只对 Markdown 那一支
            成立。

            正文的本体换成 Lexical 之后，`content` 是 Lexical 的 state JSON，而
            渲染它需要浏览器（`ContentBody` 是客户端组件）。也就是说**那一支的
            正文是水合之后才出现的**。

            接受的代价：文章页的 LCP 不由正文决定 —— 首屏那几行（标题、封面、
            提示、摘要）都是服务端出的，而列表页与搜索用的是 `plainText`,与这条
            路无关。真正要盯的是「读者会不会先看到一段空白」，那由 ContentBody
            自己那个空文档降级兜住。
          */}
          <div className="article-enter-fade pt-8" style={enterOrder(bodyOrder)}>
            {/* 关闭「优化封面显示布局」时的落点：提示条之后、正文之前。 */}
            {!config.coverOnTop && presentation.cover ? (
              <ArticleCover cover={presentation.cover} className="mb-8" />
            ) : null}

            {/*
              `data-article-content` 是右侧目录的定位标记（见 `article-toc.tsx`）。

              圈在正文这一层而不是整篇文章上：目录量的是正文的高度，进度环才是「读了这篇
              的多少」。圈到文章上，标题、提示与版权声明都会算进分母，正文还没开始读
              进度就已经走了一截。
            */}
            {/*
              `reading-font` 是二级导航字族选择的作用域：只有带该类的元素跟着换字族。
              页面标题、提示区、版权声明区、评论区都不带 —— 标题不跟着换是有意的，
              管理员 2026-09-19 明确。
            */}
            <div data-article-content className="reading-font">
              {/*
                外链前面带上目标站点的图标。与上面那一层同一套做法 —— 用它的
                组件同样不需要知道图标的存在。

                ⚠️ 它只圈住正文：卡片本身也是链接，而给卡片再挂一个 favicon
                是多余的噪声。
              */}
              <LinkIconScope>
                {/*
                  ⚠️ 按 `contentFormat` 分岔。

                  `lexical` 交给 `ContentBody` —— 它渲染的是**整棵 Lexical 树**，
                  所以提示区、照片组、链接卡片、下载卡片、公式全都在。它与编辑器
                  共用同一份 `CONTENT_NODES` 与同一批渲染件，所以那些块在两边的
                  样子是一致的。

                  `markdown` 走既有那条管线。它是**旧文档**（正文本体换成 Lexical
                  之前写的），而那条路一直是好的。

                  📌 两条路都包在下面那两层作用域里 —— 链接卡片与外链图标是
                  **扫 DOM** 的，对两种来源同样成立。
                */}
                {article.contentFormat === "lexical" ? (
                  <ContentBody document={article.content} />
                ) : (
                  <Markdown
                    content={article.content}
                    imageMeta={presentation.imageMeta}
                  />
                )}
              </LinkIconScope>
            </div>
          </div>

          {/*
            版权声明。⚠️ 它此前是写死在这个文件里的十几行，而且只写得出一份协议
            （CC BY-NC-SA 4.0，中英文案写死）。现在按 `article.license` 那一个取值
            渲染，名字与说明来自 `lib/license.ts` —— 加一种协议是改那张表，不是改这里。
          */}
          <ArticleLicense value={article.license} />

          {/*
            评论区。位置（版权声明之后、底部留白之前）在评论功能还不存在时就定下来了，
            所以这一整块界面的改动全部发生在 `ArticleComments` 内部，这里一行都没动过。

            `slug` 传进去是给分页链接拼绝对地址用的：评论区自己不知道自己在哪一页上。
          */}
          <ArticleComments
            articleId={article.id}
            slug={article.slug}
            limit={commentLimit}
          />

          <div className="pb-16" />
        </article>
      </main>
    </div>
  );
}

/** 元信息行里的一项：前面一个分隔点。分类、标签、阅读、点赞、分享共用同一档。 */
function MetaItem({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-2.5">
      <span aria-hidden className="text-muted-foreground/40">
        ·
      </span>
      {children}
    </span>
  );
}

/** `getArticlePresentation` 的返回类型，用来取封面的形状。 */
type Presentation = Awaited<ReturnType<typeof getArticlePresentation>>;

/**
 * 文章封面。
 *
 * 抽成组件是因为它有两个落点 —— 标题组之上，或正文之前 —— 而里面有四五处细节
 * （圆角、描边、视频与图片两个分支、适龄遮罩）。抄一份意味着以后改圆角要记得改两处，
 * 而漏掉的那一处恰好只有在「封面位置」被切换之后才看得见。
 *
 * 外边距交给调用方（`className`），不写死在这里：两个落点需要的上下间距并不一样，
 * 而这一个组件自己也判断不出自己落在哪儿。
 */
function ArticleCover({
  cover,
  className,
}: {
  cover: NonNullable<Presentation["cover"]>;
  className?: string;
}) {
  return (
    <AgeMask
      rating={cover.ageRating}
      className={cn("rounded-xl border border-border/60", className)}
    >
      {cover.mimeType.startsWith("video/") ? (
        <video
          src={cover.url}
          autoPlay
          muted
          loop
          playsInline
          className="w-full rounded-xl"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生
        <img src={cover.url} alt="" className="w-full rounded-xl" />
      )}
    </AgeMask>
  );
}

/** 适龄档位的语气 → 横幅语气。两个 13 岁档位是信息，16+ 是提醒，R18 系是警告。 */
function ageTone(tone: string): BannerTone {
  if (tone === "warning") return "warning";
  if (tone === "danger") return "danger";
  if (tone === "info") return "info";
  return "neutral";
}
