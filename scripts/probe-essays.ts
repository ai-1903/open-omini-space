/**
 * 随笔服务层与契约层的探针。
 *
 * 数据库那份（`probe-essay-constraints.sql`）只证明约束会响；这一个走真正的服务函数，
 * 检查校验层、状态转换、元数据归一与**行级可见性**的结论对不对。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-essays.ts
 *
 * ── 为什么要 `--conditions=react-server` ─────────────────────────────────
 * 它 import 服务层，而服务层 import `@/lib/db` 这个桶文件，桶文件在 `server-only`
 * 后面。`server-only` 的两个入口是 `react-server → 空模块` 与 `default → 抛错`，
 * 所以这个条件让同一次导入在脚本里也成立，而不是去改服务的导入方式。
 *
 * ── 它会写库，跑完自清 ──────────────────────────────────────────────────
 * 夹具的 slug 与名字一律以 `probe-essay-` 开头。清场按**这个固定前缀**删，而不是按
 * 本次登记过的 id —— 上一次崩在半路留下的行，这一次开头的清场会顺手带走它。
 *
 * 前缀每次跑都换（`probe-${Date.now()}`）的话，上次那些行**既清不掉也数不到**，
 * 于是「残留为 0」这个断言对它们永远为真。这条判据是踩出来的，记在 co-work 坑 19-b。
 *
 * ── 它验的是「结论」，不是「跑通了」────────────────────────────────────
 * 最要紧的两条：
 *   · **草稿不可见** —— 契约层的 `list` 与 `get` 都必须看不见它，而后台列表要看得见。
 *     这条分开测，因为「两边都看不见」与「两边都看得见」各是一种坏法，而它们从
 *     「前台没报错」上是分辨不出来的。
 *   · **清空元数据落成 NULL 而不是空串** —— 库里两种存储都收，所以这一层不归一的话，
 *     前台会渲染出一个只有分隔点的空白元数据行（见 `essay-meta.tsx`）。
 */
import "dotenv/config";

import { like, sql } from "drizzle-orm";

import { get, list } from "@/lib/data";
import { ESSAY, ESSAY_SUMMARY } from "@/lib/data/collections";
import { db } from "@/lib/db";
import { essayTopics, essays } from "@/lib/db/schema";
import {
  createEssay,
  createEssayTopic,
  deleteEssay,
  deleteEssayTopic,
  getEssayById,
  listAllEssaysWithTopics,
  listEssayTopics,
  patchEssay,
  patchEssayMeta,
  setEssayStatus,
  updateEssayTopic,
} from "@/lib/services/essays";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/**
 * 夹具前缀。**固定**，不含时间戳 —— 理由见文件头。
 *
 * 每一次跑用同一批 slug，所以开头的清场也顺带保证「上一次崩了留下的行」不会累积。
 */
const PREFIX = "probe-essay-";

/** 本次运行的后缀，只为让同一秒内的多次运行不互相撞唯一索引。 */
const RUN = Math.random().toString(36).slice(2, 8);

const slugFor = (name: string) => `${PREFIX}${RUN}-${name}`;

/** 清场 + 残留计数。开头与结尾各调一次。 */
async function sweep(): Promise<{ essays: number; topics: number }> {
  await db.delete(essays).where(like(essays.slug, `${PREFIX}%`));
  await db.delete(essayTopics).where(like(essayTopics.slug, `${PREFIX}%`));

  const [row] = await db
    .select({
      essays: sql<number>`(select count(*) from ${essays} where ${essays.slug} like ${`${PREFIX}%`})::int`,
      topics: sql<number>`(select count(*) from ${essayTopics} where ${essayTopics.slug} like ${`${PREFIX}%`})::int`,
    })
    .from(essays)
    .limit(1);

  return row ?? { essays: 0, topics: 0 };
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

let reported = false;

async function main() {
  // 开头的清场：把上一次崩在半路留下的行带走，免得它们混进后面的计数。
  const before = await sweep();
  if (before.essays > 0 || before.topics > 0) {
    console.log(
      `  （开头清场带走了上一次的残留：随笔 ${before.essays} 条、专题 ${before.topics} 条）`,
    );
  }

  /* ======================================================================= */
  section("1. 创建与 slug");
  /* ======================================================================= */

  const created = await createEssay({
    title: "探针：第一篇",
    slug: slugFor("alpha"),
    content: "第一篇的正文。",
    status: "draft",
    contentFormat: "markdown",
  });

  check("草稿能创建", created.ok, created.ok ? "" : created.message);

  /* ===================================================================== */
  /*
    ══════════════════════════════════════════════════════════════════════
     声明的格式与内容不符时，必须当场拒绝
    ══════════════════════════════════════════════════════════════════════
     这条钉的是这整套修复里最要紧的那一层。

     改之前：服务层把 `contentFormat` 写死成 `"lexical"`，于是任何非编辑器的
     调用方传一段 Markdown 进去，会被当成 Lexical state 存库；取数层见
     `lexical` 就去做投影，而那段文字不是合法 JSON —— 投影的 catch 返回空串。
     **正文静默变成空串，不报任何错。**

     只让调用方「声明格式」是不够的，那只是把假设从一处挪到另一处 —— 将来还会
     有人声明错。有了这一条，声明错就是一次可见的失败。

     ⚠️ 断言的是**失败**，不只是「没成功」。`!result.ok` 里如果没有
     `code === "VALIDATION"`，一个「数据库炸了」的失败也会让这条通过 ——
     而它证明的东西完全不同。
  */
  const mismatched = await createEssay({
    title: "探针：格式声明与内容不符",
    slug: slugFor("mismatch"),
    content: "这是一段 Markdown，不是 Lexical state。",
    contentFormat: "lexical",
    status: "draft",
  });

  check(
    "声明 lexical 却喂 Markdown：被拒绝，不是写进去",
    !mismatched.ok,
    mismatched.ok ? "写进去了 —— 这就是静默丢正文那条路" : "",
  );
  check(
    "而且拒绝的理由是 VALIDATION",
    !mismatched.ok && mismatched.code === "VALIDATION",
    mismatched.ok ? "" : `实得 ${mismatched.code}`,
  );

  // 同一段内容声明成 markdown 就该通过 —— 否则上面那条只是「什么都拒绝」。
  const honest = await createEssay({
    title: "探针：同样内容声明成 markdown",
    slug: slugFor("honest"),
    content: "这是一段 Markdown，不是 Lexical state。",
    contentFormat: "markdown",
    status: "draft",
  });

  check(
    "同样一段内容声明成 markdown 就能写进去",
    honest.ok,
    honest.ok ? "" : honest.message,
  );

  if (honest.ok) {
    const back = await getEssayById(honest.data.id);
    check(
      "而且读回来是原样的那段文字，不是空串",
      back?.content === "这是一段 Markdown，不是 Lexical state。",
      JSON.stringify(back?.content),
    );

    await deleteEssay(honest.data.id);
  }


  if (!created.ok) throw new Error("第一篇文章就建不出来，后面的断言没有意义");

  const alphaId = created.data.id;
  check("创建时 status 是 draft", created.data.status === "draft");
  check("草稿没有发布时间", created.data.publishedAt === null);
  check("bookmark 默认是 false", created.data.bookmark === false);
  check("mood / weather 默认为 NULL", created.data.mood === null && created.data.weather === null);

  // 中文标题推不出 ASCII slug —— 回退到 essay-<时间戳>，而不是一个空 slug。
  const chineseTitle = await createEssay({
    title: "探针：纯中文标题",
    slug: "",
    content: "正文。",
    status: "draft",
    contentFormat: "markdown",
  });
  check(
    "纯中文标题会退回 essay-<时间戳>，而不是空 slug",
    chineseTitle.ok && chineseTitle.data.slug.startsWith("essay-"),
    chineseTitle.ok ? chineseTitle.data.slug : chineseTitle.message,
  );

  const forcedSlug = chineseTitle.ok ? chineseTitle.data.slug : "";
  check(
    "回退出来的 slug 可读且非空",
    forcedSlug.length > "essay-".length,
    forcedSlug,
  );

  // 撞 slug：服务层应当去重成 -2，而不是让唯一索引报错。
  const clash = await createEssay({
    title: "探针：撞 slug",
    slug: slugFor("alpha"),
    content: "正文。",
    status: "draft",
    contentFormat: "markdown",
  });
  check(
    "重复的 slug 被自动改成 -2 后缀",
    clash.ok && clash.data.slug === `${slugFor("alpha")}-2`,
    clash.ok ? clash.data.slug : clash.message,
  );

  /* ======================================================================= */
  section("2. 状态转换：publishedAt 的四种走法");
  /* ======================================================================= */

  const published = await setEssayStatus(alphaId, "published");
  check("draft → published 成功", published.ok);
  check(
    "draft → published 给了发布时间",
    published.ok && published.data.publishedAt !== null,
  );

  const firstPublishedAt = published.ok ? published.data.publishedAt : null;

  const republished = await setEssayStatus(alphaId, "published");
  check(
    "published → published 保持原来的时间（不是每次都刷新）",
    republished.ok &&
      republished.data.publishedAt?.getTime() === firstPublishedAt?.getTime(),
  );

  const backToDraft = await setEssayStatus(alphaId, "draft");
  check("published → draft 清空了发布时间", backToDraft.ok && backToDraft.data.publishedAt === null);

  const again = await setEssayStatus(alphaId, "published");
  check(
    "走了一趟草稿再发布，拿到的是**新**时间",
    again.ok &&
      again.data.publishedAt !== null &&
      again.data.publishedAt.getTime() !== firstPublishedAt?.getTime(),
  );

  /* ======================================================================= */
  section("3. 行级可见性：草稿出不去，后台看得见");
  /* ======================================================================= */

  const draftOnly = await createEssay({
    title: "探针：一条草稿",
    slug: slugFor("draft"),
    content: "草稿的正文。",
    status: "draft",
    contentFormat: "markdown",
  });
  if (!draftOnly.ok) throw new Error("建不出草稿");

  const draftId = draftOnly.data.id;
  const draftSlug = draftOnly.data.slug;

  const publicList = await list(ESSAY_SUMMARY, { limit: 100 });
  check(
    "契约层的列表看不见草稿",
    !publicList.items.some((row) => row.id === draftId),
  );

  const publicGet = await get(ESSAY, draftSlug);
  check("契约层按 slug 取不到草稿", publicGet === null);

  const adminList = await listAllEssaysWithTopics();
  check(
    "后台列表看得见草稿",
    adminList.some((row) => row.id === draftId),
  );

  const publishedNow = await setEssayStatus(draftId, "published");
  check("把那条草稿发布出去", publishedNow.ok);

  const publicListAfter = await list(ESSAY_SUMMARY, { limit: 100 });
  check(
    "发布之后，契约层的列表看得见它了",
    publicListAfter.items.some((row) => row.id === draftId),
  );

  const publicGetAfter = await get(ESSAY, draftSlug);
  check("发布之后，按 slug 取得到", publicGetAfter !== null);
  check(
    "契约层的详情带着正文",
    publicGetAfter !== null && publicGetAfter.content === "草稿的正文。",
  );
  check(
    "契约层的列表**不带**正文（列表契约里没有这个字段）",
    !Object.hasOwn(publicListAfter.items[0] ?? {}, "content"),
  );

  /* ======================================================================= */
  section("4. patchEssay：合并之后再整体校验");
  /* ======================================================================= */

  const patched = await patchEssay(alphaId, { content: "改过的正文。" });
  check("只 patch 正文能成功", patched.ok);
  check(
    "只 patch 正文不会把标题清掉",
    patched.ok && patched.data.title === "探针：第一篇",
    patched.ok ? patched.data.title : patched.message,
  );
  check(
    "只 patch 正文不会把状态带回去",
    patched.ok && patched.data.status === "published",
  );

  const badPatch = await patchEssay(alphaId, { title: "   " });
  check(
    "patch 一个只有空白的标题会被整体校验拦下（而不是撞数据库 CHECK 变成 500）",
    !badPatch.ok && badPatch.code === "VALIDATION",
    badPatch.ok ? "居然通过了" : badPatch.code,
  );

  /* ======================================================================= */
  section("5. 元数据：空串落成 NULL");
  /* ======================================================================= */

  const withMeta = await patchEssayMeta(alphaId, {
    mood: "平静",
    weather: "晴",
    bookmark: true,
  });
  check("写心情与天气", withMeta.ok);
  check(
    "心情与天气落库了",
    withMeta.ok && withMeta.data.mood === "平静" && withMeta.data.weather === "晴",
  );
  check("书签打开了", withMeta.ok && withMeta.data.bookmark === true);

  const cleared = await patchEssayMeta(alphaId, { mood: "", weather: "   " });
  check("清空心情与天气", cleared.ok);
  check(
    "空串与纯空白都落成 NULL，不是空字符串",
    cleared.ok && cleared.data.mood === null && cleared.data.weather === null,
    cleared.ok ? `mood=${JSON.stringify(cleared.data.mood)} weather=${JSON.stringify(cleared.data.weather)}` : cleared.message,
  );

  /* ======================================================================= */
  section("6. 专题：删专题不删随笔");
  /* ======================================================================= */

  const topic = await createEssayTopic({
    name: "探针专题",
    slug: slugFor("topic"),
    description: "探针用的一句话描述",
    introduce: "# 探针介绍\n\n这是一段 Markdown。",
    icon: "probe-icon",
    introduceFormat: "markdown",
  });
  check("专题能创建", topic.ok, topic.ok ? "" : topic.message);

  if (!topic.ok) throw new Error("建不出专题");

  const topicId = topic.data.id;

  check(
    "专题的描述、介绍与图标能存能取",
    topic.data.description === "探针用的一句话描述" &&
      topic.data.introduce === "# 探针介绍\n\n这是一段 Markdown。" &&
      topic.data.icon === "probe-icon",
    JSON.stringify({
      description: topic.data.description,
      introduce: topic.data.introduce,
      icon: topic.data.icon,
    }),
  );

  /*
    「不填」与「填了空」要落在同一个地方。

    `description` 在库里非空且默认空串，`introduce` 与 `icon` 可空 —— 三条列的形状
    不同，而它们对「没有内容」的表达必须一致：都读成「这一项没有」。若 description
    落成 null、另两个落成空串（或反过来），每一个读取处都要分别处理两种「没有」。
  */
  const bareTopic = await createEssayTopic({
    name: "探针专题（无附加字段）",
    slug: slugFor("topic-bare"),
    introduceFormat: "markdown",
  });
  check(
    "不填描述时落成空串而不是 null，介绍与图标落成 null",
    bareTopic.ok &&
      bareTopic.data.description === "" &&
      bareTopic.data.introduce === null &&
      bareTopic.data.icon === null,
    bareTopic.ok
      ? JSON.stringify({
          description: bareTopic.data.description,
          introduce: bareTopic.data.introduce,
          icon: bareTopic.data.icon,
        })
      : bareTopic.message,
  );
  if (bareTopic.ok) await deleteEssayTopic(bareTopic.data.id);

  const updatedTopic = await updateEssayTopic(topicId, {
    name: "探针专题",
    slug: slugFor("topic"),
    description: "改过的描述",
    introduce: "",
    icon: "",
    introduceFormat: "markdown",
  });
  check(
    "专题的三个字段可改，且传空串能清回 NULL",
    updatedTopic.ok &&
      updatedTopic.data.description === "改过的描述" &&
      updatedTopic.data.introduce === null &&
      updatedTopic.data.icon === null,
    updatedTopic.ok
      ? JSON.stringify({
          description: updatedTopic.data.description,
          introduce: updatedTopic.data.introduce,
          icon: updatedTopic.data.icon,
        })
      : updatedTopic.message,
  );

  const topicClash = await createEssayTopic({
    name: "撞 slug 的专题",
    slug: slugFor("topic"),
    introduceFormat: "markdown",
  });
  check(
    "重复的专题 slug 被拒绝（不是自动改名 —— 专题是站主自己起的名字）",
    !topicClash.ok,
  );

  const assigned = await patchEssayMeta(alphaId, { topicId });
  check("把随笔归到专题下", assigned.ok && assigned.data.topicId === topicId);

  const withTopic = await get(ESSAY, slugFor("alpha"));
  check(
    "契约层的 topic 是解析好的对象（含名字与 slug），不是外键 id",
    withTopic !== null &&
      withTopic.topic !== null &&
      withTopic.topic.name === "探针专题" &&
      typeof withTopic.topic.slug === "string",
    withTopic ? JSON.stringify(withTopic.topic) : "取不到",
  );

  const removed = await deleteEssayTopic(topicId);
  check("删掉专题", removed.ok);

  const survivor = await getEssayById(alphaId);
  check(
    "随笔还在（外键是 set null，不是 cascade）",
    survivor !== null,
    survivor === null ? "随笔跟着专题一起没了" : "",
  );
  check(
    "它的 topicId 变成了 NULL",
    survivor !== null && survivor.topicId === null,
  );

  const afterDelete = await get(ESSAY, slugFor("alpha"));
  check("契约层的 topic 随之变成 null", afterDelete !== null && afterDelete.topic === null);

  /* ======================================================================= */
  section("7. 分页：limit 与 cursor");
  /* ======================================================================= */

  /*
    自己造够 3 条已发布的。

    不依赖库里恰好有什么。第一版写的是「公开随笔不足 3 条就跳过这一段」—— 那种写法
    在一个空库上会永远静默通过，而这里恰恰是分页唯一被测到的地方。跳过一段断言与
    删掉它没有分别，只是更难发现。
  */
  for (let i = 1; i <= 3; i += 1) {
    const seeded = await createEssay({
      title: `探针：分页 ${i}`,
      slug: slugFor(`page-${i}`),
      content: "分页夹具的正文。",
      status: "published",
      contentFormat: "markdown",
    });

    if (!seeded.ok) throw new Error(`分页夹具 ${i} 建不出来：${seeded.message}`);
  }

  const page1 = await list(ESSAY_SUMMARY, { limit: 2 });
  check(
    "limit 真的在限制返回条数",
    page1.items.length === 2,
    `取到 ${page1.items.length} 条`,
  );
  check("还有下一页时给出 cursor", page1.nextCursor !== null);

  if (page1.nextCursor) {
    const page2 = await list(ESSAY_SUMMARY, {
      limit: 2,
      cursor: page1.nextCursor,
    });
    const ids1 = page1.items.map((row) => row.id);

    check(
      "cursor 挪得动，第二页与第一页不重叠",
      page2.items.length > 0 &&
        page2.items.every((row) => !ids1.includes(row.id)),
    );
    check(
      "第二页比第一页早（按发布时间倒序，不是随机顺序）",
      page2.items[0] !== undefined &&
        (page2.items[0].publishedAt ?? "") <= (page1.items[0]?.publishedAt ?? ""),
    );
  }

  /* ======================================================================= */
  section("8. 删除");
  /* ======================================================================= */

  const del = await deleteEssay(alphaId);
  check("随笔能删除", del.ok);
  check("删过之后按 id 取不到", (await getEssayById(alphaId)) === null);

  const delAgain = await deleteEssay(alphaId);
  check("重复删除给出 NOT_FOUND，而不是抛错", !delAgain.ok && delAgain.code === "NOT_FOUND");

  const badId = await deleteEssay("not-a-uuid");
  check("非 uuid 的 id 给出 NOT_FOUND", !badId.ok && badId.code === "NOT_FOUND");

  /* ======================================================================= */
  section("9. 专题列表");
  /* ======================================================================= */

  await createEssayTopic({
    name: "探针专题二",
    slug: slugFor("topic2"),
    sortOrder: 5,
    introduceFormat: "markdown",
  });
  await createEssayTopic({
    name: "探针专题一",
    slug: slugFor("topic1"),
    sortOrder: 1,
    introduceFormat: "markdown",
  });

  const topics = await listEssayTopics();
  const mine = topics.filter((row) => row.slug.startsWith(PREFIX));
  check("两个专题都在列表里", mine.length === 2, `取到 ${mine.length} 条`);
  check(
    "按 sortOrder 排（1 在 5 前面）",
    mine.length === 2 && mine[0].slug === slugFor("topic1"),
    mine.map((row) => `${row.slug}@${row.sortOrder}`).join(", "),
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    /* ---------------------------------------------------------------------- */
    /* 清场                                                                    */
    /* ---------------------------------------------------------------------- */

    const left = await sweep();

    console.log(
      `\n=== 随笔探针：${passed} 条通过，${failures.length} 条失败 ===`,
    );
    if (failures.length > 0) {
      for (const failure of failures) console.log(`  ✗ ${failure}`);
      process.exitCode = 1;
    }

    console.log(
      `残留：随笔 ${left.essays} 条、专题 ${left.topics} 条（都应为 0）`,
    );
    if (left.essays !== 0 || left.topics !== 0) {
      process.exitCode = 1;
    }

    reported = true;
  });

/*
  退出守卫。

  若某个用例「等一个永远不 settle 的 promise」，Node 可能在打印摘要之前就退出 ——
  退出码 0、一行摘要都没有，看起来像通过。根因是 `AbortSignal.timeout()` 的定时器
  是 unref 的（co-work 坑 20）。这一段让那种情况变成一次明确的失败。
*/
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});
