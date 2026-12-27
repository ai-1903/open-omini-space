"use client"

import * as React from "react"

/**
 * 浮层落点。
 *
 * 弹层（弹出面板、下拉菜单）默认经 Portal 挂载到 body。宿主若自身就是一层全屏浮层
 * —— 移动端导航面板即是一例：fixed、z-130、aria-modal 的一整屏 —— 二者落成 root 下
 * 并列的两支。宿主的层级压过弹层的 50，弹层画在宿主底下，按钮点下去看不出任何反应；
 * 同时弹层位于宿主的 DOM 之外，焦点一进弹层就离开了宿主的 aria-modal 子树，Esc 也先
 * 被看不见的弹层吃掉。
 *
 * 本 context 给出宿主元素：弹层经 Portal 挂载进宿主内部，与宿主共用一个层叠上下文、
 * 一棵焦点树。未提供宿主时返回 null，调用方按 Base UI 默认的 body 处理，桌面端的落点
 * 因此完全不变。
 *
 * 传 ref 而不是元素：落点在弹层挂载时解析，宿主 DOM 已就绪，不必为一次挂载另存
 * 一份 state。
 */
const FloatingLayerContext =
  React.createContext<React.RefObject<HTMLElement | null> | null>(null)

export function FloatingLayerProvider({
  container,
  children,
}: {
  /** 宿主元素。落在其内部的弹层与其同层叠上下文、同焦点树。 */
  container: React.RefObject<HTMLElement | null>
  children: React.ReactNode
}) {
  return (
    <FloatingLayerContext.Provider value={container}>
      {children}
    </FloatingLayerContext.Provider>
  )
}

/** 返回 null 表示未指定宿主，由弹层落回 Base UI 默认的 body。 */
export function useFloatingLayer() {
  return React.useContext(FloatingLayerContext)
}
