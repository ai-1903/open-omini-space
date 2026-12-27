"use client";

import * as React from "react";

import { useRouter } from "next/navigation";

import { useToast } from "@/components/feedback/toast";
import type { RealtimeEvent, RealtimeTopic } from "@/lib/realtime/events";

/**
 * 前台那一侧：接到通知之后做什么。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它只在前台挂着，后台与身份中心刻意不挂
 * ══════════════════════════════════════════════════════════════════════════
 * 变更都是管理员在后台做出来的。如果后台也订阅，那么他每保存一次设置，自己那个
 * 后台页面就会弹一条「站点设置已更新」—— 一条由他本人刚刚触发、且对他毫无信息量
 * 的通知。所以这个 Provider 只出现在 `(site)` 那个路由组里。
 *
 * ── 两档行为 ────────────────────────────────────────────────────────────
 * 两档都由**发布方**在事件里指定（`behavior` 字段），这里只负责执行：
 *
 *   - `refresh`：弹 Toast，然后刷新当前页面
 *   - `toast`：只弹 Toast
 *
 * 为什么刷新用 `router.refresh()` 而不是 `window.location.reload()`：前者重新取
 * 一次服务端组件树，但保留客户端的全部状态 —— 滚动位置、正在填的表单、展开的
 * 面板、输入框里的字。整页重载会把它们一起丢掉，而那意味着「后台改了一条设置」
 * 会让某个正在写评论的访客白写一段。
 *
 * ── 给别的模块与插件留的口子 ────────────────────────────────────────────
 * 默认行为只有两档，但有的模块想要第三种反应。那种情况下用 `useRealtimeTopic()`
 * 订阅自己的主题，**该主题的事件就完全交给它**，不再走下面的默认行为 ——
 * 是接管，不是叠加。这个语义写在 hook 的注释里。
 */

type RealtimeHandler = (event: RealtimeEvent) => void;

type RealtimeContextValue = {
  subscribe: (topic: RealtimeTopic, handler: RealtimeHandler) => () => void;
};

const RealtimeContext = React.createContext<RealtimeContextValue | null>(null);

/**
 * 两次刷新之间的最短间隔。
 *
 * 后台保存设置常常是连着好几下的（改完站名保存、再去改外观保存）。不加这个的话
 * 就是连着好几次 `router.refresh()`，而中间那几次访客根本来不及看到 ——
 * 白白闪几下，还可能把他正在点的东西打断。
 *
 * 800 毫秒是「一次交互结束」的量级：比两次连续保存之间的停顿短，又比一次
 * 单次保存的回程长。
 */
const REFRESH_DEBOUNCE_MS = 800;

export function RealtimeProvider({
  children = null,
}: {
  children?: React.ReactNode;
} = {}) {
  const router = useRouter();
  const toast = useToast();

  /**
   * 按主题登记的自定义处理器。**用 ref 而不是 state** —— 往这里加东西不该触发
   * 一次重渲染，它不参与渲染输出。
   */
  const handlers = React.useRef(new Map<string, Set<RealtimeHandler>>());

  /** 防抖用的定时器。 */
  const refreshTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  /**
   * 收到一条事件之后做什么。
   *
   * ══════════════════════════════════════════════════════════════════════════
   *  ⚠️ 为什么是 `useEffectEvent`，而不是「在 ref 里存一份最新的 router / toast」
   * ══════════════════════════════════════════════════════════════════════════
   * 那种老写法要在**渲染期间**写 ref（`latest.current = { router, toast }`），
   * 而 React 19 明确禁止这么做：渲染可能被丢弃或重来，于是写进去的值可能来自
   * 某一次**从未提交**的渲染。这条规则不是洁癖 —— 它是并发渲染下真实会出错的
   * 地方，项目的 lint 配置（`react-hooks/refs`）会直接把它判红。
   *
   * `useEffectEvent` 正是为这个场景提供的：返回一个**引用稳定**的函数，
   * 读到的却永远是最新的 props 与 state，而且不需要出现在任何依赖数组里。
   * 于是下面那个 effect 可以是空依赖的，`EventSource` 一辈子只建一次。
   *
   * 顺带解决掉一个更隐蔽的问题：`useToast()` 返回的 context 值不保证每次渲染
   * 都是同一个对象。若把它写进依赖数组，每次渲染都会重建 `EventSource` ——
   * 连接不停地断，而功能上看起来还是好的。
   */
  const onMessage = React.useEffectEvent((event: RealtimeEvent) => {
    const own = handlers.current.get(event.topic);

    // 有人接管了这个主题 —— 交给它，不再走下面的默认行为。
    if (own !== undefined && own.size > 0) {
      for (const handler of own) {
        try {
          handler(event);
        } catch {
          /*
            一个处理器抛错不能连累其他处理器，也不能连累这次事件 ——
            否则一个写坏的插件会让整个实时通知安静地失效。
          */
        }
      }

      return;
    }

    try {
      toast.info(event.message);
    } catch {
      // 通知失败不该往上抛：这条通道只是锦上添花。
    }

    if (event.behavior !== "refresh") return;

    /*
      合并短时间内的多次刷新请求。后台连着保存好几处设置是常事，中间那几次
      刷新访客根本来不及看到 —— 白白闪几下，还可能打断他正在点的东西。
    */
    if (refreshTimer.current !== undefined) {
      clearTimeout(refreshTimer.current);
    }

    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = undefined;
      router.refresh();
    }, REFRESH_DEBOUNCE_MS);
  });

  React.useEffect(() => {
    /*
      ⚠️ `EventSource` 断线之后由**浏览器自己**重连（默认约 3 秒），所以这里
      没有重试逻辑。`onerror` 也不该关掉连接 —— 关了就再也连不上了，
      而浏览器本来会替我们接回去。
    */
    const source = new EventSource("/api/realtime");

    source.onmessage = (message: MessageEvent<string>) => {
      try {
        onMessage(JSON.parse(message.data) as RealtimeEvent);
      } catch {
        /*
          服务端发的东西解析不了时**什么都不做**：这条通道只是锦上添花，
          为它把页面弄崩是不划算的。解析失败与下面 `onMessage` 内部的失败
          共用一个 catch —— 两者都只该被忽略，不该往上冒。
        */
      }
    };

    return () => {
      source.close();

      if (refreshTimer.current !== undefined) {
        clearTimeout(refreshTimer.current);
        refreshTimer.current = undefined;
      }
    };
  }, []);

  const value = React.useMemo<RealtimeContextValue>(
    () => ({
      subscribe: (topic, handler) => {
        const set = handlers.current.get(topic) ?? new Set<RealtimeHandler>();

        set.add(handler);
        handlers.current.set(topic, set);

        return () => {
          set.delete(handler);

          /*
            集合空了就把键也删掉 —— 上面那句 `own.size > 0` 正是靠这一点来判断
            「这个主题还有人管吗」。留着一个空集合会让那个主题**永远**不再走默认
            行为，而症状是「某个主题的通知忽然只剩弹窗、不再刷新了」。
          */
          if (set.size === 0) handlers.current.delete(topic);
        };
      },
    }),
    [],
  );

  return (
    <RealtimeContext.Provider value={value}>
      {/* 默认不渲染任何东西；需要限定订阅范围时可包住子树。 */}
      {children}
    </RealtimeContext.Provider>
  );
}

/**
 * 按主题接管事件。
 *
 * ⚠️ **这是接管，不是叠加。** 一旦某个主题有了订阅者，该主题的事件就不再走
 * 默认的两档行为 —— 弹 Toast 与刷新都要由这个 `handler` 自己决定。
 *
 * 之所以定成接管而不是叠加，是为了让「这个主题由我负责」这句话只有一个意思：
 * 想自己处理就不受默认行为的干扰，想要默认行为就别订阅。
 *
 * `handler` 不必是稳定的引用 —— 内部用 ref 存它，所以传一个每次渲染都新建的
 * 箭头函数不会导致重新订阅。
 */
export function useRealtimeTopic(
  topic: RealtimeTopic,
  handler: RealtimeHandler,
): void {
  const context = React.useContext(RealtimeContext);

  if (!context) {
    throw new Error("useRealtimeTopic must be used inside <RealtimeProvider>.");
  }

  /*
    与上面同一个理由：用 `useEffectEvent` 而不是在渲染期间往 ref 里写。
    这样调用方传一个每次渲染都新建的箭头函数，也不会导致重新订阅。
  */
  const onEvent = React.useEffectEvent(handler);

  const subscribe = context.subscribe;

  React.useEffect(
    () => subscribe(topic, (event) => onEvent(event)),
    [subscribe, topic],
  );
}
