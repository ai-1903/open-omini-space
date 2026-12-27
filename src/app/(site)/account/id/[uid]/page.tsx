import type { Metadata } from "next";
import Link from "next/link";
import { GlobeIcon } from "lucide-react";
import type { ComponentProps, ComponentType } from "react";

import { DiscordIcon, GitHubIcon } from "@/components/icons";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  discordProfileUrl,
  genderText,
  githubProfileUrl,
  websiteHref,
  websiteLabel,
} from "@/lib/account/profile-display";
import { getAccountProfile, getAccountViewer } from "@/lib/account/profile";
import { listPublicCommentsByUser } from "@/lib/services/comments";
import { listLikedByUser, type LikeTarget } from "@/lib/services/likes";

/**
 * 公开档案页 —— 用户中心的根，也是**移动端的那个「列表页」**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  同一页，两种读者
 * ══════════════════════════════════════════════════════════════════════════
 * 站主定的第一条：**公开档案页** —— 任何人都能打开，看公开部分。
 * 所以这一页**不要求登录**，而底下那几页（账户设置）不是。
 *
 * 区分靠 `isOwner` / `isAdmin` 两个布尔：
 *
 *   | 谁 | 看到什么 |
 *   |---|---|
 *   | 任何人 | 昵称、头像、编号、注册时间 |
 *   | 本人 / 管理员 | 上面那些 + 一条通往「账户设置」的入口 |
 *
 * ⚠️ 这里只**决定显示什么**，不构成安全边界 —— 账户设置那一页自己会把关
 * （它收 `requireUser`/角色）。与 `admin-login.tsx` 那句「前端显示不是安全边界」
 * 同一条：藏起一个入口，不等于挡住一条地址。
 *
 * ── 公开部分**没有**「绑定了哪个身份中心」
 * 那张表（`identity_links`）只能从 `lib/identity/**` 读，而本轮不动那边的文件。
 * 少这一行比在页面上编一个不确定的值好 —— 留一句「本轮没做」在设置页里。
 */
export const metadata: Metadata = { title: "用户中心" };

export default async function AccountProfilePage(
  props: PageProps<"/account/id/[uid]">,
) {
  const { uid: raw } = await props.params;
  const uid = Number(raw);

  const [user, viewer] = await Promise.all([
    getAccountProfile(uid),
    getAccountViewer(),
  ]);

  // 壳那一层已经查过一次并且 404 过了。这里再取一次是为了拿到要渲染的字段 ——
  // 两次走的是同一个函数，不存在「两次结论不一致」的余地。
  if (!user) return null;

  /*
    ⚠️ 两块**都取**，不按开关去省那一次查询。

    按开关跳过的话，「关掉再打开」这个动作会顺带改变取数路径 —— 而两条路径一旦
    分叉，症状是「打开之后少了最近几条」这种说不清的东西。两次查询都很轻
    （各一条带索引的 limit 10），换来的是一处不会有分歧的地方。
  */
  const [comments, likes] = await Promise.all([
    listPublicCommentsByUser({ uid: user.uid, limit: 10 }),
    listLikedByUser({ uid: user.uid, limit: 10 }),
  ]);

  /*
    ⚠️ 这一页只看**是不是本人**，不看角色。

    此前这里还有一个 `isAdmin`，用来让管理员也看到一条通往设置的入口 —— 那条路
    现在只在 `/account/id/<uid>/settings` 上，主页本身不该因为他是不是管理员而变样。
  */
  const isOwner = viewer?.uid === user.uid;

  /** 一直有一个值，包括「保密」—— 见 `genderText`。 */
  const gender = genderText(user.gender, user.genderCustom);

  /*
    ⚠️ 几枚 Badge **先算完再渲染**，不在 JSX 里逐个判。

    每一个都要先过一道形状校验 —— GitHub 与 Discord 库里存的是标识符，地址是这里
    现拼的，而拼出来的东西看起来总是对的。校验不过时那一格应当**整个不出现**。
    写成 `{url ? <Badge/> : null}` 的话，判断散在 JSX 里，而**校验那一步很容易被
    漏掉一处**。
  */
  const websiteUrl = websiteHref(user.websiteUrl);
  const githubUrl = githubProfileUrl(user.githubUsername);
  const discordUrl = discordProfileUrl(user.discordId);

  const badges: {
    href: string;
    label: string;
    icon: ComponentType<ComponentProps<"svg">>;
  }[] = [];

  if (websiteUrl !== null) {
    badges.push({
      href: websiteUrl,
      label: websiteLabel(user.websiteName, websiteUrl),
      icon: GlobeIcon,
    });
  }

  if (githubUrl !== null) {
    badges.push({ href: githubUrl, label: "GitHub", icon: GitHubIcon });
  }

  if (discordUrl !== null) {
    badges.push({ href: discordUrl, label: "Discord", icon: DiscordIcon });
  }

  return (
    <div className="space-y-8">
      {/*
        ⚠️ **导航不再放侧边**（站主 2026-09-18 定）。

        原来本人看自己的主页时，左边那一栏会多出「账户设置」—— 于是**自己的主页
        与别人的主页长得不一样**，而这是同一个页面。要的是两边的版面一致：本人的
        那一份只多一个入口，位置在头像那组的对面。

        管理员看别人时也一样，所以那个入口是按「是不是本人」判的，不看角色。
      */}
      <header className="flex items-center justify-between gap-4">
        {/**
          ⚠️ 头像与名字包成**一个** `flex` 组，不是页头的三个孩子。

          原来它们是并列的三个，页头又写着 `justify-between` —— 于是中间那个
          被推到中间，名字看起来是居中的。站主 2026-09-19 报的就是这个：
          头像在最左、名字与编号紧挨着头像右边上下排列、按钮在最右。
        */}
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-lg font-medium"
          >
            {user.avatarUrl ? (
              // 头像是用户上传的资源，走 `/uploads/**`（不能放 public/，见坑 2）。
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={user.avatarUrl}
                alt=""
                className="size-full object-cover"
              />
            ) : (
              user.nickname.slice(0, 1)
            )}
          </span>

          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight">
              {user.nickname}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              <span>#{user.uid}</span>
              {/*
                ⚠️ 性别**一直在**，包括「保密」。

                我先前让它空着，理由是「本人选择不说」—— 站主 2026-09-19 驳了：
                保密是他从四个选项里挑出来的一个答案。抹掉它，读的人是「这个人没
                填」，而事实是「这个人填了保密」。`genderText` 因此不返回 null，
                这一格也就不必判断。它同时与「个人信息」那一页同一个口径。
              */}
              <span className="mx-1.5">·</span>
              {gender}
              <span className="mx-1.5">·</span>
              加入于 {formatDate(user.createdAt)}
            </p>
          </div>
        </div>

        {isOwner ? (
          <Button
            nativeButton={false}
            variant="outline"
            size="sm"
            className="shrink-0"
            render={<Link href="/account/user-center" />}
          >
            用户中心
          </Button>
        ) : null}
      </header>

      {/*
        ══════════════════════════════════════════════════════════════════════
          公开资料：签名与那几枚可点的 Badge
        ══════════════════════════════════════════════════════════════════════

        ⚠️ 这一块**不受 `user.visibility` 那两个开关管**。

        那两个管的是「主页上要不要列出他的评论与点赞」—— 列出来的是**他做过的事**。
        而这一块是**他自己填的、要给大家看的资料**，站主的判据是「填了就露」
        （2026-09-19）。再给它们加一个开关，等于要人每填一项就再决定一次「这项给不
        给人看」，而他填的时候已经决定过了。

        ── Badge 上那三个地址都是站外 ──────────────────────────────────────
        所以它们都走 `OutboundAnchor`：外链检测开着时先经过站内的中转页，被拦下的
        显示拦截提示。这与正文、评论、名片那几处是同一条规则 —— 站主点名要求
        「个人注册后填写的站点域名与社交链接都要走中转页」。

        ⚠️ 地址是**在这里现拼**的（GitHub 与 Discord 只存了标识符，不存整条 URL），
        所以形状校验在拼之前再走一遍 —— 见 `lib/account/profile-display.ts` 的文件头。
        形状不对时那一格**整个不渲染**，不去摆一个指向别处的链接。
      */}
      {user.signature || badges.length > 0 ? (
        <section className="space-y-3">
          {/*
            `whitespace-pre-line`：签名里的换行是本人自己敲的，压成一行等于替他改。
          */}
          {user.signature ? (
            <p className="text-sm leading-relaxed whitespace-pre-line text-foreground/90">
              {user.signature}
            </p>
          ) : null}

          {badges.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {badges.map((badge) => (
                <OutboundAnchor key={badge.href} href={badge.href}>
                  {/*
                    ⚠️ `Badge` 的样式里有好几条 `[a]:*` —— 它们正是为「Badge 被
                    `<a>` 包着」这个用法写的，所以这里不必自己拼一套悬停反馈。
                  */}
                  <Badge variant="outline">
                    <badge.icon className="size-3.5" />
                    {badge.label}
                  </Badge>
                </OutboundAnchor>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {/*
        ⚠️ 两块**各自受一个显示偏好管**（`user.visibility`）。

        它们是**显示偏好、不是访问控制**：关掉之后那些评论在各自的文章页上照样
        公开可读，变的只是主页上要不要列出来。所以判据写在版面这一层，取数那两份
        函数不看这两个开关 —— 那一条由服务端的探针钉着（见服务层的注释）。
      */}
      {user.visibility.comments && comments.rows.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
            他的评论
          </h2>

          <ul className="space-y-3">
            {comments.rows.map((row) => (
              <li
                key={row.id}
                className="rounded-xl border border-border/70 px-4 py-3"
              >
                <p className="line-clamp-3 text-sm leading-relaxed">
                  {row.content}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {/*
                    ⚠️ 出处**可能没有地址**：那一篇还是草稿或没发布时，
                    服务端只给标题、不给链接 —— 给了就等于公开「有一篇没发布的
                    文章，slug 是这个」。所以这里按 targetUrl 有没有决定画不画链接。
                  */}
                  {row.targetUrl === null ? (
                    <>出自「{row.targetTitle ?? "一篇未公开的内容"}」</>
                  ) : (
                    <>
                      出自{" "}
                      <Link href={row.targetUrl} className="underline underline-offset-2 hover:no-underline">
                        {row.targetTitle}
                      </Link>
                    </>
                  )}
                  <span className="mx-1.5">·</span>
                  {formatDate(new Date(row.createdAt))}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {user.visibility.likes && likes.items.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
            他赞过的
          </h2>

          <ul className="space-y-2">
            {likes.items.map((item) => (
              <li key={`${item.kind}:${item.url}`} className="flex items-baseline gap-2">
                <span className="shrink-0 rounded-full border border-border/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {KIND_LABELS[item.kind] ?? "内容"}
                </span>
                <Link
                  href={item.url}
                  className="min-w-0 flex-1 truncate text-sm underline-offset-2 hover:underline"
                >
                  {item.title}
                </Link>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatDate(new Date(item.likedAt))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}


      {/*
        ⚠️ 这里原来有一段「管理你的资料、绑定、隐私与安全。」（站主 2026-09-19 拿掉）。

        那是**用户中心**那一页的说明，被摆到了公开主页上 —— 而公开主页是给所有人看的，
        包括别人。一句「管理你的资料」出现在别人的主页上，读的人只会问：我管得了吗。

        公开主页上只有一个入口（本人多一个「用户中心」按钮），不需要说明文字。
      */}

      {/*
        移动端的「列表页」。

        ⚠️ **只在这里渲染**（`lg:hidden`）—— 桌面上同一份列表在左边那一栏里常驻，
        再渲染一遍就是重复。两处共用同一个 `AccountNav`，所以「当前是哪一项」的
        判据只有一份（见那个组件头部）。
      */}
      {/*
        ⚠️ **只有本人看得到这个入口**（2026-09-18 改）。

        原来它是无条件渲染的，于是陌生人访问别人的主页也会看到一个「账户设置」
        入口 —— 点进去才被那一页的说明卡挡住。挡住是对的，但**先摆出来再挡**是错的：
        它让人以为那里有东西，而那是别人的东西。

        本人看到的这一份也不是「设置入口」，是**用户中心**的入口 —— 自己的东西
        集中在一个地方，而那个地方的地址里没有 uid。
      */}

    </div>
  );
}

/** 只到日。`toLocaleDateString` 在这个项目里没有统一的中文格式化工具，就近取。 */
/** 点赞那三种目标的说法。认不出的不标 —— 显示原始英文单词比不标更难懂。 */
const KIND_LABELS: Record<LikeTarget["kind"], string> = {
  article: "文章",
  moment: "瞬息",
  essay: "随笔",
};

function formatDate(at: Date): string {
  return `${at.getFullYear()} 年 ${at.getMonth() + 1} 月 ${at.getDate()} 日`;
}
