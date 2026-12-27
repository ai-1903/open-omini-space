/**
 * 一次性：给没有占位哈希的老照片补上 ThumbHash。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/backfill-thumbhash.ts
 *
 * 加 `--dry` 只看会动哪些行，不写库。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ══════════════════════════════════════════════════════════════════════════
 * `thumbhash` 这一列是在照片已经进库之后才加的（`drizzle/0042`），所以在那之前收进
 * 相册的照片这一列是空的。空着不会出错 —— 前台会退回骨架屏 —— 但那些照片就享受不到
 * 新的占位效果，而它们往往正是相册里最多的那一批。
 *
 * ── 它读的是**原图**，不是派生图 ────────────────────────────────────────
 * 原图就是 `media.url`，一直都在。不需要重新生成任何派生图，也不会碰磁盘上已有的
 * 那些 webp —— 这一支脚本**只写数据库的一列**。
 *
 * ── 幂等 ────────────────────────────────────────────────────────────────
 * 只挑 `thumbhash IS NULL` 的行，所以跑第二遍是空转。中断了再跑一次即可。
 */
import "dotenv/config";

import { and, eq, isNull } from "drizzle-orm";
import sharp from "sharp";

import { closeDb } from "@/lib/db/client";
import { db } from "@/lib/db";
import { galleryPhotos, media } from "@/lib/db/schema";
import { buildPlaceholderHash } from "@/lib/services/photo-derivatives";
import { keyFromUrl, openObject, statObject } from "@/lib/services/storage";

const DRY = process.argv.includes("--dry");

async function main() {
  const rows = await db
    .select({
      id: galleryPhotos.id,
      url: media.url,
      filename: media.filename,
    })
    .from(galleryPhotos)
    .innerJoin(media, eq(media.id, galleryPhotos.mediaId))
    .where(and(isNull(galleryPhotos.thumbhash)));

  console.log(`\n没有占位哈希的照片：${rows.length} 张${DRY ? "（--dry，只报告）" : ""}`);

  if (rows.length === 0) {
    await closeDb();
    return;
  }

  let done = 0;
  const failed: string[] = [];

  for (const row of rows) {
    /*
      ⚠️ 逐张串行，不用 `Promise.all`。

      每一步都要把整张原图读进来、交给 sharp 解码一次 —— 相册里几百张的话，
      并发跑会把内存顶穿（原图动辄十几 MB）。慢一点没关系：这是一支一次性脚本。
    */
    try {
      const key = keyFromUrl(row.url);
      if (!key || !(await statObject(key))) {
        // 原图不在磁盘上（被手工删过、或者行是造出来的）。跳过并记下来。
        failed.push(`${row.filename}：原图不在存储里（${row.url}）`);
        continue;
      }

      const stream = await openObject(key);
      if (!stream) {
        failed.push(`${row.filename}：打不开（${row.url}）`);
        continue;
      }

      const buffer = Buffer.from(await new Response(stream).arrayBuffer());
      /*
        `failOn: "none"` 与 `buildPhotoDerivatives` 里那处同一个理由：用户上传的
        照片里轻微损坏的 JPEG 很常见，而它们大多能正常解码。回填不该因为其中一张
        有点小毛病就整体停下。
      */
      const thumbhash = await buildPlaceholderHash(
        sharp(buffer, { failOn: "none" }).rotate(),
      );

      if (!DRY) {
        await db
          .update(galleryPhotos)
          .set({ thumbhash })
          .where(eq(galleryPhotos.id, row.id));
      }

      done += 1;
      console.log(`  ✓ ${row.filename}`);
    } catch (error) {
      failed.push(`${row.filename}：${String(error)}`);
      console.log(`  ✗ ${row.filename}`);
    }
  }

  console.log(`\n补上 ${done} 张${DRY ? "（未写库）" : ""}，跳过 ${failed.length} 张。`);
  for (const line of failed) console.log(`  · ${line}`);

  /*
    ⚠️ 有失败**不以非零码退出** —— 原图不在磁盘上是这一批里很正常的少数情况
    （手工删过文件、或者行是别处造出来的），而它不该让整支脚本看起来「跑失败了」。
    真正的结论在结尾那两行里。
  */
  await closeDb();
}

/*
  ⚠️ 不能写成顶层的 `await main()` —— 这些脚本经 tsx 走的是 CJS 输出，
  顶层 await 在那个格式下不合法（esbuild 直接报 TransformError）。与
  `scripts/mfa-reset.ts` 同一种收尾。
*/
main().catch((error) => {
  console.error("✗ 出错了：", error);
  process.exit(1);
});
