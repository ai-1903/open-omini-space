"use client";

import type { CSSProperties, ReactNode } from "react";

import { useOutbound } from "@/components/outbound-context";
import { outboundRel, transitHrefFor } from "@/lib/outbound-link";

/**
 * 正文里的一个链接。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它存在：三份逐字相同的 `a` 渲染器
 * ══════════════════════════════════════════════════════════════════════════
 * 正文、瞬息、评论各有一份自己的链接渲染，三份都在做同一件事：判外链、挂
 * `target="_blank"`、挂 `rel`。差别只在 `rel` 里有没有 `ugc`（评论有）与 `className`。
 *
 * 外链检测要在三处都接上，而那是这条规则**第四次**被写下来。写到第四次的时候，
 * 下一次改规则就一定会漏掉一处 —— 而漏掉的那一处不会有任何报错，只是那一个
 * 链接安静地不中转。
 *
 * ⚠️ 安全性**不归它管**。调用方各自决定「这个 href 能不能渲染成链接」：正文那边
 * 靠 `rehype-sanitize` 的白名单，瞬息与评论那边靠 `safeExternalHref()`。它们判断
 * 不通过时渲染的是普通文字，根本不进这个组件 —— 见那两处的文件头。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它是客户端组件，而这是笔划算的账
 * ══════════════════════════════════════════════════════════════════════════
 * 判站内要用站点地址，而那个值在服务端的 context 里，Hook 在服务端组件里调不了。
 * 另一条路是让每一处调用方把设置一层层传下来 —— 那要改三个组件的签名，而且每加
 * 一层就多一次转手。
 *
 * 代价是正文里每个链接多一个客户端边界。它很小：链接的文字由调用方在服务端渲染好
 * 传进来，跨过去的只是一个字符串。**整篇正文仍然不进客户端包** —— 那才是这件事
 * 原本要守住的东西。
 */
export function OutboundAnchor({
  href,
  className,
  style,
  children,
  onClick,
  title,
  ariaLabel,
  follow = false,
  ugc = false,
  system = false,
}: {
  /** 已经由调用方验证过的地址。 */
  href: string;
  className?: string;
  /**
   * 悬停提示与无障碍名称。
   *
   * ⚠️ 它们在这里是**透传**，不是这个组件自己的东西 —— 社交入口那一排图标里只有
   * 图标没有文字，`aria-label` 是那些链接唯一的可读名称。不带上它们的话，接入
   * 那一刻就等于把那排图标从无障碍树里抹掉。
   */
  title?: string;
  ariaLabel?: string;
  /** 友情链接那类卡片用它挂自己的色相变量。 */
  style?: CSSProperties;
  children?: ReactNode;
  /**
   * 点击时的副作用。
   *
   * ⚠️ 它是函数，所以传它的调用方必须是**客户端组件**。移动端菜单（客户端）用它
   * 收起面板；服务端那几处（正文、瞬息、评论、许可协议）都不传。
   */
  onClick?: () => void;
  /** 允许搜索引擎跟随。**只有友情链接会传 `true`**，正文与评论都不传。 */
  follow?: boolean;
  /** 这是访客写的内容。评论传 `true`，它会给 `rel` 再加一个 `ugc`。 */
  ugc?: boolean;
  /**
   * 这是**系统自己产生的跳转**：登录与 OAuth 的授权入口、身份中心的资料页、
   * 支付网关。见 `OutboundOrigin`。
   *
   * ⚠️ 传它就等于说「这个地址**名单管不着**」—— 站主的黑名单怎么写都影响不到，
   * 它也不会经过中转页。传之前先问一句：站主把这个域拉黑，是在表达「我不想让我的
   * 读者去这里」，还是在表达「我不想让我的站点能登录」？后一种不是他的意思。
   *
   * 📌 默认 `false`，也就是当作内容里的一处链接 —— 方向是保守的那个：忘了传的
   * 后果是「这个链接被检测了」，而不是「这里有一个人为的口子」。
   */
  system?: boolean;
}) {
  const outbound = useOutbound();

  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 系统跳转**原样渲染**：同标签页、不挂 `rel`、不经过中转页
    ══════════════════════════════════════════════════════════════════════════
    三个「不」的理由不是同一个：

      不中转    站主的黑名单不该管到功能本身。见 `OutboundOrigin`。
      不新标签   这一支里的跳转（身份中心、OAuth 授权、支付网关）都是**流程的
                一步**：用户要在那边做完事再回来。开一个新标签页的话，他回来时
                看到的是原来那一页，而流程的下一步没有发生 —— 而在手机上，
                那个新标签页还可能直接看不见。
      不挂 rel   `noopener` / `noreferrer` 是给「读者点了一个内容链接」用的：
                防新页面反向操纵本站、以及让对方知道读者从哪儿来。而这是本站
                自己发起的整页跳转，同一个标签页，两条都不成立。

    📌 所以它渲染出来的就是调用方自己写一个 `<a>` 会得到的东西。区别在于：**这件事
    被写下来了**。此前身份中心那个入口就是一句裸的 `<a>` —— 它的行为碰巧是对的，
    而没有任何一行代码在保证它。
  */
  if (system) {
    return (
      <a
        href={href}
        title={title}
        aria-label={ariaLabel}
        className={className}
        style={style}
        onClick={onClick}
      >
        {children}
      </a>
    );
  }

  const external = /^https?:\/\//i.test(href);

  if (!external) {
    return (
      <a href={href} className={className} style={style} onClick={onClick}>
        {children}
      </a>
    );
  }

  const transit = transitHrefFor(href, outbound, "content");

  return (
    <a
      href={transit ?? href}
      target="_blank"
      // 三个值的条件与理由在 `outboundRel` 里 —— 它是个纯函数，探针钉得住。
      rel={outboundRel({ transit, follow, ugc })}
      title={title}
      aria-label={ariaLabel}
      className={className}
      style={style}
      onClick={onClick}
    >
      {children}
    </a>
  );
}
