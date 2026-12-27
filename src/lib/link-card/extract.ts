import { safeExternalHref } from "@/lib/validation/comments";

/**
 * 从正文里找出「单独成行的地址」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这是一个纯函数，客户端与服务端都会用它
 * ══════════════════════════════════════════════════════════════════════════
 * 它不 import `server-only`、不碰数据库、不发请求 —— 只做字符串处理。这样渲染那一侧
 * （含客户端组件）与将来任何需要「这条正文里提到了哪些外链」的地方可以共用同一份判定，
 * 而不是各写一个正则。两份正则必然会在某一天对同一个输入给出不同答案，而那时「列表里
 * 显示成卡片、点进去显示成一行字」这种差别看起来像数据问题。
 *
 * ── 什么叫「单独成行」 ──────────────────────────────────────────────────
 * 一整行（去掉首尾空白之后）**只有**一个 http/https 地址，别的什么都没有。允许外面包
 * 一对尖括号（`<https://example.com>`）—— 那是 Markdown 的自动链接写法，作者写它和写
 * 裸地址是同一个意思。
 *
 * 反过来，`看看这个 https://example.com 很有意思` 里的地址**不算**：那种写法里地址是
 * 句子的一部分，把它抽出来换成一张卡片会把这句话拆断。这条规矩的用处就在这里 ——
 * 作者想挂卡片就把地址单独放一行，不想挂就写进句子里。
 *
 * ── 围栏代码块里的地址不算 ──────────────────────────────────────────────
 * 一段讲 HTTP 的代码示例里经常有一行孤零零的地址，那是**要展示的文本**，不是要抓的
 * 链接。所以 ``` 与 ~~~ 围栏内部整段跳过。
 *
 * 识别是简化的：只看围栏的字符（反引号 / 波浪号）是否配对，不检查闭合那行的长度是否
 * 不小于开启那行（CommonMark 的要求）。差别只出现在「四反引号开着、三个反引号关掉」
 * 这种畸形输入上，而那种输入在正文里出现时，Markdown 渲染本身给出的结果也不会好到
 * 哪里去 —— 值得多写的代码不多。
 */

/** 围栏的开头：最多三个前导空格 + 至少三个反引号或波浪号。 */
import { isFetchableTarget } from "./target";

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** 整行（去掉首尾空白后）只有一对可选尖括号包着的地址。 */
const BARE_URL = /^<?(https?:\/\/[^\s<>]+?)>?$/;

/**
 * 句末标点。
 *
 * 作者在地址后面写一个句号是很常见的（「详见 https://example.com/ 一文」—— 而这一条
 * 要求它单独成行时，那个句号就跟着上了行尾）。把句号当成地址的一部分会让抓取拿到一个
 * 404，而表现是**这条地址永远不显示卡片**，没有任何提示。
 *
 * 只剥这几个**绝不会出现在合法地址末尾**的字符。`/`、`#`、`%`、`)` 不在此列：前三个
 * 是地址的合法结尾，而右括号可能属于地址里的括号对（`..._(disambiguation)` 那种）。
 */
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/**
 * 一行的地址判定。不是「单独成行的地址」就返回 `null`。
 *
 * 最后那道 `safeExternalHref` 不是为了协议 —— 上面的正则已经限死了 http/https。它做的
 * 是**用真正的 URL 解析器确认这是个格式合法的地址**：`https://` 后面什么都没有、或者
 * 含未转义的空格之类，正则放得过去而解析器会拒。
 *
 * 它住在 `validation/comments.ts` 里是历史（评论作者网址是它的第一个调用点），但它就是
 * 这个项目**唯一**一份「外部地址的协议白名单」。在这里另写一个，就多了一份迟早会和它
 * 走散的判断 —— 而协议白名单走散的后果是安全性的，不只是显示。
 */
/**
 * 一整行文字是不是**恰好只是一个外部地址**。
 *
 * ⚠️ **导出是有意的** —— 前台两条渲染路径共用这一条判据。
 *
 *   文章与随笔   `ContentBody` 渲染 Lexical，判据跑在节点上（拿 `getTextContent()`）
 *   瞬息         `Markdown` 渲染 react-markdown，判据跑在段落的子节点上
 *
 * 两处各写一套的话必然漂移，而漂移的症状很难看：**同样的写法在这一边变卡片、
 * 在另一边不变**。作者会以为是自己写错了。
 */
export function standaloneUrl(line: string): string | null {
  const match = BARE_URL.exec(line.trim());
  if (!match) return null;

  return safeExternalHref(match[1].replace(TRAILING_PUNCTUATION, ""));
}

export type ExtractedBody = {
  /**
   * 去掉那些地址行之后剩下的正文。
   *
   * 行还是那些行（用 `\n` 重新拼起来），只是地址行整行不见了 —— 它们会在正文与附件
   * 之间渲染成卡片。留下的空行不合并：合了会让 Markdown 里「一个空行 = 一个段落分隔」
   * 这条规则的含义在个别输入上变掉。
   */
  text: string;

  /** 按在正文里出现的顺序。同一个地址出现两次就是两条 —— 作者写了两次。 */
  urls: string[];
};

/**
 * 把一个 hast 节点底下的文字全摊出来。
 *
 * ⚠️ 只收 `text` 与 `element` 两类子节点。

    Markdown 里能出现在段落底下的一共就那么几种（文本、`<a>`、`<strong>`、
    `<em>`、`<code>`、`<br>`），而它们的文字都在这两类里。其余（注释、doctype）
    没有文字可言，跳过是对的。

    📌 `<br>` 会得到空串 —— 软换行在 hast 里是文本里的 `\n`，不是 `<br>`，
    所以「地址 + 下一句」这种形状摊出来仍然含下一句，判据不会误判成孤行。
 */
export function hastTextOf(node: unknown): string {
  const children = (node as { children?: readonly unknown[] } | undefined)?.children;

  if (!Array.isArray(children)) return "";

  let out = "";

  for (const child of children) {
    const typed = child as { type?: string; value?: string };

    if (typed.type === "text") out += typed.value ?? "";
    else if (typed.type === "element") out += hastTextOf(child);
  }

  return out;
}

/**
 * 这一整段文字要不要变成一张链接卡片；要的话，给出那个地址。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 两条渲染路径共用**这一个**函数，不要各判各的
 * ══════════════════════════════════════════════════════════════════════════
 *   文章与随笔   `ContentBody` 渲染 Lexical，判据跑在段落节点上
 *   瞬息         `Markdown` 渲染 react-markdown，判据跑在段落的子节点上
 *
 * 两处各写一套的话必然漂移，而漂移的症状很难看：**同样的写法在这一边变卡片、
 * 在另一边不变**。作者会以为是自己写错了。
 *
 * ── 它比 `standaloneUrl()` 多一步 ──────────────────────────────────────
 * 那个函数只管**形状**（这一整行是不是一个地址、剥掉行尾标点）。这里多问一句
 * 「这个地址抓不抓得到」—— 内网地址在服务端会被 `/api/link-card` 挡下（SSRF
 * 防线），所以放它过去只会白发一次请求，然后退回一行链接。
 *
 * 📌 抓不到的那些**保持原样**（仍然是那一段文字、仍然是可以点的链接），不是
 * 变成一张空卡片。呈现上没有任何损失。
 */
export function linkCardUrlFor(text: string): string | null {
  const url = standaloneUrl(text);

  if (url === null) return null;

  try {
    return isFetchableTarget(new URL(url)) ? url : null;
  } catch {
    // 连 `URL` 都构造不出来 —— 到不了这里，`standaloneUrl` 已经验过形状。
    return null;
  }
}

/**
 * 一条链接节点的 href 能不能拿去做卡片。
 *
 * 与 `linkCardUrlFor` 的分工在输入，不在判据：
 *
 *   `linkCardUrlFor`     输入是一行正文。先要认出「整行只有一个地址」，因此会剥行尾
 *                        标点、允许一对尖括号。
 *   `linkCardUrlOfHref`  输入是链接节点上已存的地址。地址本身应当是完整的，不能剥行尾
 *                        标点（句号可能属于地址）。只做两件事：协议白名单，以及
 *                        「服务端抓不抓得到」。
 *
 * 两条最后都落到同一个 `isFetchableTarget`。少了该步，指向内网的链接会先在前台渲染
 * 成卡片，再由 `/api/link-card` 静默挡下，表现为该行先闪一下再退回普通链接。
 */
export function linkCardUrlOfHref(href: string): string | null {
  const safe = safeExternalHref(href);

  if (safe === null) return null;

  try {
    return isFetchableTarget(new URL(safe)) ? safe : null;
  } catch {
    return null;
  }
}

export function extractStandaloneUrls(content: string): ExtractedBody {
  const kept: string[] = [];
  const urls: string[] = [];

  /** 当前所处的围栏字符（`` ` `` 或 `~`），不在围栏里时是 `null`。 */
  let fence: string | null = null;

  for (const line of content.split(/\r?\n/)) {
    const marker = FENCE.exec(line);

    if (marker) {
      const char = marker[1][0];

      if (fence === null) fence = char;
      else if (fence === char) fence = null;

      kept.push(line);
      continue;
    }

    if (fence !== null) {
      kept.push(line);
      continue;
    }

    const url = standaloneUrl(line);
    if (url === null) {
      kept.push(line);
      continue;
    }

    urls.push(url);
  }

  return { text: kept.join("\n"), urls };
}

/**
 * 让「独行地址」在渲染之后真的独立成一段。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它修的是一个**回归**
 * ══════════════════════════════════════════════════════════════════════════
 * 这条判据在 Markdown 里有一个反直觉的地方。判据是「**整块**的文字恰好是一个地址」，
 * 而在 Markdown 里，
 * 单个换行**不是分段** —— 它是「软换行」：
 *
 *     一些文字
 *     https://example.com
 *     另一些文字
 *
 * 渲染出来是**一个** `<p>`（三个片段之间是一个字面的换行符，显示时被折成空格）。
 * 那个块里还有别的字，于是「整块恰好是一个地址」不成立 —— 地址不出卡片，
 * 它就那样留在文字中间。
 *
 * 而作者写那一行时的意思是「这一行是一个地址」，不是「地址要跟上下文连成一句」。
 *
 * ── 为什么是在这里补空行，而不是退回源码层去摘 ──────────────────────────
 * 那个做法（`extractStandaloneUrls`）原先用在瞬息上，它能认单换行 —— 因为它是在**源码
 * 行**上判的。但它也正是被换掉的那一个：它要求每个渲染点自己调一次、自己把地址从那一段
 * 里摘走，于是文章与随笔那边各写一遍时两套必然漂移。
 *
 * 现在把问题回到它该在的地方：**DOM 里那个地址确实独立成段吗？** 不成立就让它成立 ——
 * 补两个空行，Markdown 自然会把它分成独立的 `<p>`。下游那条扫 DOM 的路一个字都不用改，
 * 「链接卡片只在一个地方接入」这件事也保住了。
 *
 * ⚠️ 判据复用下面那个 `standaloneUrl`，不另写一份。协议白名单走散的后果是安全性的，
 * 不只是显示 —— 见它上面那段。
 */
export function isolateStandaloneUrls(content: string): string {
  const out: string[] = [];

  /** 确保上一行是空的。开头处不补（前导空行没有意义）。 */
  const ensureBlank = () => {
    if (out.length > 0 && out[out.length - 1] !== "") out.push("");
  };

  for (const line of content.split("\n")) {
    if (standaloneUrl(line) === null) {
      out.push(line);

      continue;
    }

    ensureBlank();
    out.push(line);
    // 后面也留一个空行。连着两个地址时 `ensureBlank` 会看到这个空行，不会再加一个。
    out.push("");
  }

  // 末尾多余的空行去掉 —— 它们会让渲染结果多出一个空段落。
  while (out.length > 0 && out[out.length - 1] === "") out.pop();

  return out.join("\n");
}
