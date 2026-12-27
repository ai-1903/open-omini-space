"use client"

import * as React from "react"

/** 自然内容独立测量；外壳动画不参与目标尺寸计算。 */
export function useModalSizeMotion(reduced: boolean) {
  const shellRef = React.useRef<HTMLDivElement>(null)
  const naturalRef = React.useRef<HTMLDivElement>(null)
  const guideRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const shell = shellRef.current
    const natural = naturalRef.current
    const guide = guideRef.current
    if (!shell || !natural || !guide) return
    return bindModalSizeMotion(shell, natural, guide, reduced)
  }, [reduced])
  return { shellRef, naturalRef, guideRef }
}

/** DOM 适配边界，供受控尺寸探针验证调度与资源释放。 */
export function bindModalSizeMotion(shell: HTMLDivElement, natural: HTMLDivElement, guide: HTMLDivElement, reduced: boolean) {
    let animation: Animation | null = null
    let previous: { width: number; height: number } | null = null
    const measure = () => {
      const width = guide.clientWidth
      natural.style.width = `${Math.max(0, width - 2)}px`
      const height = natural.offsetHeight + 2
      if (!width || !height) return
      if (previous && Math.abs(previous.width - width) < 0.5 && Math.abs(previous.height - height) < 0.5) return
      // offset 尺寸不受入场 scale 变换影响。
      const from = { width: shell.offsetWidth, height: shell.offsetHeight }
      animation?.cancel()
      shell.style.width = `${width}px`
      shell.style.height = `${height}px`
      if (previous && !reduced) {
        animation = shell.animate([
          { width: `${from.width}px`, height: `${from.height}px` },
          { width: `${width}px`, height: `${height}px` },
        ], { duration: 300, easing: "cubic-bezier(.4,0,.2,1)" })
      }
      previous = { width, height }
    }
    const observer = new ResizeObserver(measure)
    observer.observe(guide)
    observer.observe(natural)
    measure()
    return () => { observer.disconnect(); animation?.cancel() }
}
