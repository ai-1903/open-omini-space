"use client";

import * as React from "react";

import { useRouter } from "next/navigation";

import { useModal } from "@/components/feedback/modal";
import { logoutAction } from "@/lib/actions/auth";
import { consumeFreshLoginAction } from "@/lib/actions/binding";
import {
  BINDING_PROMPT_COPY,
  FEDERATION_LOGIN_PATH,
  shouldBlockOnBinding,
} from "@/lib/binding-prompt";
import type { BindingState } from "@/lib/identity/binding";

/**
 * 绑定缓冲期到期后那个**关不掉**的弹窗。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个弹窗本身，与「什么时候渲染它」是两件事
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-12 把**页面的拦截/渲染策略**留给了自己 —— 所以这个文件只负责
 * 「给定一份绑定状态，把它画出来」，**不含任何挂载点**。挂载那一步（哪个布局、
 * 怎么知道「他刚登录」）在 `binding-gate.tsx` 顶部的注释里写了两种可行做法。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 关不掉的弹窗**不是安全边界**
 * ══════════════════════════════════════════════════════════════════════════
 * 没有 ×、点遮罩无效、Esc 被吞掉 —— 这些都只是**界面在说实话**（「你现在只有
 * 两条路」），不是一道闸。用户能关掉 JS、能直接调接口。
 *
 * 真正管用的是服务端那一半（站主负责）：未绑定且已过期的用户，写操作一律拒绝。
 * 这与 `admin-login.tsx` 里那句「前端显示不是安全边界，服务端会再校验角色」、
 * 以及 `modal.tsx` 自己在 `dismissable` 上写的那段，是同一条原则的第三次出现。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两条出路都必须是真的出路
 * ══════════════════════════════════════════════════════════════════════════
 * 一个没有关闭按钮的弹窗，如果它的两个按钮都不是真出口，那就是一个**键盘陷阱**
 * （WCAG 2.1.2 意义上的）。所以：
 *
 *   · 「好」→ 整页跳到联邦登录，去把账号绑上
 *   · 「取消」→ **就是退出登录**（站主定的）。它不是「稍后再说」，因为那正是
 *     `dismissable: false` 要去掉的那条退路 —— 留着它，这个开关就名不副实
 */
export function BindingPrompt({ state }: { state: BindingState }) {
  const modal = useModal();
  const router = useRouter();

  /*
    ⚠️ 这个 ref 是给 React 的开发期双调用用的。

    开发模式下 effect 会跑两遍，不挡的话会连销两次信号、弹两次窗 —— 表现是叠两个
    遮罩、关掉一个还有一个，而它只在开发环境出现，最容易被当成「偶发的渲染问题」。
  */
  const attempted = React.useRef(false);

  React.useEffect(() => {
    if (!shouldBlockOnBinding(state)) return;
    if (attempted.current) return;
    attempted.current = true;

    /*
      ⚠️ **先销信号，再决定弹不弹。**

      「他刚登录」那枚 Cookie 是**一次性**的：销掉它，这一次之后的刷新就不会再弹
      （站主要的「已登录的人刷新页面不该弹」）。谁先销到谁弹 —— 两个标签页同时
      挂载时只有一个拿到 `true`，另一个什么也不做，而不是两个都弹一遍。

      销在后、弹在先也成立，但那样会有一个说不清的窗口：刷新正好落在两次渲染之间时，
      弹窗会再弹一次。
    */
    void (async () => {
      const first = await consumeFreshLoginAction();
      if (!first) return;

      await modal.open({
        variant: "confirm",
        // `sm`：一句问话 + 两个决定，正是这个尺寸的用途（见 `modal.tsx` 顶部）。
        size: "sm",
        /*
          ⚠️ 三样一起撤：不渲染关闭按钮、Esc 被吞、点遮罩无效。
          只把关闭按钮藏掉是不够的 —— 那样按 Esc 仍然关得掉，而界面上没有任何东西
          告诉用户「它关不掉」。
        */
        dismissable: false,
        title: BINDING_PROMPT_COPY,
        primaryLabel: "好",
        /*
          「取消」用 `onSecondary` 显式给，而不是期待 footer 的默认取消按钮 ——
          `dismissable: false` 会把那个默认取消一并撤掉（`modal.tsx` 的注释解释过：
          取消正是这个开关要去掉的退路）。
        */
        secondaryLabel: "取消",
        onPrimary: () => {
          /*
            这两条路**故意用了两种跳法**，因为它们的目的地不一样：

              · 去绑定 → 这个地址是本站的一个 route handler，它**自己再 302 到站外**
                的身份中心。那种响应必须整页跳 —— 用 `router.push` 的话，Next 会去
                取一份 RSC 载荷，而那个端点什么都不会给。
              · 登出 → 目的地是站内的 `/`，客户端导航就是对的：更顺，也不白白重载
                一次整页。
          */
          window.location.assign(FEDERATION_LOGIN_PATH);
        },
        onSecondary: async () => {
          await logoutAction();
          // 登出之后回首页：会话已经销毁，这一跳会拿到一份干净的访客视图。
          router.push("/");
        },
      });
    })();
  }, [modal, router, state]);

  /*
    「不挡」的那些状态（`not_required` / `grace`）什么都不渲染 —— 见
    `shouldBlockOnBinding` 里对 `grace` 的说明。
  */
  return null;
}
