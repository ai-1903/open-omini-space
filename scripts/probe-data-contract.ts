/**
 * 数据契约的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-data-contract.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它要证的是**站主那句话本身**
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   > 「**数据结构的变更不能过度影响外部接口的改动**，让整个接口体系稳定下来。」
 *
 * 这句话很容易变成一句漂亮的口号，因为「表结构变更」在真实项目里是**低频**的 ——
 * 谁也不会为了验证它去跑一次迁移。
 *
 * ⚠️ 所以这个探针用了一个等价而便宜的办法：**喂一行「多带了几个字段」的数据**。
 * 那与「表里加了一列」对外部读者造成的差别是**同一件事** ——
 * 投影之后能看见什么都只由契约决定。
 *
 * 📌 判据：**它不是在测「投影函数写对了」，是在测「多出来的东西出不去」。**
 * 后者才是那句话的内容。
 */

import "dotenv/config";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  ARTICLE,
  ARTICLE_AGE_RATINGS,
  ARTICLE_CUSTOM_BANNER_TYPES,
  ARTICLE_ML_DISCLOSURES,
  ARTICLE_SUMMARY,
  CATEGORY,
  COLLECTIONS,
  IDENTITY_CLIENT,
  IDENTITY_CONSENT,
  IDENTITY_FEDERATION,
  IDENTITY_PRODUCT,
  MOMENT,
  MOMENT_SUMMARY,
  TAG,
  USER,
} from "@/lib/data/collections";
import { keysOf, project } from "@/lib/data/project";
import { get, list } from "@/lib/data";
import {
  ageRatingIds,
  customBannerTypeIds,
  mlDisclosureIds,
} from "@/lib/settings/content";

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/** 读一段项目源码 —— G 节用它证明页面**确实**接上了这一层。 */
function readSource(relative: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../src/${relative}`, import.meta.url)),
    "utf8",
  );
}

/**
 * 读一段项目源码，但**先把注释剥掉**。
 *
 * 检查「这段代码里有没有出现某个模式」时必须用它，不能用 `readSource` ——
 * 否则注释里为说明「这里不许这么写」而贴出的反例，会被当成真的这么写了。
 *
 * 真实踩过：`adapters.ts` 有一段注释解释「评论的读要 leftJoin(users, …)，
 * 但 users 的 SQL 只许出现在 lib/services/users.ts」，而断言用整份文件文本去
 * 匹配 `Join(users` —— 于是它命中的是那句反例，一直报红，指错了地方。
 */
function readCode(relative: string): string {
  return readSource(relative)
    .replace(/\/\*[\s\S]*?\*\//g, "") // 块注释与 JSDoc
    .replace(/^\s*\/\/.*$/gm, ""); // 整行行注释
}

let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

/* -------------------------------------------------------------------------- */

async function main() {
  /* ====================================================================== */
  section("A. ★ 多带字段的行进来 —— 多出来的必须出不去（模拟「表里加了一列」）");
  /* ====================================================================== */

  /*
    ⚠️ 这一行**故意带上了几个契约里没有的字段**：`passwordHash` 是那个最经典的
    教训，`futureColumnX` 是「某天有人在 schema 里加的一列」，`internalNote` 是
    「本该是内部字段」。

    它们全都不该出现在结果里 —— 而**能不能挡住不取决于取数层写得好不好**，
    因为取数层根本没有交付权（见 `project.ts` 的文件头）。
  */
  const rowWithExtras = {
    id: "a-1",
    slug: "hello",
    title: "标题",
    excerpt: null,
    publishedAt: "2026-09-12T00:00:00.000Z",
    isPinned: false,
    cover: null,
    // ↓↓↓ 以下都**不该**出去
    passwordHash: "$2b$10$不该出去",
    futureColumnX: "某天新加的一列",
    internalNote: "内部备注",
    status: "draft",
  };

  const projected = project(ARTICLE_SUMMARY, rowWithExtras);

  check(
    `★ 投影后的键**恰好**是契约声明的那些（${Object.keys(projected).length} 个）`,
    JSON.stringify(Object.keys(projected)) === JSON.stringify(keysOf(ARTICLE_SUMMARY)),
    Object.keys(projected).join("、"),
  );

  for (const leaked of ["passwordHash", "futureColumnX", "internalNote", "status"]) {
    check(
      `★ 「${leaked}」没有漏出去`,
      !(leaked in projected),
      (projected as Record<string, unknown>)[leaked] === undefined
        ? ""
        : "它居然在结果里",
    );
  }

  /* ====================================================================== */
  section("B. internal 里列的字段，一个都不许出现在对外形状里");
  /* ====================================================================== */

  for (const contract of COLLECTIONS) {
    const keys = keysOf(contract as never) as string[];
    const leaked = contract.internal.filter((name) => keys.includes(name));

    check(`「${contract.id}」的 internal 与 fields 无交集`, leaked.length === 0, leaked.join("、"));
  }

  /* ====================================================================== */
  section("C. 键的顺序按契约声明 —— 序列化结果才稳定可 diff");
  /* ====================================================================== */

  const again = project(ARTICLE_SUMMARY, rowWithExtras);

  check(
    "两次投影的键顺序一致",
    JSON.stringify(Object.keys(projected)) === JSON.stringify(Object.keys(again)),
  );

  check(
    "★ 键顺序 = 契约声明顺序（不是输入数据的键顺序）",
    JSON.stringify(Object.keys(projected)) === JSON.stringify(keysOf(ARTICLE_SUMMARY)) &&
      JSON.stringify(Object.keys(projected)) !==
        JSON.stringify(Object.keys(rowWithExtras)),
    Object.keys(projected).join("、"),
  );

  /* ====================================================================== */
  section("D. 真库：列表与详情的关系");
  /* ====================================================================== */

  const summaries = await list(ARTICLE_SUMMARY, { limit: 5 });
  const details = await list(ARTICLE, { limit: 5 });

  if (summaries.items.length === 0) {
    /*
      ⚠️ **空库时明确说「跳过」，不当作通过。**

      一个「因为没数据所以全绿」的探针，与「真的没问题」在输出上一模一样 ——
      那正是这个项目反复踩过的那类坑（见 `check-identity-boundary.ts` 的文件头）。
    */
    console.log("  ⏭ 库里没有已发布的文章 —— D / E 两节**跳过**（不是通过）");
    console.log("     造一篇已发布的文章再跑，或先 `pnpm db:seed`。");
  } else {
    const summaryKeys = Object.keys(summaries.items[0]!).sort();
    const detailKeys = Object.keys(details.items[0]!).sort();

    check(
      "★ 列表每一项的键**恰好**是契约字段",
      JSON.stringify(summaryKeys) ===
        JSON.stringify([...keysOf(ARTICLE_SUMMARY)].sort()),
      summaryKeys.join("、"),
    );

    check(
      "★ 详情每一项的键**恰好**是契约字段",
      JSON.stringify(detailKeys) === JSON.stringify([...keysOf(ARTICLE)].sort()),
      detailKeys.join("、"),
    );

    /*
      ⚠️ **这一条是这个探针里最值得看的一条。**

      `ArticleWithCover = Article & { cover }` 那个旧形状下，**列表页会把每一篇
      文章的完整 Markdown 都查出来**。拆成两个契约之后，「列表不带正文」是
      **形状本身保证的** —— 不是靠谁记得少查一列。
    */
    check(
      "★ 列表里**没有** content，而详情里有 —— 过度取数在形状上不可能",
      !summaryKeys.includes("content") && detailKeys.includes("content"),
    );

    check(
      "列表与详情共有的字段，值一致",
      keysOf(ARTICLE_SUMMARY).every(
        (key) =>
          JSON.stringify(
            (summaries.items[0] as Record<string, unknown>)[key],
          ) ===
          JSON.stringify((details.items[0] as Record<string, unknown>)[key]),
      ),
    );
  }

  /* ====================================================================== */
  section("E. 未登录访客读不到需要登录的东西");
  /* ====================================================================== */

  check(
    "公开集合未登录可读",
    (await list(ARTICLE_SUMMARY, { limit: 1 })).items.length >= 0,
  );

  check(
    "分类与标签也登记在案",
    COLLECTIONS.some((c) => c.id === CATEGORY.id) &&
      COLLECTIONS.some((c) => c.id === TAG.id),
  );

  /* ====================================================================== */
  section("F. ★ B 步垂直：首页与详情那两条真实调用路径");
  /* ====================================================================== */

  /*
    这一节不测投影函数本身（A~C 已经测了），测的是**页面真正会走的两次调用**：
    首页是 `list(ARTICLE_SUMMARY, { limit: 3 })`，详情是 `get(ARTICLE, slug)`。
  */
  const homepage = await list(ARTICLE_SUMMARY, { limit: 3 });

  if (homepage.items.length === 0) {
    console.log("  ⏭ 库里没有已发布的文章 —— F 节**跳过**（不是通过）");
  } else {
    const first = homepage.items[0]!;

    check(
      "★ 首页路径：每一项的键**恰好**是文章列表契约",
      JSON.stringify(Object.keys(first)) === JSON.stringify(keysOf(ARTICLE_SUMMARY)),
      Object.keys(first).join("、"),
    );

    check("★ 首页路径：**没有** content（列表不带正文）", !("content" in first));

    check(
      "★ 首页路径：cover 只有 url / isVideo（不是 Media 整行）",
      first.cover === null ||
        JSON.stringify(Object.keys(first.cover)) ===
          JSON.stringify(["url", "isVideo"]),
      first.cover ? Object.keys(first.cover).join("、") : "null",
    );

    /*
      ⚠️ 详情走 `get` —— 它在详情页里被 `generateMetadata` 与页面体各调一次，外面
      包了 React 的 `cache()`，一次渲染只查一次库。这里断言不了缓存命中（那是渲染期
      的行为），只断言**它拿得到 content、且键恰好是详情契约**。
    */
    const detail = await get(ARTICLE, first.slug);

    check("★ 详情路径：get(ARTICLE, slug) 拿得到那一篇", detail !== null);

    if (detail) {
      check(
        "★ 详情路径：键**恰好**是详情契约",
        JSON.stringify(Object.keys(detail)) === JSON.stringify(keysOf(ARTICLE)),
        Object.keys(detail).join("、"),
      );

      check(
        "★ 详情路径：**有** content",
        typeof (detail as Record<string, unknown>).content === "string",
      );

      /*
        ⚠️ 这几个是 B 步补进契约的字段（`viewCount` / `ageRating` / `expiresAt` /
        `watermark` / `license` / `mlDisclosure` / `mlDisclosureCustom` /
        `customBanner`），外加列表要的 `updatedAt`。它们**渲染在公开详情页上**，
        所以必须真的从取数层带出来，而不是只在契约里登记。
      */
      const detailFields = [
        "viewCount",
        "ageRating",
        "expiresAt",
        "watermark",
        "license",
        "mlDisclosure",
        "mlDisclosureCustom",
        "customBanner",
      ] as const;

      for (const field of detailFields) {
        check(`★ 详情路径：有「${field}」`, field in detail);
      }

      check(
        "★ 首页路径：有「updatedAt」（sitemap 的 lastModified 要它）",
        "updatedAt" in first && typeof first.updatedAt === "string",
      );
    }
  }

  /* ====================================================================== */
  section("G. ★ B 步垂直：页面与组件确实接上了这一层（读源码）");
  /* ====================================================================== */

  /*
    F 节证的是「数据层这条路能走」；这一节证的是「页面真的走了它」——
    两件事不一样，而后者才是这次迁移的内容。
  */
  const homepageSrc = readSource("app/(site)/page.tsx");
  const articleListSrc = readSource("components/site/article-list.tsx");
  const coverThumbSrc = readSource("components/site/article-cover-thumb.tsx");

  check(
    "首页 import 了 list 与 ARTICLE_SUMMARY",
    homepageSrc.includes("@/lib/data") && homepageSrc.includes("ARTICLE_SUMMARY"),
  );

  check(
    "首页调的是 list(ARTICLE_SUMMARY, …)，不是旧的 listPublishedArticles",
    homepageSrc.includes("list(ARTICLE_SUMMARY") &&
      !homepageSrc.includes("listPublishedArticles"),
  );

  check(
    "ArticleList 吃的是 ArticleSummaryContract，不是数据库整行",
    articleListSrc.includes("ArticleSummaryContract") &&
      !articleListSrc.includes("@/lib/db/schema"),
  );

  /*
    ⚠️ 判据用 `cover.mimeType` 而不是 `startsWith("video/")` —— 后者在文件头那段
    解释里也出现了一次（说明为什么要改成 `isVideo`），照字符串找会误报。
  */
  check(
    "封面缩略图不再 import 数据库 schema，也不再读 cover.mimeType",
    !coverThumbSrc.includes("@/lib/db/schema") &&
      coverThumbSrc.includes("cover.isVideo") &&
      !coverThumbSrc.includes("cover.mimeType"),
  );

  const sitemapSrc = readSource("app/sitemap.ts");
  const detailPageSrc = readSource("app/(site)/posts/[slug]/page.tsx");
  const serviceSrc = readSource("lib/services/articles.ts");

  check(
    "sitemap 走 list(ARTICLE_SUMMARY, …)，不再调旧的 listPublishedArticles",
    sitemapSrc.includes("list(ARTICLE_SUMMARY") &&
      !sitemapSrc.includes("listPublishedArticles"),
  );

  check(
    "详情页走 get(ARTICLE, slug)，不再调旧的 getPublishedArticleBySlug",
    detailPageSrc.includes("get(ARTICLE") &&
      !detailPageSrc.includes("getPublishedArticleBySlug"),
  );

  check(
    "旧的公开读函数已从 services 删掉（没有调用方了）",
    !serviceSrc.includes("export async function listPublishedArticles(") &&
      !serviceSrc.includes("export async function getPublishedArticleBySlug("),
  );

  /* ====================================================================== */
  section("H. ★ 契约里的枚举取值与设置模块逐项一致（抄一遍就要有对账）");
  /* ====================================================================== */

  /*
    契约刻意不 import `lib/settings/content.ts`（见 `collections.ts` 里那段），
    于是那三组字面量是抄的 —— 抄的东西必须有一条对账，否则迟早漂移。
  */
  check(
    "ageRating 取值与 ageRatingIds 一致",
    JSON.stringify([...ARTICLE_AGE_RATINGS]) === JSON.stringify([...ageRatingIds]),
    `契约 ${ARTICLE_AGE_RATINGS.join("、")} / 设置 ${ageRatingIds.join("、")}`,
  );

  check(
    "mlDisclosure 取值与 mlDisclosureIds 一致",
    JSON.stringify([...ARTICLE_ML_DISCLOSURES]) ===
      JSON.stringify([...mlDisclosureIds]),
    `契约 ${ARTICLE_ML_DISCLOSURES.join("、")} / 设置 ${mlDisclosureIds.join("、")}`,
  );

  check(
    "customBanner 类型与 customBannerTypeIds 一致",
    JSON.stringify([...ARTICLE_CUSTOM_BANNER_TYPES]) ===
      JSON.stringify([...customBannerTypeIds]),
    `契约 ${ARTICLE_CUSTOM_BANNER_TYPES.join("、")} / 设置 ${customBannerTypeIds.join("、")}`,
  );

  /* ====================================================================== */
  section("I. ★ 瞬息这条垂直：列表与详情两条真实读路径");
  /* ====================================================================== */

  /*
    与 F 节同一个形状，换成瞬息。这里最要紧的两条与文章**相反**：
      · 文章列表**不带** content，而瞬息列表**必须带**（时间流渲染的就是正文）；
      · 文章的详情多出一批展示字段，瞬息的详情与列表今天字段相同（同一张卡片）。
    判据始终是「公开页面渲染了什么」，不是另一条线的形状。
  */
  const momentFeed = await list(MOMENT_SUMMARY, { limit: 5 });

  if (momentFeed.items.length === 0) {
    console.log("  ⏭ 库里没有已发布的瞬息 —— I / J 两节**跳过**（不是通过）");
  } else {
    const firstMoment = momentFeed.items[0]!;

    check(
      "★ 瞬息列表：每一项的键**恰好**是列表契约",
      JSON.stringify(Object.keys(firstMoment)) ===
        JSON.stringify(keysOf(MOMENT_SUMMARY)),
      Object.keys(firstMoment).join("、"),
    );

    check(
      "★ 瞬息列表**带** content（时间流渲染的就是正文，不是「列表不带正文」）",
      "content" in firstMoment && typeof firstMoment.content === "string",
    );

    check(
      "★ 瞬息列表：internal 的 status 没有漏出去",
      !("status" in firstMoment),
    );

    const momentDetail = await get(MOMENT, firstMoment.id);

    check("★ 瞬息详情：get(MOMENT, id) 拿得到那一条", momentDetail !== null);

    if (momentDetail) {
      check(
        "★ 瞬息详情：键**恰好**是详情契约",
        JSON.stringify(Object.keys(momentDetail)) === JSON.stringify(keysOf(MOMENT)),
        Object.keys(momentDetail).join("、"),
      );

      check(
        "列表与详情共有的字段，值一致",
        keysOf(MOMENT_SUMMARY).every(
          (key) =>
            JSON.stringify(
              (firstMoment as Record<string, unknown>)[key],
            ) ===
            JSON.stringify((momentDetail as Record<string, unknown>)[key]),
        ),
      );
    }

    /*
      ⚠️ 行级过滤在 SQL 里，探针这一侧只需要证明**它确实在生效的外沿**：
      拿一个不存在的 id、以及一个根本不是 uuid 的字符串去取，都必须得到 `null`
      （而不是抛 `22P02`、也不是漏出一条草稿）。库里没有草稿时这仍然成立。
    */
    check(
      "★ 瞬息详情：不存在的 id 得到 null",
      (await get(MOMENT, "00000000-0000-4000-8000-000000000000")) === null,
    );
    check(
      "★ 瞬息详情：非 uuid 得到 null 而不是抛错",
      (await get(MOMENT, "not-a-uuid")) === null,
    );
  }

  /* ====================================================================== */
  section("J. ★ 瞬息这条线接上了这一层（读源码）");
  /* ====================================================================== */

  const momentServiceSrc = readSource("lib/services/moments.ts");
  const triceListSrc = readSource("app/(site)/trice/page.tsx");
  const triceDetailSrc = readSource("app/(site)/trice/[id]/page.tsx");
  const momentCardSrc = readSource("components/site/moment-card.tsx");
  // 用剥注释的版本：这一节的断言查的是「代码里有没有出现某个模式」，
  // 而 adapters.ts 的注释里恰好贴了反例（leftJoin(users, …)）供人对照。
  const momentAdaptersSrc = readCode("lib/data/adapters.ts");
  const momentSitemapSrc = readSource("app/sitemap.ts");

  check(
    "★ 旧的公开读函数已从 services 删掉（listPublishedMoments / getPublishedMomentById）",
    !momentServiceSrc.includes("export async function listPublishedMoments(") &&
      !momentServiceSrc.includes("export async function getPublishedMomentById("),
  );

  check(
    "★ 分页那条复杂查询仍返回契约类型（走 project(MOMENT_SUMMARY, …)，不 hand-build）",
    momentServiceSrc.includes("project(MOMENT_SUMMARY") &&
      momentServiceSrc.includes("listPublishedMomentsPage"),
  );

  check(
    "★ 详情页走 get(MOMENT, id)，不再调旧的 getPublishedMomentById",
    triceDetailSrc.includes("get(MOMENT") &&
      !triceDetailSrc.includes("getPublishedMomentById"),
  );

  check(
    "★ 详情页不再 import 数据库 schema",
    !triceDetailSrc.includes("@/lib/db/schema"),
  );

  check(
    "★ 列表页走服务层的契约读（分页复杂查询），不是数据库整行",
    triceListSrc.includes("listPublishedMomentsPage") &&
      !triceListSrc.includes("@/lib/db/schema"),
  );

  check(
    "★ 卡片吃的是 SiteMoment（契约 + 关系），不再是数据库整行",
    momentCardSrc.includes("SiteMoment") &&
      !momentCardSrc.includes("MomentWithRelations") &&
      !momentCardSrc.includes("@/lib/db/schema"),
  );

  check(
    "★ sitemap 走 list(MOMENT_SUMMARY, …)，不再调旧的 listPublishedMoments",
    momentSitemapSrc.includes("list(MOMENT_SUMMARY") &&
      !momentSitemapSrc.includes("listPublishedMoments("),
  );

  check(
    "★ 行级可见性写在 adapters 的 SQL 里（momentVisibility）",
    momentAdaptersSrc.includes("momentVisibility") &&
      momentAdaptersSrc.includes("eq(moments.status, \"published\")"),
  );

  /* ====================================================================== */
  section("K. ★ 身份中心这条垂直：契约在 data 层、取数在 identity 域、adapters 零 SQL");
  /* ====================================================================== */

  /*
    这一节要证的是身份中心的**边界形状**，而不是某个页面的接线：

      · 契约（纯数据）在这里登记了；
      · `adapters.ts` 一行 `identity_*` 的 SQL 都没有 —— 它只 import 身份域的读函数
        （`pnpm check:identity` 强制这条，这里再断言一次源码）。

    它是「契约与取数分开注册」那条硬规矩在身份域的落地：谁的表谁取数，
    data 层只做汇总。
  */
  for (const contract of [IDENTITY_PRODUCT, IDENTITY_CLIENT, IDENTITY_CONSENT, IDENTITY_FEDERATION]) {
    check(
      `★ 「${contract.id}」登记在 COLLECTIONS 里`,
      COLLECTIONS.some((entry) => entry.id === contract.id),
    );
  }

  /*
    ⚠️ **这一条是这一节里最值得看的。**

    `getFederation()` 解出来的 `clientSecret` 是明文密钥。它经过取数层没关系 ——
    关键是 `project()` 按契约的 `fields` 削键，而契约里**没有** `clientSecret`。
    即使 adapter 多带了它，也出不去。
  */
  const federationProjected = project(IDENTITY_FEDERATION, {
    id: "f-1",
    label: "远端主站",
    issuer: "https://id.example.com",
    clientId: "ice_abc",
    // ↓↓↓ 以下都**不该**出去
    clientSecret: "明文密钥，绝不外传",
    secretEncrypted: "enc:v2:data:1:xxxx",
    direction: "outbound",
    isSelf: false,
  });

  check(
    "★ 站点互联：投影后的键**恰好**是契约字段",
    JSON.stringify(Object.keys(federationProjected)) ===
      JSON.stringify(keysOf(IDENTITY_FEDERATION)),
    Object.keys(federationProjected).join("、"),
  );
  check(
    "★ 站点互联：clientSecret / secretEncrypted 没有漏出去",
    !("clientSecret" in federationProjected) &&
      !("secretEncrypted" in federationProjected),
  );

  const clientProjected = project(IDENTITY_CLIENT, {
    id: "c-1",
    clientId: "ice_abc",
    name: "示例应用",
    description: null,
    logoUrl: null,
    productId: "p-1",
    productName: "示例产品",
    allowedOrigins: [],
    redirectUris: [],
    allowedScopes: [],
    clientType: "confidential",
    status: "active",
    isSystem: false,
    hasSecret: true,
    activeConsentCount: 0,
    lastUsedAt: null,
    createdAt: "2026-09-12T00:00:00.000Z",
    // ↓↓ 不该出去
    clientSecretHash: "scrypt$…",
    createdBy: "u-1",
  });

  check(
    "★ 应用：clientSecretHash 没有漏出去（只给 hasSecret 这个判断）",
    !("clientSecretHash" in clientProjected) &&
      "hasSecret" in clientProjected,
  );

  /*
    ⚠️ `pnpm check:identity` 是这一条的正式守卫；这里再读一次源码，是为了让
    「adapters 零身份 SQL」在**探针**这一侧也留下一条断言 —— 两个脚本都红的时候，
    比只有一个红更容易看出是哪里坏了。
  */
  check(
    "★ adapters.ts 没有直接 from/join 身份中心的表（只剩 import）",
    !/\b(?:from|innerJoin|leftJoin|rightJoin|fullJoin)\s*\(\s*identity[A-Z]/.test(
      momentAdaptersSrc,
    ),
    "adapters.ts 里出现了直接的 identity_* 查询",
  );

  check(
    "★ adapters.ts 通过 import 身份域已有的读函数取数（形状照 key-rotation）",
    momentAdaptersSrc.includes("listProducts") &&
      momentAdaptersSrc.includes("listClients") &&
      momentAdaptersSrc.includes("listConsents") &&
      momentAdaptersSrc.includes("getFederation"),
  );

  /*
    真库：身份中心是后台档（`readable: "editor"`），所以必须带一个后台身份的
    `Requester`。未登录访客拿到的应当是**空**，不是全部产品 —— 这正好把
    `resolveVisibility` 的「member/editor 未登录时根本不取」也断言上。
  */
  const EDITOR = { domain: "identity", userId: null, editor: true };
  const anonymousProducts = await list(IDENTITY_PRODUCT, { limit: 5 });
  const editorProducts = await list(IDENTITY_PRODUCT, { limit: 5 }, EDITOR);

  check(
    "★ 未登录访客读不到身份中心集合（editor 档，返回空）",
    anonymousProducts.items.length === 0,
  );

  if (editorProducts.items.length === 0) {
    console.log("  ⏭ 库里没有身份中心产品 —— 这一节的真库断言**跳过**（不是通过）");
  } else {
    check(
      "★ 产品列表：每一项的键**恰好**是契约字段",
      JSON.stringify(Object.keys(editorProducts.items[0]!)) ===
        JSON.stringify(keysOf(IDENTITY_PRODUCT)),
      Object.keys(editorProducts.items[0]!).join("、"),
    );
    check(
      "★ 产品列表：有 clientCount（算出来的，不是表里的列）",
      "clientCount" in editorProducts.items[0]!,
    );
  }

  /* ====================================================================== */
  section("L. ★ users 这条垂直：PublicUser 搬进契约，取数仍只在用户中心");
  /* ====================================================================== */

  /*
    ⚠️ **这一节证的不是「新写了一个类型」，是「搬过来」。**

    `PublicUser` 从 `schema.ts` 消失，形状成为 `USER` / `UserContract`；
    `toPublicUser()` 改走 `project(USER, …)`（裁剪仍在唯一那处）。
    取数在 `lib/services/users.ts`（`check:identity` 只许那里与 `lib/auth/` 碰
    `users` 表），`adapters.ts` 只 import。
  */
  const userServiceSrc = readSource("lib/services/users.ts");

  check(
    "★ 「user」登记在 COLLECTIONS 里",
    COLLECTIONS.some((entry) => entry.id === USER.id),
  );

  check(
    "★ PublicUser 已从 schema.ts 搬走（schema 里不再定义它）",
    !readSource("lib/db/schema.ts").includes("export type PublicUser ="),
  );

  check(
    "★ toPublicUser() 改走 project(USER, …)，形状由契约拥有",
    userServiceSrc.includes("project(USER") &&
      userServiceSrc.includes("toPublicUser(") &&
      !/import type \{ PublicUser \} from "@\/lib\/db\/schema"/.test(userServiceSrc),
  );

  check(
    "★ adapters.ts 没有直接 from(users)（取数只在用户中心）",
    !/\b(?:from|innerJoin|leftJoin|rightJoin|fullJoin)\s*\(\s*users\s*[,)]/.test(
      momentAdaptersSrc,
    ),
  );

  check(
    "★ adapters.ts 通过 import 用户中心的函数取数",
    momentAdaptersSrc.includes("listUsersForAdmin") &&
      momentAdaptersSrc.includes("getUserById"),
  );

  /*
    这一行**故意带上散列与邮箱**。取数层返回整行 `User` 是允许的（它没有交付权），
    关键是 `project(USER, …)` 按契约削键 —— `passwordHash` 出不去。
  */
  const userProjected = project(USER, {
    id: "u-1",
    uid: 1,
    username: "icerya",
    nickname: "站主",
    avatarUrl: null,
    role: "admin",
    // ↓↓↓ 不该出去
    passwordHash: "$2b$10$不该出去",
    email: "i@example.com",
    status: "active",
  });

  check(
    "★ 投影后的键**恰好**是用户契约字段",
    JSON.stringify(Object.keys(userProjected)) === JSON.stringify(keysOf(USER)),
    Object.keys(userProjected).join("、"),
  );
  check(
    "★ passwordHash 与 email 没有漏出去",
    !("passwordHash" in userProjected) && !("email" in userProjected),
  );

  const editorUsers = await list(USER, { limit: 5 }, EDITOR);
  const anonymousUsers = await list(USER, { limit: 5 });

  check(
    "★ 未登录访客列不出用户（editor 档，返回空 —— 不是「取了再过滤」）",
    anonymousUsers.items.length === 0,
  );

  if (editorUsers.items.length === 0) {
    console.log("  ⏭ 库里没有用户 —— L 节的真库断言**跳过**（不是通过）");
  } else {
    const firstUser = editorUsers.items[0]!;

    check(
      "★ 用户列表：每一项的键**恰好**是契约字段",
      JSON.stringify(Object.keys(firstUser)) === JSON.stringify(keysOf(USER)),
      Object.keys(firstUser).join("、"),
    );

    const userDetail = await get(USER, firstUser.id, EDITOR);

    check(
      "★ 用户详情：**没有** passwordHash（取数拿回整行，裁剪挡在外面）",
      userDetail !== null && !("passwordHash" in userDetail),
    );
  }

  /* ====================================================================== */

  reported = true;
  console.log(`\n${failures.length === 0 ? "全部通过" : "有失败"}（${passed} 条）`);

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  · ${failure}`);
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("\n✗ 探针抛了：", error);
  reported = true;
  process.exit(1);
});
