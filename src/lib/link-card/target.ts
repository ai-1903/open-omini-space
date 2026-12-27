/**
 * 服务器愿不愿意去抓一个地址。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一份的用途是 **SSRF 防线**，不是「地址好不好看」
 * ══════════════════════════════════════════════════════════════════════════
 * 抓取是**服务器**发出去的请求。请求打到哪里由地址决定，于是一个能左右那个地址的人，
 * 就在用这台服务器的网络位置发请求 —— 它能碰到的东西不是读者能碰到的：容器网络里的
 * 邻居、`127.0.0.1` 上只监听本机的后台、云厂商的元数据地址（`169.254.169.254`，
 * 拿到它上面的凭证就等于拿到这台机器）。
 *
 * ── 三道防线，这一份只是其中一道 ────────────────────────────────────────
 *
 *   1. **地址必须真的出现在本站已发布的内容里** —— 在 `app/api/link-card/route.ts`。
 *      这一道最要紧：它把「一个谁都能用的抓取代理」变成「给本站自己写过的地址取一张
 *      预览图」。有了它，别人没法拿这个端点去打内网，**因为他的地址根本进不来**。
 *
 *   2. **字面量地址与解析结果都必须是公网地址** —— 这个文件。
 *
 *   3. **每一跳重定向都要重新过一遍第 2 道** —— `fetch.ts`。一个公网地址 302 到
 *      `http://127.0.0.1/` 是最容易漏的一种：只检查最初那个地址的话，它是干净的。
 *
 * ── ⚠️ 说清楚这一道挡不住什么 ────────────────────────────────────────────
 * **DNS rebinding 挡不住。** 这里是「先解析、看结果干净、然后交给 `fetch` 再解析一次」，
 * 两次解析之间那个域名可以换成内网地址（TTL 设成 0 就行）。要真正封死，得把解析结果
 * **钉住**再连（自己接管连接层、用解析到的 IP 直连并手写 Host 与 SNI），那是一大块
 * 基础设施，不是几行判断。
 *
 * 所以第 2、3 道是**纵深**，不是担保 —— 真正扛事的是第 1 道。把这一点写在这里，是为了
 * 让后来的人知道这个模块的能力边界：它是「不该有的请求尽量别发出去」，不是「保证发不
 * 出去」。要加固，方向是钉住 IP，不是往下面这张表里再添几行。
 */

/** IPv6 字面量在 `URL.hostname` 里是带方括号的（`[::1]`）。 */
function stripBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

/**
 * 主机名里明确指向「本机 / 内网」的那些。
 *
 * `.local` 是 mDNS（局域网里那台打印机就是这么被找到的），`.internal` 是各家云的内网
 * 域名习惯，`.home.arpa` 是家庭网段的保留域。判断按**后缀**做，因为 `nas.local` 这种
 * 形式才是实际会出现的。
 */
const BLOCKED_HOSTNAMES = new Set(["localhost"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

/**
 * 一个 IP 字面量是不是公网地址。
 *
 * 地址**必须**是规范形式：IPv4 是点分四段、IPv6 是 `getaddrinfo` 或 `URL` 解析器给出的
 * 形状。认不出来的一律返回 `false`（当作不安全）—— 这个方向是刻意选的：一个判断不出来
 * 的地址，放它过去是**发一次我们看不懂的请求**，拦住它只是少一张卡片。
 */
export function isPublicAddress(address: string): boolean {
  const host = stripBrackets(address.trim().toLowerCase());

  if (host.includes(":")) return isPublicIpv6(host);
  return isPublicIpv4(host);
}

/**
 * IPv4。逐段判断，覆盖 IANA 那几个特殊用途网段。
 *
 * ── 为什么写这么长，以及为什么不必更短 ──────────────────────────────────
 * 十进制（`2130706433`）、十六进制（`0x7f.1`）、八进制（`0177.0.0.1`）这几种写法**不用
 * 在这里挡**：URL 标准要求解析器把它们规范化成点分四段，`new URL()` 就是这么做的，
 * 所以到这里看到的永远是 `127.0.0.1`。这一点值得记下来 —— 手写一张「奇怪写法」的
 * 黑名单是常见的过度工作，而它挡不住任何一种写法的变体。
 */
function isPublicIpv4(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4) return false;

  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (octets.some((value) => !Number.isInteger(value) || value > 255)) return false;

  const [a, b, c] = octets;

  if (a === 0) return false; // 0.0.0.0/8 「本网络」
  if (a === 10) return false; // 10/8 私有
  if (a === 127) return false; // 127/8 回环
  if (a === 169 && b === 254) return false; // 169.254/16 链路本地（含云元数据地址）
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16/12 私有
  if (a === 192 && b === 168) return false; // 192.168/16 私有
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64/10 运营商级 NAT
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0/24 IETF 协议分配
  if (a === 192 && b === 0 && c === 2) return false; // 192.0.2/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 192.88.99/24 6to4 中继
  if (a === 198 && (b === 18 || b === 19)) return false; // 198.18/15 基准测试
  if (a === 198 && b === 51 && c === 100) return false; // 198.51.100/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // 203.0.113/24 TEST-NET-3
  if (a >= 224) return false; // 224/4 组播 + 240/4 保留（含 255.255.255.255）

  return true;
}

/**
 * IPv6。
 *
 * ── IPv4 映射地址那一段是必须的 ─────────────────────────────────────────
 * `::ffff:127.0.0.1` 与 `::ffff:7f00:1` 是同一个地址的两种写法，都指向回环。前者能被
 * 下面的点分正则认出来，后者不行 —— 而后者正是绕过一个只认点分形式检查的经典写法。
 * 所以两种都还原成 IPv4 再判一次，用的是同一个 `isPublicIpv4`。
 *
 * ── 这一份是尽力而为 ────────────────────────────────────────────────────
 * IPv6 的书写形式比 IPv4 多得多（压缩、内嵌 IPv4、区域标识），穷举不现实。这里覆盖的是
 * 会出现在真实 URL 里的那几种，其余交给文件头那条「第 1 道防线才是真正扛事的」。
 */
function isPublicIpv6(host: string): boolean {
  const mappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(host);
  if (mappedDotted) return isPublicIpv4(mappedDotted[1]);

  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mappedHex) {
    const high = parseInt(mappedHex[1], 16);
    const low = parseInt(mappedHex[2], 16);
    return isPublicIpv4(
      [high >> 8, high & 0xff, low >> 8, low & 0xff].join("."),
    );
  }

  if (host === "::1" || host === "::") return false; // 回环、未指定

  const head = host.split(":")[0];
  const lead = head === "" ? 0 : parseInt(head, 16);
  if (!Number.isFinite(lead)) return false;

  if (lead >= 0xfc00 && lead <= 0xfdff) return false; // fc00::/7 唯一本地
  if (lead >= 0xfe80 && lead <= 0xfebf) return false; // fe80::/10 链路本地
  if (lead >= 0xff00) return false; // ff00::/8 组播

  return true;
}

/**
 * 点分四段的 IPv4 字面量。
 *
 * 这就是「字面量」的全部判据：URL 标准要求解析器把十进制整数（`2130706433`）、十六进制
 * （`0x7f.1`）、八进制（`0177.0.0.1`）、少写几段的短形式（`127.1`）**统统规范化**成这个
 * 形状。所以 `target.ts` 里不需要一张「奇怪写法」的名单 —— 它们在这里已经长得一模一样。
 * （探针 B2 段钉着这句话；它要是不成立，那段依据就是错的。）
 */
const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * 这个地址**初步**能不能抓。
 *
 * 只做同步判断（协议 + 主机名）。**它不解析 DNS** —— 解析是异步的，住在 `fetch.ts` 里，
 * 因为那一步要拿 `node:dns`，而那个模块不该被客户端组件牵进来。
 *
 * ⚠️ 两条路都要走 `isPublicAddress`：**字面量**的主机名（`127.0.0.1`、`[::1]`）与
 * 需要解析的名字。第一版漏了前者，只检查了「名字的形状」—— 于是一个内网 IP 字面量
 * 在这一层是放行的。它在后面那一步（`assertResolvesPublic` 拿 `dns.lookup` 的结果再判
 * 一次）确实被拦住了，所以那不是一条能利用的路径；但一个名字叫「能不能抓」的函数对
 * `http://127.0.0.1/` 回答「能」，它就已经在骗人了，而骗人的判定迟早会被别处当成依据。
 * 这是 `scripts/probe-link-card.ts` 的 B 段抓出来的。
 *
 * 两条协议之外的都拒：`file:`、`data:`、`ftp:` 之类没有一个是我们想去「预览」的东西，
 * 而它们是白名单之外的一切。与 `safeExternalHref` 同一条思路 —— 列允许的，不列禁止的。
 */
export function isFetchableTarget(url: URL): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  const host = stripBrackets(url.hostname.toLowerCase());
  if (host === "") return false;

  // IPv6 字面量，以及点分四段的 IPv4 字面量。
  if (host.includes(":") || IPV4_LITERAL.test(host)) {
    return isPublicAddress(host);
  }

  if (BLOCKED_HOSTNAMES.has(host)) return false;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;

  /*
    主机名里至少要有一个点。

    不然 `http://intranet/` 这种**单标签**的名字会走到 DNS 解析，而它会去找解析器配置
    里的搜索域 —— 在内网里那是真的能解析出一个私有地址的。要求一个点在名字里，会挡掉
    一整个我们无法预判其含义的命名空间，代价只是「局域网里那台只有短名字的机器不能被
    预览」。
  */
  if (!host.includes(".")) return false;

  return true;
}
