import * as React from "react"
import { cn } from "cn"

/**
 * 输入框尾部操作。
 *
 * 在输入框右端叠一个紧凑操作（多为图标按钮），并让出输入框右内边距，
 * 避免文字被按钮压住。容器不绑定具体输入控件：调用方传入输入与操作，
 * 检索、选择、清除等同类需求共用同一套定位。
 *
 * `action` 为空时只渲染输入本身，不留多余内边距。
 */
function InputAction({
  children,
  action,
  className,
}: {
  children: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  if (action === undefined || action === null) return <>{children}</>

  return (
    <div className={cn("relative [&_input]:pr-9", className)}>
      {children}
      <div className="absolute inset-y-0 right-0.5 flex items-center">
        {action}
      </div>
    </div>
  )
}

export { InputAction }
