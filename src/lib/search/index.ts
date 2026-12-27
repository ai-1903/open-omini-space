import "server-only";

import MiniSearch from "minisearch";

import { protectedArticleIds } from "@/lib/modules/commerce-core-seam";

import { collectEditorOnlyDocuments, collectPublicDocuments, type SearchDocument } from "./document";
import { tokenize } from "./tokenize";

/**
 * 索引的构建与缓存。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一、为什么是「进程内」而不是一个搜索服务
 * ══════════════════════════════════════════════════════════════════════════
 * 决定性的理由不是成本，是**付费内容的数据边界**：站点要加「成书」与「专栏」，
 * 而付费隐藏的内容必须「搜得到但看不全」。外挂引擎（Meilisearch 那种）会把文档
 * 正文存进它自己的索引 —— 那意味着付费正文出库、多一份副本，而「只显示作品名」
 * 只能靠在渲染时记得裁剪来保证。
 *
 * 进程内的话，付费内容的 `body` 在建索引时就是空串（见 `document.ts`），
 * 「看不全」这件事落在**索引层**，不依赖任何一处记得过滤。
 *
 * 附带的好处：零外部服务、零索引同步。六个域的写路径各挂一次推送是横切的改动，
 * 而漏挂一处不会报错，只会搜不到。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  二、什么时候重建
 * ══════════════════════════════════════════════════════════════════════════
 * 现在用一个短 TTL（下面那个常量）。取舍是清楚的：
 *
 *   · **发布之后最多 `TTL_MS` 才搜得到。** 对个人站可以接受 —— 读者不会在发布的
 *     那一秒去搜它。真要做到即时，该做的是把重建挂到实时通知那条链路上
 *     （内容变更时发一个事件，这边收到就作废缓存），而那是另一件事。
 *   · **为什么不做「每次查询都重建」**：几百篇的语料每次重建要几秒，而搜索是
 *     高频动作。那等于把「发布延迟」换成「每次搜索都慢」，方向反了。
 *
 * ⚠️ 缓存里同时留着 `documents`（原文），而不只是 MiniSearch 实例 —— 摘要要从
 * 原文里裁，而索引里没有原文（它存的是 token 与倒排，不是文档内容）。
 */

/** 索引多久重建一次。 */
const TTL_MS = 60_000;

type Cached = {
  index: MiniSearch<SearchDocument>;
  /** id → 原文档。裁摘要用它。 */
  byId: Map<string, SearchDocument>;
  /**
   * 索引里**实际有**哪些 kind。
   *
   * ⚠️ 它是「按类型筛」的权威来源，不是一份硬编码的清单。硬编码的话，加了「成书」
   * 而忘记更新那份清单，表现是「按类型筛的时候永远筛不出成书」—— 那看起来像索引
   * 没建好，而不像筛选写错了。从索引里现收，加一种内容就自动出现在这里。
   */
  kinds: ReadonlySet<string>;
  builtAt: number;
};

/** 索引模式：公开索引只含公开记录，编辑索引另含后台入口与未发布内容。 */
type IndexMode = "public" | "editor";

type CachedEntry = { key: string; value: Cached };
type PendingEntry = { key: string; value: Promise<Cached> };

const caches: Record<IndexMode, CachedEntry | null> = { public: null, editor: null };
const building: Record<IndexMode, PendingEntry | null> = { public: null, editor: null };
let generation = 0;

/** 由请求参数决定使用哪一个索引。缺省为公开索引，方向偏保守。 */
function modeOf(options?: { canEdit?: boolean }): IndexMode {
  return options?.canEdit === true ? "editor" : "public";
}

/**
 * 拼写容错：**只给够长的英文词开**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不是 `fuzzy: 0.2` 一个数了事
 * ══════════════════════════════════════════════════════════════════════════
 * 一个全局的容错比例看起来也能work —— `tokenize` 切出来的中文 token 只有单字与
 * 二元组两种长度，而 `round(0.2 × 2) = 0`，所以容错「自然」落不到中文头上。
 *
 * 但那是**算出来的巧合，不是判据**。它依赖三件事同时成立：容错比例是 0.2、中文
 * token 不超过两个字符、以及 MiniSearch 用四舍五入算编辑距离。三者里任何一个变了
 * （比如为了让长单词的换位错误也能容错而调高比例），中文就会**静默地**开始互相
 * 容错 —— 而中文的「错别字」是**音近或形近的另一个字**，不是拼写错误。让「天气」
 * 容错到「天天」「气不」，带回来的是一批只共享了半个词的条目。
 *
 * 所以判据写成判据本身：**这个 token 是不是一个英文（或数字）词**。中文 token 由
 * `tokenize` 保证只含 CJK 字符，这里直接按「全是拉丁字母或数字」认。
 *
 * ── 四条边界，逐条的理由 ────────────────────────────────────────────────
 * 1. **`FALSE` 而不是 0。** MiniSearch 认 `false` 为「这个词不做容错」。写 0 也行，
 *    但 0 读起来像「容错半径是 0」，而 `false` 读起来是「不适用」—— 这两件事在这里
 *    不一样：数字那条路上还有 `maxFuzzy` 之类的参数在参与。
 * 2. **短词不容错（`MIN_LATIN_LENGTH`）。** 三四个字母的英文词，改一个字母就是
 *    另一个合法的常用词（`the` / `she`、`cat` / `car`）。对那些词，容错换来的不是
 *    「拼错了也能找到」，而是「搜什么都有一堆噪音」。
 * 3. **比例取四分之一。** 一个六字母的词允许两处编辑 —— 那刚好够兜住**换位**错误
 *    （`dokcer` 之于 `docker`）：Levenshtein 里一次换位算两次编辑，而换位是英文
 *    手打里最常见的错误之一。取 0.2 的话六字母只允许一处，换位就漏了。
 * 4. **上限由 `maxFuzzy` 压到 2。** 比例是跟着词长涨的，而长词上编辑距离变大只会
 *    把一批不相干的词拉进来（20 个字母的词允许 5 处编辑，那已经不是同一个词了），
 *    同时模糊匹配本身是这一层最贵的操作。封在 2 上，长词的收益不再增长。
 *
 * 📌 与 `prefix` 一起开着不冲突：前缀是「词没打完」，容错是「词打错了」，两者各自
 * 按 `weights` 折算分数（MiniSearch 默认模糊比前缀低），精确命中仍然排在最前。
 */
const MIN_LATIN_LENGTH = 4;
const FUZZY_RATIO = 0.25;
const MAX_FUZZY = 2;

/**
 * 全是拉丁字母或数字 —— 也就是 `tokenize` 给英文段切出来的形状。
 *
 * ⚠️ `i` 标志不是可有可无的。`tokenize` 会把输入压成小写，所以**在正常那条路上**
 * 大写永远不会走到这里。但那意味着这条规则的正确性挂在另一个文件的实现细节上：
 * 哪天 `tokenize` 改成保留大小写，容错会对所有以大写开头的英文词**静默失效** ——
 * 而英文查询里首字母大写是常事（`Postgres`）。加一个标志，这一条依赖就没了。
 */
const LATIN_TERM = /^[0-9a-z]+$/i;

/**
 * 这个词该容错到什么程度（`false` = 不容错）。
 *
 * ⚠️ 它是传给 MiniSearch 的**函数形式**选项，每次查询对每个词调一次 —— 所以它必须
 * 是纯的、且便宜。两条正则/长度判断，没有别的。
 *
 * 📌 导出它是**给探针用的**（`scripts/probe-search.ts`）。这条规则错了不会报错，
 * 只会让某些词悄悄多带一批噪音 —— 而噪音在结果页上看起来就像「这个站的内容相关性
 * 一般」，不像功能坏了。所以判据要能被单独喂输入，而不是只能从搜索结果的条数上反推。
 * 与 `lib/sso-entry.ts` 的 `decideSsoEntry` 导出给探针是同一条做法。
 */
export function fuzzyFor(term: string): number | false {
  if (!LATIN_TERM.test(term)) return false;
  if (term.length < MIN_LATIN_LENGTH) return false;

  return FUZZY_RATIO;
}

function build(documents: SearchDocument[]): Cached {
  const index = new MiniSearch<SearchDocument>({
    idField: "id",
    /*
      ⚠️ **只有这两个字段参与检索**，而 `storeFields` 是另一回事 —— 后者决定命中
      之后哪些字段跟着回来。`body` 刻意**不在** `storeFields` 里：它只用来建索引，
      结果里给的是从原文裁出来的 `snippet`。把整段正文塞进每一条结果，等于每次搜索
      都把全站正文传一遍。
    */
    fields: ["title", "body"],
    storeFields: ["kind", "title", "url", "cover", "locked", "publishedAt"],

    // 索引期与查询期用**同一个** tokenizer。两边粒度不同的话 token 对不上，
    // 表现是静默搜不到 —— 见 `tokenize.ts` 的文件头。
    tokenize,
    searchOptions: {
      tokenize,
      /*
        前缀匹配。中文用不上（二元组已经覆盖了子串），但英文关键词需要 ——
        搜「next」要能命中「nextjs」，而那在个人站里是常见的（技术文章多）。
      */
      prefix: true,
      /*
        拼写容错。规则与那四条边界写在 `fuzzyFor` 上面 —— 一句话是：
        **只给够长的英文词开，中文一个都不开**。
      */
      fuzzy: fuzzyFor,
      maxFuzzy: MAX_FUZZY,
      /*
        标题权重是正文的两倍。这不是调参调出来的：标题命中几乎总是比正文命中更相关，
        而正文里提到一个词的次数天然比标题多 —— 不加权的话，一篇正文里提了十次某个词
        的文章会压过标题就叫那个词的文章。
      */
      boost: { title: 2 },
    },
  });

  index.addAll(documents);

  return {
    index,
    byId: new Map(documents.map((doc) => [doc.id, doc])),
    kinds: new Set(documents.map((doc) => doc.kind)),
    builtAt: Date.now(),
  };
}

export function invalidateIndex(): void {
  generation += 1;
  caches.public = null;
  caches.editor = null;
}

export async function rebuildIndex(): Promise<{ documents: number; ms: number }> {
  const started = Date.now();
  invalidateIndex();
  const [, editor] = await Promise.all([getIndex(), getIndex({ canEdit: true })]);
  return { documents: editor.byId.size, ms: Date.now() - started };
}

export async function getIndexStatus(): Promise<{
  documents: number;
  builtAt: number | null;
  kinds: string[];
}> {
  const current = await getIndex({ canEdit: true });
  return {
    documents: current.byId.size,
    builtAt: current.builtAt,
    kinds: [...current.kinds].sort(),
  };
}

function maskProtectedDocuments(documents: SearchDocument[], protectedIds: Set<string>, maskAllArticles: boolean) {
  return documents.map((doc) => protectedIds.has(doc.id) || (maskAllArticles && doc.id.startsWith("article:"))
    ? { ...doc, body: "", locked: true }
    : doc);
}

export async function getIndex(options: { canEdit?: boolean } = {}): Promise<Cached> {
  const mode = modeOf(options);
  const protectedIds = await protectedArticleIds();
  const revision = generation;
  const key = `${revision}:${[...protectedIds].join(",")}`;

  const cached = caches[mode];
  if (cached?.key === key && Date.now() - cached.value.builtAt < TTL_MS) return cached.value;

  const pending = building[mode];
  if (pending?.key === key) return pending.value;

  const value = (async () => {
    const publicDocuments = await collectPublicDocuments();
    const documents = mode === "editor"
      ? [...publicDocuments, ...(await collectEditorOnlyDocuments())]
      : publicDocuments;

    // 权益变化跨进程生效。构建期间有变更时，先只索引文章标题且不写回缓存。
    const latest = await protectedArticleIds();
    const stable = generation === revision && `${[...latest].join(",")}` === `${[...protectedIds].join(",")}`;
    const next = build(maskProtectedDocuments(documents, protectedIds, !stable));
    if (stable) caches[mode] = { key, value: next };
    return next;
  })();

  building[mode] = { key, value };
  try {
    return await value;
  } finally {
    if (building[mode]?.value === value) building[mode] = null;
  }
}
