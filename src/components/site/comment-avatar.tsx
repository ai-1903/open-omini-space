"use client";

import { useMediaUrl } from "@/lib/media/url";
import { cn } from "@/lib/utils";

/**
 * 评论者的头像。
 *
 * 登录用户有头像就用头像；否则用**昵称的首字**画一个带颜色的圆形 —— 通讯录那种做法。
 * 匿名评论永远是后者（他们没有头像）。
 *
 * ── 为什么首字要用 `Array.from` 取 ───────────────────────────────────────
 * `name[0]` 取的是一个 UTF-16 码元。对于一个 emoji 昵称（比如「🐱老师」），第一个码元
 * 只是代理对的一半，渲染出来是一个「？」样的方块。`Array.from` 按码点切分，取到的才是
 * 用户眼里的第一个字符。
 */
function firstCharacter(name: string): string {
  const [first] = Array.from(name.trim());
  return first ?? "?";
}

/**
 * 昵称 → 色相（0–360）。
 *
 * ── 为什么按昵称哈希，而不是按用户 id ────────────────────────────────────
 * 匿名评论没有 id。按昵称哈希意味着**同一个人（同一个昵称）在整站是同一个颜色**，
 * 包括他换了浏览器、换了设备之后 —— 这正是颜色要传达的那条信息。用 id 的话匿名评论
 * 只能退化成随机色，而那恰好是颜色不再有用的那种情况。
 *
 * 代价是改名会换颜色。可以接受：读者认的是「这次对话里谁是谁」，而一次对话里改名不常见。
 *
 * ── 乘 31 与 `>>> 0` ────────────────────────────────────────────────────
 * 乘 31 是经典的字符串散列（Java 的 `hashCode` 用的同一套），够散且够快。`>>> 0` 保持
 * 无符号：不这么做，累乘几十个字符之后必然溢出成负数，取模会得到负色相，`oklch` 收到
 * 负色相时的表现是回落到 0（红）—— 于是所有长昵称都变成红色。
 */
function hueFor(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }

  return hash % 360;
}

export function CommentAvatar({
  name,
  avatarUrl,
  className,
}: {
  name: string;
  avatarUrl?: string | null;
  className?: string;
}) {
  const size = cn("size-8 shrink-0 rounded-full", className);
  const resolvedAvatarUrl = useMediaUrl(avatarUrl);

  if (avatarUrl) {
    return (
      // 头像文件在 public/ 下，路径由服务端生成 —— 与顶栏那个头像同一条理由。
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={resolvedAvatarUrl}
        alt=""
        className={cn(size, "object-cover ring-1 ring-foreground/10")}
      />
    );
  }

  return (
    <span
      /*
        没有文字含义：名字就在它右边，读屏软件再念一遍首字只是噪音。
      */
      aria-hidden
      style={{ "--avatar-hue": hueFor(name) } as React.CSSProperties}
      className={cn(
        size,
        "comment-avatar grid place-items-center text-[13px] font-medium select-none",
      )}
    >
      {firstCharacter(name)}
    </span>
  );
}
