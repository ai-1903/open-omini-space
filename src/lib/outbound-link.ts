/*
  外链检测的判定 —— 纯函数，没有 IO。

  ══════════════════════════════════════════════════════════════════════════
  它对一个链接要回答的唯一问题
  ══════════════════════════════════════════════════════════════════════════
  用户点了这个地址之后，该发生什么。四种答案，而它们**不是同一种东西的强弱档**：

    disabled   这个功能没开。界面上一切照旧，链接直接跳走
    internal   站内地址。走 Next 的单页导航，**根本不经过中转页**
    allow      外链，放行。中转页显示一下目标然后自动继续
    block      外链，拦下。中转页显示安全提示，不提供继续的入口

  ⚠️ `internal` 与 `allow` 必须分开，不能合并成「放行」：站内链接如果也走中转页，
  每一次站内跳转都会多一次整页加载，而那是一件用户立刻能察觉的倒退（管理员 2026-09-19
  明确要求保持现有的单页模式）。所以这一条判定要**在渲染链接的那一刻**做，
  而不是等到了中转页再说。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 两处按字符串判会错的地方，这里都按 URL 判
  ══════════════════════════════════════════════════════════════════════════
  一、**站内判定按 origin 比，不按前缀比。** 写成
      `target.startsWith(siteUrl)` 的话，`https://example.com.evil.test` 会通过 ——
      它以 `https://example.com` 开头。按 `origin` 比就不会。

  二、**域名匹配必须按「点分边界」比，不能直接 `endsWith`。** 名单里写
      `example.com` 时，`notexample.com` 也以它结尾。判据是「相等，或者以
      `.` 加它结尾」—— 前者是它自己，后者是它的子域。
*/

/** 名单里的一项。归一化之后只有主机名，没有协议、端口、路径。 */
export type HostEntry = string;

/**
 * 这个地址是**谁产生的**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它与「这个地址指向哪里」是两个不同的问题，而答案也不是同一件事
 * ══════════════════════════════════════════════════════════════════════════
 * `content` 是**内容里的一处链接**：正文、评论、名片、社交入口、友情链接。站主写
 * 了一份名单，管的就是这一批 —— 他要拦的是「我的页面上有一个人点了它」。

 * `system` 是**本站自己产生的跳转**：登录与 OAuth 的授权入口、身份中心的资料页、
 * 将来那些支付网关。它们不是「页面上的一处链接」，而是**功能本身的一条腿**。
 *
 * ── 为什么后者不进名单 ──────────────────────────────────────────────────
 * 站主把身份中心的域名写进黑名单，本意绝不可能是「让本站所有人都登录不了」——
 * 他想拦的是内容里那个链接。而后果会是：登录按钮点了没反应，资料改不了，
 * 而**界面上不会说为什么**。那是一个站主自己做出来、自己却查不出原因的死局。
 *
 * 所以这一类**强制放行**：名单怎么写都影响不到它。管理员 2026-09-19 定的判据，
 * 原话是「即使用户设置黑名单也不能生效」。
 *
 * 📌 默认是 `content`。要传 `system` 的，是那些**功能所依赖**的地址 —— 传之前
 * 先问一句：站主把它拉黑，是在表达「我不想让我的读者去这里」，还是在表达
 * 「我不想让我的站点能登录」？后一种不是他的意思。
 */
export type OutboundOrigin = "content" | "system";

export type OutboundDecision =
  | { kind: "disabled" }
  /**
   * 系统自己产生的跳转。**名单影响不到它** —— 见 `OutboundOrigin`。
   *
   * 它与 `internal` 不同：`internal` 说的是「这个地址在本站」，而系统地址很可能
   * 在另一个域上（身份中心、支付网关）。两者都会被放行，但理由不是同一个。
   */
  | { kind: "system" }
  /** 站内地址。走单页导航，不经过中转页。 */
  | { kind: "internal" }
  /**
   * 不是网址，是交给浏览器自己处理的方案：`mailto:`、`tel:` 一类。
   *
   * ⚠️ 它们**不能**经过中转页 —— 中转页是一个 http 页面，它「跳转」到 `mailto:`
   * 的行为在各浏览器上不一致（有的弹邮件客户端、有的什么都不做）。这类链接原样
   * 交给浏览器，它比我们清楚该做什么。
   */
  | { kind: "native" }
  | { kind: "allow" }
  | { kind: "block" };

/**
 * 把设置里那一大段文本解析成域名清单。
 *
 * ── 宽容到什么程度 ──────────────────────────────────────────────────────
 * 站主可能一行一个域名，也可能用逗号隔开，也可能**直接粘一整条网址**
 * （`https://example.com/some/page`）—— 最后那一种很常见，而他不会觉得那是错的。
 * 所以这里统一归一成主机名：去掉协议、端口、路径、查询串，转小写。
 *
 * 不这么做的话，粘进去的整条网址永远匹配不上，而症状是「我明明加进黑名单了，
 * 它还是能跳」—— 站主会去怀疑判定逻辑，而问题在这一段解析里。
 *
 * `#` 开头的一行当注释跳过：一个几十行的名单需要能写「这一批是去年加的」。
 */
export function parseHostList(text: string): HostEntry[] {
  const entries: HostEntry[] = [];

  /*
    ⚠️ 注释按**行**去掉，不按词。

    按词判 `#` 开头的话，`a.com # 这一批是去年加的` 里那个 `#` 之后的第一个词会被
    当成域名（后面几个词被 `#` 挡住一半），于是名单里凭空多出一项。
    真正的判据是「一行里 `#` 之后的内容都不是名单」—— 那才是注释的意思。
  */
  for (const line of text.split("\n")) {
    const body = line.split("#")[0] ?? "";

    for (const raw of body.split(/[\s,]+/)) {
      const token = raw.trim();
      if (token === "") continue;

      const host = hostOf(token);
      if (host !== null && !entries.includes(host)) entries.push(host);
    }
  }

  return entries;
}

/**
 * 一个字符串里的主机名。认不出来返回 `null`。
 *
 * 单独抽出来是为了让「名单里粘了一整条网址」与「目标是完整的绝对地址」走**同一段**
 * 归一逻辑 —— 两边各写一遍的话，`https://Example.COM/` 在名单里是小写、在目标里
 * 没转，而它们本该相等。
 */
function hostOf(value: string): string | null {
  /*
    ⚠️ 交给浏览器的那几种方案**先出去**，而且必须在补协议头之前。

    `mailto:hi@a.test` 里没有 `://`，所以它会被补成 `https://mailto:hi@a.test`
    —— 而那**解析成功**：`mailto:hi` 成了用户名、`a.test` 成了主机名。于是这封
    邮件地址被当成一个叫 `a.test` 的外链，去名单里比了一遍。

    返回 `null` 之后由调用方判成 `native`，那才是这类地址该有的去处。
  */
  if (isBrowserScheme(value)) return null;

  /*
    ⚠️ **顺序是「先补协议头，再试原样」，不能反过来。**

    反过来（先原样解析）的话，`example.com:8443` 会被解析成**协议名是
    `example.com:`** 的一个地址 —— 冒号在 URL 里是协议分隔符，而 `example.com`
    正好是合法的协议名形状。于是它被下面那条「只收 http(s)」判掉，返回 null，
    而站主写这一行的意思是「带端口的那个域」。

    实测过：先原样解析时 `parseHostList("example.com:8443")` 得到的是空数组。
    那不会报错，只是那一行**永远不生效**。

    补上之后：
      `example.com:8443`  -> `https://example.com:8443` -> 主机 example.com ✓
      `https://a.test/x`  -> `https://https://a.test/x` 解析失败 -> 原样再来 ✓
      `javascript:...`    -> 同上，原样那一步拿到 protocol 不是 http(s) -> null ✓
  */
  /*
    ⚠️ 「已经带协议的」与「裸域名」要分开试，不能统一补一次协议头。

    对 `https://a.test/x` 补成 `https://https://a.test/x` 是**解析成功**的 ——
    主机名成了 `https`、路径成了 `//a.test/x`。那不会抛，只是把一个好好的地址
    解析成了一个叫 `https` 的域名，于是它在任何名单里都匹配不上。

    判据是有没有 `://`：有就原样解析，没有才补协议头（再原样兜一次，
    好让 `javascript:` 这类走得进来并被下面那条 protocol 检查挡掉）。
  */
  const candidates = value.includes("://") ? [value] : [`https://${value}`, value];

  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);

      // 只有 http(s) 才是「外链」这件事里的地址，别的方案没有主机名可言。
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;

      const host = url.hostname.toLowerCase();

      /*
        ⚠️ 形状校验：真实的主机名只由字母、数字、点、连字符组成。

        URL 规范允许一些别的字符（`!`、`_` 之类），所以 `new URL("https://!!!")`
        是**成功**的 —— 于是一行手滑的 `!!!` 会变成一个永远匹配不上的域名项，
        而它看起来像是加进去了。

        中文域名不受影响：`new URL` 会先把它转成 punycode（`xn--...`），
        那个形式正好落在这个字符集里。
      */
      if (!/^[a-z0-9.-]+$/.test(host)) return null;

      return host === "" ? null : host;
    } catch {
      continue;
    }
  }

  return null;
}

/**
 * 名单里的一项与一个主机名匹配吗。
 *
 * 判据两条，缺一不可：
 *
 *   相等              `example.com` 命中 `example.com`
 *   点分边界的子域     `example.com` 命中 `www.example.com`，**但 `notexample.com` 不算**
 *
 * ⚠️ 第二条不能写成 `host.endsWith(entry)` —— 少了那个点，`notexample.com` 与
 * `evil-example.com` 都会命中，而黑名单做成这样等于给了攻击者一个绕过它的写法。
 *
 * 📌 子域算命中是刻意的：站主写 `example.com` 时想管的是这一整个域，
 * 要他逐个列出子域不现实（也列不全）。
 */
export function hostMatches(host: string, entry: HostEntry): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}

/**
 * 交给浏览器自己处理的那几种方案。
 *
 * ⚠️ 白名单在这里是**穷举**的，不是黑名单：认不出的一律不当成 `native`。
 * 一个没列在这里的方案（`javascript:`、`data:`、以及将来别的）应当被拦下 ——
 * 而那正是 `decideOutbound` 末尾那一条的判据。
 */
const BROWSER_SCHEMES = ["mailto:", "tel:", "sms:"] as const;

function isBrowserScheme(target: string): boolean {
  const lower = target.trim().toLowerCase();
  return BROWSER_SCHEMES.some((scheme) => lower.startsWith(scheme));
}

/** 一个主机名在不在名单里。 */
export function anyHostMatches(host: string, entries: readonly HostEntry[]): boolean {
  return entries.some((entry) => hostMatches(host, entry));
}

/**
 * 这个地址是不是本站的。
 *
 * ⚠️ 按 **origin** 比，不按字符串前缀 —— 见文件头第一条。`origin` 含协议、主机与
 * 端口，所以 `http://` 与 `https://` 在这里是两个来源，`localhost:6600` 与
 * `localhost:5500` 也是。这是对的：跨协议与跨端口的跳转确实是跳去别处。
 *
 * 解析不出 origin 的一律当**站外**（保守方向）：一个认不出的地址不该被当成
 * 「自己人」而绕过检查。
 */
export function isInternalUrl(target: string, siteUrl: string): boolean {
  try {
    return new URL(target).origin === new URL(siteUrl).origin;
  } catch {
    // ⚠️ 相对地址（`/posts/x`）不是「站外」，它是站内且没有主机名。
    return target.startsWith("/") && !target.startsWith("//");
  }
}

/**
 * 一个外链的 `rel` 该写什么。
 *
 * 三个值各有各的条件，而它们**不是同一条规则的三个档**：
 *
 *   noopener   永远有。防的是新页面通过 `window.opener` 反向操纵本站
 *   noreferrer 永远有。不让对方知道读者从哪儿来
 *   nofollow   功能开着、且这不是友链时才有。见下面那句可驳的判据
 *   ugc        只有访客写的内容有。与 `nofollow` 是两件事：前者说「这是谁写的」，
 *              后者说「别把它当成本站的推荐」
 *
 * 它单独是一个纯函数，是因为这段组装值得被钉住：`follow` 传错一处，症状是那一个
 * 链接**安静地**少了一个 `nofollow` —— 页面上看不出任何区别。
 */
export function outboundRel(input: {
  /** 这个链接会不会经过中转页。关着时是 `null`。 */
  transit: string | null;
  /** 允许搜索引擎跟随。只有友情链接为真。 */
  follow: boolean;
  /** 访客写的内容。 */
  ugc: boolean;
}): string {
  return [
    "noopener",
    "noreferrer",
    /*
      ⚠️ 这一条是可驳的：`nofollow` 跟着 `transit` 走，功能关着时不加。

      判据是外链检测**出厂关着**，而一个站主没打开过的站不该被一个没打开过的功能
      改掉自己的 SEO 行为 —— 那是他看不见、也不会去查的一处变化。

      要让外链无论开关一律 `nofollow`，把 `input.transit !== null &&` 去掉即可。
    */
    input.transit !== null && !input.follow ? "nofollow" : null,
    input.ugc ? "ugc" : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** 一个字符串是不是**带协议的** http(s) 绝对地址。 */
function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * 渲染一个链接时，它的 `href` 该写什么。`null` 表示**照旧写原地址**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `decideOutbound` 是**两个问题**，不要指望它们的答案一样
 * ══════════════════════════════════════════════════════════════════════════
 * `decideOutbound` 回答的是**到了之后放不放行**，这个问题只有中转页能问
 * （它手上有库里的名单）。
 *
 * 这里回答的是**要不要把他指到中转页去**，而这个问题每个链接在渲染时都要问一次。
 *
 * ── 所以它不看名单 ──────────────────────────────────────────────────────
 * 放行的与拦下的都要经过中转页，名单只决定到了之后那一支走哪边。黑名单命中的地址
 * 仍然要中转 —— 那正是让用户看到拦截提示的唯一途径。
 *
 * ⚠️ 它**也不能拿 `decideOutbound` 的结果当判据**，尽管那样写很短。判定的最后一段
 * 会把「认不出主机的地址」判成 `block`，而那一档里混着两件不同的事：黑名单里的
 * `https://bad.test`（要中转）与 `javascript:alert(1)`、`#section`（**不能**中转）。
 * 按结果判的话，后两种会被包成一个 `?to=` 参数送进中转页 —— 而它们本来就不该有
 * 一个「要去的地方」。
 *
 * 这里是探针抓出来的：写这一版之前它断言过「锚点照旧」，那条当时是红的。
 *
 * ── 哪些返回 `null`（照旧写原地址）──────────────────────────────────────
 *   功能关着    站主没打开它，那个链接必须与没有这个功能时逐字相同
 *   系统产生的  登录、OAuth、身份中心、支付这一类的跳转。见 `OutboundOrigin` ——
 *               它们不是「页面上的一处链接」，名单不该管到它们头上
 *   不是 http(s) 相对地址、锚点、`mailto:`、`javascript:` —— 它们要么走站内导航，
 *               要么交给浏览器，要么根本就不该是一个链接
 *   站内地址    走 Next 的单页导航。经过中转页会让每次站内跳转都变成整页加载
 *
 * 📌 与 `decideOutbound` 共用的那一句是 `isInternalUrl`。要防分叉的正是**它** ——
 * 两处对「什么算站内」有不同答案的话，症状是「链接指到了中转页，中转页却判它是
 * 站内，于是又跳回来」，一个来回跳的循环。
 */
export function transitHrefFor(
  target: string,
  policy: { enabled: boolean; siteUrl: string },
  origin: OutboundOrigin = "content",
): string | null {
  if (!policy.enabled) return null;

  /*
    ⚠️ 系统产生的跳转**一个都不进中转页**，而且这一条与名单无关 —— 名单在这里
    根本没被读过。

    登录那条腿要带着 cookie 出站再回来，中间插一页会把整个流程打断；支付那一类
    更直接，中间多一次跳转就是多一个对方不认的地址。而它们本来就不是「页面上的一处
    链接」—— 站主写黑名单时想的是内容里那些，不是自己站点的登录按钮。
  */
  if (origin === "system") return null;

  if (!isHttpUrl(target)) return null;
  if (isInternalUrl(target, policy.siteUrl)) return null;

  return `/leaving?to=${encodeURIComponent(target)}`;
}

/**
 * 判定本身：**到了之后放不放行**。
 *
 * ⚠️ 这与「要不要经过中转页」是两个问题，后者是 `transitHrefFor`。别把两者的答案
 * 当成一回事 —— 那里的注释写了为什么。
 *
 * 顺序就是优先顺序，**每一步都有它必须先于后一步的理由**：
 *
 *   1. 关着 -> `disabled`。它排在最前，因为这是一条「整个功能不存在」的判定；
 *      排在后面的话，一个关着的站也会因为某个域名在黑名单里而复述一次「拦截」。
 *   2. 系统产生的 -> `system`。**先于名单，而且名单怎么写都影响不到它** ——
 *      见 `OutboundOrigin`：站主把身份中心拉黑，意思不是「让我这个站登录不了」。
 *   3. 站内 -> `internal`。**先于名单**：站内地址即使被误加进黑名单也不该被拦 ——
 *      那是站主自己写错了名单，而后果不该是用户点不动站内链接。
 *   4. 白名单 -> `allow`。
 *   5. 黑名单 -> `block`。
 *   6. 其余 -> `allow`。**默认放行**，与管理员那一条「不需要的继续自动跳转」一致：
 *      这个功能是「拦住明确列出的那些」，不是「默认不信任一切」。
 */
export function decideOutbound(input: {
  enabled: boolean;
  /** 目标地址，绝对或站内相对。 */
  target: string;
  /** 站点地址（`site.url`）。用来判站内。 */
  siteUrl: string;
  whitelist: readonly HostEntry[];
  blacklist: readonly HostEntry[];
  /** 这个地址是谁产生的。省略即 `content`，见 `OutboundOrigin`。 */
  origin?: OutboundOrigin;
}): OutboundDecision {
  if (!input.enabled) return { kind: "disabled" };

  /*
    ⚠️ 这一档**必须在名单之前**，也必须在 `internal` 之前。

    它比 `internal` 更硬。站内地址与系统地址都会被放行，但站内那一条说的是「它在
    本站」，而系统地址很可能在**另一个域**上（身份中心、支付网关）—— 站主要拿黑名单
    挡掉那个域，挡掉的是功能本身。

    放在名单之后的话，「强制白名单」就只是一句注释：站主随手写一个域名进去，
    登录按钮从此点了没反应，而界面上不会说为什么。
  */
  if (input.origin === "system") return { kind: "system" };

  if (isInternalUrl(input.target, input.siteUrl)) return { kind: "internal" };

  /*
    ⚠️ 认不出主机的地址分两种，而它们**不能合并处理**：

      `mailto:` / `tel:`  —— 交给浏览器。原样放过去，不进中转页。
      `javascript:` / `data:` 一类 —— 拦下。它们不是要去的「站外」，是要在本页
      执行的代码或内嵌内容，而一个链接不该长得像那样。

    少了这一层的话，两种都会落到函数末尾那句「默认放行」上 —— 前者行为怪异，
    后者直接把一个危险地址交了出去。而这一条不会在任何地方报错。
  */
  const host = hostOf(input.target);
  if (host === null) {
    return isBrowserScheme(input.target)
      ? { kind: "native" }
      : { kind: "block" };
  }

  /*
    ⚠️ 白名单在前 —— 这是「白名单优先」那条规则的落点。

    两个名单都命中时放行，所以黑名单可以写得很宽（整个 `example.com`），
    而白名单用来挖出其中的例外（`docs.example.com`）。反过来判的话，
    站主就没有任何办法为一整个被拉黑的域开一个口子。
  */
  if (anyHostMatches(host, input.whitelist)) return { kind: "allow" };
  if (anyHostMatches(host, input.blacklist)) return { kind: "block" };

  return { kind: "allow" };
}
