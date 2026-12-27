"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

/**
 * 表单始终提交 true 或 false，避免未选中与字段缺失混淆。
 * Base UI 使用 data-checked 属性；状态色显式覆盖未选中底色。
 * 把手两端共用内边距，开启位置按轨道内部宽度计算，兼容尺寸覆盖。
 */
function Switch({
  className,
  ...props
}: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-300 motion-reduce:transition-none outline-none",
        "bg-input data-[checked]:bg-switch-on!",
        "focus-visible:ring-3 focus-visible:ring-ring/50",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none absolute top-1/2 block size-(--switch-thumb-size,1rem) -translate-y-1/2 rounded-full bg-switch-thumb shadow-sm transition-[inset-inline-start] duration-300 motion-reduce:transition-none",
          "start-[var(--switch-inset,2px)] data-[checked]:start-[calc(100%-var(--switch-thumb-size,1rem)-var(--switch-inset,2px))]!"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
