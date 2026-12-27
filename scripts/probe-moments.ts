/**
 * 瞬息服务层的探针：状态转换的真值表 + 附件的不变量。
 *
 * 数据库那条探针（`probe-moment-constraints.sql`）只证明约束会响；这一个走真正的
 * 服务函数，检查校验层、状态转换与附件替换的**结论**对不对。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-moments.ts
 *
 * ── 为什么要 `--conditions=react-server` ─────────────────────────────────
 * 与 `probe-comments.ts` 同一条理由：它 import 服务层，而服务层 import `@/lib/db`
 * 这个桶文件，桶文件在 `server-only` 后面。`server-only` 的两个入口是
 * `react-server → 空模块` 与 `default → 抛错`，所以这个条件让同一次导入在脚本里
 * 也成立，而不是去改服务的导入方式。
 *
 * ── 它会写库，跑完自清 ──────────────────────────────────────────────────
 * 造一个探针账号、几条探针媒体与若干瞬息，结束时按登记过的 id 精确删除。
 * **不用 `DELETE FROM moments`** —— 站主的真实内容不该被一次探针带走。
 * 因为会写库，它没有被挂进 `pnpm check:*`（那三个脚本是只读的）。
 *
 * ── 它验的是「结论」，不是「跑通了」 ────────────────────────────────────
 * 最要紧的一条是 №18：**一次因为附件不合格而失败的保存，不能把这条瞬息原来挂着的
 * 附件清空**。那是「先删后校验」会造成的真实损坏 —— 用户看到「保存失败」，而内容
 * 已经被改坏了。只测「成功路径挂了几个图」的实现会安静地漏掉它。
 */
import "dotenv/config";

import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";

import { get, list } from "@/lib/data";
import { MOMENT, MOMENT_SUMMARY } from "@/lib/data/collections";
import { db } from "@/lib/db";
import { sealPasswordHash } from "@/lib/services/user-protected-fields";
import {
  comments,
  media,
  mediaCollections,
  momentMedia,
  moments,
  users,
} from "@/lib/db/schema";
import {
  ANONYMOUS_VIEWER,
  countMomentComments,
  createMomentComment,
  getCommentPolicy,
  listMomentComments,
} from "@/lib/services/comments";
import {
  attachmentIdsForMoment,
  canRemoveMomentAttachment,
  createMoment,
  deleteMoment,
  getMomentById,
  listAllMoments,
  listPublishedMomentsPage,
  setMomentAttachments,
  setMomentStatus,
  updateMoment,
  withMomentRelations,
} from "@/lib/services/moments";
import {
  ALBUM_COLLECTION,
  MOMENT_COLLECTION,
  SYSTEM_COLLECTION,
} from "@/lib/settings/content";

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

/* -------------------------------------------------------------------------- */
/* 装置                                                                        */
/* -------------------------------------------------------------------------- */

/** 探针专用后缀。用随机串而不是固定值，避免两次运行之间互相撞唯一索引。 */
const RUN = Math.random().toString(36).slice(2, 10);

/** 登记过的、跑完要删干净的东西。 */
const created = {
  moments: new Set<string>(),
  media: new Set<string>(),
  userId: null as string | null,
};

async function makeMedia(
  collectionSlug: string,
  uploadedBy: string | null,
): Promise<string> {
  const [collection] = await db
    .select({ id: mediaCollections.id })
    .from(mediaCollections)
    .where(eq(mediaCollections.slug, collectionSlug))
    .limit(1);

  if (!collection) throw new Error(`库里没有媒体分类 ${collectionSlug}，先跑 pnpm db:seed`);

  const [row] = await db
    .insert(media)
    .values({
      collectionId: collection.id,
      filename: `probe-${RUN}.png`,
      // 指向一个**不存在**的文件：探针只验数据库那一半，而 `removeObject` 对找不到的
      // 文件是安静的（见 services/storage.ts）。不往站主的 uploads 目录里写东西。
      url: `/uploads/probe/${RUN}-${Math.random().toString(36).slice(2, 10)}.png`,
      mimeType: "image/png",
      sizeBytes: 1,
      uploadedBy,
    })
    .returning({ id: media.id });

  created.media.add(row.id);
  return row.id;
}

/** 从 `ActionResult` 里取失败码，省得每条断言都写一遍窄化。 */
function failureCode(result: { ok: boolean; code?: string }): string {
  return result.ok ? "(ok)" : (result.code ?? "?");
}

/**
 * 公开口径读一条瞬息 —— **与单条页逐字相同的两步**。
 *
 * 这里是这条线迁到 Data 层之后唯一变化的读法：`get(MOMENT, id)` 拿契约行（行级过滤
 * 在 `adapters.ts` 的 SQL 里，草稿与不存在都返回 null），再 `withMomentRelations` 补上
 * 附件与评论数。原来那个 `getPublishedMomentById` 服务函数已经删掉。
 */
async function publishedMoment(id: string) {
  const base = await get(MOMENT, id);
  if (!base) return null;

  return (await withMomentRelations([base]))[0] ?? null;
}

async function main() {
  /* ------------------------------- 装置 ------------------------------- */
  const [probeUser] = await db
    .insert(users)
    .values({
      username: `probe-moments-${RUN}`,
      email: `probe-moments-${RUN}@example.invalid`,
      nickname: "瞬息探针",
      // 探针从不登录，口令散列只需要满足可空之外的要求。
      passwordHash: "scrypt$probe$not-a-real-hash",
      passwordHashEnc: await sealPasswordHash("scrypt$probe$not-a-real-hash"),
    })
    .returning({ id: users.id });

  created.userId = probeUser.id;

  const [otherUser] = await db
    .insert(users)
    .values({
      username: `probe-moments-other-${RUN}`,
      email: `probe-moments-other-${RUN}@example.invalid`,
      nickname: "另一个探针",
      passwordHash: "scrypt$probe$not-a-real-hash",
      passwordHashEnc: await sealPasswordHash("scrypt$probe$not-a-real-hash"),
    })
    .returning({ id: users.id });

  try {
    /* ================================================================== */
    section("A. 创建与校验");

    const draft = await createMoment({
      content: "探针：第一条草稿",
      status: "draft",
    });
    check("草稿能创建", draft.ok);
    if (draft.ok) {
      created.moments.add(draft.data.id);
      check("  状态是 draft", draft.data.status === "draft");
      check("  草稿没有发布时间", draft.data.publishedAt === null);
    }

    const published = await createMoment({
      content: "探针：直接发布的一条",
      status: "published",
    });
    check("可以直接发布", published.ok);
    if (published.ok) {
      created.moments.add(published.data.id);
      check("  状态是 published", published.data.status === "published");
      check("  发布时间被写上了", published.data.publishedAt !== null);
    }

    const blank = await createMoment({ content: "", status: "draft" });
    check("空正文被拒", !blank.ok && failureCode(blank) === "VALIDATION");

    const whitespace = await createMoment({
      content: "  \t\n ",
      status: "draft",
    });
    check(
      "只有空白的正文被拒（校验层比数据库更严）",
      !whitespace.ok && failureCode(whitespace) === "VALIDATION",
    );

    const tooLong = await createMoment({
      content: "字".repeat(2001),
      status: "draft",
    });
    check("2001 字被拒", !tooLong.ok && failureCode(tooLong) === "VALIDATION");

    const exactlyMax = await createMoment({
      content: "字".repeat(2000),
      status: "draft",
    });
    check("恰好 2000 字能过", exactlyMax.ok);
    if (exactlyMax.ok) created.moments.add(exactlyMax.data.id);

    /* ================================================================== */
    section("C. 状态转换与发布时间");

    const target = (await createMoment({
      content: "探针：状态转换用",
      status: "draft",
    })) as { ok: true; data: { id: string } };
    check("建了一条用于转换的草稿", target.ok);
    const targetId = target.data.id;
    created.moments.add(targetId);

    const firstPublish = await setMomentStatus(targetId, "published");
    check("草稿 → 已发布", firstPublish.ok && firstPublish.data.status === "published");
    const firstAt = firstPublish.ok ? firstPublish.data.publishedAt : null;
    check("  发布时间被写上", firstAt !== null);

    const backToDraft = await setMomentStatus(targetId, "draft");
    check(
      "已发布 → 草稿",
      backToDraft.ok && backToDraft.data.status === "draft",
    );
    check(
      "  发布时间被清空（草稿没有发布时间）",
      backToDraft.ok && backToDraft.data.publishedAt === null,
    );

    // 隔开一点，好让「新的时间」与旧的在数值上真的不同
    await new Promise((resolve) => setTimeout(resolve, 15));

    const republish = await setMomentStatus(targetId, "published");
    check("降级之后能重新发布", republish.ok);
    check(
      "  重新发布拿到的是**新的**时间（publishedAt = 这个版本什么时候上线的）",
      republish.ok && republish.data.publishedAt !== null && firstAt !== null
        ? republish.data.publishedAt.getTime() !== firstAt.getTime()
        : false,
    );

    const keepAt = republish.ok ? republish.data.publishedAt : null;

    // 已发布的状态下改正文：时间不该跟着变
    const editWhileLive = await updateMoment(targetId, {
      content: "探针：发布状态下改过正文",
      status: "published",
    });
    check(
      "已发布状态下编辑正文，发布时间保持不变",
      editWhileLive.ok &&
        keepAt !== null &&
        editWhileLive.data.publishedAt?.getTime() === keepAt.getTime(),
    );

    // 状态没变时不该被写一次库（否则 updatedAt 会被抬高，把旧内容顶到列表最前）
    const before = await getMomentById(targetId);
    await new Promise((resolve) => setTimeout(resolve, 15));
    const sameStatus = await setMomentStatus(targetId, "published");
    const after = await getMomentById(targetId);
    check(
      "状态没变时不写库（updatedAt 不动）",
      sameStatus.ok &&
        before !== null &&
        after !== null &&
        before.updatedAt.getTime() === after.updatedAt.getTime(),
    );

    /* ================================================================== */
    section("D. 附件");

    const m1 = await makeMedia(MOMENT_COLLECTION, probeUser.id);
    const m2 = await makeMedia(MOMENT_COLLECTION, probeUser.id);
    const alien = await makeMedia(ALBUM_COLLECTION, probeUser.id);
    const otherUsers = await makeMedia(MOMENT_COLLECTION, otherUser.id);

    const host = (await createMoment({
      content: "探针：挂附件用",
      status: "published",
    })) as { ok: true; data: { id: string } };
    const hostId = host.data.id;
    created.moments.add(hostId);

    const attach = await setMomentAttachments(hostId, [m1, m2], probeUser.id);
    check("挂两张附件", attach.ok && attach.data.count === 2);
    check(
      "  顺序就是传入的顺序",
      JSON.stringify(await attachmentIdsForMoment(hostId)) === JSON.stringify([m1, m2]),
    );

    // 倒过来传：顺序该跟着走，而不是保持不变
    await setMomentAttachments(hostId, [m2, m1], probeUser.id);
    check(
      "倒过来传，顺序跟着倒（sort_order 是作者排的，不是插入顺序）",
      JSON.stringify(await attachmentIdsForMoment(hostId)) === JSON.stringify([m2, m1]),
    );

    // 换回来，方便后面的断言
    await setMomentAttachments(hostId, [m1, m2], probeUser.id);

    /*
      ── 本文件最要紧的一条 ──────────────────────────────────────────────
      一次**失败**的保存不能改动已经挂好的附件。「先删旧行、再校验、失败就返回」
      的实现会在这里把 m1 与 m2 一起清空，而用户只看到一句「保存失败」。
    */
    const doomed = await setMomentAttachments(hostId, [m1, otherUsers], probeUser.id);
    check("把他人的文件挂进来被拒", !doomed.ok && failureCode(doomed) === "VALIDATION");
    check(
      "  ★ 被拒之后，原有附件**一张都没少**",
      JSON.stringify(await attachmentIdsForMoment(hostId)) === JSON.stringify([m1, m2]),
      `实际 ${JSON.stringify(await attachmentIdsForMoment(hostId))}`,
    );

    /*
      ══════════════════════════════════════════════════════════════════════
       相册里的文件**可以**挂进来 —— 这条断言原来是反的
      ══════════════════════════════════════════════════════════════════════
      站主 2026-09-11 定的口径：媒体分类是**标签**，不是归属边界。相册是站主自己空间的
      聚合，一张相册里的图挂到瞬息上不该需要先「搬」一次。所以「必须属于 moment 分类」
      那条校验被换成了「不能是系统资源或头像」。

      留一条在这里而不是把旧断言删掉，是因为**这条边界以后还会有人碰**（文章将来也要
      从相册挂附件），而那时候最需要知道的正是「现在的边界画在哪儿、为什么」。
    */
    const fromAlbum = await setMomentAttachments(hostId, [m1, alien], probeUser.id);
    check(
      "相册里的文件可以直接挂进来",
      fromAlbum.ok && fromAlbum.data.count === 2,
      failureCode(fromAlbum),
    );
    check(
      "  顺序照传进来的算",
      JSON.stringify(await attachmentIdsForMoment(hostId)) ===
        JSON.stringify([m1, alien]),
    );

    /*
      系统资源与头像**仍然不行**。它们服务于「设置」与「个人资料」，不是素材 ——
      站点图标是某个设置位的当前取值（替换时还会被自动清理），挂成内容配图之后那个文件
      就同时属于两件互相打架的事。
    */
    const systemShot = await makeMedia(SYSTEM_COLLECTION, probeUser.id);
    const avatarShot = await makeMedia("avatar", probeUser.id);

    const systemAttempt = await setMomentAttachments(
      hostId,
      [m1, systemShot],
      probeUser.id,
    );
    check(
      "系统资源挂不进来",
      !systemAttempt.ok && failureCode(systemAttempt) === "VALIDATION",
      failureCode(systemAttempt),
    );

    const avatarAttempt = await setMomentAttachments(
      hostId,
      [m1, avatarShot],
      probeUser.id,
    );
    check(
      "用户头像挂不进来",
      !avatarAttempt.ok && failureCode(avatarAttempt) === "VALIDATION",
      failureCode(avatarAttempt),
    );

    check(
      "  两次被拒之后原有附件仍在",
      JSON.stringify(await attachmentIdsForMoment(hostId)) ===
        JSON.stringify([m1, alien]),
    );

    /*
      ── 编辑器里「移除」一个附件时，服务端只允许删在这里传的那些 ────────────
      少了这条判断的表现非常隐蔽：作者在瞬息编辑器里挑了一张相册照片、又把它划掉，
      **相册里那张就没了** —— 而他根本没打算删它。而删文件是不可逆的。
    */
    const freshUpload = await makeMedia(MOMENT_COLLECTION, probeUser.id);
    check(
      "刚在编辑器里传的、还没挂上去的：可以在这里删掉（上传完又反悔）",
      await canRemoveMomentAttachment(freshUpload, probeUser.id),
    );
    check(
      "★ 从相册挑来的：**不能**在这里删掉（那是站主的相册素材）",
      !(await canRemoveMomentAttachment(alien, probeUser.id)),
    );
    check(
      "别人的文件：不能删",
      !(await canRemoveMomentAttachment(otherUsers, probeUser.id)),
    );

    // 把状态放回两张 moment 的，后面那几段按 m1/m2 写。
    await setMomentAttachments(hostId, [m1, m2], probeUser.id);

    /*
      已经挂在**别的**瞬息上的文件不能再挂一次。

      先把 m1 从 host 上摘下来再占 —— 不摘的话「挂到 otherMoment 上」这一步本身
      就会被拒（m1 还挂在 host 上），于是后面那条断言会因为一个与它无关的原因通过。
      第一版就是这么写的，探针跑出来三条红。
    */
    await setMomentAttachments(hostId, [m2], probeUser.id);

    const otherMoment = (await createMoment({
      content: "探针：占住一个文件的另一条",
      status: "draft",
    })) as { ok: true; data: { id: string } };
    created.moments.add(otherMoment.data.id);
    const occupied = await setMomentAttachments(otherMoment.data.id, [m1], probeUser.id);
    check("先把 m1 挂到另一条瞬息上", occupied.ok, failureCode(occupied));

    const steal = await setMomentAttachments(hostId, [m2, m1], probeUser.id);
    check("已挂在别处的文件不能再被挂走", !steal.ok);

    // 把 m1 放回来，后面「摘掉一张」那一段要有两张可摘
    await setMomentAttachments(hostId, [m2, m1], probeUser.id);
    await setMomentAttachments(otherMoment.data.id, [], probeUser.id);
    await setMomentAttachments(hostId, [m1, m2], probeUser.id);

    // 摘下来的文件**不删** —— 编辑是可逆的动作，删文件不是
    await setMomentAttachments(hostId, [m1], probeUser.id);
    const survivor = await db
      .select({ id: media.id })
      .from(media)
      .where(eq(media.id, m2));
    check("摘掉一张附件之后，文件本身仍在媒体库里（摘 ≠ 删）", survivor.length === 1);

    // 读取时附件按 sort_order 排
    const reread = await getMomentById(hostId);
    check(
      "getMomentById 带出附件且有序",
      reread !== null &&
        reread.attachments.length === 1 &&
        reread.attachments[0]?.id === m1,
    );

    const cleared = await setMomentAttachments(hostId, [], probeUser.id);
    check("传空数组 = 清空附件", cleared.ok && cleared.data.count === 0);
    check(
      "  清空之后确认真没了",
      (await attachmentIdsForMoment(hostId)).length === 0,
    );

    /* ================================================================== */
    section("E. 删除");

    /*
      ── 删瞬息时，**只删在瞬息编辑器里传的那些** ──────────────────────────
      附件现在也能从相册里挑，而那一张是站主相册里的素材：它挂在瞬息上只意味着「这条
      用到了它」。少写这个判断的代价是**不可逆**的 —— 删一条瞬息会顺手删掉相册里的
      原件，而如果它同时还是某篇文章的封面，那篇文章的封面也跟着变成破图。

      所以这里一次挂三张：两张 `moment` 的（该跟着走）+ 一张 `alien`（相册来的，该留下）。
    */
    await setMomentAttachments(hostId, [m1, m2, alien], probeUser.id);
    const removed = await deleteMoment(hostId);
    check("删掉瞬息", removed.ok);
    created.moments.delete(hostId);

    const leftoverLinks = await db
      .select({ mediaId: momentMedia.mediaId })
      .from(momentMedia)
      .where(eq(momentMedia.momentId, hostId));
    check("  它的附件连接行级联消失了", leftoverLinks.length === 0);

    const leftoverMedia = await db
      .select({ id: media.id })
      .from(media)
      .where(inArray(media.id, [m1, m2]));
    check("  在编辑器里传的附件**文件也从媒体库里没了**（与删评论一致）", leftoverMedia.length === 0);

    const keptAlbum = await db
      .select({ id: media.id })
      .from(media)
      .where(eq(media.id, alien));
    check(
      "  ★ 从相册挑来的那一张**仍在相册里**（删瞬息不该删站主的素材）",
      keptAlbum.length === 1,
    );

    if (leftoverMedia.length === 0) {
      created.media.delete(m1);
      created.media.delete(m2);
    }

    const ghost = await deleteMoment("00000000-0000-4000-8000-000000000000");
    check("删一个不存在的 id 返回 NOT_FOUND", !ghost.ok && failureCode(ghost) === "NOT_FOUND");

    /* ================================================================== */
    section("F. 读取");

    check("非 uuid 的 id 直接返回 null，而不是抛错", (await getMomentById("nope")) === null);

    const all = await listAllMoments();
    check("后台列表能读到（含草稿）", all.some((row) => row.id === targetId));
    check("  后台列表的附件是数组而不是 undefined", all.every((row) => Array.isArray(row.attachments)));

    /* ================================================================== */
    section("G. 公开读取（前台口径）");

    /*
      这一段的判据全部是**「不该出现的没出现」**。

      草稿泄露是那种「功能看起来完全正常」的错误：时间流照常渲染、内容也对，只是多
      了一条本来不该有人看见的东西 —— 而看到它的人不会来报告。所以这里逐条盯住它。
    */
    const older = (await createMoment({
      content: `探针：公开流的较早一条 ${RUN}`,
      status: "published",
    })) as { ok: true; data: { id: string } };
    created.moments.add(older.data.id);

    await new Promise((resolve) => setTimeout(resolve, 15));

    const newer = (await createMoment({
      content: `探针：公开流的较新一条 ${RUN}`,
      status: "published",
    })) as { ok: true; data: { id: string } };
    created.moments.add(newer.data.id);

    const secretDraft = (await createMoment({
      content: `探针：绝不该出现在公开流的草稿 ${RUN}`,
      status: "draft",
    })) as { ok: true; data: { id: string } };
    created.moments.add(secretDraft.data.id);

    const feed = (await list(MOMENT_SUMMARY, { limit: 100 })).items;

    check(
      "★ 公开流里**没有**那条草稿",
      !feed.some((row) => row.id === secretDraft.data.id),
    );
    check(
      "公开流里有两条已发布的",
      feed.some((row) => row.id === older.data.id) &&
        feed.some((row) => row.id === newer.data.id),
    );
    /*
      ⚠️ `status` 现在**不在契约里**（它是 internal），所以这里不再断言它 ——
      「已发布」这条事实由取数层 SQL 的行级谓词保证（`adapters.ts` 的
      `momentVisibility`），公开流里能出现就说明它已发布。`publishedAt` 在契约里，
      照旧断言它非空。
    */
    check(
      "★ 公开流里**每一条**都有发布时间（行级过滤已在 SQL 里保证只出已发布的）",
      feed.every((row) => row.publishedAt !== null),
    );

    const olderIndex = feed.findIndex((row) => row.id === older.data.id);
    const newerIndex = feed.findIndex((row) => row.id === newer.data.id);
    check(
      "公开流按发布时间倒序（新的在前）",
      newerIndex !== -1 && olderIndex !== -1 && newerIndex < olderIndex,
    );

    check(
      "★ 单条页读草稿得到 null（与「不存在」回应完全一样）",
      (await publishedMoment(secretDraft.data.id)) === null,
    );
    check(
      "单条页读已发布的那条拿得到",
      (await publishedMoment(newer.data.id))?.id === newer.data.id,
    );
    check(
      "单条页对非 uuid 返回 null 而不抛错",
      (await publishedMoment("not-a-uuid")) === null,
    );

    /*
      附件要跟着单条页一起出来（这一页渲染那一条的全部内容）。

      **新造一个媒体**，不要复用上面那几个：E 段删掉 `hostId` 时，它挂着的 m1 与 m2
      已经被 `deleteMoment` 连带从媒体库删掉了。第一版就是复用了 m1，于是 `m1` 指向
      一个不存在的行 —— 挂载被拒（正确行为），而失败看起来像「单条页不带附件」。
      **用一个已经被删掉的东西当素材，断言的失败原因与它想验的东西毫无关系。**
    */
    const freshMedia = await makeMedia(MOMENT_COLLECTION, probeUser.id);
    const attachedForSingle = await setMomentAttachments(
      newer.data.id,
      [freshMedia],
      probeUser.id,
    );
    check("给待读的那条挂上一个附件", attachedForSingle.ok, failureCode(attachedForSingle));

    const single = await publishedMoment(newer.data.id);
    check(
      "单条页带出附件",
      single !== null &&
        single.attachments.length === 1 &&
        single.attachments[0]?.id === freshMedia,
      `实际 ${single?.attachments.length ?? "(null)"} 个附件`,
    );

    // 撤回之后，公开的那两条口径都该看不见它
    await setMomentStatus(newer.data.id, "draft");
    const feedAfter = (await list(MOMENT_SUMMARY, { limit: 100 })).items;
    check(
      "★ 一条已发布的被撤回之后，公开流里立刻没有它",
      !feedAfter.some((row) => row.id === newer.data.id),
    );
    check(
      "★ 撤回之后它的固定链接也 404（返回 null）",
      (await publishedMoment(newer.data.id)) === null,
    );

    /* ================================================================== */
    section("H. 卡片上那个评论数（公开可见的那些）");

    /*
      ══════════════════════════════════════════════════════════════════════
       这一节盯的是「数字跟着审核策略走」，不是一个固定的数
      ══════════════════════════════════════════════════════════════════════
      一个 `WHERE moment_id = …` 直接数的实现，在没有评论、或者评论全是 `approved`
      的时候会给出**一样的数**——所以那几条断言拦不住它。分岔只出现在混进 `pending`
      与 `locked` 之后，而那时两种算法的差别是「卡片写 7、点进去只有 2」。

      这种错不会被当成 bug，只会被当成加载慢，所以必须由断言来钉。
    */
    const chatty = (await createMoment({
      content: "探针：带评论的一条",
      status: "published",
    })) as { ok: true; data: { id: string } };
    created.moments.add(chatty.data.id);

    const quiet = (await createMoment({
      content: "探针：一条评论都没有的",
      status: "published",
    })) as { ok: true; data: { id: string } };
    created.moments.add(quiet.data.id);

    /*
      直接插行而不是走 `createComment`：这里要的是**任意状态**的评论（pending / locked
      都不该由那条路径造出来），而服务层的写路径会按审核策略决定状态。

      `rootId` 是 NOT NULL：顶层评论的「根」就是它自己（子楼才指向别人）。所以 id 要
      先自己生成，不能靠 `defaultRandom()`。
    */
    async function addComment(
      momentId: string,
      status: "approved" | "pending" | "locked",
    ) {
      const id = randomUUID();

      await db.insert(comments).values({
        id,
        momentId,
        rootId: id,
        // 挂在探针账号名下。匿名评论那条约束（`comments_anonymous_has_email`）要求
        // 匿名的必须留邮箱，而这里要验的东西与「谁写的」无关。
        userId: probeUser.id,
        content: `探针评论（${status}）`,
        authorName: "瞬息探针",
        status,
      });
    }

    check(
      "一条评论都没有时是 0",
      (await publishedMoment(chatty.data.id))?.commentCount === 0,
    );

    await addComment(chatty.data.id, "approved");
    await addComment(chatty.data.id, "approved");
    await addComment(chatty.data.id, "pending");

    const policy = await getCommentPolicy();
    // 先审后发只放 approved 出来；先发后审与不审核连 pending 一起放。
    const visible = policy.mode === "pre" ? 2 : 3;

    const withComments = await publishedMoment(chatty.data.id);
    check(
      `按审核策略算（当前 ${policy.mode} → 期望 ${visible}）`,
      withComments?.commentCount === visible,
      `实际 ${withComments?.commentCount}`,
    );

    await addComment(chatty.data.id, "locked");
    await addComment(chatty.data.id, "locked");

    const afterLocked = await publishedMoment(chatty.data.id);
    check(
      "★ 又塞了两条 locked，数字一点没动（锁住的永远不算）",
      afterLocked?.commentCount === visible,
      `实际 ${afterLocked?.commentCount}`,
    );

    check(
      "评论挂在**另一条**瞬息上，不会串到这一条",
      (await publishedMoment(quiet.data.id))?.commentCount === 0,
    );

    await addComment(quiet.data.id, "approved");
    check(
      "  给那一条加一条之后，它自己变成 1、而带评论的那条没变",
      (await publishedMoment(quiet.data.id))?.commentCount === 1 &&
        (await publishedMoment(chatty.data.id))?.commentCount === visible,
    );

    /* ================================================================== */
    section("I. 瞬息评论的读路径与写路径（并排的那一组）");

    /*
      ══════════════════════════════════════════════════════════════════════
       这一节盯的是「按 momentId 的那一组真的按 momentId 在过滤」
      ══════════════════════════════════════════════════════════════════════
      照抄 `listArticleComments` 那种写法最容易出的错，是**抄完忘了把目标列换掉** ——
      那样它读的还是 `article_id`，而一条瞬息上永远没有评论挂在那，于是列表恒为空。
      恒为空看起来像「还没人评论」，不像一处 bug。

      所以下面同时验两边：能读到该读的，且读不到别处（另一个瞬息）的。
    */

    const quietList = await listMomentComments(quiet.data.id, ANONYMOUS_VIEWER);
    check(
      "读得到这条瞬息自己的评论",
      quietList.total === 1 && quietList.roots.length === 1,
      `total=${quietList.total} roots=${quietList.roots.length}`,
    );
    check(
      "countMomentComments 与列表对得上",
      (await countMomentComments(quiet.data.id, ANONYMOUS_VIEWER)) === 1,
    );

    const chattyList = await listMomentComments(chatty.data.id, ANONYMOUS_VIEWER);
    const leaked = chattyList.roots.some((root) =>
      quietList.roots.some((other) => other.id === root.id),
    );
    check("★ 两条瞬息的评论不会串（这是「忘了换目标列」唯一的破绽）", !leaked);

    /* ── 写路径 ──────────────────────────────────────────────────────── */

    const draftMoment = (await createMoment({
      content: "探针：草稿下的评论",
      status: "draft",
    })) as { ok: true; data: { id: string } };
    created.moments.add(draftMoment.data.id);

    const onDraft = await createMomentComment(
      draftMoment.data.id,
      {
        content: "探针：这条不该写得进去",
        parentId: null,
        authorName: "瞬息探针",
        authorEmail: "probe@example.invalid",
        authorUrl: "",
        whisper: false,
        mediaIds: [],
      },
      ANONYMOUS_VIEWER,
    );
    check(
      "★ 草稿下面写不了评论（与文章同一条：草稿不该有写入路径）",
      !onDraft.ok && failureCode(onDraft) === "NOT_FOUND",
      failureCode(onDraft),
    );

    const onPublished = await createMomentComment(
      quiet.data.id,
      {
        content: "探针：通过服务层发的一条",
        parentId: null,
        authorName: "瞬息探针",
        authorEmail: "probe@example.invalid",
        authorUrl: "",
        whisper: false,
        mediaIds: [],
      },
      ANONYMOUS_VIEWER,
    );
    check("已发布的瞬息写得进去", onPublished.ok, failureCode(onPublished));

    if (onPublished.ok) {
      /*
        排他弧的**另一半**：写进去的这一行必须是「挂瞬息、不挂文章」。
        两列都填会被数据库拒掉，所以这一条真正防的是「抄的时候把 articleId 也一起写了
        一个值」——那会因为 moment_id 也有值而直接撞上排他弧，可表现是一句
        check_violation，不像一处漏改。
      */
      check(
        "★ 落库那一行的 moment_id 是这一条，article_id 是空的",
        onPublished.data.momentId === quiet.data.id &&
          onPublished.data.articleId === null,
        `moment=${onPublished.data.momentId} article=${onPublished.data.articleId}`,
      );

      // 清理：这一条是探针发的，挂在那条瞬息上，删瞬息时会被级联带走。
    }

    check(
      "  发完那一条之后计数变成 2",
      (await countMomentComments(quiet.data.id, ANONYMOUS_VIEWER)) === 2,
      String(await countMomentComments(quiet.data.id, ANONYMOUS_VIEWER)),
    );

    /* ================================================================== */
    section("J. 「继续加载」用的那对分页函数");

    /*
      ══════════════════════════════════════════════════════════════════════
       三条断言，各盯着一种会被写错的形态
      ══════════════════════════════════════════════════════════════════════
       · `total` 忘了不受 `limit` 影响 → 「还有 N 条」永远显示段大小，而它看起来只是
         「数字有点小」
       · `offset` 没接上 → 点「继续加载」接上来的还是第一段，重复的内容看起来像缓存
         坏了
       · `listPublishedMoments`（已删）与这个分页函数各写一份 `WHERE` → 两份「草稿不可见」
         的规则，走散的那天是一条草稿出现在公开页上。那条简单读路径现在走通用 `list`
         （谓词在 `adapters.ts`），这条 offset+total 的复杂查询仍留一份自己的谓词 ——
         下面的交叉断言盯的就是这两条口径对得上。
    */
    const everything = await listPublishedMomentsPage(0, 100);
    const firstOnly = await listPublishedMomentsPage(0, 1);

    check(
      "total 是全量，不受 limit 影响",
      firstOnly.total === everything.items.length && firstOnly.total >= 2,
      `total=${firstOnly.total} 全量=${everything.items.length}`,
    );
    check("limit 真的在限制返回条数", firstOnly.items.length === 1);

    const secondOnly = await listPublishedMomentsPage(1, 1);
    check(
      "offset 挪得动（点「继续加载」接上来的不是同一段）",
      secondOnly.items[0] !== undefined &&
        secondOnly.items[0].id !== firstOnly.items[0]?.id,
    );

    check(
      "★ 通用 list 与分页函数取到的是同一批（两条口径对得上，「草稿不可见」没有走散）",
      JSON.stringify(
        (await list(MOMENT_SUMMARY, { limit: 3 })).items.map((row) => row.id),
      ) ===
        JSON.stringify(
          (await listPublishedMomentsPage(0, 3)).items.map((row) => row.id),
        ),
    );
  } finally {
    /* ------------------------------- 清场 ------------------------------- */
    //
    // 顺序不能反：先删瞬息（会带走它自己的附件文件），再删剩下那些没有被带走的
    // 探针媒体，最后删账号（media.uploaded_by 是 set null，但留着也没意义）。
    for (const id of created.moments) {
      await db.delete(moments).where(eq(moments.id, id));
    }
    for (const id of created.media) {
      await db.delete(media).where(eq(media.id, id));
    }
    await db.delete(users).where(
      inArray(users.username, [
        `probe-moments-${RUN}`,
        `probe-moments-other-${RUN}`,
      ]),
    );
  }

  console.log(`\n=== 瞬息服务层探针：${passed} 条通过，${failures.length} 条失败 ===`);
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  ✗ ${failure}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
