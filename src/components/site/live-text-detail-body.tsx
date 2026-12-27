"use client";

import { motion, useReducedMotion, type Variants } from "motion/react";
import type { LiveTextDetailView, LiveTextMessageView } from "@/lib/live-text/detail-view";
import { useMediaUrl } from "@/lib/media/url";
import { cn } from "@/lib/utils";

/**
 * 一条一言的详情正文：作者头像 · 若干段 · 尾图。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它不认识数据层
 * ══════════════════════════════════════════════════════════════════════════
 * 入参是下面那几个结构类型，不是 `PublicLiveTextDetail`。与友链卡片同一个理由：
 * 后台的实时预览将来要渲染一份还没保存的数据，两边共用同一个组件就不必再画一份
 * 预览专用的。
 *
 * 📌 因此这里**不 import `lib/live-text/service`**（那个模块带 `server-only`）。
 *
 * ── 三条兜底刻意不在这里重做 ────────────────────────────────────────────
 * 契约第三节写明服务端已经做完三件事，拿到的就是可以直接渲染的值：
 * 没填名字的对话人 `speaker` 已经是 `？？？`、没填头像的已经回退到默认头像、
 * `align` 已经由对话人推出来。**在这里再判一遍等于把同一套规则抄到每一个渲染点**，
 * 而漏掉一处就会有一个气泡顶着空名字 —— 那种错在代码里看不出来，只在页面上出现。
 */

/** 头像的替身：名称首字。用展开而不是 `[0]`，免得把一个 emoji 切成半个代理对。 */
function firstGlyph(name: string): string {
  return [...name.trim()][0] ?? "?";
}

/** ISO 字符串转成给人看的日期。解析不出来就不显示那一行。 */
function formatDate(value: string | null): string | null {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

/**
 * 一枚头像。
 *
 * `url` 为 `null` 时**不留空** —— 画首字。这与友链卡片的做法一致：一个空位会让
 * 整行看着像没加载出来，而首字至少是完整的。
 *
 * ⚠️ 原生 `<img>` 而不是 `next/image`：地址来自站主填的设置或对话人表，可能是任意
 * 外站域名，而 `next/image` 要求远端主机预先登记在 `remotePatterns` 里。
 */
function Avatar({
  url,
  name,
  className,
}: {
  url: string | null;
  name: string;
  className?: string;
}) {
  const resolved = useMediaUrl(url);

  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
      <img
        src={resolved}
        alt=""
        loading="lazy"
        decoding="async"
        className={cn("shrink-0 rounded-full object-cover", className)}
      />
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-muted text-xs font-medium text-muted-foreground select-none",
        className,
      )}
    >
      {firstGlyph(name)}
    </span>
  );
}

/**
 * 内容块的出现动画。
 *
 * 容器负责错峰（`staggerChildren`），子项从下方 10px、透明度 0 进入；全部走 spring。
 * 数据由服务端动作返回，到达时整棵内容树已经存在，因此无需 AnimatePresence，
 * 只需首次出现与「图片或分块晚到」时的淡入。
 */
const listVariants: Variants = {
  hidden: {},
  show: {
    transition: { staggerChildren: 0.06, delayChildren: 0.04 },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 260, damping: 28 } },
};

export function LiveTextDetailBody({ detail }: { detail: LiveTextDetailView }) {
  const date = formatDate(detail.publishedAt);
  const reduceMotion = useReducedMotion() ?? false;
  const tailImageUrl = useMediaUrl(detail.tailImageUrl);

  return (
    <motion.div
      className="flex flex-col gap-6"
      variants={listVariants}
      initial={reduceMotion ? false : "hidden"}
      animate="show"
    >
      <motion.header variants={itemVariants} className="flex items-center gap-3">
        <Avatar
          url={detail.authorAvatarUrl}
          name={detail.author ?? "?"}
          className="size-11"
        />
        <div className="flex min-w-0 flex-col">
          {detail.author ? (
            <span className="truncate font-medium">{detail.author}</span>
          ) : null}
          <span className="text-xs text-muted-foreground">
            {[detail.source, date].filter(Boolean).join(" · ")}
          </span>
        </div>
      </motion.header>

      {/*
        一言本体（卡片上那一句）。
        ⚠️ 它可能与 parts 里第一段的内容重复 —— 站主既可以只写这一句，也可以
        再在 parts 里展开。这里原样呈现，不替他去重。
      */}
      <motion.p
        variants={itemVariants}
        className="text-pretty text-base leading-relaxed"
      >
        {detail.content}
      </motion.p>

      {detail.parts.map((part, index) =>
        part.kind === "markdown" ? (
          /*
            ⚠️ Markdown **走全站那一条管线**（`components/markdown.tsx`），
            不另写一个渲染器。契约第四节写明这是管理员的要求 —— 那条管线以后会升级，
            全站要能同步。
          */
          <motion.div key={index} variants={itemVariants}>
            {part.node}
          </motion.div>
        ) : (
          <motion.div key={index} variants={itemVariants} className="flex flex-col gap-3">
            {part.messages.map((message) => (
              <ChatBubble key={message.id} message={message} reduceMotion={reduceMotion} />
            ))}
          </motion.div>
        ),
      )}

      {detail.tailImageUrl ? (
        /*
          ⚠️ 原生 `<img>`，理由同头像。
          `rounded-2xl` 与卡片、与浮窗同档 —— 尾图是浮窗里最大的一块面，
          圆角对不上会一眼看出来不是同一个系统。
        */
        <motion.img
          variants={itemVariants}
          src={tailImageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="w-full rounded-2xl object-cover"
        />
      ) : null}
    </motion.div>
  );
}

/**
 * 一条对话消息。
 *
 * `align` 由**对话人**推出来（契约第四节：库里不存 `align`），所以左右两侧各可以由
 * 多个人轮流出现 —— 双人与多人是同一个结构的自然结果，**不需要「双人模式」与
 * 「多人模式」两套渲染**。
 *
 * `kind: "img"` 时 `content` 是一段图片地址，渲染成图而不是文字。
 */
function ChatBubble({
  message,
  reduceMotion,
}: {
  message: LiveTextMessageView;
  reduceMotion: boolean;
}) {
  const right = message.align === "right";
  const messageImage = useMediaUrl(
    message.kind === "img" ? message.content : null,
  );

  return (
    <motion.div
      variants={itemVariants}
      initial={reduceMotion ? false : "hidden"}
      animate="show"
      className={cn(
        "flex items-start gap-2.5",
        // 靠右时整行反过来 —— 头像跟在气泡右边。
        right && "flex-row-reverse",
      )}
    >
      <Avatar url={message.avatarUrl} name={message.speaker} className="size-8" />

      <div className={cn("flex min-w-0 flex-col gap-1", right && "items-end")}>
        {/*
          说话人的名字。**不判断它是不是 `？？？`** —— 那是服务端兜底显示的值，
          这里照常渲染。在前台再判一次就是把同一套规则抄到第二个地方。
        */}
        <span className="text-xs text-muted-foreground">{message.speaker}</span>

        <div
          className={cn(
            "max-w-prose rounded-2xl px-3.5 py-2 text-sm leading-relaxed",
            // 两侧用同一个底色的深浅两档，而不是两个不同的颜色 —— 那是一段对话，
            // 不是两种语义。
            right ? "bg-primary text-primary-foreground" : "bg-muted",
          )}
        >
          {message.kind === "img" ? (
            // eslint-disable-next-line @next/next/no-img-element -- 理由同头像
            <img
              src={messageImage}
              alt=""
              loading="lazy"
              decoding="async"
              className="max-h-64 rounded-xl object-cover"
            />
          ) : (
            <p className="whitespace-pre-wrap break-words">{message.content}</p>
          )}
        </div>
      </div>
    </motion.div>
  );
}
