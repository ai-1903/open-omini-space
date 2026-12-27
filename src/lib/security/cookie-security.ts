/**
 * Cookie 的 `Secure` 属性该不该带。判据只有一条。
 *
 * 纯函数、零依赖 —— 与 `device.ts` 同族，理由也一样：`proxy.ts`（Next 的中间件，
 * 可能在受限运行时里跑）要用它，服务端的各个 action 与 route handler 也要用它，
 * 两边必须给出同一个答案，而带 `server-only` 的模块中间件那一侧 import 不了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  判据是「这一次请求是不是 https」，**不是**「这是不是正式构建」
 * ══════════════════════════════════════════════════════════════════════════
 * 站内六处（会话 · 半会话 · 设备标识 · 私密文解锁 · 联邦登录 · `proxy.ts`）
 * 此前写的都是：
 *
 *     secure: process.env.NODE_ENV === "production"
 *
 * 它把两件不同的事当成了同一件：
 *
 *     「这是正式构建」—— 镜像里跑的是 `standalone` 产物；
 *     「这个站点是 https」—— 浏览器加密访问它。
 *
 * 而本项目的容器**自己从不终止 TLS**：`standalone/server.js` 就是一个明文 http
 * 监听，加密一律由外层反向代理提供，而且是可选的 —— `README.md` 的「安全」一节
 * 写的是「站点面向公网时，建议由反向代理提供 HTTPS」。正式测试栈（5500）正落在
 * 那条缝里：**正式构建 + 明文 http**。
 *
 * ── 症状，以及它为什么只在 Safari 出现 ───────────────────────────────────
 * 这种组合下浏览器收到的是 `Secure` 的会话 Cookie，而它来自 `http://`。
 * Chrome 与 Firefox 把 localhost 当作可信源，照收不误；**Safari 不，它直接丢掉**。
 * 于是后台登录的表现是：密码正确、提示登录成功、紧接着刷新回登录页 ——
 * 看起来像「刚登进去就被踢下线」，而真正发生的是**那枚 Cookie 从来没有被存下来**。
 *
 * 📌 2026-09-15 实测（往 `http://127.0.0.1` 上分别种一枚带 `Secure` 与一枚不带的
 * Cookie，再看后续请求带回了哪一枚）：不带的那枚回来了，带 `Secure` 的那枚没有。
 *
 * ── 为什么读 `x-forwarded-proto` ─────────────────────────────────────────
 * 这是「浏览器实际用的是哪个协议」在我们这一侧唯一拿得到的证据，而且 Next 保证它有值：
 * `base-server` 里那一行是
 *
 *     req.headers['x-forwarded-proto'] ??= isHttps ? 'https' : 'http'
 *
 * —— 连接不是 TLS 时它填 `http`；反向代理已经写过这个头时**保留代理的值**
 * （`??=` 不覆盖已有值）。所以标准配置下（代理用 `X-Forwarded-Proto $scheme`）
 * 这里拿到的是真实协议。这与 `services/setup.ts` 的 `detectSiteOrigin()` 同源。
 *
 * ⚠️ **拿不到就按「不是 https」处理。** 两个方向的错法不对称：这边错成
 * 「Cookie 少一个属性」，另一边错成「Safari 上整个后台进不去」。而本项目的容器
 * 自己既然是明文监听，在没有任何证据说它是 https 时，就不该替它声称是。
 *
 * ⚠️ **不要退回 `NODE_ENV`。** 「正式构建」与「https」在自托管部署里是可以分开的，
 * 而把它们重新绑到一起，正是这个 Bug 本身。
 */
export function isSecureProtocol(proto: string | null | undefined): boolean {
  if (!proto) return false;

  /*
    反向代理可能把这个头追加成一串（`http, https`）。取第一段 ——
    最外层那个代理写进去的是浏览器实际使用的协议，后面的都是内层的转发。
    与 `detectSiteOrigin()` 的取法一致。
  */
  const first = proto.split(",")[0];
  if (!first) return false;

  return first.trim().toLowerCase() === "https";
}
