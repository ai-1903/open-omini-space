import "dotenv/config";
import "server-only";

import { and, eq, like, sql } from "drizzle-orm";

import { list } from "@/lib/data";
import { GALLERY_INDEX_LIMIT } from "@/lib/data/adapters";
import { GALLERY_PHOTO, TRAVEL_RECORD_SUMMARY } from "@/lib/data/collections";
import { db } from "@/lib/db";
import {
  articles,
  essays,
  galleryPhotos,
  linkerLinks,
  liveTexts,
  moments,
  musicTracks,
  romanceEntries,
  travelTracks,
} from "@/lib/db/schema";
import { collectAppPageEntries } from "@/lib/search/apps";
import { PUBLIC_FEATURES, editorFeatures, settingsEntries } from "@/lib/search/features";
import { fuzzyFor, getIndex, invalidateIndex } from "@/lib/search/index";
import {
  SEARCH_KINDS,
  SEARCH_KIND_ORDER,
  labelOfKind,
  normalizeKind,
  orderedKinds,
} from "@/lib/search/kinds";
import { pickRandom, search } from "@/lib/search/query";
import { tokenize } from "@/lib/search/tokenize";
import { GROUPS, SECTIONS } from "@/lib/settings/registry";
import { SITE_ROUTES } from "@/lib/site-routes";

/**
 * 搜索的探针。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这个探针是**必须**的
 * ══════════════════════════════════════════════════════════════════════════
 * 搜索的失败方式是**静默**的。分词写错、字段配错、索引没建全 —— 这三种都不会让
 * 页面报错，只是「某些词搜不到」。而那看起来像「站里没有这篇」，不像功能坏了。
 *
 * 所以这里的断言不是「搜索返回了 200」，是**「这批已知的词必须命中这几条已知的
 * 内容」**。那才抓得住它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  夹具的形态是刻意的
 * ══════════════════════════════════════════════════════════════════════════
 * 每一类内容里的词都专门挑了不同的分词情形：
 *
 *   · 「天气」是词中段的**二元组**（「今天的天气不错」里它不挨着边界）
 *   · 「青瓷」跨了「青花瓷器」的两个字，而不是一个现成的词
 *   · 「营」是**单字** —— 只做二元组的话它一个 token 都产生不出来
 *
 * ⚠️ 前缀固定（`probe-search-`），每次跑用同一批名字。带时间戳的话，上一次崩在
 * 半路留下的行既清不掉也数不到，「残留为 0」对它们会永远为真。
 */

const PREFIX = "probe-search-";

let pass = 0;
let fail = 0;

function check(label: string, ok: boolean, detail?: string): void {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.error(`  ✗ ${label}${detail === undefined ? "" : `\n      ${detail}`}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

type SweepCounts = {
  articles: number;
  essays: number;
  moments: number;
  travel: number;
  romance: number;
  music: number;
  liveText: number;
  linker: number;
};

/** 清掉本次夹具，并数一遍残留。 */
async function sweep(): Promise<SweepCounts> {
  await db.delete(articles).where(like(articles.slug, `${PREFIX}%`));
  await db.delete(essays).where(like(essays.slug, `${PREFIX}%`));
  await db.delete(moments).where(like(moments.content, `${PREFIX}%`));
  await db.delete(travelTracks).where(like(travelTracks.title, `${PREFIX}%`));
  await db
    .delete(romanceEntries)
    .where(like(romanceEntries.title, `${PREFIX}%`));
  await db.delete(musicTracks).where(like(musicTracks.title, `${PREFIX}%`));
  await db.delete(liveTexts).where(like(liveTexts.content, `${PREFIX}%`));
  await db.delete(linkerLinks).where(like(linkerLinks.name, `${PREFIX}%`));

  const [row] = await db
    .select({
      articles: sql<number>`(select count(*) from ${articles} where ${articles.slug} like ${`${PREFIX}%`})::int`,
      essays: sql<number>`(select count(*) from ${essays} where ${essays.slug} like ${`${PREFIX}%`})::int`,
      moments: sql<number>`(select count(*) from ${moments} where ${moments.content} like ${`${PREFIX}%`})::int`,
      travel: sql<number>`(select count(*) from ${travelTracks} where ${travelTracks.title} like ${`${PREFIX}%`})::int`,
      romance: sql<number>`(select count(*) from ${romanceEntries} where ${romanceEntries.title} like ${`${PREFIX}%`})::int`,
      music: sql<number>`(select count(*) from ${musicTracks} where ${musicTracks.title} like ${`${PREFIX}%`})::int`,
      liveText: sql<number>`(select count(*) from ${liveTexts} where ${liveTexts.content} like ${`${PREFIX}%`})::int`,
      linker: sql<number>`(select count(*) from ${linkerLinks} where ${linkerLinks.name} like ${`${PREFIX}%`})::int`,
    })
    .from(sql`(select 1) as t`);

  return (
    row ?? {
      articles: 0,
      essays: 0,
      moments: 0,
      travel: 0,
      romance: 0,
      music: 0,
      liveText: 0,
      linker: 0,
    }
  );
}

let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("\n⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

async function main(): Promise<void> {
  /* ======================================================================= */
  section("0. 分词本身（纯函数，不碰库）");
  /* ======================================================================= */

  check(
    "「天气」切成一个 token（这是中文搜索能不能用的根）",
    tokenize("今天的天气不错").includes("天气"),
    JSON.stringify(tokenize("今天的天气不错")),
  );
  /*
    ⚠️ 这一条断言的是**设计**，不是「一切都能切成词」。

    「青瓷」**不在**「青花瓷器」的相邻二元组里 —— 二元组只取相邻两个字（青花、花瓷、
    瓷器），跨一个字的组合不在其中。那是刻意的：把跨字组合也加进去的话，token 数会
    平方增长，而收益很小。

    那「青瓷」这样的查询怎么还能搜到？靠**单字**：「青」与「瓷」都在索引里，查询
    切出来的也正是这两个字，于是命中。这正是「单字必须留」那条规则在撑的东西 ——
    它看着像冗余，其实是跨字查询唯一的通路。

    端到端的那一半在第 2 节（搜「青瓷」必须命中那篇随笔）。
  */
  check(
    "相邻二元组不覆盖跨字组合，跨字查询由单字兜住",
    !tokenize("青花瓷器").includes("青瓷") &&
      tokenize("青花瓷器").includes("青") &&
      tokenize("青花瓷器").includes("瓷"),
    JSON.stringify(tokenize("青花瓷器")),
  );
  check(
    "单字「营」在（只做二元组的话它一个 token 都产生不出来）",
    tokenize("去露营").includes("营"),
  );
  check("英文与数字各自成词", tokenize("Next.js 16").includes("next") && tokenize("Next.js 16").includes("16"));
  check("标点不会打断中文词", tokenize("天气，不错。").includes("天气"));

  /* ======================================================================= */
  section("0.5 类型表（纯函数，不碰库）");

  check(
    "类型表为九项，且不含「全部」",
    SEARCH_KINDS.length === 9 && SEARCH_KIND_ORDER.length === 9,
    `${SEARCH_KINDS.length} 项`,
  );
  check(
    "类型 id 与顺序表一致",
    SEARCH_KIND_ORDER.join() === SEARCH_KINDS.map((kind) => kind.id).join(),
  );
  check(
    "?kind=feature 归一到 page",
    normalizeKind("feature") === "page",
    normalizeKind("feature"),
  );
  check(
    "?kind=essay 归一到 article",
    normalizeKind("essay") === "article",
    normalizeKind("essay"),
  );
  check("未知类型原样返回", normalizeKind("book") === "book");
  check(
    "中文名从类型表派生，未知类型原样返回",
    labelOfKind("travel") === "旅迹" && labelOfKind("unknown") === "unknown",
  );
  check(
    "orderedKinds 按表顺序去重并合并别名",
    orderedKinds(["music", "essay", "article", "feature"]).join() ===
      "page,article,music",
    orderedKinds(["music", "essay", "article", "feature"]).join(),
  );

  section("1. 铺夹具");
  /* ======================================================================= */

  const before = await sweep();
  if (Object.values(before).some((count) => count > 0)) {
    console.log(`  （开头清场带走了上一次的残留：${JSON.stringify(before)}）`);
  }

  await db.insert(articles).values({
    title: "探针天气预报",
    slug: `${PREFIX}weather`,
    excerpt: "这一篇的摘要有「天气」两个字。",
    content: "今天的天气不错，适合出门。周末可能下雨。",
    status: "published",
    publishedAt: new Date(),
  });

  await db.insert(essays).values({
    title: "探针青花",
    slug: `${PREFIX}porcelain`,
    content: "青花瓷器上的纹样，讲的是匠人手上的分寸。",
    status: "published",
    publishedAt: new Date(),
  });

  /*
    一条**私密**随笔：设了密码，所以契约层允许它出现（点开时走 401 门）。

    ⚠️ 它是那次泄漏的另一半判据 —— 在这一条之前，它的正文会原样出到搜索结果的
    摘要里。放在这里而不是另写一个脚本，是因为这个缺口正是「靠探针能发现、靠读代码
    发现不了」的那一类：它跨了两个域，两边各自看都是对的。
  */
  await db.insert(essays).values({
    title: "探针密信",
    slug: `${PREFIX}sealed`,
    content: "这封信里写着「鲸落」两个字，只有拿到密码的人该读到它。",
    status: "published",
    publishedAt: new Date(),
    isPrivate: true,
    privatePasswordHash: "probe-sealed-hash",
  });

  await db.insert(moments).values({
    content: `${PREFIX}去露营了，夜里听到风穿过树林。`,
    status: "published",
    publishedAt: new Date(),
  });

  /*
    一条**英文**夹具：拼写容错要拿它才验得了。

    ⚠️ 里面那三类词是专门挑的，各自盯一条边界（见第 4 节）：

      · `postgres` / `tailwind` —— 八字母，容错半径 2，**换位错误也能兜住**
      · `cat` —— 三字母，**刻意在容错门槛之下**；`car` 不在语料里，
        所以「搜 car 不该命中它」能验出短词确实没被容错
      · 正文是纯英文，于是查询串不会被切成单字 —— 中文那边召回过宽的问题
        在这一条上不存在，零结果与误命中都是干净的信号

    📌 `cat` 那一条是本节的**阴性对照**。少了它，这一节只能证明「容错开着」，
    证明不了「容错没有开到不该开的地方」—— 而后者才是这份规则真正在做的事。
  */
  await db.insert(articles).values({
    title: "探针英文 note",
    slug: `${PREFIX}english`,
    content:
      "Notes on postgres and tailwind. A cat sleeps on the desk while the build runs.",
    status: "published",
    publishedAt: new Date(),
  });

  /*
    App 数据夹具：

    · 一条已过审且可见的友链，公开索引与编辑索引都应有；
    · 一条待审友链，只应出现在编辑索引；
    · 一条未发布旅迹、一条未发布书架条目、一条禁用曲目、一条草稿一言，
      只应出现在编辑索引；
    · 三条已发布旅迹，用于验证旅迹适配器的游标分页。
  */
  await db.insert(linkerLinks).values([
    {
      name: `${PREFIX}友链通行`,
      url: "https://probe-search-approved.example.com",
      reviewStatus: "approved",
      isVisible: true,
    },
    {
      name: `${PREFIX}友链待审`,
      url: "https://probe-search-pending.example.com",
      reviewStatus: "pending",
      isVisible: true,
    },
  ]);

  await db.insert(travelTracks).values([
    { title: `${PREFIX}旅迹草稿`, published: false },
    { title: `${PREFIX}旅迹分页甲`, published: true },
    { title: `${PREFIX}旅迹分页乙`, published: true },
    { title: `${PREFIX}旅迹分页丙`, published: true },
  ]);

  await db.insert(romanceEntries).values({
    kind: "movie",
    title: `${PREFIX}书架草稿`,
    published: false,
  });

  await db.insert(musicTracks).values({
    title: `${PREFIX}曲目禁用`,
    audioUrl: "/uploads/probe-search-disabled.mp3",
    enabled: false,
  });

  await db.insert(liveTexts).values({
    content: `${PREFIX}草稿一言，用于检查搜索可见性。`,
    status: "draft",
  });

  // ⚠️ 夹具刚插进去，而索引有 60 秒 TTL —— 不失效的话下面搜的全是旧索引，
  // 而那会表现为「一条都搜不到」，看起来像分词坏了。
  invalidateIndex();

  /* ======================================================================= */
  section("2. 中文能搜到（这是整个功能的根）");
  /* ======================================================================= */

  const weather = await search({ q: "天气" });
  check(
    "搜「天气」命中那篇文章",
    weather.hits.some((hit) => hit.url.includes(`${PREFIX}weather`)),
    `拿到 ${weather.hits.length} 条：${weather.hits.map((h) => h.title).join(" / ")}`,
  );

  const porcelain = await search({ q: "青瓷" });
  check(
    "搜「青瓷」命中随笔（跨字的二元组）",
    porcelain.hits.some((hit) => hit.url.includes(`${PREFIX}porcelain`)),
    `拿到 ${porcelain.hits.length} 条：${porcelain.hits.map((h) => h.title).join(" / ")}`,
  );

  const single = await search({ q: "营" });
  check(
    "搜单字「营」命中午夜那条瞬息",
    single.hits.some((hit) => hit.kind === "moment"),
    `拿到 ${single.hits.length} 条`,
  );

  /* ======================================================================= */
  section("3. 形状与边界");
  /* ======================================================================= */

  const english = await search({ q: "next" });
  check("英文查询不报错（可能 0 条，但要走通）", Array.isArray(english.hits));

  /* ======================================================================= */
  section("3.2 拼写容错：先验规则本身，再验端到端");
  /* ======================================================================= */

  /*
    ⚠️ 先单独喂 `fuzzyFor`，那一层才能验「**没有**开到不该开的地方」。

    端到端只能反过来推：「搜 car 没命中含 cat 的那篇」是一条**阴性**断言，它成立
    也可能只是因为整条搜索链坏了。把规则本身钉住之后，端到端那几条才是在验接线，
    而不是在猜规则。
  */
  check(
    "中文二元组不参与容错（「错别字」是另一个字，不是拼错）",
    fuzzyFor("天气") === false,
    String(fuzzyFor("天气")),
  );
  check("中文单字不参与容错", fuzzyFor("营") === false, String(fuzzyFor("营")));
  check(
    "短的英文词不参与容错（改一个字母就是另一个常用词）",
    fuzzyFor("cat") === false && fuzzyFor("the") === false,
  );
  check(
    "够长的英文词参与容错，比例就是那个 0.25",
    fuzzyFor("postgres") === 0.25 && fuzzyFor("tailwind") === 0.25,
    String(fuzzyFor("postgres")),
  );
  check(
    "数字串按同一套规则（「2026」与英文词没有区别）",
    fuzzyFor("2026") === 0.25 && fuzzyFor("16") === false,
  );
  check(
    "大小写不该影响判定（`tokenize` 会把它们压成小写，但这条规则别自己另立一套）",
    fuzzyFor("Postgres") === 0.25,
    String(fuzzyFor("Postgres")),
  );
  check("空串不参与容错", fuzzyFor("") === false);

  /*
    端到端：换位错误（`dokcer` 之于 `docker`）是英文手打最常见的错误之一，
    而它在 Levenshtein 里算**两次**编辑 —— 所以这一条同时验了比例够不够宽。
  */
  const typoSwap = await search({ q: "postgers" });
  check(
    "英文换位错误能搜到（postgers -> postgres）",
    typoSwap.hits.some((hit) => hit.url.includes(`${PREFIX}english`)),
    `拿到 ${typoSwap.hits.length} 条：${typoSwap.hits.map((h) => h.title).join(" / ")}`,
  );

  const typoSub = await search({ q: "tailwinf" });
  check(
    "英文拼错一个字母能搜到（tailwinf -> tailwind）",
    typoSub.hits.some((hit) => hit.url.includes(`${PREFIX}english`)),
    `拿到 ${typoSub.hits.length} 条：${typoSub.hits.map((h) => h.title).join(" / ")}`,
  );

  /*
    ⚠️ **阴性对照：`car` 不该命中含 `cat` 的那一篇。**

    两个词只差一个字母，而三字母在容错门槛之下。这条失败意味着容错开进了短词，
    而那带来的不是「拼错了也能找到」，是「搜什么都有一堆噪音」。
  */
  const shortWord = await search({ q: "car" });
  check(
    "短词不被容错：搜 car 不命中含 cat 的那一篇",
    shortWord.hits.every((hit) => !hit.url.includes(`${PREFIX}english`)),
    `拿到 ${shortWord.hits.length} 条：${shortWord.hits.map((h) => h.title).join(" / ")}`,
  );

  /*
    容错命中时**摘要仍然对得上**。

    这一条盯的是一个容易漏的地方：MiniSearch 结果里的 `terms` 是**文档里真正匹配上的
    那个词**（前缀匹配搜「moto」时它给的是「motorcycle」），模糊匹配同理。摘要与高亮
    都按 `terms` 去正文里找位置 —— 如果哪天有人把它改成用**查询词**去定位，那么拼错
    的那次查询就永远找不到位置，摘要会静默地退化成「正文开头那一段」。那种退化不会
    报错，只会让人以为「搜索的相关性一般」。
  */
  const typoHit = typoSwap.hits.find((hit) =>
    hit.url.includes(`${PREFIX}english`),
  );
  check(
    "容错命中时摘要仍然落在命中的那段附近，而不是退化成正文开头",
    typoHit?.snippet !== null &&
      typoHit?.snippet !== undefined &&
      typoHit.snippet.includes("postgres"),
    JSON.stringify(typoHit?.snippet ?? null),
  );

  /*
    ⚠️ 这里用**英文串**而不是中文短语。

    中文查询会被切成单字，而单字几乎必然在某个语料里出现 —— 搜「这个词肯定不存在」
    会命中所有含「不」「在」「个」的内容。**那是设计，不是 bug**：单字是跨字查询唯一
    的通路（见第 0 节那条断言）。

    代价是召回过宽，于是**排序**成了精度的另一半 —— 下面专门测它。
    （一条英文串不会被切成单字，所以它是干净的「零结果」用例。）
  */
  const none = await search({ q: "zzzqqqxxx" });
  check("搜一个语料里不可能有的串得到 0 条，而不是报错", none.hits.length === 0);

  check(
    "最相关的那条排在第一位（单字让召回过宽，排序必须顶得住）",
    weather.hits[0]?.url.includes(`${PREFIX}weather`) === true,
    `拿到的顺序：${weather.hits.map((h) => h.title).join(" / ")}`,
  );

  const empty = await search({ q: "   " });
  check("空查询得到 0 条（渲染成什么由页面决定，不由这一层决定）", empty.hits.length === 0 && empty.nextCursor === null);

  const hit = weather.hits[0];
  check(
    "每条命中都有 kind / title / url",
    hit !== undefined && hit.kind !== "" && hit.title !== "" && hit.url.startsWith("/"),
    hit === undefined ? "一条都没有" : JSON.stringify(hit),
  );
  check(
    "现在没有付费内容，locked 恒为 false",
    weather.hits.every((h) => h.locked === false),
  );
  check(
    "非付费的条目给摘要",
    weather.hits.some((h) => h.snippet !== null && h.snippet !== ""),
    JSON.stringify(weather.hits.map((h) => h.snippet)),
  );

  /* ======================================================================= */
  section("3.5 锁定内容（私密随笔）");
  /* ======================================================================= */

  /*
    ── 这一段是 2026-09-14 修的那个恶性泄漏的判据 ──────────────────────────

    在那之前 `fetchEssays` 的 `locked` 写死 `false`：私密随笔照常进索引，`snippet`
    与 `highlight` 照常出库 —— 搜一个只出现在它正文里的词，结果页上就能读到被密码
    挡住的那一段。详情页那道 401 门照旧立着，而绕过它根本不需要打开那一页。

    所以要验两件相反的事：它**仍然搜得到**（「搜得到但看不全」的前一半），而它
    **读不到**（后一半）。
  */
  /*
    ⚠️ 第一条断言在 2026-09-14 收口时**翻了个面**。

    原来写的是「搜正文里的词能找到它」，那时正文是进索引的 —— 而那条路本身就是一个
    出口：搜一个词有没有结果，等于回答了「这一篇里有没有出现过它」，逐词问下去可以
    探出一篇读不到的正文。所以现在是「搜正文里的词找不到它」。
  */
  const sealedBody = await search({ q: "鲸落" });
  check(
    "私密随笔的正文不进索引：搜只出现在正文里的词，找不到它",
    sealedBody.hits.every((hit) => !hit.title.includes("密信")),
    `拿到 ${sealedBody.hits.length} 条`,
  );

  const sealed = await search({ q: "密信" });
  const sealedHit = sealed.hits.find((hit) => hit.title.includes("密信"));

  check(
    "标题仍然搜得到（搜得到但看不全）",
    sealedHit !== undefined,
    `拿到 ${sealed.hits.length} 条`,
  );

  check(
    "私密随笔被标成 locked",
    sealedHit?.locked === true,
    String(sealedHit?.locked),
  );

  check(
    "私密随笔的摘要必须是 null —— 这是那次泄漏的直接出口",
    sealedHit?.snippet === null,
    String(sealedHit?.snippet).slice(0, 60),
  );

  check(
    "私密随笔的高亮必须是 null",
    sealedHit?.highlight === null,
    JSON.stringify(sealedHit?.highlight),
  );

  /*
    标题可见是**有意的**，不是漏了：读者要能知道「有这么一篇」，而不知道内容。
    「连标题都不出现」是另一件事，那要改的是契约层的可见性判断，不是索引。
  */
  /* 对照组：非私密的随笔该给摘要，否则上面那几条「守住」的断言可能只是全都没给。 */
  const plain = await search({ q: "青花" });
  const plainHit = plain.hits.find((hit) => hit.title.includes("青花"));
  check(
    "非私密随笔照常给摘要（对照组）",
    plainHit !== undefined &&
      plainHit.locked === false &&
      plainHit.snippet !== null,
    `locked=${String(plainHit?.locked)} snippet=${String(plainHit?.snippet).slice(0, 30)}`,
  );

  /* ======================================================================= */
  section("4. 按类型筛");
  /* ======================================================================= */

  const onlyEssays = await search({ q: "探针", kinds: ["essay"] });
  check(
    "kinds:['essay'] 归一到文章，仍能筛出随笔内容",
    onlyEssays.hits.length > 0 &&
      onlyEssays.hits.every((h) => h.kind === "article"),
    JSON.stringify(onlyEssays.hits.map((h) => h.kind)),
  );

  const featureAlias = await search({ q: "相册", kinds: ["feature"] });
  check(
    "?kind=feature 归一到 page，仍能拿到相册入口",
    featureAlias.hits.some((h) => h.kind === "page" && h.url === "/gallery"),
    featureAlias.hits.map((h) => `${h.kind}:${h.url}`).join(" / "),
  );

  const bogusKind = await search({ q: "探针", kinds: ["不存在的类型"] });
  check(
    "认不出的 kind 被忽略（落回全部），而不是给出 0 条",
    bogusKind.hits.length > 0,
    `拿到 ${bogusKind.hits.length} 条`,
  );

  /* ======================================================================= */
  section("4.5 功能词条");
  /* ======================================================================= */

  /*
    ── 这一节要验的是两件相反的事 ──────────────────────────────────────────

    1. **公开站的功能搜得到。** 搜「相册」「rss」这类词，结果里要有那个入口 ——
       在这一节之前，搜索里每一条都是内容，而「设置在哪」这种问题它答不了。
    2. **后台的功能不给访客。** 同一个索引里放着两边，筛的是查询时那个 `canEdit`。
       漏掉它的话，访客搜「设置」会拿到一条点进去被弹回登录页的结果。

    第 2 条是本节的**主要理由**：它错了不会有任何报错，只会多出一条坏链接 ——
    而那看起来像「后台没做好」，不像搜索筛错了人。
  */

  check(
    "公开功能清单非空",
    PUBLIC_FEATURES.length > 0,
    `${PUBLIC_FEATURES.length} 条`,
  );

  const editorFeat = editorFeatures();
  check(
    "后台功能从导航派生，非空",
    editorFeat.length > 0,
    `${editorFeat.length} 条`,
  );

  const allFeatures = [...PUBLIC_FEATURES, ...editorFeat];
  const ids = allFeatures.map((f) => f.id);
  check(
    "词条 id 唯一（索引会把重复 id 当成同一条，后写的覆盖先写的）",
    new Set(ids).size === ids.length,
    `${ids.length} 条里有 ${new Set(ids).size} 个不同的 id`,
  );

  /*
    ⚠️ **地址必须真的存在。**

    这一条是本节的**防烂账**断言：功能清单是手写维护的（公开那一半），加页面时忘了
    补不报错，而删页面/改地址时忘了改**会**留下一条死链 —— 后者是这里要抓的。

    分界见 `features.ts`：「带扩展名的地址按资源放过」——`/rss.xml` 是一个 route
    handler，它本来就不在 `site-routes.ts` 那张**页面**表里。把这条分界写下来，
    它才是判断；不写下来，它就只是漏掉的一个检查。
  */
  const missingRoutes = allFeatures.filter(
    (f) => !f.url.includes(".") && !(f.url in SITE_ROUTES),
  );
  check(
    "每一条的地址都在路由表里（带扩展名的按资源放过）",
    missingRoutes.length === 0,
    missingRoutes.map((f) => `${f.title} -> ${f.url}`).join("；"),
  );

  /* ---- 公开的那一半：谁搜都有 ---- */

  const gallery = await search({ q: "相册" });
  check(
    "搜「相册」给到相册那个入口（访客也有）",
    gallery.hits.some((h) => h.kind === "page" && h.url === "/gallery"),
    `拿到 ${gallery.hits.length} 条：${gallery.hits.map((h) => h.url).join(" / ")}`,
  );

  const rss = await search({ q: "rss" });
  check(
    "搜 rss 给到订阅入口（英文词也走通了）",
    rss.hits.some((h) => h.kind === "page" && h.url === "/rss.xml"),
    `拿到 ${rss.hits.length} 条：${rss.hits.map((h) => h.url).join(" / ")}`,
  );

  check(
    "公开功能词条与独立页面共用 kind=page",
    gallery.hits
      .filter((h) => h.url === "/gallery")
      .every((h) => h.kind === "page"),
    JSON.stringify(gallery.hits.filter((h) => h.url === "/gallery").map((h) => h.kind)),
  );

  /*
    ⚠️ 功能词条**不给摘要**。

    它的 `body` 是那串关键词（「gallery photos 照片 图库 图片」），照常裁摘要的话，
    结果里那个入口旁边会跟一排像乱码的词。而高亮**留着** —— 它作用在标题上，
    是这一条为什么排在这里的唯一解释。
  */
  const galleryFeature = gallery.hits.find(
    (h) => h.kind === "page" && h.url === "/gallery",
  );
  check(
    "功能词条不给摘要（那串关键词不该被当成摘要显示）",
    galleryFeature?.snippet === null,
    JSON.stringify(galleryFeature?.snippet ?? null),
  );
  check(
    "功能词条仍然给高亮（搜「相册」要把标题里那两个字标出来）",
    galleryFeature?.highlight !== null &&
      (galleryFeature?.highlight.length ?? 0) > 0,
    JSON.stringify(galleryFeature?.highlight ?? null),
  );

  /* ---- 后台的那一半：只给进得去的人 ---- */

  const asVisitor = await search({ q: "设置" });
  check(
    "访客（canEdit 不给）搜「设置」拿不到任何后台页面",
    asVisitor.hits.every((h) => !h.url.startsWith("/dashboard")),
    asVisitor.hits
      .filter((h) => h.url.startsWith("/dashboard"))
      .map((h) => h.url)
      .join(" / "),
  );

  const asEditor = await search({ q: "设置", canEdit: true });
  check(
    "编辑搜「设置」拿得到后台那个设置页",
    asEditor.hits.some((h) => h.url === "/dashboard/settings"),
    `拿到 ${asEditor.hits.length} 条：${asEditor.hits.slice(0, 8).map((h) => h.url).join(" / ")}`,
  );

  /*
    ⚠️ 同义词表那半边。

    ⚠️ 后台侧栏上那一项叫「新文章」，而站主想写东西时脑子里想的是「写文章」。
    两个词都得搜得到 —— 这一条验的是那张补丁表真的接上了（它在
    `editorFeatures()` 里按 href 查）。
  */
  const writePost = await search({ q: "写文章", canEdit: true });
  check(
    "搜「写文章」给到新文章那个入口（同义词表接上了）",
    writePost.hits.some((h) => h.url === "/dashboard/editor/new"),
    `拿到 ${writePost.hits.length} 条：${writePost.hits.slice(0, 8).map((h) => h.url).join(" / ")}`,
  );

  check(
    "访客搜「写文章」一条后台入口都拿不到",
    (await search({ q: "写文章" })).hits.every(
      (h) => !h.url.startsWith("/dashboard"),
    ),
  );

  /*
    ⚠️ 空查询不该因为功能词条而变成「有结果」。

    这条看着显然，但它防的是一类真实的写法错误：功能词条是**不查库就能拿到**的，
    所以很容易在「有关键词」那道门之前就被塞进结果里 —— 那样搜索首页会莫名多出
    一批入口。
  */
  const emptyWithFeatures = await search({ q: "   ", canEdit: true });
  check(
    "空查询仍然 0 条（功能词条不绕过那道门）",
    emptyWithFeatures.hits.length === 0,
  );

  /* 设置词条：分组级与分节级 */

  const settingEntriesList = settingsEntries();
  check(
    "设置词条非空",
    settingEntriesList.length > 0,
    `${settingEntriesList.length} 条`,
  );
  check(
    "设置词条全部为编辑范围",
    settingEntriesList.every((entry) => entry.scope === "editor"),
  );
  check(
    "设置词条地址指向设置页",
    settingEntriesList.every((entry) =>
      /^\/dashboard\/settings\/[^/]+(\/[^/]+)?$/.test(entry.url),
    ),
  );
  check(
    "每个设置分组都有分组级词条",
    GROUPS.every((group) =>
      settingEntriesList.some(
        (entry) => entry.url === `/dashboard/settings/${group.id}`,
      ),
    ),
  );
  check(
    "隐藏分节不进入设置词条",
    GROUPS.every((group) =>
      SECTIONS[group.id]
        .filter((section) => section.hidden === true)
        .every(
          (section) =>
            !settingEntriesList.some(
              (entry) =>
                entry.url ===
                `/dashboard/settings/${group.id}/${section.id}`,
            ),
        ),
    ),
  );
  check(
    "设置词条 id 唯一",
    new Set(settingEntriesList.map((entry) => entry.id)).size ===
      settingEntriesList.length,
  );

  const settingsAsVisitor = await search({ q: "时区" });
  check(
    "访客搜不到设置分节",
    settingsAsVisitor.hits.every(
      (hit) => !hit.url.startsWith("/dashboard/settings"),
    ),
  );
  const settingsAsEditor = await search({ q: "时区", canEdit: true });
  check(
    "编辑搜得到设置分节",
    settingsAsEditor.hits.some(
      (hit) => hit.url === "/dashboard/settings/general/time",
    ),
    settingsAsEditor.hits.map((hit) => hit.url).join(" / "),
  );

  /* 双索引与 App 数据 */

  invalidateIndex();
  const publicIndex = await getIndex({ canEdit: false });
  const editorIndex = await getIndex({ canEdit: true });
  const publicDocs = [...publicIndex.byId.values()];
  const editorDocs = [...editorIndex.byId.values()];

  check(
    "公开索引不含编辑范围记录",
    publicDocs.every((doc) => doc.scope === "public"),
    publicDocs
      .filter((doc) => doc.scope !== "public")
      .map((doc) => doc.url)
      .join(" / "),
  );
  check(
    "公开索引不含后台地址",
    publicDocs.every((doc) => !doc.url.startsWith("/dashboard")),
  );
  check(
    "编辑索引包含全部公开记录",
    publicDocs.every((doc) => editorIndex.byId.has(doc.id)),
    `${publicIndex.byId.size} / ${editorIndex.byId.size}`,
  );
  check(
    "编辑索引大于公开索引",
    editorIndex.byId.size > publicIndex.byId.size,
    `${publicIndex.byId.size} / ${editorIndex.byId.size}`,
  );
  check(
    "设置词条只出现在编辑索引",
    publicDocs.every((doc) => !doc.url.startsWith("/dashboard/settings")) &&
      editorDocs.some((doc) => doc.url.startsWith("/dashboard/settings")),
  );

  const approvedLink = editorDocs.find(
    (doc) =>
      doc.kind === "linker" && doc.title.includes(`${PREFIX}友链通行`),
  );
  const pendingLink = editorDocs.find(
    (doc) =>
      doc.kind === "linker" && doc.title.includes(`${PREFIX}友链待审`),
  );
  check(
    "已过审友链进入公开索引与编辑索引",
    approvedLink !== undefined &&
      publicDocs.some((doc) => doc.id === approvedLink.id),
  );
  check(
    "待审友链只进入编辑索引",
    pendingLink !== undefined &&
      !publicDocs.some((doc) => doc.id === pendingLink.id),
  );
  check(
    "友链数据落点为公开路径",
    approvedLink !== undefined &&
      approvedLink.url.startsWith("/") &&
      !approvedLink.url.startsWith("/dashboard"),
    approvedLink?.url ?? "未找到",
  );

  const draftTravel = editorDocs.find(
    (doc) => doc.kind === "travel" && doc.title.includes(`${PREFIX}旅迹草稿`),
  );
  check(
    "未发布旅迹只进入编辑索引",
    draftTravel !== undefined &&
      !publicDocs.some((doc) => doc.id === draftTravel.id),
  );
  check(
    "旅迹数据落点带记录 id",
    draftTravel !== undefined &&
      draftTravel.url.endsWith(`/${draftTravel.id.replace("travel:", "")}`),
    draftTravel?.url ?? "未找到",
  );

  const draftRomance = editorDocs.find(
    (doc) => doc.kind === "romance" && doc.title.includes(`${PREFIX}书架草稿`),
  );
  check(
    "未发布书架条目只进入编辑索引",
    draftRomance !== undefined &&
      !publicDocs.some((doc) => doc.id === draftRomance.id),
  );

  const disabledMusic = editorDocs.find(
    (doc) => doc.kind === "music" && doc.title.includes(`${PREFIX}曲目禁用`),
  );
  check(
    "禁用曲目只进入编辑索引",
    disabledMusic !== undefined &&
      disabledMusic.url === "/" &&
      !publicDocs.some((doc) => doc.id === disabledMusic.id),
    disabledMusic?.url ?? "未找到",
  );

  const draftLiveText = editorDocs.find(
    (doc) =>
      doc.kind === "liveText" && doc.title.includes(`${PREFIX}草稿一言`),
  );
  check(
    "草稿一言只进入编辑索引",
    draftLiveText !== undefined &&
      !publicDocs.some((doc) => doc.id === draftLiveText.id),
  );

  const appEntries = await collectAppPageEntries();
  check(
    "App 页级词条含友链入口",
    appEntries.some(
      (entry) => entry.id === "app:linker" && entry.url.startsWith("/"),
    ),
  );
  check(
    "App 页级词条全部为公开范围",
    appEntries.every((entry) => entry.scope === "public"),
  );
  check(
    "App 页级词条 id 唯一",
    new Set(appEntries.map((entry) => entry.id)).size === appEntries.length,
  );

  const visitorDraft = await search({ q: `${PREFIX}旅迹草稿` });
  check(
    "访客搜不到未发布旅迹",
    visitorDraft.hits.every(
      (hit) => !hit.title.includes(`${PREFIX}旅迹草稿`),
    ),
  );
  const editorDraft = await search({
    q: `${PREFIX}旅迹草稿`,
    canEdit: true,
  });
  check(
    "编辑搜得到未发布旅迹",
    editorDraft.hits.some(
      (hit) => hit.kind === "travel" && hit.title.includes(`${PREFIX}旅迹草稿`),
    ),
    editorDraft.hits.map((hit) => hit.title).join(" / "),
  );

  /* ======================================================================= */
  section("5. 排序与匹配范围");
  /* ======================================================================= */

  /*
    「下雨」只在正文里（夹具那篇文章的标题是「探针天气预报」）。

    用它而不是「天气」来验：后者标题里也有，两档都会命中 —— 那种断言看起来通过了，
    但它证明不了「仅标题」真的少找了东西。
  */
  const inBody = await search({ q: "下雨" });
  const inBodyTitleOnly = await search({ q: "下雨", matchScope: "title" });
  check(
    "只在正文里的词：全部字段搜得到，仅标题搜不到",
    inBody.hits.length === 1 && inBodyTitleOnly.hits.length === 0,
    `全部 ${inBody.hits.length} 条 / 仅标题 ${inBodyTitleOnly.hits.length} 条`,
  );

  const scopeAll = await search({ q: "天气" });
  const scopeTitle = await search({ q: "天气", matchScope: "title" });
  /*
    开发库里可能已有含「天气」的其他公开内容。App 数据接入索引后尤其如此：
    照片、书架、一言等条目都可能带该词。因此不按条数断言，改判两件与库内
    其他数据无关的事：

      1. 夹具里标题含「天气」的文章，两档都搜得到；
      2. 仅标题的命中是全部字段命中的子集：收窄匹配范围只应减少命中，
         不应换出另一批条目。
  */
  const allIds = new Set(scopeAll.hits.map((hit) => hit.id));
  const titleHits = scopeTitle.hits;
  check(
    "标题里的词：两档都搜得到，且仅标题是全部字段的子集",
    scopeAll.hits.some((hit) => hit.title.includes("探针天气预报")) &&
      titleHits.some((hit) => hit.title.includes("探针天气预报")) &&
      titleHits.every((hit) => allIds.has(hit.id)),
    `全部 ${scopeAll.hits.length} 条 / 仅标题 ${titleHits.length} 条`,
  );

  const byRecent = await search({ q: "探针", sort: "recent" });
  check("最新优先能走通并给出结果", byRecent.hits.length > 0, `${byRecent.hits.length} 条`);

  /*
    「最新优先」的结果集必须与默认那一档**完全一样**，只是顺序不同 —— 排序不该
    悄悄改变谁被搜出来。
  */
  const byRelevance = await search({ q: "探针" });
  const idsOf = (result: { hits: { id: string }[] }) =>
    result.hits.map((hit) => hit.id).sort().join();
  check(
    "换个排序不改变命中集合，只改变顺序",
    idsOf(byRecent) === idsOf(byRelevance),
    `${byRecent.hits.length} vs ${byRelevance.hits.length}`,
  );

  /*
    认不出的排序落回相关性，而不是报错、也不是给出空结果。值来自地址栏，不可信 ——
    与 `kind` 那条是同一个道理。
  */
  const bogusSort = await search({ q: "探针", sort: "按心情排" });
  check(
    "认不出的排序落回相关性（与不传时同序）",
    bogusSort.hits.map((hit) => hit.id).join() ===
      byRelevance.hits.map((hit) => hit.id).join(),
    `拿到 ${bogusSort.hits.length} 条`,
  );

  /* ======================================================================= */
  section("6. 分页");
  /* ======================================================================= */

  const page1 = await search({ q: "探针", limit: 1 });
  check("limit=1 时只给 1 条", page1.hits.length === 1);
  check("还有更多时给出游标", page1.nextCursor !== null, JSON.stringify(page1.nextCursor));

  if (page1.nextCursor !== null) {
    const page2 = await search({ q: "探针", limit: 1, cursor: page1.nextCursor });
    check(
      "第二页与第一页不重叠",
      page2.hits.length > 0 && page2.hits[0]?.id !== page1.hits[0]?.id,
      `${page1.hits[0]?.id} vs ${page2.hits[0]?.id}`,
    );
  }

  const badCursor = await search({ q: "探针", cursor: "不是数字" });
  check("坏游标落回第一页，而不是报错", badCursor.hits.length > 0);

  /* 索引分页完整性：旅迹游标与相册上限 */

  const travelPage1 = await list(TRAVEL_RECORD_SUMMARY, { limit: 1 });
  check(
    "旅迹列表按 limit 只返回一条（游标被透传）",
    travelPage1.items.length === 1,
    `${travelPage1.items.length} 条`,
  );
  check(
    "旅迹列表还有下一页时给出游标",
    travelPage1.nextCursor !== null,
    JSON.stringify(travelPage1.nextCursor),
  );

  if (travelPage1.nextCursor !== null) {
    const travelPage2 = await list(TRAVEL_RECORD_SUMMARY, {
      limit: 1,
      cursor: travelPage1.nextCursor,
    });
    check(
      "旅迹游标翻页与第一页不重叠",
      travelPage2.items[0]?.id !== travelPage1.items[0]?.id,
      `${travelPage1.items[0]?.id} vs ${travelPage2.items[0]?.id}`,
    );
  }

  const travelIds = new Set<string>();
  let travelCursor: string | undefined;
  for (let page = 0; page < 200; page += 1) {
    const result = await list(TRAVEL_RECORD_SUMMARY, {
      limit: 100,
      cursor: travelCursor,
    });
    for (const item of result.items) travelIds.add(item.id);
    if (result.nextCursor === null) break;
    travelCursor = result.nextCursor;
  }

  const publishedFixtureTravels = await db
    .select({ id: travelTracks.id })
    .from(travelTracks)
    .where(
      and(
        like(travelTracks.title, `${PREFIX}%`),
        eq(travelTracks.published, true),
      ),
    );
  check(
    "游标分页覆盖全部已发布旅迹夹具",
    publishedFixtureTravels.every((row) => travelIds.has(row.id)),
    `${travelIds.size} 条已读`,
  );

  const [galleryCountRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(galleryPhotos);
  check(
    "相册实际数量不超过索引上限",
    (galleryCountRow?.count ?? 0) <= GALLERY_INDEX_LIMIT,
    `${galleryCountRow?.count ?? 0} / ${GALLERY_INDEX_LIMIT}`,
  );
  const galleryPage = await list(GALLERY_PHOTO, { limit: 5 });
  check("相册一次取完，不给下一页游标", galleryPage.nextCursor === null);

  /* ======================================================================= */
  section("7. 随便看看");
  /* ======================================================================= */

  const pick = await pickRandom();
  check("能抽到一条", pick !== null, pick === null ? "抽不到（站点一条内容都没有？）" : JSON.stringify(pick));
  check(
    "抽到的那条有 kind / title / url",
    pick !== null && pick.kind !== "" && pick.title !== "" && pick.url.startsWith("/"),
  );

  /*
    ⚠️ **功能词条不参与抽取。**

    「随便看看」的语义是「随便打开一篇内容」——抽到「搜索」或「设置」那种入口，
    人的第一反应是按钮坏了。

    ⚠️ 抽一次证明不了什么（功能词条占索引的少数），所以这里抽若干次。次数取的是
    「足够看出漏筛」而不是「穷尽」：真漏了的话，功能词条占语料的比例会让它在这么
    多次里几乎必然出现。多抽几次的成本可以忽略 —— 它全在内存里，不查库。
  */
  const picks = await Promise.all(
    Array.from({ length: 40 }, () => pickRandom()),
  );
  const publicEntryDocs = [...publicIndex.byId.values()].filter(
    (doc) => doc.entry,
  );
  const entryKeys = new Set(
    publicEntryDocs.map((doc) => `${doc.title}|${doc.url}`),
  );
  const pickedEntry = picks.find(
    (p) => p !== null && entryKeys.has(`${p.title}|${p.url}`),
  );
  check(
    "抽 40 次，一次都没抽到入口词条",
    pickedEntry === undefined,
    JSON.stringify(pickedEntry),
  );

  /*
    ⚠️ 「不能抽到付费内容」这条现在测不了 —— 站点还没有付费内容（成书与专栏在
    计划里）。但**类型上已经保证**：`RandomPick` 里根本没有 `locked` 字段，
    服务层不筛就编译不过（见 `contract.ts` 的说明）。

    等付费内容做出来时，这里要补一条：往索引里放一条 locked 的，抽一百次，
    一次都不该抽到它。
  */
  console.log("  · 「抽不到付费内容」由类型保证（RandomPick 无 locked 字段），等付费内容做出来再补端到端断言");

  /* ======================================================================= */
  section("8. 清场");
  /* ======================================================================= */

  const after = await sweep();
  check(
    "残留为 0（文章 / 随笔 / 瞬息 / App 夹具）",
    Object.values(after).every((count) => count === 0),
    JSON.stringify(after),
  );
}

main()
  .then(() => {
    reported = true;
    console.log(`\n=== 搜索探针：${pass} 条通过，${fail} 条失败 ===`);
    process.exit(fail === 0 ? 0 : 1);
  })
  .catch((error: unknown) => {
    reported = true;
    console.error("\n探针抛错：", error);
    process.exit(1);
  });
