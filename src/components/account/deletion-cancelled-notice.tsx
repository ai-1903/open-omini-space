"use client";

import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { consumeDeletionCancellationAction } from "@/lib/actions/account";

/**
 * 「这一次登录撤销了注销申请」—— 说一次，然后不再提。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是**一次性的**，而那正是 Cookie 那一枚信号存在的理由
 * ══════════════════════════════════════════════════════════════════════════
 * 挂载时销掉信号并弹一条。销掉之后刷新不再弹 —— 与绑定那个弹窗同款，
 * 完整的对照写在 `components/identity/binding-gate.tsx` 顶上。
 *
 * 这里**不做任何判断**：该不该说这句话已经由服务端那半（`hasDeletionCancellation()`）
 * 决定了，这一层只负责说。判据分两处写，改规则时必有一处漏改。
 *
 * ⚠️ 销那一下必须走 Server Action（服务端组件不能写 Cookie），见
 * `lib/actions/account.ts` 里那个函数的说明。
 *
 * ⚠️ 这个 ref 挡的是 React 开发期的双调用：不挡的话会销两次、弹两条 Toast，
 * 表现是同一个提示叠着出现 —— 而它只在开发环境出现，最容易被当成「偶发的渲染问题」。
 * （与 `binding-prompt.tsx` 里那个 `attempted` 是同一件事。）
 */
export function DeletionCancelledNotice() {
  const toast = useToast();
  const attempted = React.useRef(false);

  React.useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;

    void consumeDeletionCancellationAction().then((consumed) => {
      /*
        `consumed` 是「这一次是不是我销的」。两个标签页同时挂载时只有一个拿到
        `true` —— 另一个不该再弹一遍，否则同一个人会看到两条一模一样的提示。
      */
      if (!consumed) return;

      /*
        `info` 而不是 `success`：这不是一次成功，也不是一次失败，只是一句
        「你不在冷静期里了」。三个档位里它属于「告知」那一档。
      */
      toast.info("注销已取消", "你已重新登录，账号将继续保留。");
    });
  }, [toast]);

  return null;
}
