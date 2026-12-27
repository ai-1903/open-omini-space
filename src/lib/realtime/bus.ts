import "server-only";

import type { RealtimeEvent, RealtimeEventInput } from "./events";

/**
 * 进程内的事件总线 —— 发布方与 SSE 订阅方之间的那一跳。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么单例必须挂在 `globalThis` 上，而不是模块作用域的一个 `let`
 * ══════════════════════════════════════════════════════════════════════════
 * `lib/db/client.ts` 那处单例要同时看模块作用域与 `globalThis` 两条路（见
 * `co-work.md` 坑 1）。这里比那里更硬 —— **两条路不够，必须只剩 `globalThis` 这一条**。
 *
 * 原因是这两类代码在 Next 的生产构建里**不保证落在同一个模块实例上**：
 *
 *   - 调 `publishRealtimeEvent()` 的是 **Server Action**（`lib/actions/*`）；
 *   - 调 `subscribeRealtime()` 的是 **Route Handler**（`app/api/realtime/route.ts`）。
 *
 * 它们是两个不同的入口，各自打包。假如 `bus.ts` 被复制进两份 bundle，模块作用域的
 * `let` 就会各有一份 —— 于是发布方往 A 总线里发，订阅方在 B 总线上等，
 * **每一次发布都石沉大海，而且一点错都不报**。
 *
 * 这个故障的症状是最难查的那一类：改后台 → 前台毫无反应 → 但没有任何日志、
 * 没有任何异常，看起来像「SSE 没连上」或者「浏览器不支持」。把状态放在
 * `globalThis` 上就没有这个可能 —— 一个进程一份，模块被实例化几次都一样。
 *
 * ── 这个限制要记住 ──────────────────────────────────────────────────────
 * 进程内总线**只在单实例部署下成立**。将来跑多个容器时，A 容器里发布的事件
 * 到不了连在 B 容器上的访客，而症状同样是「静默失效」。那时候要把它换成
 * Redis pub/sub 一类的东西 —— 好在这个文件就是全部的耦合面，
 * 换的时候只动 `bus()` 与 `publishRealtimeEvent()` 两处，调用方一行都不用改。
 */

/** 订阅方的回调。返回 `true` 没有意义，所以它的返回值被忽略。 */
type RealtimeListener = (event: RealtimeEvent) => void;

type RealtimeBus = {
  listeners: Set<RealtimeListener>;
  /**
   * 下一条事件的序号。
   *
   * 从 1 开始而不是 0，且**只在发布时递增** —— 断线重连靠它判断有没有漏，
   * 序号跳空就是漏了。
   */
  nextId: number;
};

const globalForBus = globalThis as unknown as {
  realtimeBus: RealtimeBus | undefined;
};

/**
 * 取那一个总线实例，没有就建。
 *
 * 刻意**不**看 `NODE_ENV`：开发态与正式态都需要它是同一个。这点与 `lib/db/client.ts`
 * 不同，那边是为了避开 HMR 泄漏才分环境，而这里 HMR 泄漏恰恰是「后台改完前台没反应」
 * 的成因之一 —— 开发态尤其需要它稳。
 */
function bus(): RealtimeBus {
  const existing = globalForBus.realtimeBus;
  if (existing) return existing;

  const created: RealtimeBus = { listeners: new Set(), nextId: 1 };
  globalForBus.realtimeBus = created;

  return created;
}

/**
 * 订阅事件，返回一个**必须被调用**的退订函数。
 *
 * ⚠️ 调用方把它丢掉是最容易犯的错，而后果不会当场暴露：每来一个访客就多一个
 * 永不释放的回调，总线越长越大，直到某天一个进程里挂着几百个已经断开的连接，
 * 每次发布都要挨个调一遍。SSE 端点那侧在 `cancel` 与 `abort` 里都绑了它。
 */
export function subscribeRealtime(listener: RealtimeListener): () => void {
  const instance = bus();
  instance.listeners.add(listener);

  return () => {
    instance.listeners.delete(listener);
  };
}

/**
 * 发布一条事件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这个函数**永远不会抛** —— 这是它的契约，不是顺手写的防御
 * ══════════════════════════════════════════════════════════════════════════
 * 调用它的地方全都是一句写库成功之后的收尾（保存设置、更新文章）。实时通知
 * 只是**让别人的页面早点知道**，它失败了，那次保存仍然是成功的、正确的。
 *
 * 所以这里有两层各自的 `try`：一层保证一个订阅方抛错不会连累其他订阅方
 *（SSE 那边往一个已经关掉的流里写就会抛），另一层保证整件事无论如何不往上传。
 * 少了任何一层，都会出现「数据存进去了，但界面报错」这种最难解释的现象。
 *
 * 换句话说：**这个函数可以失败得无声无息，而它保护的那次写库不可以。**
 */
export function publishRealtimeEvent(input: RealtimeEventInput): void {
  try {
    const instance = bus();

    const event: RealtimeEvent = {
      ...input,
      id: instance.nextId,
      at: Date.now(),
    };

    // 先递增再分发：即使某个订阅方在读 `id` 时抛错，序号也不会重复发放。
    instance.nextId += 1;

    for (const listener of instance.listeners) {
      try {
        listener(event);
      } catch {
        // 一个订阅方写不进去（连接刚断、流已关闭）不该影响其余订阅方。
      }
    }
  } catch {
    // 总线本身出了意外（理论上不会），也绝不往上抛 —— 见上面的契约。
  }
}
