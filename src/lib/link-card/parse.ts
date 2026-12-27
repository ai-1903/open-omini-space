import { safeExternalHref } from "@/lib/validation/comments";
import type { LinkCard } from "@/lib/link-card/types";

/**
 * 一份 HTML → 一张卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它单独一个文件，而且是一个**纯函数**
 * ══════════════════════════════════════════════════════════════════════════
 * 两件事凑在一起：这一段是整条路上最容易出错的地方（别人页面的 HTML 长什么样不由我们
 * 决定），而它又是最难在浏览器里看清的 —— 一个被解成乱码的标题，看起来像那个站自己的
 * 问题。
 *
 * 所以把它从 `fetch.ts` 里拆出来：不 import `server-only`、不发请求、不碰 Node 的模块，
 * 于是 `scripts/probe-link-card.ts` 能拿一串写死的 HTML 直接喂它。网络那一侧（重定向、
 * 超时、大小上限、编码猜测）留在 `fetch.ts` 里，那部分要测就得起服务器，而**这一段的
 * 输入输出全是字符串，测起来是免费的**。
 *
 * ── 没有引 HTML 解析库 ──────────────────────────────────────────────────
 * 要的东西只有四样（标题、描述、og:image、图标），全都在 `<head>` 里，各是一个标签的
 * 属性。为了这个引一个几十 KB 的 DOM 实现，换来的是「多一个要跟着 Next 版本升级的依赖」。
 * 正则在这里的**已知边界**写在每个函数上（不认 `<meta>` 里的 `>`、不处理属性里的 HTML
 * 实体转义），而它们的表现都是「那一条取不到」，不是「取到了一个错的」。
 */

/** 标题的长度上限。截断是唯一不需要解释「多长算合理」的处理。 */
const MAX_TITLE = 300;

/** 摘要的长度上限。 */
const MAX_DESCRIPTION = 500;

/**
 * 一个标签里的属性。
 *
 * HTML 的属性值可以不带引号，可以带单引号或双引号 —— 三种都要认，因为「不带引号的
 * `content=foo`」在压缩过的页面里很常见，只认双引号的话那一条会被静默跳过。
 *
 * 键统一转小写：HTML 属性名不区分大小写，而 `<META PROPERTY=...>` 是合法的。
 *
 * ⚠️ 已知边界：属性值里出现 `>`（`content="a > b"`）时，调用方切出来的那个标签本身就
 * 已经在 `>` 处断了，那一条属性会读成 `"a`。结果是那个值短了一截，不是取到别的字段。
 */
export function parseAttributes(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {};

  const pattern =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/g;

  for (const match of tag.matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  }

  return attributes;
}

/**
 * 实体解码。
 *
 * 标题里带 `&amp;`、`&#39;` 极其常见（WordPress 系几乎全是），不解的话卡片上就会原样
 * 显示 `&amp;`。命名实体只列了真正会出现的几个 —— 完整那两千多个的名单在这里不值得，
 * 认不出来的一律原样留下，而原样留下是**看得见**的（不会静默变成别的东西）。
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  middot: "·",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  laquo: "«",
  raquo: "»",
};

export function decodeEntities(value: string): string {
  return value.replace(
    /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g,
    (whole, body: string) => {
      if (body.startsWith("#")) {
        const hex = body[1] === "x" || body[1] === "X";
        const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);

        // 代理区（0xD800–0xDFFF）不是一个码点，fromCodePoint 会抛。非法码点原样留下。
        const valid =
          Number.isFinite(code) &&
          code > 0 &&
          code <= 0x10ffff &&
          (code < 0xd800 || code > 0xdfff);

        return valid ? String.fromCodePoint(code) : whole;
      }

      return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
    },
  );
}

/**
 * 只要 `<head>`。
 *
 * 正文里也可能有 `<meta property="og:title">`（比如一段被引用的 HTML 代码），而 `<head>`
 * 之外的那些不是这个页面的元数据。找不到 `</head>` 就退到整份文档 —— 有些站点的 HTML
 * 残缺得连它都没有，那种时候整份扫一遍总比什么都不给强。
 */
export function headOf(html: string): string {
  const end = html.search(/<\/head\s*>/i);
  return end === -1 ? html : html.slice(0, end);
}

/**
 * 把卡片里的地址解析成绝对地址。
 *
 * 相对地址在真实页面里是常态（`og:image="/cover.png"`），而它是相对于**最终**地址解析
 * 的，不是最初那个 —— 经过一次跳转之后，两处的相对路径指向的东西不一样。
 *
 * 解析结果仍要走 `safeExternalHref`：协议白名单不该因为「这是别人页面里写的」就放宽。
 * 一个 `data:` 或 `javascript:` 的 og:image 会被渲染成 `null`（不显示图），而不是拒绝
 * 整张卡片。
 */
function resolveAsset(raw: string | undefined, base: URL): string | null {
  if (!raw) return null;

  try {
    return safeExternalHref(new URL(raw.trim(), base).href);
  } catch {
    return null;
  }
}

/**
 * 取值优先级按「谁更可能是给人看的」排：
 *
 *   标题   og:title → twitter:title → `<title>`
 *   摘要   og:description → twitter:description → meta[name=description]
 *   图     og:image → twitter:image
 *
 * `og:` 排在最前是因为它**就是为这件事准备的**：站点作者写它的时候，想的就是「别人把
 * 我的链接贴出来时显示什么」。`<title>` 常常带着「| 站点名」这种给浏览器标签页用的后缀。
 */
export function parseCard(html: string, finalUrl: URL): LinkCard {
  const head = headOf(html);

  const meta = new Map<string, string>();
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes = parseAttributes(tag);
    const key = (attributes.property ?? attributes.name ?? "").trim().toLowerCase();
    const content = attributes.content;

    // 先出现的先赢：页面上重复声明同一个 property 时，靠前的那条是作者写的。
    if (key !== "" && content !== undefined && !meta.has(key)) {
      meta.set(key, content);
    }
  }

  const rawTitle =
    meta.get("og:title") ??
    meta.get("twitter:title") ??
    decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? "");

  const rawDescription =
    meta.get("og:description") ??
    meta.get("twitter:description") ??
    meta.get("description") ??
    "";

  /*
    站点图标。

    先找 `<link rel="icon">` 一族（`rel` 里含 `icon` 就算 —— `shortcut icon`、
    `apple-touch-icon` 都落在这一条上），找不到就退回同源的 `/favicon.ico` —— 那是浏览器
    自己也会去试的约定地址。

    退回的那一个**不做请求验证**（那会多一次出站抓取），所以它可能 404，表现是卡片上那个
    小图标位置空着。那是可接受的：一个有可能是空位的图标位，好过为了确认它而每次多打一次
    对方的服务器。
  */
  const iconHref = (head.match(/<link\b[^>]*>/gi) ?? [])
    .map(parseAttributes)
    .find((attributes) => /\bicon\b/i.test(attributes.rel ?? ""))?.href;

  return {
    url: finalUrl.href,
    title: decodeEntities(rawTitle).trim().slice(0, MAX_TITLE),
    description: decodeEntities(rawDescription)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_DESCRIPTION),
    siteName: decodeEntities(meta.get("og:site_name") ?? "")
      .trim()
      .slice(0, MAX_TITLE),
    image: resolveAsset(meta.get("og:image") ?? meta.get("twitter:image"), finalUrl),
    icon: resolveAsset(iconHref, finalUrl) ?? resolveAsset("/favicon.ico", finalUrl),
  };
}
