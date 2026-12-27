/**
 * 把请求头里的地址收敛成一个「网段」。
 *
 * 纯函数，零依赖。放在这里而不是写在 `context.ts` 里，是因为这几条规则**很容易写错
 * 而且错了看不出来**：v4 与 v6 的截断位数不同、`x-forwarded-for` 是一串而不是一个值、
 * 端口与 IPv6 的方括号要去掉。探针可以对这里的每一条做精确断言，而写在 `context.ts`
 * 里就只能靠一次真实请求去试。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么只留网段，不留完整地址
 * ══════════════════════════════════════════════════════════════════════════
 * 评分需要的是「大致是不是同一片网络」，而不是「具体是哪台机器」。完整地址是一份可以
 * 被滥用的个人信息，而这个功能的收益不值得留下它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这个值是可以伪造的
 * ══════════════════════════════════════════════════════════════════════════
 * `src/app/(site)/posts/[slug]/page.tsx` 上关于访客水印的那段注释已经把这件事说清楚
 * 了：`x-forwarded-for` 由反向代理填写，但客户端也能自己带一个，只有在代理**覆盖**
 * 而不是**追加**它的时候才可信。
 *
 * 所以网段的权重被压到 0.1（见 `scoring.ts` 的 `SIGNAL_WEIGHTS`），而且在 NAT 之后
 * 一整栋楼会共用同一个网段 —— 它是**弱信号**，不能单独用来把谁挡在门外。
 */

/** IPv4 保留前 24 位（一个 C 段，最多 254 台）。 */
const IPV4_BITS = 24;

/**
 * IPv6 保留前 48 位。
 *
 * 48 而不是 64：运营商给家庭用户通常就是一个 /64，而一个 /64 里可以有 2^64 个地址 ——
 * 按 /64 归并等于「每个家庭一个桶」，比 v4 的 /24 细得多，那不是我们想要的粒度。
 * /48 是多数 ISP 分配给一个站点的前缀长度，与 v4 的 /24 大致可比。
 */
const IPV6_BITS = 48;

/**
 * 从 `x-forwarded-for` 那一串里取最靠近客户端的那一跳。
 *
 * 链条形如 `客户端, 代理1, 代理2`，所以我们取**第一个**。取最后一个会把所有人归到
 * 最外层代理的网段上，那等于关掉这个信号。
 */
export function clientIpFromForwarded(forwarded: string | null): string | null {
  if (!forwarded) return null;

  const first = forwarded.split(",")[0]?.trim();
  return first ? first : null;
}

/**
 * 去掉端口与 IPv6 的方括号，做一次粗校验。
 *
 * 认不出就返回 `null`，**不抛错也不兜底成某个值** —— 一个来路不明的字符串拿去当网段，
 * 会让一批毫不相干的访客共用同一个评分主体，而那种错误是静默的（分数莫名其妙地互相
 * 影响）。
 *
 * 导出是因为它还有一个用途：把**完整**地址回传给提供方做校验时（Turnstile 与
 * reCAPTCHA 的 `remoteip`），要的是干净的地址而不是 `1.2.3.4:5678`。那个地址不落库，
 * 但同样不该带着端口发出去。
 */
export function normalizeClientIp(raw: string | null): string | null {
  return normalizeIp(raw);
}

function normalizeIp(raw: string | null): string | null {
  if (!raw) return null;

  let value = raw.trim();

  // IPv6 带端口写成 `[::1]:8080`，先剥括号。
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    if (end === -1) return null;
    value = value.slice(1, end);
  } else if (value.includes(":") && !value.includes("::")) {
    /*
      只有单个冒号的，是 v4 带端口（`1.2.3.4:5678`）。v6 里冒号本来就是分隔符，所以
      这一支必须排除掉含 `::` 的写法 —— 否则一个合法的压缩 v6 地址会被当成
      「地址:端口」而从第一个冒号处截断。
    */
    const [host] = value.split(":");
    if (host && /^\d+\.\d+\.\d+\.\d+$/.test(host)) value = host;
  }

  if (value.startsWith("::ffff:")) value = value.slice("::ffff:".length);

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    const octets = value.split(".").map(Number);
    if (octets.every((octet) => octet >= 0 && octet <= 255)) return value;
    return null;
  }

  if (/^[0-9a-fA-F:]+$/.test(value) && value.includes(":")) return value;

  return null;
}

/**
 * 把地址收敛成网段。认不出返回 `null`。
 *
 * 输出形如 `203.0.113.0/24` 或 `2001:db8:1::/48`。**它是评分主体的一部分**，所以格式
 * 必须稳定：同一个访客的同一个网段，每次都要得出同一个字符串，否则主体对不上、分数
 * 就散了。
 */
export function ipBucketOf(raw: string | null): string | null {
  const ip = normalizeIp(raw);
  if (!ip) return null;

  if (!ip.includes(":")) {
    const octets = ip.split(".");
    return `${octets[0]}.${octets[1]}.${octets[2]}.0/${IPV4_BITS}`;
  }

  const expanded = expandIpv6(ip);
  if (!expanded) return null;

  const groups = expanded.split(":");
  return `${groups.slice(0, 3).join(":")}::/${IPV6_BITS}`;
}

/**
 * 把压缩写法展开成完整的八组。
 *
 * `::` 代表一段连续的零，展开的组数取决于它在哪。这是 v6 里最容易写错的一处，所以
 * 单独一个函数、单独几条断言。展开**只**用于取前 48 位，结果不落库。
 */
function expandIpv6(ip: string): string | null {
  const [head, tail, ...rest] = ip.split("::");
  if (rest.length > 0) return null;

  const headGroups = head ? head.split(":").filter(Boolean) : [];

  if (tail === undefined) {
    // 没有 `::`，必须正好八组。
    return headGroups.length === 8 ? headGroups.join(":") : null;
  }

  const tailGroups = tail ? tail.split(":").filter(Boolean) : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  if (missing < 1) return null;

  return [
    ...headGroups,
    ...Array.from({ length: missing }, () => "0"),
    ...tailGroups,
  ].join(":");
}

/**
 * 从请求头里取出网段。
 *
 * 顺序照抄项目里那个现成的先例（`posts/[slug]/page.tsx`）：先 `x-forwarded-for` 的
 * 第一跳，再退回 `x-real-ip`。
 */
export function ipBucketFromHeaders(
  forwarded: string | null,
  realIp: string | null,
): string | null {
  return (
    ipBucketOf(clientIpFromForwarded(forwarded)) ?? ipBucketOf(realIp) ?? null
  );
}
