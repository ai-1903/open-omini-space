import { subscribeRealtime } from "@/lib/realtime/bus";

/**
 * 前台订阅实时通知的那条通道。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 SSE 而不是轮询或 WebSocket
 * ══════════════════════════════════════════════════════════════════════════
 * 这条链路只需要一个方向：服务端告诉浏览器的页面「某个东西变了」。发布方是
 * Server Action，访客浏览器没有任何话要回来说。所以：
 *
 *   - 轮询要每隔几秒问一次，绝大多数时候答案为「没变」—— 那是白付的请求，
 *     而且「实时」的程度取决于轮询间隔。
 *   - WebSocket 是双向的，为了一个单向的通知引入握手、心跳协议与连接管理，
 *     换不到任何东西。
 *   - SSE 就是 HTTP 上的一个长响应，浏览器原生带自动重连（见下面
 *     「重连」那段），服务端写的是一个 `ReadableStream`，没有额外依赖。
 *
 * ── 这条通道对所有人开放 ────────────────────────────────────────────────
 * 前台访客包含未登录的人，所以这个端点**不做鉴权**。由此有一条硬约束：
 *
 * ⚠️ **事件载荷里不能放任何未公开的数据。** 它只该说「什么变了」，不该说
 * 「变成了什么」——那是给已经在看前台的访客的一个提示，不是数据通道。
 * 往里面塞草稿标题、未发布的文章名、谁的邮箱，都会直接泄露给任何访问者。
 *
 * ── 重连 ────────────────────────────────────────────────────────────────
 * `EventSource` 断线之后由**浏览器自己**重连（默认约 3 秒），不需要写重试逻辑。
 * 重连时会带上 `Last-Event-ID` 头 —— 现在不做补发，序号的用途见 `events.ts`。
 *
 * ── 心跳 ────────────────────────────────────────────────────────────────
 * 下面那个定时写注释行是**必须的**，不是优化。没有任何字节流动的长连接会被
 * 中间任何一层掐掉：容器的空闲超时、宿主机的 NAT 表、浏览器自己。表现出来
 * 就是「页面开着好好的，过了一会儿后台改东西前台没反应了，刷新一下又好了」——
 * 一个看起来像「随机失效」的现象。
 */

/**
 * 不能让它被静态化。这个响应是一条要一直开着的流，没有「渲染好放着」这回事。
 */
export const dynamic = "force-dynamic";

/**
 * ⚠️ 必须是 Node 运行时，不能是 Edge。
 *
 * `lib/realtime/bus.ts` 是**进程内**的总线，而 Edge 运行时里每个请求可能落在不同的
 * 隔离实例上 —— 那里发布的事件到不了这里的订阅者，症状与没接上完全一样。
 */
export const runtime = "nodejs";

/**
 * 心跳间隔。
 *
 * 25 秒是几者之间的折中：远小于各家默认 60 秒的空闲超时，又不会让每个访客
 * 每分钟产生几十个无用的写。每条心跳只有十来个字节。
 */
const HEARTBEAT_MS = 25_000;

export async function GET(request: Request): Promise<Response> {
  const encoder = new TextEncoder();

  /*
    这两个在 `cleanup()` 里被清掉，而 `cleanup()` 可能被三条路径调到
    （流被取消、请求被中断、写失败），所以用一个 `closed` 标志保证只跑一次 ——
    重复调 `unsubscribe()` 本身无害，但重复 `clearInterval` 之外的清理动作会。
  */
  let unsubscribe: (() => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const cleanup = (): void => {
    if (closed) return;
    closed = true;

    unsubscribe?.();
    if (heartbeat !== undefined) clearInterval(heartbeat);
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      /**
       * 往流里写一段，写不进去就顺手清理。
       *
       * ⚠️ `controller.enqueue` 在流已经关闭时会**抛错**。而调用它的两条路径
       * （订阅回调、心跳定时器）都不在请求的处理栈里 —— 抛出去就是一个没人接的
       * 异常。所以这里自己吞掉，并把清理做掉：连接已经没了，留着订阅只会让
       * 总线越长越大。
       */
      const write = (chunk: string): boolean => {
        if (closed) return false;

        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          cleanup();
          return false;
        }
      };

      // 先写一行注释：让浏览器与任何中间层立刻确认通道已经建立。
      write(": connected\n\n");

      unsubscribe = subscribeRealtime((event) => {
        /*
          刻意逐字段拼 JSON 而不是直接把整个事件丢进去 —— 这样即使将来有人往事件
          类型里加了一个字段，也必须在这里显式地决定它该不该发出去。
          `id:` 那一行是 SSE 的序号字段，浏览器会记住它并在重连时报回来。
        */
        const payload = JSON.stringify({
          id: event.id,
          topic: event.topic,
          behavior: event.behavior,
          message: event.message,
          at: event.at,
        });

        write(`id: ${event.id}\ndata: ${payload}\n\n`);
      });

      heartbeat = setInterval(() => {
        write(": ping\n\n");
      }, HEARTBEAT_MS);

      /*
        客户端断开时触发。`cancel` 与 `abort` 都要绑：前者是消费者主动取消流，
        后者是请求被中断，两者在不同情况下各会出现，**只绑一个会漏掉另一种**，
        而漏掉的那一种表现为订阅只增不减。
      */
      request.signal.addEventListener("abort", () => {
        cleanup();

        try {
          controller.close();
        } catch {
          // 流已经被取消过了。
        }
      });
    },

    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      /*
        `no-transform` 比 `no-cache` 更要紧：它明确禁止中间层压缩或改写响应体 ——
        被缓冲过的 SSE 就不再是实时的了，表现为「一次收到一批」。
      */
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      /** nginx 认这个头，见到它就不缓冲。宿主直连时它有没有都无所谓。 */
      "X-Accel-Buffering": "no",
    },
  });
}
