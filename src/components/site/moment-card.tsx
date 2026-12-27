import { EyeIcon, HeartIcon, MessageCircleIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";

import { MomentAttachments } from "@/components/site/moment-attachments";
import { MomentBody } from "@/components/site/moment-body";
import { ShareButton } from "@/components/site/share-button";
import type { SiteProfile } from "@/lib/settings/profile";
import type { SiteMoment } from "@/lib/services/moments";
import { formatPostDate, type TimeContext } from "@/lib/time";

/**
 * 一条瞬息。
 *
 * 列表页与单条页共用 —— 两处渲染同一份数据，各写一份的话「列表里看着好好的、点进去
 * 少了一张图」这种差别迟早会出现，而它看起来像数据问题。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  形态：一条推文，不是一段文章
 * ══════════════════════════════════════════════════════════════════════════
 * 左边一列头像，右边是名字 / 身份 / 时间、正文、然后一排动作。这个形态是站主要的，
 * 它带来两个实际后果：
 *
 *   · **头像与名字在每一条上重复**。文章列表不必重复作者（整站只有一个作者），但推文
 *     这种形态的每一条都是一个独立的发言，而「谁在说」是它的一部分。名片的内容从
 *     「设置 → 外观 → 首页屏幕」读（`getProfile`），与首页那张卡是同一份数据 ——
 *     两处各写一份的话，改了名字只会变一处，而那种不一致看起来像缓存没刷新。
 *
 *   · **时间进了头部那一行**，与名字并排，而不是自己占一行。它同时也是**唯一的**
 *     固定链接入口（见下）。
 *
 * ── 时间是一个指向固定链接的链接 ────────────────────────────────────────
 * 这是这一类界面的惯例，也是**唯一**让每条瞬息可被单独引用的入口：列表页不显示标题，
 * 除了那个时间之外没有任何东西能让读者「打开这一条」。所以它是 `<Link>` 而不是一段
 * 文字，而且单条页上**不再渲染它**（那里已经在这一条上了，链接指向自己是一个死循环）
 * —— 由 `showPermalink` 控制。
 *
 * ── 顺序：正文 → 链接卡片 → 附件 → 动作 ────────────────────────────────
 * 站主的定义是「图片/视频以附件形式挂在**所有文字**之后」，所以附件永远在最后；
 * 而卡片是那「一段文字」的一部分（它是这条在说的那件事），排在正文与附件之间 —— 它也
 * 确实是个「文字块」，只是带着标题与配图。动作那一排在所有内容之外。
 */
export function MomentCard({
  moment,
  profile,
  time,
  now,
  showPermalink = true,
}: {
  moment: SiteMoment;
  /** 头像、名字、`@handle` 都从这里来。 */
  profile: SiteProfile;
  time: TimeContext;
  /** 一次请求里算好的「现在」，理由见 `(site)/posts/page.tsx`。 */
  now: Date;
  /** 单条页上传 `false` —— 那条瞬息就在眼前，不需要一个指向自己的链接。 */
  showPermalink?: boolean;
}) {
  /*
    用 `publishedAt` 而不是 `createdAt`。

    草稿有创建时间但没有发布时间，而这里（公开页面）拿到的一定是已发布的 —— 数据库那
    条 CHECK 保证已发布的行必有 `publishedAt`。回退到 `createdAt` 会是「草稿也能显示
    一个像发布时间的东西」，而这条路径上根本不该出现草稿。

    ⚠️ 契约里它是 **ISO 字符串**（不是 `Date`）—— 见 `lib/data/contract.ts` 的
    `timestamp`。这里就地解析一次再交给 `formatPostDate`（不去改那个函数的签名）。
  */
  const publishedAt = moment.publishedAt ? new Date(moment.publishedAt) : null;
  const permalink = `/trice/${moment.id}`;

  /*
    ⚠️ 这里**不再**从正文里摘掉「单独成行的地址」。

    先前是那样的：`extractStandaloneUrls` 把地址摘出来，正文渲染剩下的文字、
    卡片渲染摘出来的那些。不摘就会显示两次 —— 一次是正文里的一行字，一次是它下面
    的卡片。

    现在那件事由 `Markdown` 那一层负责：它覆写了 `p`，遇到整段只有一个地址时
    渲染成一张卡片而不是一段文字。位置天然正确 —— 它就是在原处渲染那一段。
  */

  /** 分享面板里显示的标题：正文压成一行，截断。与单条页的 `<title>` 用同一条思路。 */
  const shareTitle = (() => {
    const flat = moment.content.replace(/\s+/g, " ").trim();
    return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
  })();

  return (
    <article className="group flex gap-3">
      {/*
        头像。没有配头像时用首字母占位，而不是留一块空白 —— 空的那一列会让这一条看起来
        像没加载完，而名字右边的缩进也会随之消失。
      */}
      {profile.avatar ? (
        // 地址来自设置，可能是任意外站 URL，所以不走 next/image（同 `site-icon.tsx`）。
        // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
        <img
          src={profile.avatar}
          alt=""
          loading="lazy"
          decoding="async"
          className="mt-0.5 size-10 shrink-0 rounded-full border border-border/60 object-cover"
        />
      ) : (
        <span
          aria-hidden
          className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-full border border-border/60 bg-muted text-sm font-medium text-muted-foreground"
        >
          {profile.name.slice(0, 1)}
        </span>
      )}

      <div className="min-w-0 flex-1">
        {/* ── 头部：名字 · 身份 · 时间 ─────────────────────────────────── */}
        <div className="flex items-baseline gap-1.5 text-sm">
          <span className="truncate font-semibold text-foreground">
            {profile.name}
          </span>

          {profile.handle ? (
            <span className="truncate text-muted-foreground">
              @{profile.handle}
            </span>
          ) : null}

          {publishedAt ? (
            <>
              <span aria-hidden className="text-muted-foreground">
                ·
              </span>
              {/*
                `formatPostDate` 跟随「列表显示自然时间」那个设置：三天内显示「2 天前」，
                更早显示日期。瞬息与文章列表共用同一个开关是有意的 —— 那是**这个站点读
                时间的方式**，不是某一页的排版选择。改一处而另一处不跟着，读者会以为
                两个页面对同一天给出了不同的答案。
              */}
              {showPermalink ? (
                <Link
                  href={permalink}
                  className="shrink-0 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                >
                  <time dateTime={publishedAt.toISOString()}>
                    {formatPostDate(publishedAt, time, now)}
                  </time>
                </Link>
              ) : (
                <time
                  dateTime={publishedAt.toISOString()}
                  className="shrink-0 text-xs text-muted-foreground"
                >
                  {formatPostDate(publishedAt, time, now)}
                </time>
              )}
            </>
          ) : null}
        </div>

        {/* ── 内容 ─────────────────────────────────────────────────────── */}
        <div className="mt-1">
          {/*
            ⚠️ 孤行地址的提取**不在这里**了。

            先前是：这里先 `extractStandaloneUrls(moment.content)` 把地址摘出来，
            正文渲染 `body.text`、卡片渲染 `body.urls`。那是「每个渲染点各写一遍
            接入代码」的做法 —— 文章与随笔那边各写一遍时，两套必然漂移，症状是
            同样的写法在这里变卡片、在别处不变。

            现在两条路各有各的落点，但**判据是同一个函数**（`linkCardUrlFor`）：

              文章与随笔    Lexical，一个节点变换把那个段落就地换成卡片节点
              瞬息          这里，Markdown 的 `p` 覆写直接渲染成卡片

            这个组件因此仍然不知道链接卡片的存在。
          */}
          <MomentBody content={moment.content} />

          <MomentAttachments attachments={moment.attachments} />
        </div>

        {/* ── 动作 ─────────────────────────────────────────────────────── */}
        <footer className="mt-3 flex items-center gap-1">
          {/*
            评论数指向**这一条**（`/trice/<id>`），不直接跳评论区的锚点：那一页上确实
            有评论区，但顺序是先内容、再评论。从时间流点进来直接落到半空中的一串回复里，
            读者会先失去「我在看哪一条」的上下文。

            一个不能点的「3 条评论」比一个能点进去的图标更让人困惑 —— 所以它是可点的。
          */}
          <Metric
            icon={MessageCircleIcon}
            label="条评论"
            value={moment.commentCount}
            href={showPermalink ? permalink : undefined}
          />

          <Metric icon={EyeIcon} label="次观看" value={moment.viewCount} />

          {/*
            ⚠️ 这里是**一个数**，不是一个按钮。

            点赞本身已经实装了，但它落在**单条页**上（那一条瞬息自己的页面）。列表上
            每张卡都放一个能点的爱心，等于一屏要问好几次「这个访客赞过没有」——
            而那个答案对整屏的卡片是同一次请求级的开销，不值得为列表付。

            所以卡片上只**显示**这个数，点进详情才能点。这一条与「列表正常显示内容，
            点开才看详细评论与子楼」是同一个口径（站主定的形态）。
          */}
          <Metric icon={HeartIcon} label="个赞" value={moment.likeCount} muted />

          <ShareButton path={permalink} title={shareTitle} />
        </footer>
      </div>
    </article>
  );
}

/**
 * 动作排里的一个计数。
 *
 * 三个并排而不是各写一段 `<span>`：它们的排版（图标与数字的间距、数字用等宽数字以免
 * 变化时抖动）必须一致，而三处各写一遍的话，改一个字号就会漏掉另外两个。
 *
 * `href` 不给时渲染成一个**不可点**的灰字，并且带 `title` 说明 —— 见上面点赞那一条。
 */
function Metric({
  icon: Icon,
  label,
  value,
  href,
  muted = false,
}: {
  icon: LucideIcon;
  /** 读屏用：数字后面那句话。与图标一起才说得清「3」是什么。 */
  label: string;
  value: number;
  href?: string;
  /** 还没有对应动作的那些（现在是点赞）。 */
  muted?: boolean;
}) {
  const content = (
    <>
      <Icon className="size-4" />
      <span className="tabular-nums">{value}</span>
      <span className="sr-only">{label}</span>
    </>
  );

  const shape = "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs";

  if (!href || muted) {
    return (
      <span
        className={`${shape} text-muted-foreground ${muted ? "opacity-60" : ""}`}
        title={muted ? "还没有做" : undefined}
      >
        {content}
      </span>
    );
  }

  return (
    <Link
      href={href}
      className={`${shape} text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground`}
      title={`${value} ${label}`}
    >
      {content}
    </Link>
  );
}
