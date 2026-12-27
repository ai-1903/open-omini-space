/**
 * 第一方设备标识：cookie 的名字、寿命，以及怎么造一个新的。
 *
 * 纯数据，零依赖 —— 这一点是**必需的**，不是为了好看：`proxy.ts`（Next 的中间件，
 * 可能跑在受限运行时）要签发它，`context.ts`（`server-only`）要读它，两边必须用同一个
 * 名字。名字写在任何一个带 `server-only` 的模块里，中间件那一侧就 import 不了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是什么，以及它**不是**什么
 * ══════════════════════════════════════════════════════════════════════════
 * 一个不透明的随机串，用来把「同一台浏览器上的多次请求」认成同一个人。它不包含任何
 * 用户信息，也不从任何用户信息推导 —— 所以它不是指纹，只是我们自己发的号码牌。
 *
 * **它可以被清掉。** 用户清 cookie 就换了一个新身份。这是**固有**的（cookie 方案都
 * 这样），不是实现没做好。所以它从不单独承担识别职责：评分是「用户 UID + 设备 +
 * IP 网段」三个信号加权叠加的，清掉 cookie 只会让设备那一路（权重 0.4）失效，
 * 而 IP 网段与登录身份那两路还在。
 *
 * ── 为什么不签名 ──────────────────────────────────────────────────────────
 * 签名的唯一作用是挡住「客户端自己编一个 id」，而清 cookie 同样能拿到一个新身份 ——
 * 攻击者不需要伪造，他只要换。所以签名在这里买不到任何东西，只是一层需要维护的密钥。
 */

export const DEVICE_COOKIE = "space_device";

/**
 * 寿命：180 天。
 *
 * 取半年是因为它要能跨过一个不常来的读者两次访问之间的间隔 —— 一个季度来读一次的人
 * 不该每次都被当成新访客（那会让他永远累积不到正向加分）。上限受浏览器对 cookie 寿命
 * 的宽容度制约，180 天是常见实现都接受的值。
 */
export const DEVICE_COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

/**
 * 造一个新的设备标识。
 *
 * `crypto.randomUUID()` 在 Node 与 edge 运行时里都是全局可用的，所以这个模块仍然是
 * 零依赖的。128 位随机，不需要额外的东西 —— 它只是一个号码牌。
 */
export function newDeviceId(): string {
  return crypto.randomUUID();
}

/**
 * 这枚 cookie 该带的属性。
 *
 * `httpOnly` 是这里唯一有安全含义的一项：**页面脚本读不到它**。于是「用 JS 读出来再
 * 塞进别处」这种事做不了，而它对我们自己也没损失 —— 服务端在 action 里照样读得到
 * （`await cookies()`），客户端本来也不需要知道它。
 *
 * `sameSite: "lax"` 与项目里会话 cookie 一致：跨站 POST 不带它，但顶级导航带。
 *
 * ── `secure` 为什么是形参 ───────────────────────────────────────────────
 * 它原来在这里读 `process.env.NODE_ENV === "production"`。那个判据是错的，
 * 理由写在 `cookie-security.ts`：`Secure` 说的是「这枚 cookie 只许走 https」，
 * 取决于**这一次请求**的协议，不取决于镜像是怎么构建的。本项目的容器自己从不
 * 终止 TLS（`standalone/server.js` 就是明文监听），所以「正式构建 + 明文 http」
 * 是真实存在的部署形态 —— 正式测试栈正是如此。
 *
 * ⚠️ 真正的症状在 Safari：明文 http 上带 `Secure` 的 cookie 会被它直接丢掉。
 * 设备标识被丢掉的表现是「每请求一个新访客」（下面原本就写着这句），而**会话
 * cookie 被丢掉的表现是后台登不进去** —— 同一处判据、两处症状。
 *
 * 所以这里不猜，由调用方把它手里那一次的协议判出来传进来：
 * 中间件用 `isSecureProtocol(request.headers.get("x-forwarded-proto"))`，
 * 服务端用 `await secureCookies()`。
 */
export function deviceCookieOptions(secure: boolean): {
  httpOnly: true;
  sameSite: "lax";
  path: "/";
  secure: boolean;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: DEVICE_COOKIE_MAX_AGE_SECONDS,
  };
}
