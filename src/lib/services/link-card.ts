import "server-only";

import { inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { media } from "@/lib/db/schema";
import { lexicalToPlainText } from "@/lib/lexical/project";
import { searchPublishedArticles } from "@/lib/services/articles";
import { listAllEssaysWithTopics } from "@/lib/services/essays";
import { listAllMoments } from "@/lib/services/moments";

/**
 * 链接卡片的选择器：按标题/正文搜站内内容。
 *
 *  权限语义：服务层不证明身份。调用方（`actions/link-card.ts`）必须自身
 * 先过 `requireEditor()`；此处只负责查询与投影，不读会话、不做鉴权。
 *
 *  为什么是三种来源归一，而不是三个接口
 * 选择器要的是「一个能搜、能选、点了就插卡片」的列表。分成三个接口的话，该
 * 组件要自行拼三个列表、自行排序、自行处理「某一种无结果」的情形，而三件事与
 * 「链接卡片」毫无关系。
 *
 * 归一之后，将来多一种可被引用的内容只是在此处加一路，选择器与卡片本身
 * 一个字都不用改。`source` 字段就是该扩展点。
 *
 * ── 从 action 搬到此处的原因 
 * 此段查询原先写在 action 里，为了给三种来源解析封面而直接用了 `db` 与 drizzle。
 * `check:api` 的 R-008 把「动作层直接写 SQL」判为违规：动作层应当只有
 * 「鉴权、校验入参、委托服务」该薄壳层。搬过来之后 SQL 只存在于服务层，
 * action 里剩余的 `requireEditor()` 才是其全部内容。
 *
 *   每种的搜法不一样，该做法是有意的
 * · 文章有 `searchPublishedArticles` 该现成的服务。
 * · 随笔与瞬息无对应的检索服务 —— 此处拉全量再过滤。对一个个人站点来说
 *   此即几十行的事，为其写两条 SQL 检索的收益还不如其带来的维护面。
 *
 *  但该取舍有前提：该撑不到内容量很大的时候。等随笔上千篇，此处要换成
 * 真正的检索。写在此处是为了让将来需要时，改动点一眼可见。
 */

export type LinkCardSource = "article" | "essay" | "moment";

export type LinkCardTarget = {
  source: LinkCardSource;
  id: string;
  /** 站内相对地址。卡片直接用该，不再拼一次。 */
  url: string;
  title: string;
  description: string | null;
  cover: string | null;
  /**
   * 三项计数。
   *
   *  `null` 表示「该项无」，不是 0。文章无点赞数、瞬息无摘要 ——
   * 显示成 0 是在说「此篇没人赞过」，而真相是「该数本文不知道」。
   */
  views: number | null;
  likes: number | null;
  comments: number | null;
};

/** 每种来源最多给此么多条。选择器是个弹窗，滚不到底的列表无意义。 */
const PER_SOURCE_LIMIT = 8;

/** 摘要截断长度。该进的是卡片上该行小字。 */
const EXCERPT_LIMIT = 120;

function clip(text: string, limit = EXCERPT_LIMIT): string {
  const flat = text.replace(/\s+/g, " ").trim();

  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`;
}

/**
 * 把一组 media id 换成公开地址。
 *
 * 一次 `inArray` 查完，不是每条查一次 —— 后者在列表上是 N+1，而此处有三种来源
 * 各自都要封面。
 */
async function resolveCovers(
  ids: readonly (string | null)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];

  if (wanted.length === 0) return new Map();

  const rows = await db
    .select({ id: media.id, url: media.url })
    .from(media)
    .where(inArray(media.id, wanted));

  return new Map(rows.map((row) => [row.id, row.url]));
}

/**
 * 按关键词搜索可被链接卡片引用的站内内容。
 *
 * 空串（或只有空白）表示「不过滤」，三种来源各取最多 `PER_SOURCE_LIMIT` 条。
 * 返回顺序是文章、随笔、瞬息，每种内部沿用各自服务给出的顺序。
 *
 *  只返回已发布的文章与随笔：卡片是给读者点的，指向草稿的卡片点开是 404，
 * 而作者在编辑器里看到的是一张正常卡片，不会意识到有什么不对。瞬息本身无草稿态。
 */
export async function searchLinkCardTargets(
  query: string,
): Promise<LinkCardTarget[]> {
  const needle = query.trim().toLowerCase();
  const matches = (text: string) =>
    needle === "" || text.toLowerCase().includes(needle);

  const [articles, essays, moments] = await Promise.all([
    searchPublishedArticles(query, null),
    listAllEssaysWithTopics(),
    listAllMoments(),
  ]);

  /*
     只有文章有封面外键。随笔表里无 `coverMediaId` 该列，瞬息也无 ——
    所以 `resolveCovers` 只收文章的 id，另外两种来源的封面一律是 null。
  */
  const covers = await resolveCovers(articles.map((row) => row.coverMediaId));

  const targets: LinkCardTarget[] = [];

  for (const row of articles) {
    if (targets.filter((t) => t.source === "article").length >= PER_SOURCE_LIMIT) {
      break;
    }

    targets.push({
      source: "article",
      id: row.id,
      url: `/posts/${row.slug}`,
      title: row.title,
      description: row.excerpt === null ? null : clip(row.excerpt),
      cover: row.coverMediaId ? (covers.get(row.coverMediaId) ?? null) : null,
      views: row.viewCount,
      likes: null,
      comments: null,
    });
  }

  for (const row of essays) {
    /*
       随笔的草稿不进选择器。

      卡片是给读者点的，指到一篇还没发布的随笔上，读者看到的是 404 —— 而作者
      在编辑器里看到的是一张正常的卡片，不会意识到有什么不对。
    */
    if (row.status !== "published") continue;
    if (!matches(row.title)) continue;
    if (targets.filter((t) => t.source === "essay").length >= PER_SOURCE_LIMIT) {
      break;
    }

    /*
       随笔无摘要列，也无封面与计数。

      摘要从正文里现取 —— 存的是 Lexical，先投影成纯文本再截。不走
      `bodyToMarkdown` 是因为卡片上该行小字不需要排版，而 Markdown 会带出
      `##`、`` 等记号。
    */
    const plain = lexicalToPlainText(row.content);

    targets.push({
      source: "essay",
      id: row.id,
      url: `/essays/${row.slug}`,
      title: row.title,
      description: plain.trim() === "" ? null : clip(plain),
      cover: null,
      views: null,
      likes: null,
      comments: null,
    });
  }

  for (const row of moments) {
    /*
      瞬息无标题 —— 正文就是内容本身。所以拿正文的首行当标题、其余当摘要，
      与 `moment-card.tsx` 上的显示口径一致。
    */
    if (!matches(row.content)) continue;
    if (targets.filter((t) => t.source === "moment").length >= PER_SOURCE_LIMIT) {
      break;
    }

    const [firstLine, ...rest] = row.content.split("\n");
    const title = clip(firstLine ?? "", 60);

    targets.push({
      source: "moment",
      id: row.id,
      url: `/trice/${row.id}`,
      title: title === "" ? "一条瞬息" : title,
      description: rest.join(" ").trim() === "" ? null : clip(rest.join(" ")),
      cover: null,
      views: row.viewCount,
      likes: row.likeCount,
      comments: null,
    });
  }

  return targets;
}
