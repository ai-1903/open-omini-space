"use client";

import * as React from "react";

import { LinkCard } from "@/components/site/link-card";

/**
 * 孤行链接在前台的渲染件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它只是一层转接，真正的活都在 `components/site/link-card.tsx`
 * ══════════════════════════════════════════════════════════════════════════
 * 那个组件已经是「给一个地址、自己去外站取、先骨架后卡片、取不到退回链接」的完整
 * 实现 —— 它此前服务的对象是「被扫出来的一行地址」，现在服务的对象是一个节点。
 * 那件事与「谁发现的这个地址」无关，所以没有理由再写一遍。
 *
 * 📌 于是这个文件里没有取数、没有加载态、没有判据。**那三样都只有一份实现**。
 *
 * ⚠️ 节点是 `auto-link-card`，与作者插的 `link-card` 不是同一个 —— 后者装的是
 * 已经取好的字段，渲染它不发请求。两者的差别写在 `lib/lexical/nodes/auto-link-card.ts`
 * 的文件头。
 */

export function AutoLinkCardView({ url }: { url?: unknown }) {
  if (typeof url !== "string" || url === "") {
    /*
      地址为空说明这个节点是被手工造出来的（正常路径上变换一定会给一个地址）。
      什么都不渲染会留下一块看不见的空白，而作者看不出那儿有东西 —— 给一句可见的
      说明，让人知道该删掉它。
    */
    return (
      <p className="mx-auto my-3 w-full max-w-[30rem] rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
        空链接卡片
      </p>
    );
  }

  return <LinkCard url={url} />;
}
