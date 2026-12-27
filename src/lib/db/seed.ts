import "dotenv/config";

import { eq, sql } from "drizzle-orm";

// `./client`, not `./` — the barrel re-exports behind `server-only`, which
// throws when loaded outside a React Server Component runtime.
import { closeDb, db } from "./client";
import {
  appMeta,
  articleCategories,
  articles,
  categories,
  mediaCollections,
  siteSettings,
} from "./schema";
// Relative rather than `@/`, to match this file's own imports and to keep the
// script's module resolution independent of tsconfig path mapping.
import { DEFAULT_CATEGORY, MEDIA_COLLECTIONS } from "../settings/content";
import {
  SAMPLE_ARTICLE_CONTENT,
  SAMPLE_ARTICLE_EXCERPT,
  SAMPLE_ARTICLE_SLUG,
  SAMPLE_ARTICLE_TITLE,
} from "./seed-article";
import { seedGallery } from "./seed-gallery";
import { seedLinkerDomainRules } from "./seed-linker";
import { seedDefaults } from "../settings/registry";

/**
 * Idempotent development seed.
 *
 * 可重复执行：每一步都先查后写，站主改过的值不会被覆盖。
 *
 * **例外是两处代码拥有的分类** —— 内置媒体分类（`MEDIA_COLLECTIONS`）与系统默认分类
 * （`DEFAULT_CATEGORY`）。它们的名字与说明写在代码里而不是库里，所以每次都对账
 * （见下面调用处的说明）。想用自己的名字应该新建一个分类。
 *
 * 刻意**不**在应用启动时跑：迁移与种子和启动分离，重启服务不会重置任何东西。
 *
 *   pnpm db:seed
 */

/**
 * 全新安装时那一篇示例文章。
 *
 * 正文、标题与摘要在 `seed-article.ts` —— 那边一半写成 Markdown、一半按编辑器节点造，
 * 文件头写着为什么必须分成两段。这里只负责把它交给种子流程。
 *
 * ⚠️ 入库的**必须是 Lexical 状态**，而 `contentFormat` 必须与它对上。这一篇此前叫
 * 「Hello, Markdown」，正文以 `"markdown"` 存着 —— 那是一个全新安装的站点会带着
 * 一篇「格式是旧文档」的样例出厂。
 *
 * ⚠️ 格式与内容对不上不会报错：读的时候那条分支会把一段 JSON 当成 Markdown 渲染，
 * 页面上是一大坨乱码，而写入那一步一切正常。这正是 `patchArticleAction` 那条
 * 「格式由调用方声明、写入前校验」要防的事。
 */
const SAMPLE_ARTICLE = {
  title: SAMPLE_ARTICLE_TITLE,
  slug: SAMPLE_ARTICLE_SLUG,
  excerpt: SAMPLE_ARTICLE_EXCERPT,
  /*
    ⚠️ **发布态，不是草稿。**

    这一篇的定位是 WordPress 那个「世界，你好」：既是示例文章，也是写这软件的人
    给站主的第一封信。草稿态等于它不会出现在站点上 —— 而一封没人读得到的欢迎信
    没有意义，何况全新安装的站点本来就空着一片，那一篇正好把首页填上。

    📌 想让它不出现，站主把它转成草稿或删掉即可，那是他自己的站点。
  */
  status: "published" as const,
  /*
    发布态必须同时提供发布时间。库里有约束，判据是：

        status = 'published' 且 published_at 不为空，或者
        status = 'draft'     且 published_at 为空

    （articles_published_at_consistent_with_status，见 schema.ts。）

    缺了发布时间，播种会在写入示例文章时抛出，而种子照片排在后面，
    于是全新安装的站点首页没有内容。2026-09-20 实测发生过：设置写入 217 条、
    种子照片一张未播。该路径只有全新安装才走得到，既有开发库里早已存在，
    因此平时无人触碰。
  */
  publishedAt: new Date(),
  contentFormat: "lexical" as const,
  content: SAMPLE_ARTICLE_CONTENT,
};

async function seed() {
  /* ------------------------------- app_meta ------------------------------ */
  const metaRows = await db.select().from(appMeta).limit(1);

  if (metaRows.length === 0) {
    const [row] = await db
      .insert(appMeta)
      .values({
        environment: process.env.NODE_ENV ?? "local",
        note: "Initial provisioning.",
      })
      .returning();
    console.log("✓ Seeded app_meta:", row.id);
  } else {
    console.log(`↷ app_meta already has ${metaRows.length} row(s), skipping.`);
  }

  /* ----------------------------- site_settings --------------------------- */
  // The defaults come from the settings registry, so a new built-in setting is
  // seeded by declaring it there and nowhere else.
  //
  // `onConflictDoNothing` on the unique key makes this safe to re-run without
  // clobbering values an admin has edited.
  const insertedSettings = await db
    .insert(siteSettings)
    .values(seedDefaults())
    .onConflictDoNothing({ target: siteSettings.key })
    .returning({ key: siteSettings.key });

  if (insertedSettings.length > 0) {
    console.log(
      `✓ Seeded ${insertedSettings.length} setting(s):`,
      insertedSettings.map((s) => s.key).join(", "),
    );
  } else {
    console.log("↷ All default settings already present, skipping.");
  }

  /* --------------------------- 媒体分类 ---------------------------- */
  /*
    这三条是**种子数据而不是枚举**：`media_collections` 是一张真表，站主可以往里加分类。

    ── 为什么这里是对账（upsert）而不是只插不覆盖 ──────────────────────────
    另外几处种子都是 `onConflictDoNothing`，这一处不是，差别在于**谁拥有这条数据**：

      「站点名称」是站主的，代码里的值只是它的初始值，改过之后就不该再被覆盖。

      而这两个内置分类是**代码拥有的** —— 它们的名字与说明写在 `MEDIA_COLLECTIONS`
      里，`is_system` 标的就是这件事。只插不覆盖的话，改了代码里的文案而库里不动，
      界面上会一直显示旧的那句，而且没有任何地方会提示两边已经不一致。

    站主想要自己的名字，应该新建一个分类 —— 那才是「可扩展」的意思。站主自建的那些
    不在这张表里，因此不会被碰到。
  */
  const syncedCollections = await db
    .insert(mediaCollections)
    .values([...MEDIA_COLLECTIONS])
    .onConflictDoUpdate({
      target: mediaCollections.slug,
      set: {
        label: sql`excluded.label`,
        description: sql`excluded.description`,
        sortOrder: sql`excluded.sort_order`,
        isSystem: sql`excluded.is_system`,
        allowUpload: sql`excluded.allow_upload`,
      },
    })
    .returning({ slug: mediaCollections.slug });

  console.log(
    `✓ Synced ${syncedCollections.length} built-in media collection(s): ${syncedCollections
      .map((c) => c.slug)
      .join(", ")}`,
  );

  /* --------------------------- 系统默认分类 ---------------------------- */
  /*
    与上面媒体分类同理，是对账（upsert）而不是只插不覆盖：`DEFAULT_CATEGORY` 是
    **代码拥有**的，改了代码里的文案而库里不动，界面上会一直显示旧的那句，且没有任何
    地方会提示两边已经不一致。

    站主自建的分类不在这里，因此不会被碰到。
  */
  const [defaultCategory] = await db
    .insert(categories)
    .values({ ...DEFAULT_CATEGORY })
    .onConflictDoUpdate({
      target: categories.slug,
      set: {
        name: sql`excluded.name`,
        description: sql`excluded.description`,
        sortOrder: sql`excluded.sort_order`,
        isSystem: sql`excluded.is_system`,
      },
    })
    .returning({ id: categories.id, slug: categories.slug });

  console.log(`✓ Synced system category: ${defaultCategory.slug}`);

  /* ------------------------------- articles ------------------------------ */
  const existingArticle = await db
    .select({ id: articles.id })
    .from(articles)
    .where(eq(articles.slug, SAMPLE_ARTICLE.slug))
    .limit(1);

  if (existingArticle.length === 0) {
    const [row] = await db
      .insert(articles)
      .values(SAMPLE_ARTICLE)
      .returning({ id: articles.id, slug: articles.slug });

    /*
      样例文章没有分类，按约定归入默认分类。

      这一句不是可有可无的：迁移 0015 只在**已有的**数据上跑过一次，此后新建的文章
      不会自动获得归属 —— 兜底逻辑在写入路径上（`services/article-placement.ts`），
      而 seed 走的是裸 insert，绕过了那一层。
    */
    await db
      .insert(articleCategories)
      .values({ articleId: row.id, categoryId: defaultCategory.id })
      .onConflictDoNothing();

    console.log("✓ Seeded welcome article:", row.slug);
  } else {
    /*
      ⚠️ 判据是按 slug 查的，所以**已有的开发库里会多出一篇**。

      老那一篇叫 `hello-markdown`（正文存成旧格式），新的叫
      `hello-icerya-space`。两条都在的库里，那一篇老的是一份**仍然有价值的覆盖**
      —— 它走的是前台那条 `contentFormat: "markdown"` 的渲染分支。想看新的那篇，
      把老的删掉即可；种子不去动它：它可能已经被站主改过，而「删掉别人改过的
      东西」不是种子该做的事。
    */
    console.log("↷ Sample article already present, skipping.");
  }

  /* ------------------------------- 相册 ------------------------------ */
  /*
    四张种子照片。**放在最后**，因为这一步依赖上面同步过的媒体分类（`album` 必须
    已经在库里）—— 也依赖存储目录可用，而那要等迁移跑完、容器起来。

    细节与理由见 `seed-gallery.ts`。
  */
  await seedGallery();

  /* ----------------------------- Linker ----------------------------- */
  /*
    域名规则的起点。与上面两步**不同**：只在表为空时写，之后那张表完全属于站主
    —— 理由见 `seed-linker.ts` 的文件头。
  */
  await seedLinkerDomainRules();

  console.log(
    "\nSeed complete. Nothing was overwritten, except the code-owned categories (media collections and the system default category).",
  );
}

seed()
  .catch((error) => {
    console.error("✗ Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    // The pool keeps the process alive; close it so the script actually exits.
    await closeDb();
  });
