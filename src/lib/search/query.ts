import "server-only";

import type { SearchDocument } from "./document";
import { getIndex } from "./index";
import { normalizeKind } from "./kinds";
import type { RandomPick, SearchHit, SearchQuery, SearchResult } from "./contract";

/**
 * 搜索与「随便看看」。
 *
 * 这一层只认 `SearchDocument` 那个形状，不认识具体的 kind —— 加「成书」「专栏」时
 * 这里一行都不用改（见 `document.ts` 里那张列表）。
 */

/** 一页最多给多少条。与其它列表页一个量级。 */
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/** 摘要里命中词前后各取多少字。 */
const SNIPPET_CONTEXT = 40;

/** 摘要的总长上限。 */
const SNIPPET_LENGTH = 140;

/** 高亮词最多给几个。 */
const MAX_HIGHLIGHT_TERMS = 8;

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.floor(value), 1), MAX_LIMIT);
}

/**
 * 游标 ↔ 偏移量。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里用偏移分页，而契约层刻意不用 —— 两处的理由不同
 * ══════════════════════════════════════════════════════════════════════════
 * 契约层的 `Query.cursor` 注释里写着「刻意不是 offset」：那是给**表数据**用的，
 * 而表会有插入与删除 —— 偏移分页在数据变动时会跳行或重复。
 *
 * 搜索结果不一样：它**每次查询都重新算一遍**，而且按相关性排序 —— `score` 不是
 * 一个稳定的键（同一条内容在两次查询里的分数可以不同，取决于语料变化），所以
 * 「从某个键之后继续」这件事没有意义。偏移量是唯一说得通的语义。
 *
 * 对外仍然叫 `cursor`，因为它对调用方是**不透明的**：页面只需要把上一次拿到的那个
 * 字符串原样传回来，不需要知道它是偏移量还是别的什么。将来若换了实现，页面不用改。
 */
function cursorFrom(offset: number): string | null {
  return offset > 0 ? String(offset) : null;
}

function offsetFrom(cursor: string | null | undefined): number {
  if (cursor === null || cursor === undefined) return 0;
  const parsed = Number.parseInt(cursor, 10);
  // 坏值一律落回第一页，不报错 —— 一个被手改过的地址不该让页面 500。
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * 从正文里裁一段含命中词的摘要。
 *
 * ⚠️ 优先用**最长**的命中词去找位置：`tokenize` 会把中文切成单字与二元组，而单字
 * 几乎必然先出现（「今天天气不错」里的「今」在位置 0，而「天气」在位置 2）。按单字
 * 定位的话，裁出来的是文章开头那一段，与用户搜的词可能毫无关系。
 */
function makeSnippet(body: string, terms: readonly string[]): string | null {
  if (body === "") return null;

  const byLength = [...terms].sort((a, b) => b.length - a.length);

  let at = -1;
  for (const term of byLength) {
    const found = body.indexOf(term);
    if (found >= 0) {
      at = found;
      break;
    }
  }

  // 一个命中词都没找到：给开头一段，聊胜于无。
  if (at < 0) {
    return body.length > SNIPPET_LENGTH
      ? `${body.slice(0, SNIPPET_LENGTH)}…`
      : body;
  }

  const start = Math.max(0, at - SNIPPET_CONTEXT);
  const end = Math.min(body.length, at + SNIPPET_CONTEXT + SNIPPET_LENGTH);

  return `${start > 0 ? "…" : ""}${body.slice(start, end)}${end < body.length ? "…" : ""}`;
}

/**
 * 命中的词，供前端做高亮。
 *
 * 去重、按长度降序、取前几个。长度降序是有意的：前端做高亮时会按顺序找词，而短的
 * 词是长的词的子串（「天气」与「气」）—— 先高亮短的，长的就再也匹配不上了。
 */
function makeHighlight(terms: readonly string[]): readonly string[] | null {
  const unique = [...new Set(terms)].sort((a, b) => b.length - a.length);
  return unique.length === 0 ? null : unique.slice(0, MAX_HIGHLIGHT_TERMS);
}

/**
 * 无法识别的 kind 直接忽略。
 *
 * 取值可能来自地址栏（/search?kind=book），不可信。「可识别」的标准为索引中
 * 确实存在该类，不使用硬编码清单。硬编码清单在新增内容而忘记更新时，表现为
 * 按类型筛不出该类，看起来像索引未建好。
 *
 * 先执行别名归一：?kind=feature 与 ?kind=essay 是上线过的旧地址，分别归一到
 * page 与 article（见 kinds.ts）。归一只在入口执行一次，索引与结果只出现正式 id。
 */
function normalizeKinds(
  input: readonly string[] | undefined,
  available: ReadonlySet<string>,
): ReadonlySet<string> | null {
  if (input === undefined || input.length === 0) return null;

  const picked = [...new Set(input.map(normalizeKind))].filter((kind) =>
    available.has(kind),
  );
  return picked.length === 0 ? null : new Set(picked);
}

/**
 * 一条命中的发布时刻。
 *
 * 索引里有、原文映射里没有时给空串（只可能是重建索引那一刻两者不同步）。空串在
 * 降序里排在最末 —— 也就是「最新优先」的最后一条，这比让它插到最前面合理。
 */
function publishedOf(byId: Map<string, SearchDocument>, id: string): string {
  return byId.get(id)?.publishedAt ?? "";
}

/**
 * 认证不出的排序取值一律落回相关性。
 *
 * 与 `normalizeKinds` 同一条：值来自地址栏，不可信。区别在于这里**没有「不认就忽略」
 * 这个选项** —— 排序是必须有一个的，所以落回默认。
 */
function normalizeSort(input: string | undefined): "relevance" | "recent" {
  return input === "recent" ? "recent" : "relevance";
}

export async function search(query: SearchQuery): Promise<SearchResult> {
  const keyword = query.q.trim();

  /*
    空查询返回空结果，而不是「全部内容」。

    渲染成什么（搜索首页还是结果页）是**页面**的决定，不该由这一层替它做 ——
    返回全部内容的话，页面要先判断「用户到底搜没搜」，而那件事这里已经知道。
  */
  if (keyword === "") return { hits: [], nextCursor: null };

  const canEdit = query.canEdit === true;
  /*
    按调用方角色选择索引：公开索引不含编辑专属记录。下面的 scope 过滤保留为
    第二道保险，两道判断都留下时，单处写错不会把后台入口暴露给访客。
  */
  const { index, byId, kinds } = await getIndex({ canEdit });
  const wanted = normalizeKinds(query.kinds, kinds);

  const raw = index.search(keyword, {
    /*
      只搜标题时不传 `fields` 的默认值，而是**显式给一个只有 title 的数组**。

      MiniSearch 不给 `fields` 就是用建索引时那全部字段，所以「标题与正文」这一档
      什么都不用传 —— 但那一档必须与「认不出的取值」走到同一条路上（见 `normalizeSort`
      上面那段），而不能让两者各写一遍。
    */
    fields: query.matchScope === "title" ? ["title"] : undefined,
    /*
      ⚠️ `filter` 拿到的是结果对象（含 storeFields），所以能按 kind 与 locked 筛。

      📌 **`scope` 为什么在这里筛，而不是在建索引时就不放进去。**

      索引是**进程共用的**、按 TTL 缓存的一份 —— 它不知道这次查询是谁在问。所以
      「后台的功能词条」进得了索引，而出不了这一道门。

      这**不是**「先取回来再决定画不画」那条被禁掉的做法（受保护的正文严禁走那条路，
      见 `document.ts` 的 `locked`）：那一条防的是**内容泄漏**，而这里的词条只有一个
      名字与一个地址，后台的路由地址本身不是秘密，一个访客点进去也只会被弹回登录页。
      这里挡的是**坏链接**。

      📌 判据仍然是「要能不看就不看」，只是换了个位置：真正需要按人裁的东西（正文）
      在入口处就挖空了，而这里的取舍写在这段注释里、并且由探针钉住
      （非编辑搜不到后台词条）。
    */
    filter: (result) => {
      if (!canEdit && byId.get(result.id as string)?.scope === "editor") {
        return false;
      }

      return wanted === null || wanted.has(result.kind as string);
    },
  });

  /*
    「最新优先」在这里重排，而不是交给 MiniSearch。

    它没有「按某个字段排」的选项 —— 它只按相关度（`score`）排，而这里要的是**不看
    相关度**的另一种顺序。所以只能自己排。

    ⚠️ 这一趟**在分页之前**：先排好再切页，切出来的才真的是最新的那几条。排在切页
    之后的话，「最新优先」的第 2 页会是「按相关度排出的第 21-40 条，再按时间重排」——
    那不是任何人心里的「最新」。
  */
  const ordered =
    normalizeSort(query.sort) === "recent"
      ? [...raw].sort(
          (a, b) =>
            publishedOf(byId, b.id as string).localeCompare(
              publishedOf(byId, a.id as string),
            ),
        )
      : raw;

  const limit = clampLimit(query.limit);
  const offset = offsetFrom(query.cursor);
  const page = ordered.slice(offset, offset + limit);

  const hits: SearchHit[] = [];

  for (const result of page) {
    const doc = byId.get(result.id as string);
    // 索引里有、原文映射里没有 —— 只可能是重建索引时两者不同步。跳过而不是崩。
    if (doc === undefined) continue;

    hits.push({
      id: doc.id,
      kind: doc.kind,
      title: doc.title,
      url: doc.url,
      cover: doc.cover,
      locked: doc.locked,
      /*
        ⚠️ 付费内容**不给摘要、不给高亮** —— 这是「搜得到但看不全」的落点之一
        （另两处在建索引与结果渲染，见 `contract.ts` 的文件头）。

        它在这里而不是在渲染层：渲染层是客户端的、是「显示」的；这里是数据出库的
        地方，是「给不给」的。判断放在前面那道门，后面就不需要再记得挡一次。
      */
      /*
        入口词条同样不提供摘要，理由与上述付费内容不同。

        body 存放关键词（「gallery photos 照片 图库 图片」），makeSnippet 会在其中
        找到命中词并截取一段，结果条目旁边会出现一串形如乱码的词。

        摘要对内容回答「哪一段提到所搜的词」；入口词条无正文，该问题不成立。
        标题与地址已经提供足够信息。

        高亮保留，作用在标题上（搜「相册」时标出标题中的两个字），
        该高亮是入口排在结果中的唯一解释。
      */
      snippet:
        doc.locked || doc.entry
          ? null
          : makeSnippet(doc.body, result.terms),
      highlight: doc.locked ? null : makeHighlight(result.terms),
    });
  }

  const nextOffset = offset + page.length;
  const hasMore = nextOffset < ordered.length;

  return {
    hits,
    nextCursor: hasMore ? cursorFrom(nextOffset) : null,
  };
}

/**
 * 「随便看看」—— 随机给一条。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它只从**非付费**的那一批里抽
 * ══════════════════════════════════════════════════════════════════════════
 * 返回类型 `RandomPick` 里根本没有 `locked` 字段（见 `contract.ts`），所以这里
 * 不筛就出不来 —— 判据是「不过滤就编译不过」，而不是「记得过滤」。
 *
 * 这一条比搜索那里更要紧：搜索里付费内容出场是**有意义的**（读者要能发现它），
 * 而「随便看看」的语义是「随便打开一个」—— 抽到一个打不开的，是直接把人送到一堵
 * 墙前面。
 *
 * 目前恒有结果（站点还没有付费内容）；真到全员付费的那一天，返回 `null`，
 * 由页面决定显示什么。
 */
export async function pickRandom(): Promise<RandomPick | null> {
  const { byId } = await getIndex({ canEdit: false });

  /*
    入口词条不参与抽取。

    「随便看看」的语义为「随便打开一篇内容」。抽到「搜索」或「设置」一类入口时，
    用户会认为按钮出现故障。该功能需要内容，入口词条不属于内容。

    本条与下方 !doc.locked 是两件事，不合成为一条：后者表示「抽一个可打开的」，
    本条表示「抽一个是内容的」。
  */
  const pool = [...byId.values()].filter(
    (doc) => !doc.locked && !doc.entry,
  );
  if (pool.length === 0) return null;

  const picked = pool[Math.floor(Math.random() * pool.length)];
  if (picked === undefined) return null;

  return {
    kind: picked.kind,
    title: picked.title,
    url: picked.url,
    cover: picked.cover,
  };
}
