"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { EASE, motionDurationMs } from "@/lib/motion";

const ENTER_S = motionDurationMs("--duration-slow", 300) / 1000;
const EXIT_S = motionDurationMs("--duration-base", 200) / 1000;

/**
 * 位移的时长。**和入场不是一档，而且是刻意的**：新出现的那一条可以慢一点被人看清，
 * 但被它推下去的那些条只是「让位」—— 让位动作拖得和入场一样久，整段就会显得拖沓。
 */
const SHIFT_S = motionDurationMs("--duration-base", 200) / 1000;

/** 往上的小幅位移。负值 = 从上方落下来，与「新内容插在上方」的心理模型一致。 */
const ENTER_SHIFT_PX = 8;

export type ShiftListItem = {
  /** 稳定且唯一。它就是「这是不是新的一条」的判据。 */
  key: string;
  node: React.ReactNode;
};

/**
 * 一个「插入一项、其余整体下移」的列表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这件事纯 CSS 做不到
 * ══════════════════════════════════════════════════════════════════════════
 * 新的一项插进来之后，它后面的兄弟被**重新排版**推下去。CSS 的过渡只能作用在「某个属性
 * 从旧值变到新值」上，而这里没有哪个属性在变 —— 位置是排版算出来的结果。`@starting-style`
 * 也帮不上：它只管新元素自己，管不了别人的位置变化。
 *
 * 唯一的路子是 FLIP：插入前后各量一次位置，用 `transform` 把差值反着补上，再过渡到零。
 * motion 的 `layout` 做的正是这件事，而且是逐帧量、能处理中途被打断的情况 —— 手写一遍
 * 既费事又容易在「动画没播完又插进来一条」时出错。
 *
 * ── 为什么收 `{key, node}` 而不是直接收 children ────────────────────────
 * 因为要**包一层** `<motion.li>`，而原来那些 `<li>` 是服务端组件渲染出来的。让客户端组件
 * 直接包 children 会多出一层嵌套的 `<li>`（HTML 不合法），而把服务端的数据挪到客户端来
 * 渲染又会把 Markdown 那一整套打进客户端包。传「已经渲染好的节点 + 一个 key」就没有这个
 * 问题：渲染留在服务端，动画留在客户端。
 *
 * 📌 每一项必须是 `<li>` 的内容（不含 `<li>` 本身）。
 */
export function ShiftList({
  items,
  className,
}: {
  items: readonly ShiftListItem[];
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const duration = (seconds: number) => (reduceMotion ? 0 : seconds);

  return (
    <ul className={className}>
      {/*
        `initial={false}`：首次渲染不播入场 —— 那是页面加载，不是「刚插进来一条」。
        否则一进页面所有评论会一起从上往下掉一遍。
      */}
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <motion.li
            key={item.key}
            /*
              这一行是整件事的核心：它让这一项在被别人挤动时用 transform 平滑过去，
              而不是直接跳到新位置。

              减弱动效下关掉 —— 位置变化的平滑正是前庭不适的主要来源之一。
            */
            layout={!reduceMotion}
            initial={{
              opacity: 0,
              y: reduceMotion ? 0 : -ENTER_SHIFT_PX,
            }}
            animate={{
              opacity: 1,
              y: 0,
              transition: { duration: duration(ENTER_S), ease: EASE.entrance },
            }}
            exit={{
              opacity: 0,
              transition: { duration: duration(EXIT_S), ease: EASE.exit },
            }}
            /* 这一条管的是「让位」那个位移本身（layout 动画），与上面的进出场分开。 */
            transition={{ duration: duration(SHIFT_S), ease: EASE.standard }}
          >
            {item.node}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}
