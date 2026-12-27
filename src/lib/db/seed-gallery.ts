import { eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { db } from "./client";
import { galleryPhotos, media } from "./schema";
import { updatePhotoMeta } from "../services/gallery";
import { registerMedia } from "../services/media";
import {
  measurePhoto,
  placeholderHashFromUrl,
} from "../services/photo-derivatives";
import { ALBUM_COLLECTION } from "../settings/content";

/**
 * 相册的初始内容。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要有这个文件
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-13：「把那几个 DEMO 图，做成真数据里面的默认预填充吧，**就是刚部署
 * 好这个项目，就能看到这个功能的样子**」。
 *
 * 在此之前，首页那几张图是写死在 JSX 里的（还带着一段「Database connected」的
 * 状态条）。写死的东西看不出这个功能到底是什么样：瀑布流排不排得出来、悬停显示
 * 什么、点开之后有没有参数面板 —— 那些都得**有真数据**才看得见。
 *
 * ── 四张图**不进上传存储**（2026-09-18 改）────────────────────────────────
 * 它们起先是走「与站主上传完全相同的那条路」的：读出来、写进 `storage/uploads`、
 * 再生成两档派生图。那条路后来被证明是错的 —— 它把三样与**运行时位置**绑在一起的
 * 依赖引了进来：读源文件靠相对路径（`process.cwd()`）、写目标靠存储卷、派生图靠
 * 一个能从 URL 反查回来的对象键。而正式部署下 `cwd` 是 A/B 的槽目录、存储挂在
 * 卷上，这几条都会落空 —— 症状是**刚装好的相册是空的**，且不报任何错。
 *
 * 现在这四张图按它们的本来身份处理：**构建期的静态资源**，跟着包一起发在
 * `public/images/` 下，地址就是它们在那儿的位置。不复制、不转存、不生成派生图。
 *
 * ⚠️ 于是 `thumbUrl` 与 `mediumUrl` 都指向那一份原图。这是有意的：契约里这两列
 * 是非空字符串，而这几张图没有第二档可给。站长基本会在装好之后马上把它们换成
 * 自己的照片，所以这里要的是「刚装好的样子是对的」，不是「这几张图要省流量」。
 *
 * 仍然要做的那一半：瀑布流靠**像素尺寸**排版（`gallery_photos.width` 与 `height`
 * 是 NOT NULL），占位哈希也要有 —— 两样都只能从字节里算出来，所以还是要把文件
 * 读进来量一次，只是量完不落盘（`measurePhoto`）。
 *
 * ── 幂等 ────────────────────────────────────────────────────────────────
 * 判据是 `media.filename`（这几张图的原始文件名，站主自己传的图不会叫这个）。
 * 已经在了就整段跳过，**不重新转码、不覆盖站主改过的标题**。
 *
 * ⚠️ 不能拿 URL 当判据：上传落盘的 URL 里文件名是随机串，每次跑都不一样。
 * 判据必须是那个**由代码写死**的东西。
 */

/**
 * 四张种子照片。
 *
 * ⚠️ 顺序即**相册里从上到下的顺序**（前台按上传时间倒序，而下面的 `createdAt`
 * 按这个数组递增），所以调顺序就是调第一眼的观感。
 */
const SEED_PHOTOS = [
  {
    file: "gallery-skyline.jpg",
    title: "暮色中的天际线",
    description:
      "暮色里的城市天际线。玻璃幕墙的塔楼在日落之后转为冷色，前景是红瓦顶的老建筑。",
    tags: ["城市", "建筑", "黄昏"],
  },
  {
    file: "gallery-illustration.jpg",
    title: "插画：花与翅膀",
    description: "抱花的少女坐在栏杆上，身后是海与云。",
    tags: ["插画", "人物"],
  },
  {
    file: "gallery-sashimi.jpg",
    title: "刺身拼盘",
    description: "甜虾与三文鱼盛在碎冰上，配山葵与鱼子。",
    tags: ["料理", "日式"],
  },
  {
    file: "gallery-crossing.jpg",
    title: "道口",
    description: "铁路道口与自行车道的标志牌立在海边，远处的山与城在薄雾里。",
    tags: ["街头", "标志"],
  },
] as const;

/**
 * 种子图所在的目录。
 *
 * ⚠️ 用 `process.cwd()` 拼成绝对路径。正式部署下 `cwd` 是 A/B 的槽目录而不是
 * `/app`，相对路径在那种情形下会解析到一个不存在的位置 —— 这是这个文件上一版
 * 的毛病之一。拼绝对路径不解决 cwd 本身，但读不到时的报错能把 cwd 一起打出来，
 * 让人一眼看出是哪儿不对（见下面那个 catch）。
 */
const SOURCE_DIRECTORY = path.join(process.cwd(), "public", "images");

/** 这四张图对外的前缀。它们**不在上传存储里**，走的是 `public/` 那条静态路径。 */
const PUBLIC_PREFIX = "/images";

/** 两张之间的间隔。只为了让前台的顺序确定 —— 同一毫秒插入的四行谁前谁后没有保证。 */
const MINUTE = 60_000;

export async function seedGallery(): Promise<void> {
  let added = 0;
  let repaired = 0;

  for (const [index, seed] of SEED_PHOTOS.entries()) {
    const existing = await db
      .select({ id: media.id, url: media.url, thumbhash: media.thumbhash })
      .from(media)
      .where(eq(media.filename, seed.file))
      .limit(1);

    if (existing.length > 0) {
      /*
        ⚠️ **幂等不等于自愈。** 已存在就整段跳过是对的，但那会让「早于某一列进库的行」
        永远补不上那一列 —— 而种子恰恰是唯一知道这些行本该长什么样的地方。

        这四张图就是这样：它们是 `gallery_photos.thumbhash`（迁移 0042）之前进的库，
        于是前台永远退回骨架屏 —— 看起来像「这几张图没有预览」，而**不报任何错**。
        2026-09-17 站主报的就是这个。

        所以这里只补一件东西：占位哈希。派生的 webp 与其它字段一概不碰 ——
        站主改过的标题、标签不该被一次 seed 覆盖掉。
      */
      const row = existing[0]!;

      /*
        ⚠️ **两处都要补，而且它们是两个不同的列。**

        `media.thumbhash` 给媒体库用；而**相册瀑布流读的是 `gallery_photos.thumbhash`**
        （见 `gallery-masonry.tsx` 里那处 `thumbhashToDataUrl(photo.thumbhash)`）。
        只补前者的话，媒体库里有预览、相册里仍然是白的 —— 而站主报的正是相册。

        两处算的是同一张图、同一个哈希，所以只算一次、写两处。
      */
      const [photoRow] = await db
        .select({ id: galleryPhotos.id, thumbhash: galleryPhotos.thumbhash })
        .from(galleryPhotos)
        .where(eq(galleryPhotos.mediaId, row.id))
        .limit(1);

      const needsMedia = row.thumbhash === null;
      const needsPhoto = photoRow !== undefined && photoRow.thumbhash === null;

      if (!needsMedia && !needsPhoto) continue;

      const thumbhash = await placeholderHashFromUrl(row.url);
      if (!thumbhash) continue;

      if (needsMedia) {
        await db.update(media).set({ thumbhash }).where(eq(media.id, row.id));
      }
      if (needsPhoto) {
        await db
          .update(galleryPhotos)
          .set({ thumbhash })
          .where(eq(galleryPhotos.id, photoRow.id));
      }

      repaired += 1;
      console.log(`✓ Backfilled placeholder hash: ${seed.file}`);

      continue;
    }

    try {
      const sourcePath = path.join(SOURCE_DIRECTORY, seed.file);

      /*
        ⚠️ 读不到时**把解析出来的绝对路径与 cwd 一起打出来**。

        上一版在这里用的是相对路径，于是「读不到」与「cwd 不是应用根」两件事在
        日志上长得一模一样 —— 而它们要改的地方完全不同。
      */
      let body: Buffer;
      try {
        body = await readFile(sourcePath);
      } catch (error) {
        console.error(
          `✗ 种子照片「${seed.file}」读不到：${sourcePath}（当前工作目录 ${process.cwd()}）。` +
            "这几张图随包发在 public/images 下，包解出来之后应当在同一位置。",
          error,
        );
        continue;
      }

      const measured = await measurePhoto(body);
      const url = `${PUBLIC_PREFIX}/${seed.file}`;

      const registered = await registerMedia({
        collectionSlug: ALBUM_COLLECTION,
        filename: seed.file,
        url,
        mimeType: "image/jpeg",
        sizeBytes: body.byteLength,
        width: measured.width,
        height: measured.height,
      });

      if (!registered.ok) {
        console.error(`✗ 种子照片「${seed.file}」没能登记：${registered.message}`);
        continue;
      }

      /*
        显式写上传时间，并补上占位哈希。

        `media.created_at` 的默认值是 `now()`，四行几乎同时 —— 而前台正是按它倒序
        排的，于是「哪张在最前面」变成一件碰运气的事。这里给它们拉开一分钟的间隔，
        让 `SEED_PHOTOS` 的顺序就是相册的顺序。

        ⚠️ 哈希要在这里补，是因为 `registerMedia` 那一步是**从 URL 反查存储**来算的，
        而这四张图不在存储里（它们在 `public/` 下），那一步只会得到 null。
      */
      await db
        .update(media)
        .set({
          createdAt: new Date(Date.now() - index * MINUTE),
          thumbhash: measured.thumbhash,
        })
        .where(eq(media.id, registered.media.id));

      /*
        直接建相册行，不再走 `addPhotosFromMedia`。

        那一步要从 URL 反查对象键、`openObject` 打开源文件再转码 —— 这几张图的源
        就在 `public/` 下，没有对象键可查，走那条路必然在第一步就失败。

        两档派生地址都指向原图。契约里这两列是非空字符串，而这四张图只有一份字节；
        站长装好之后基本会马上换掉它们，所以这里要的是「刚装好的样子是对的」。
      */
      const [photo] = await db
        .insert(galleryPhotos)
        .values({
          mediaId: registered.media.id,
          width: measured.width,
          height: measured.height,
          thumbhash: measured.thumbhash,
          thumbUrl: url,
          mediumUrl: url,
        })
        .returning({ id: galleryPhotos.id });

      if (!photo) {
        console.error(`✗ 种子照片「${seed.file}」没能收进相册。`);
        continue;
      }

      await updatePhotoMeta({
        id: photo.id,
        title: seed.title,
        description: seed.description,
        tags: [...seed.tags],
      });

      added += 1;
      console.log(`✓ Seeded photo: ${seed.title} (${seed.file})`);
    } catch (error) {
      /*
        一张失败不影响其余 —— 与 `addPhotosFromMedia` 同一口径。种子照片是「让新装
        的样子完整一点」，不是「装不上就不能用」，所以这里只报错、不中断整个 seed。
      */
      console.error(`✗ 种子照片「${seed.file}」失败：`, error);
    }
  }

  if (added === 0 && repaired === 0) {
    console.log("↷ Gallery already seeded, skipping.");
    return;
  }

  if (added > 0) {
    console.log(`✓ Seeded ${added} photo(s) into the album.`);
  }
  if (repaired > 0) {
    console.log(`✓ Repaired the placeholder hash on ${repaired} photo(s).`);
  }
}
