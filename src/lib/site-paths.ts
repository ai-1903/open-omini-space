/**
 * 自定义前台路径：槽位、形状与占用判据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  解决的问题
 * ══════════════════════════════════════════════════════════════════════════
 * 部分前台页面的地址不应由代码写死。Live Text 的一言页即一例：站主可能想要
 * `/says`，也可能落于别的地址上。
 *
 * 本模块从设计上按通用能力实现。页面模板（0.40）将 Linker 两页与独立页面改由
 * 页面记录承载，地址不再经过此处；本模块服务「代码注册的功能页」该类。
 *
 * ── 两件事要分开 ─────────────────────────────────────────────────────────
 *   1. **一个槽位（`PathSlot`）** —— 「这里有一个位置，谁占了它、默认是什么」。
 *      它是**代码注册**的：有哪些位置由功能决定，不由站主决定。
 *   2. **槽位当前的值** —— 站主填的。存在设置里，不属于这个文件。
 *
 * 分开之后，「加一个可自定义地址的功能」= 在 `PATH_SLOTS` 加一条。
 * 占用判据、后台界面、路由解析都不用改。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 占用判据**没有自己的表** —— 这是要求，不是省事
 * ══════════════════════════════════════════════════════════════════════════
 * 一张「哪些地址被占了」的表要人去维护，而它一定会过期：加了一个页面忘了登记，
 * 那条记录**看起来完全正常**，直到某天站主把自己的页面设成那个地址、然后在生产上
 * 发现有两个东西抢同一个 URL。
 *
 * 所以占用来源是**已经存在、且已经被 CI 强制保持完整**的那张表：
 * `lib/site-routes.ts` 的 `SITE_ROUTES`。它列着 `src/app` 下的每一个 `page.tsx`，
 * 而 `pnpm check:routes` 让「有文件、表里没有」与「表里有、没有文件」**两个方向都报错**。
 *
 * 📌 于是「占用检查会不会过期」这个问题被转移给了 `check:routes` ——
 * 而那个脚本已经在那里跑了很久，且不通过就红。**新增一个页面时不可能忘记它。**
 *
 * ⚠️ 但它管不到**不是 `page.tsx` 的那些地址空间**（`/api`、`/uploads`、`/rss.xml` …）。
 * 那些由下面的 `RESERVED_PREFIXES` 列出来 —— 这是这套东西里**唯一一处需要人工维护的
 * 清单**，所以它很短、且探针会对着磁盘核一遍（`scripts/probe-site-paths.ts`）。
 */

import { SITE_ROUTES, type SiteRoute } from "./site-routes";

/* -------------------------------------------------------------------------- */
/* 槽位                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一个可自定义的地址位置。
 *
 * ⚠️ `id` 是**接口**：它是设置键的一部分、是路由解析的键。改它等于把站主已经配好的
 * 值作废（旧值还在库里，但没人读它，也不会报错）。要改就写一条迁移。
 */
export type PathSlot = {
  /** 形如 `liveText.index`。`owner` 为其前缀，便于按功能分组。 */
  id: string;
  /** 哪个功能占着这个位置。与 `lib/app-shell.ts` 的 App id 对齐。 */
  owner: string;
  /** 后台里显示的名字。 */
  label: string;
  /** 一句话说明这是哪一页。 */
  description: string;
  /**
   * 站主配的值存在哪一个设置键里。
   *
   * 显式写出，不从 `id` 推导。`liveText.index` 与 `liveText.path.index` 看起来是
   * 可推导的规律，但推导属于猜测：若某个槽位的键不采用该形状（例如与其他值存在
   * 同一个 JSON 中），按 id 推导会静默读到空设置，表现是站主配置后前台仍使用
   * 默认地址，两边都看不出问题。
   *
   * `scripts/probe-site-paths.ts` 会对照注册表核对：每个槽位的键都确实存在。
   */
  settingKey: string;
  /** 站主没配过时用的地址。 */
  defaultPath: string;
  /**
   * 站主能不能改。
   *
   * ⚠️ 有 `false` 这一档是因为**将来的「页面」功能里也会有不许改的位置**
   * （比如某个功能的固定入口）。今天 `PATH_SLOTS` 里全都是 `true` ——
   * 那一档先留着，而不是等到需要时再改类型（改类型要动所有读它的地方）。
   */
  editable: boolean;
};

/**
 * 全部槽位。
 *
 * ── 加一条之前先问三个问题 ────────────────────────────────────────────────
 *   1. **这个地址真的该可变吗？** 一个会被别人链接、会被写进文档的入口地址
 *      （比如 `/about`）不该由站主随手改 —— 改了之后外面那些链接全部失效，
 *      而站主不会有任何察觉。
 *   2. `defaultPath` 会不会与既有路由撞？**探针会当场报出来**，不用自己推。
 *   3. 它的 `id` 有没有落在 `owner` 这个前缀下？—— 那一条由探针查。
 */
export const PATH_SLOTS: readonly PathSlot[] = [
  /*
    Live Text 的总结页，默认 `/says`。

    本页为懒加载：访客向下翻，卡片逐页出现。该行为属于前台呈现方式，与槽位无关：
    槽位只负责「页面位于哪个地址」。

    Linker 两页原先也在此处（`linker.index` / `linker.apply`）。0.40 起由页面记录
    承载，地址即页面自身的 slug，因此不再占槽位；旧设置项由 Rosetta 迁移读取并
    删除（pt/rosetta）。
  */
  {
    id: "liveText.index",
    owner: "liveText",
    label: "一言页",
    description: "一言页面。",
    settingKey: "liveText.path.index",
    defaultPath: "/says",
    editable: true,
  },
];

export function pathSlot(id: string): PathSlot | undefined {
  return PATH_SLOTS.find((slot) => slot.id === id);
}

export function slotsForOwner(owner: string): PathSlot[] {
  return PATH_SLOTS.filter((slot) => slot.owner === owner);
}

/**
 * 承载自定义地址的那条通配路由 —— `app/(site)/[...path]/page.tsx`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它必须**排除在占用来源之外**，否则整套东西当场作废
 * ══════════════════════════════════════════════════════════════════════════
 * 它在 `SITE_ROUTES` 里（每一个 `page.tsx` 都要登记，`check:routes` 强制），
 * 而它的模式 `[...path]` 匹配**任意一层或多层地址** —— 于是把它算进占用来源的话，
 * `/links`、`/friends`、`/友链`……**每一个候选地址都会被判成「已被占用」**，
 * 站主一条都存不进去。
 *
 * 理由是：**它是这些地址的消费者，不是竞争者。** 别的东西占了地址才会冲突；
 * 而它存在的意义正是「把没人认领的地址交给对应的槽位」。所以它不该出现在
 * 「哪些地址被占了」这份答案里。
 *
 * 📌 这个洞是探针抓到的 —— 加通配路由那一次，六条断言当场变红。
 * 代码里看不出问题：`SITE_ROUTES` 里多一行、`codepaths()` 原样返回，两处都正常。
 */
const CUSTOM_PATH_ROUTE = "/[...path]";

/* -------------------------------------------------------------------------- */
/* 不是 page.tsx 的那些地址空间                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 由路由处理器、框架或静态文件占着的地址，**不属于任何页面**，所以 `SITE_ROUTES`
 * 里没有它们。
 *
 * ⚠️ **这是本文件里唯一需要人工维护的清单。** 所以：
 *   - 它只列**前缀**，一个前缀覆盖它下面的一切；
 *   - `scripts/probe-site-paths.ts` 会对着 `src/app` 与 `public/` 核一遍，
 *     少了一条就报红 —— 那一条断言是这份清单能被信任的全部理由。
 *
 * 📌 判据是「Next 自己会不会先接住它」，不是「我们想不想让站主用它」。
 * `/dashboard` 不在下面 —— 它是一个真页面，已经由 `SITE_ROUTES` 覆盖，
 * 列进这里等于同一件事有两个来源。
 */
export const RESERVED_PREFIXES: readonly string[] = [
  // 路由处理器
  "/api",
  "/uploads",
  "/ice-img",
  "/.well-known",
  "/rss.xml",
  // Next 自己的与静态文件
  "/_next",
  "/favicon.ico",
  "/sitemap.xml",
  "/robots.txt",
  "/manifest.webmanifest",
];

/* -------------------------------------------------------------------------- */
/* 形状                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一段路径允许出现什么。
 *
 * 允许：小写拉丁字母、数字、连字符、下划线、以及**中日韩汉字**。
 * 不允许：空段、大写、空格、点、以及其余一切需要转义的字符。
 *
 * ── 为什么连汉字一起允许 ────────────────────────────────────────────────
 * 站主多半想要 `/友链`。禁掉它，这个功能就少了一半的用处 —— 而中文在 URL 里是
 * 合法的（会被百分号编码，浏览器地址栏照旧显示汉字）。
 *
 * ── 为什么禁大写 ────────────────────────────────────────────────────────
 * URL 的路径**在语义上是大小写敏感的**，而路由解析在我们这一侧要归一化。
 * 允许大写就会有两种写法指向同一个页面，于是「同一页有两个地址」——
 * 那是规范链接与缓存的麻烦，而站主看不出区别。归一化成小写更省事。
 */
const SEGMENT_PATTERN = /^[a-z0-9_-]+$|^\p{Script=Han}+$/u;

/** 一段最多多长。够长到容得下描述性的地址，短到不会撑爆索引。 */
const MAX_SEGMENT_LENGTH = 64;

/** 一条路径最多几段。 */
export const MAX_PATH_DEPTH = 3;

/** 一条路径最多多长。 */
export const MAX_PATH_LENGTH = 128;

/**
 * 检查一条地址的形状，不检查占用。不合规时返回一句给人看的话。
 *
 * 📌 与占用判据分开是刻意的：**形状错了**与**地址被占了**是两类不同的失败，
 * 而它们要给的下一步动作也不同（一个说「换个写法」，一个说「换个地址」）。
 * 合成一个函数会让后台只能显示一句话，而那句话总有一半是不适用的。
 */
export function validatePathShape(candidate: string): string | null {
  const value = candidate.trim();

  if (value === "") return "地址不能为空。";

  if (!value.startsWith("/")) return "地址需要以 / 开头。";

  if (value === "/") return "不能占用站点根地址。";

  if (value.endsWith("/")) return "地址末尾不要带 /。";

  if (value.includes("//")) return "地址里不要出现连续的两个 /。";

  if (value.length > MAX_PATH_LENGTH) {
    return `地址不能超过 ${MAX_PATH_LENGTH} 个字符。`;
  }

  const segments = value.slice(1).split("/");

  if (segments.length > MAX_PATH_DEPTH) {
    return `地址最多 ${MAX_PATH_DEPTH} 层。`;
  }

  for (const segment of segments) {
    if (!SEGMENT_PATTERN.test(segment)) {
      return `「${segment}」这一段只能用中文、小写字母、数字、连字符与下划线。`;
    }

    if (segment.length > MAX_SEGMENT_LENGTH) {
      return `「${segment}」这一段太长了，最多 ${MAX_SEGMENT_LENGTH} 个字符。`;
    }
  }

  // 留着 `[...x]` 这类写法会在路由解析那一层被当成动态段，而这个功能不打算支持它。
  if (segments.some((segment) => segment.startsWith("["))) {
    return "地址里不能出现方括号。";
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* 占用                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 把一条路由模式切成段。
 *
 * `[slug]` 这样的动态段记成 `null` —— 它匹配任意一段。
 */
function segmentsOf(pattern: string): (string | null)[] {
  if (pattern === "/") return [];

  return pattern
    .split("/")
    .slice(1)
    .map((segment) => (segment.startsWith("[") ? null : segment.toLowerCase()));
}

/**
 * 一条候选地址会不会与一条已有路由撞上。
 *
 * ⚠️ **三个方向都要查**，少一个就漏：
 *
 *   1. **一样** —— `/essays` 对 `/essays`。
 *   2. **候选是它的祖先** —— 候选 `/posts`、已有 `/posts/[slug]`。此时
 *      `/posts` 自己就是被占的（`SITE_ROUTES` 里有它），所以这一条其实被第 1 条
 *      覆盖了 —— **但只在「祖先自己也是页面」时才如此**。已有的
 *      `/essays/topic/[slug]` 对候选 `/essays/topic/x` 是第 3 条。
 *   3. **候选落在它的地址空间里** —— 候选 `/posts/hello`、已有 `/posts/[slug]`。
 *      这一条最容易漏：候选取了一个看起来没被用的地址，而它其实被一条动态路由
 *      接住了。表现是**站主的页面永远打不开**（先被那个动态路由接走、然后查库
 *      查不到、返回 404），而两边的配置看起来都没错。
 *
 * 反过来「已有是候选的祖先」**不算撞** —— 已有 `/posts` 是页面，候选 `/posts/foo`
 * 是它下面的另一条地址。那件事是不是合法由第 3 条决定（`/posts/[slug]` 存在时它
 * 就被占了），不由「祖先是个页面」决定。
 */
export function collidesWith(candidate: string, pattern: string): boolean {
  const a = segmentsOf(candidate);
  const b = segmentsOf(pattern);

  if (a.length !== b.length) return false;

  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];

    // `[slug]` 那一侧匹配任意一段。
    if (right === null) continue;
    if (left !== right) return false;
  }

  return true;
}

/**
 * 当前占用的全部模式 —— 代码注册的页面 + 系统保留的前缀。
 *
 * ⚠️ **不包含各槽位当前配的值。** 那是「谁占着这个槽」的答案，而这里是「代码占了
 * 哪些地址」的答案。两者混在一起会让「槽位 A 改了地址之后，它对 B 的占用要不要
 * 跟着变」变成一个有歧义的问题 —— 而调用方（`checkPathAvailability`）显式地把
 * 槽位当前的值得传进来，那件事就不需要猜。
 */
export function codepaths(): string[] {
  return [
    ...(Object.keys(SITE_ROUTES) as SiteRoute[]).filter(
      (route) => route !== CUSTOM_PATH_ROUTE,
    ),
    ...RESERVED_PREFIXES,
  ];
}

/* -------------------------------------------------------------------------- */
/* 解析                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一个地址落在哪一个槽位上。
 *
 * ⚠️ **这是一个纯函数，值由调用方传进来。** 它不认识数据库、不认识设置 ——
 * 于是「路由解析对不对」这件事可以在探针里逐条钉住，而那正是最容易出错、
 * 又最难在页面上看出来的一环（解析错了的表现是 404，看起来像「这一页还没做」）。
 *
 * ── 为什么是精确匹配 ────────────────────────────────────────────────────
 * 一条地址要么就是某个槽位当前的值，要么不是。不做前缀匹配、不做「最接近的一条」——
 * 那种模糊匹配在两条地址互为前缀时（`/links` 与 `/links/apply`，而后者是默认值）
 * 会按遍历顺序决定结果，而**顺序不是任何人写下来的决定**。
 */
export type CustomPathMatch = {
  slot: PathSlot;
  /** 槽位当前的地址 —— 已经过回退与归一。 */
  path: string;
};

/** 站主配的值，`槽位 id → 地址`。缺的键表示那个槽位用默认值。 */
export type SlotPathValues = Readonly<Record<string, string | undefined>>;

/** 一个槽位当前的地址：配过的用它，没配或配了空串的用默认值。 */
export function currentPathOf(
  slot: PathSlot,
  values: SlotPathValues = {},
): string {
  const stored = values[slot.id]?.trim() ?? "";

  return stored === "" ? slot.defaultPath : stored;
}

/**
 * 把浏览器给的 pathname 归一。
 *
 * ⚠️ **尾部斜杠要去掉** —— `/links/` 与 `/links` 在浏览器里是同一页，
 * 而 `Next` 交给页面的 `params` 是不含斜杠的，两者不归一就会有一条永远解析不到。
 */
export function normalizePathname(pathname: string): string {
  if (pathname === "/") return "/";

  const trimmed = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;

  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function matchCustomPath(
  pathname: string,
  values: SlotPathValues = {},
): CustomPathMatch | null {
  const normalized = normalizePathname(pathname);

  for (const slot of PATH_SLOTS) {
    const path = currentPathOf(slot, values);

    if (path === normalized) return { slot, path };
  }

  return null;
}

/** 全部槽位当前的地址 —— 解析与占用检查都要它。 */
export function allCurrentPaths(values: SlotPathValues = {}): string[] {
  return PATH_SLOTS.map((slot) => currentPathOf(slot, values));
}

/** 占用的问题说明。`null` 表示这条地址可用。 */
export function checkPathAvailability(
  candidate: string,
  options: {
    /** 别处的槽位当前占着哪些地址。**调用方要把它们传进来** —— 见 `codepaths()`。 */
    takenBySlots?: readonly string[];
    /** 正在改的那个槽位自己当前的值。它会从「被占」里排除掉（「改成原样」不该报冲突）。 */
    ownCurrentPath?: string;
  } = {},
): string | null {
  const shapeProblem = validatePathShape(candidate);
  if (shapeProblem) return shapeProblem;

  const value = candidate.trim();

  /*
    ⚠️ **`ownCurrentPath` 的排除要用在下面每一个判断里**，不只是第一个循环。
    第一版只在「逐段比较」那一段排除了它，第二个循环（判「落在下面」）照旧拿着
    原始数组 —— 于是「把槽位设成它自己当前的值」仍然会报「已经被占用」，
    而那正是最常见的一次保存操作。探针当场抓到了这一处。
  */
  const otherSlots = (options.takenBySlots ?? []).filter(
    (pattern) => pattern !== options.ownCurrentPath,
  );

  const taken = [...codepaths(), ...otherSlots];

  for (const pattern of taken) {
    if (!collidesWith(value, pattern)) continue;

    /*
      ⚠️ 报错里**说出那个地址**，但不区分它来自哪里。
      「被系统页面占用」与「被另一个功能占用」对站主是同一件事：换个地址。
      而把内部来源（`SITE_ROUTES` 这类名字）写进去，对他没有可操作性。
    */
    return `${value} 已经被另一个页面占用了，换一个地址。`;
  }

  /*
    与保留前缀的关系不是「相等」而是「落在下面」：`/api/foo` 不在
    `SITE_ROUTES` 里、也不是 `RESERVED_PREFIXES` 的成员，但它整个落在 `/api` 下面。
    段数不同，所以上面那个逐段比较**接不住它** —— 这一条要单独查。
  */
  for (const prefix of RESERVED_PREFIXES) {
    if (value === prefix || value.startsWith(`${prefix}/`)) {
      return `${prefix} 是系统保留的地址，不能占用。`;
    }
  }

  /*
    ⚠️ **槽位与槽位之间只判「一样」，不判「落在它下面」。**

    这一条与上面那个保留前缀的循环是**两个判据**，不是同一个写了两遍：

      保留前缀（`/api`）   **拥有一整片**地址空间 —— 落在它下面的每一个地址都属于它，
                          所以 `/api/foo` 也算被占。
      另一个槽位（`/links`） **只拥有那一个地址**。`/links/apply` 是它下面另一条
                          独立的地址，与它不冲突 —— 而 Linker 自己的两个槽位默认
                          就是这种形状（`/links` 与 `/links/apply`）。

    第一版两处用了同一条判据，于是**自己默认的两个槽位互相冲突** ——
    而那个症状是「站主什么都没改，设置页上就已经标红了」。
  */
  for (const pattern of otherSlots) {
    if (value === pattern) {
      return `${value} 已经被另一个页面占用了，换一个地址。`;
    }
  }

  return null;
}

/** 子树匹配以路径段为边界。 */
export function pathIsWithin(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}
