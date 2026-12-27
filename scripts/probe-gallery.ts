/**
 * 相册域的探针：EXIF、派生图、策展记录的读写闭环、以及契约的裁剪。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-gallery.ts
 *
 * ── 为什么要 `--conditions=react-server` ─────────────────────────────────
 * 与其它服务层探针同一条理由：它 import 服务层，而服务层经由数据契约取数，那条链上
 * 有 `server-only`。`server-only` 的两个入口是 `react-server → 空模块` 与
 * `default → 抛错`，所以这个条件让同一次导入在脚本里也成立，而不是去改服务的导入方式。
 *
 * ── 它会写库、也会写盘，跑完自清 ────────────────────────────────────────
 * 造两条探针媒体（真的落盘，因为收进相册那一步要读文件）、把它们收进相册、再删掉。
 * 结束时按登记过的 id 与 URL 精确删除 —— **不用 `DELETE FROM gallery_photos`**，
 * 站主的真实照片不该被一次探针带走。因为会写，它没有被挂进 `pnpm check:*`
 * （那几个脚本是只读的）。
 *
 * ── 它验的是「结论」，不是「跑通了」──────────────────────────────────────
 * 最要紧的四条：
 *
 *   - **B3 旋正**：竖拍照片的像素数据本身是横的，靠 EXIF 的 Orientation 告诉显示器
 *     转过来。不 `.rotate()` 的话库里的宽高是反的，整列格子会在图片加载完之后重排。
 *     这一条只在手里有一张真实的竖拍照片时才会撞上，所以这里**现造**一张。
 *   - **C4 幂等**：同一张照片被收两次，第二次应当是「跳过」——不该重新转码一遍，
 *     也不该撞在唯一索引上报错。
 *   - **E2 删照片不删原图**：原图是 media 行，可能还挂在文章封面或瞬息附件上。
 *     在相册里删一张，不该让别的页面上的图跟着消失。
 *   - **D3 GPS 不外泄**：`gallery_photos` 带着两列坐标，而它们不该出现在交给前端的
 *     对象里。契约的 `internal` 就是为了让这件事**不必靠谁记得**。
 */
import "dotenv/config";

import { randomUUID } from "node:crypto";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

import { eq } from "drizzle-orm";
import sharp from "sharp";
import { thumbHashToRGBA } from "thumbhash";

import { closeDb } from "@/lib/db/client";
import { db } from "@/lib/db";
import { galleryPhotos, media, mediaCollections } from "@/lib/db/schema";
import { getMediaById } from "@/lib/services/media";
import {
  addPhotosFromMedia,
  deletePhoto,
  getPhotoById,
  listAlbumCandidates,
  listPhotos,
  updatePhotoMeta,
} from "@/lib/services/gallery";
import {
  buildPhotoDerivatives,
  readPhotoExif,
} from "@/lib/services/photo-derivatives";
import {
  keyFromUrl,
  openObject,
  putObject,
  removeObject,
  statObject,
} from "@/lib/services/storage";
import { appleDeviceOf } from "@/lib/photo-format";
import { ALBUM_COLLECTION } from "@/lib/settings/content";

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

/** 从 `ActionResult` 里取一个能打印的说法，省得每条断言都写一遍窄化。 */
function why(result: { ok: boolean; code?: string }): string {
  return result.ok ? JSON.stringify(result) : `失败码 ${result.code ?? "?"}`;
}

/* -------------------------------------------------------------------------- */
/* 装置                                                                        */
/* -------------------------------------------------------------------------- */

/** 探针专用后缀。用随机串而不是固定值，避免两次运行之间互相撞唯一索引。 */
const RUN = Math.random().toString(36).slice(2, 10);

/*
  落盘目录用固定名，随机串只留在文件名里。

  原先目录名也带随机串，于是每次运行在 `storage/uploads/probe/` 下多一个空目录，
  名字各不相同：既清不掉（收尾不知道上次的名字），也数不到（残留断言只查库行与
  文件）。固定下来之后，收尾能删掉该层目录，残留断言也查得到多出来的目录。
*/
const UPLOAD_PROBE_ROOT = path.join(
  process.cwd(),
  "storage",
  "uploads",
  "probe",
);
const GALLERY_DIR = path.join(UPLOAD_PROBE_ROOT, "gallery");

/** `probe/` 下现存的子目录名（排序后）。目录不存在时为空数组。 */
async function listProbeDirs(): Promise<string[]> {
  try {
    const entries = await readdir(UPLOAD_PROBE_ROOT, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

async function dirExists(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

/** 运行开始前 `probe/` 下的目录快照。收尾拿该快照比对多出来的目录。 */
let dirsBeforeRun: string[] = [];

/** 登记过的、跑完要删干净的东西。 */
const created = {
  media: new Set<string>(),
  files: new Set<string>(),
};

/**
 * 造一张纯色 JPEG。
 *
 * ⚠️ 尺寸刻意小（几百像素）：探针要把它们真的编码好几遍，而这是每改一次代码就会
 * 重跑的东西，不该在 sharp 上花掉几秒。
 */
async function makeJpeg(
  width: number,
  height: number,
  orientation?: number,
): Promise<Buffer> {
  const image = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 90, g: 140, b: 200 },
    },
  }).jpeg({ quality: 80 });

  // `withMetadata({ orientation })` 写进的是 EXIF 标签，像素一个都不动 ——
  // 这正是竖拍照片的样子：数据是横的，而「该怎么显示」写在元信息里。
  return orientation
    ? image.withMetadata({ orientation }).toBuffer()
    : image.toBuffer();
}

/** 把一个 Buffer 落盘并登记，返回它的公开 URL。 */
async function store(buffer: Buffer): Promise<string> {
  const stored = await putObject({
    directory: "probe/gallery",
    extension: "jpg",
    body: buffer,
  });

  created.files.add(stored.url);
  return stored.url;
}

/** 登记一条探针媒体行。 */
async function makeMediaRow(url: string, filename: string): Promise<string> {
  const [collection] = await db
    .select({ id: mediaCollections.id })
    .from(mediaCollections)
    .where(eq(mediaCollections.slug, ALBUM_COLLECTION))
    .limit(1);

  if (!collection) {
    throw new Error(`库里没有媒体分类 ${ALBUM_COLLECTION}，先跑 pnpm db:seed`);
  }

  const [row] = await db
    .insert(media)
    .values({
      collectionId: collection.id,
      filename,
      url,
      mimeType: "image/jpeg",
      sizeBytes: 1,
    })
    .returning({ id: media.id });

  created.media.add(row.id);
  return row.id;
}

/**
 * 从存储里把一个对象读回来。文件不在时返回 `null`。
 *
 * ⚠️ 先 `statObject` 是必须的：`openObject` 对不存在的文件**会返回一个流**，而那个
 * 流的错误是异步冒出来的 —— 直接 `new Response(stream)` 会 reject，而不是给个 null。
 * 「文件已被删掉」正是下面 E 段要验证的事情之一，所以这里必须安静。
 */
async function readBack(url: string): Promise<Buffer | null> {
  const key = keyFromUrl(url);
  if (!key) return null;
  if (!(await statObject(key))) return null;

  const stream = await openObject(key);
  if (!stream) return null;

  return Buffer.from(await new Response(stream).arrayBuffer());
}

/** 一个已落盘对象的像素尺寸。**读的是文件本身**，不是库里记的那个数。 */
async function sizeOf(
  url: string,
): Promise<{ width: number; height: number } | null> {
  const buffer = await readBack(url);
  if (!buffer) return null;

  const meta = await sharp(buffer).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}

async function main() {
  dirsBeforeRun = await listProbeDirs();

  /* ================================================================== */
  section("A. EXIF 解析");

  /*
    这一段**不碰库**：喂字节、看结论。它是这一域里唯一能脱离数据库单独跑的部分，
    所以也是唯一能在「迁移还没跑」的环境里给出答案的一段。
  */

  const garbage = await readPhotoExif(Buffer.from("这不是一张图，只是一串字节"));
  check(
    "★ 不是图片的字节流不抛错，而是给出一份全空的结论",
    garbage.takenAt === null &&
      garbage.cameraMake === null &&
      garbage.iso === null,
  );

  const empty = await readPhotoExif(Buffer.alloc(0));
  check("空 Buffer 同样不抛错", empty.takenAt === null);

  /*
    拿一张**跟着仓库发**的真实照片。不用种子照片（那要先把 seed 跑过），也不用现造的
    纯色图 —— 后者没有 EXIF，测不出「解析对了没有」。
  */
  const real = await readPhotoExif(
    await readFile(path.join("public", "images", "gallery-skyline.jpg")),
  );

  check(
    "真实照片的拍摄时间解析出来了",
    real.takenAt instanceof Date && !Number.isNaN(real.takenAt.getTime()),
    `takenAt=${String(real.takenAt)}`,
  );
  check(
    "真实照片解析出了拍摄参数（相机、镜头、曝光三要素至少各有一项）",
    [real.cameraModel, real.lensModel, real.aperture, real.iso].some(
      (value) => value !== null,
    ),
    JSON.stringify(real),
  );
  check(
    "★ 曝光时间折成可读的写法（分数串或秒数），留不下浮点尾巴",
    real.exposureTime === null || /^(1\/\d+|\d+(\.\d+)?)$/.test(real.exposureTime),
    `exposureTime=${String(real.exposureTime)}`,
  );

  /* 纯色图没有 EXIF —— 这条盯的是「没有元信息时安静地给 null，而不是硬塞一个默认值」。 */
  const plain = await readPhotoExif(await makeJpeg(64, 64));
  check(
    "没有 EXIF 的图给出全空，而不是编一个值",
    plain.takenAt === null &&
      plain.cameraMake === null &&
      plain.focalLengthMm === null,
  );

  /* ================================================================== */
  section("A2. 「Shot on iPhone / iPad」那个徽章的判据");

  /*
    ⚠️ 判据**只看机型那一栏里有没有那个词**，不看厂商。

    直觉上该先判 `cameraMake === "Apple"`，但那会漏掉一批：有些相机 App 与导出
    工具只写 `Model: iPhone 14 Pro` 而 make 留空，或者写成 `Apple Inc.`。
    而「机型里出现 iPhone」这件事本身就是充分证据 —— 没有别的厂商会这么命名。
  */
  check("`iPhone 15 Pro` → iPhone", appleDeviceOf("iPhone 15 Pro") === "iPhone");
  check("`iPad Pro` → iPad（不会被当成 iPhone）", appleDeviceOf("iPad Pro") === "iPad");
  check(
    "不区分大小写",
    appleDeviceOf("iphone 12 mini") === "iPhone" &&
      appleDeviceOf("IPAD AIR") === "iPad",
  );
  check(
    "那个词在句中也算（有些 EXIF 写成 `Apple iPhone SE`）",
    appleDeviceOf("Apple iPhone SE") === "iPhone",
  );
  check(
    "★ 别的厂商一律不给徽章（宁可不显示，也不显示错的）",
    ["Canon EOS R5", "NIKON Z 6", "X-T5", "Sony α7 IV"].every(
      (model) => appleDeviceOf(model) === null,
    ),
  );
  check(
    "★ 空值与认不出的都返回 null",
    appleDeviceOf(null) === null && appleDeviceOf("") === null,
  );

  /*
    ★ 拿**真实照片**再走一遍 —— 上面那些是我构造的字符串，而这一条是 EXIF 里
    实实在在写着的东西。种子照片里那张天际线就是 iPhone 拍的。
  */
  check(
    "★ 真实照片的机型能判出来（那张天际线确实是 iPhone）",
    appleDeviceOf(real.cameraModel) === "iPhone",
    `cameraModel=${String(real.cameraModel)}`,
  );

  /* ================================================================== */
  section("B. 派生图");

  /*
    ⚠️ 两段都是**纯计算 + 落盘**，不查库。`buildPhotoDerivatives` 的第二个参数只用来
    拼目录名，所以这里给一个现造的 id 就够了 —— 探针不必先造媒体行。
  */
  const scratchId = randomUUID();
  const landscape = await buildPhotoDerivatives(
    await makeJpeg(800, 500),
    scratchId,
  );

  created.files.add(landscape.thumbUrl);
  created.files.add(landscape.mediumUrl);

  check(
    "两档派生图都生成了，且都落在这一条媒体的目录下",
    [landscape.thumbUrl, landscape.mediumUrl].every((url) =>
      url.includes(`/gallery/${scratchId}/`),
    ),
  );
  check(
    "原图尺寸照原样记下来（800 × 500）",
    landscape.width === 800 && landscape.height === 500,
    `实际 ${landscape.width} × ${landscape.height}`,
  );

  const thumbSize = await sizeOf(landscape.thumbUrl);

  check(
    "★ 两档各自从原图出发 —— 缩略图是 480 px，不是「模糊图再放大」",
    thumbSize?.width === 480,
    `实际宽 ${String(thumbSize?.width)}`,
  );

  /*
    ══════════════════════════════════════════════════════════════════════
      ★ 占位哈希：算得出来、而且**解得出图**
    ══════════════════════════════════════════════════════════════════════
    ⚠️ 只断言「是个非空字符串」是不够的 —— 一个长度对的乱码也能过。

    真正会出错的地方是编码时**喂进去的像素尺寸超了 100px**：那时
    `rgbaToThumbHash` 不报错，只是给出一个不对的哈希，而症状是占位图的颜色与
    比例整体偏掉。所以这里必须解码一次。

    ── ⚠️ 但**不要**拿宽高比去精确对 ────────────────────────────────────
    ThumbHash 存的比例是**量化过的**。实测（2026-09-15）：

      | 源图 | 输入比 | 存下来的比 |
      |---|---|---|
      | 800 × 500 | 1.587 | 1.750 |
      | 1600 × 900 | 1.786 | 1.750 |
      | 300 × 700 | 0.430 | 0.429 |
      | 500 × 800 | 0.630 | 0.571 |

    也就是说 1.587 与 1.786 会落到**同一档**。用 0.15 之类的容差去卡它，卡的其实是
    那张量化表，而不是我们的代码 —— 量化表变了这条就会红，而它红了什么也没说明。

    所以验两件真正要紧的：**解得出东西**（编码没失败），以及**方向是对的**
    （横图不会解成竖的）。顺带确认它很小 —— 是占位图，不是把原图也塞进去了。
  */
  const decoded = thumbHashToRGBA(
    new Uint8Array(Buffer.from(landscape.thumbhash, "base64")),
  );

  check(
    "★ 占位哈希解得出图，方向与原图一致，且确实很小",
    decoded.w > decoded.h && decoded.w <= 32 && decoded.h <= 32,
    `解出 ${decoded.w} × ${decoded.h}`,
  );

  /*
    ══════════════════════════════════════════════════════════════════════
      ★ B3：EXIF 旋正
    ══════════════════════════════════════════════════════════════════════
    竖拍照片的**像素数据本身是横的**（600 × 400），靠 EXIF 的 Orientation = 6 告诉
    显示器「转 90 度再显示」。库里那对宽高必须记**转正之后**的尺寸，否则：

      · 瀑布流的格子比例是错的 → 整列在图片加载完之后重排；
      · 派生图本身也是横的 → 竖拍照片在整个画廊里都是躺着的。

    这一条只有手里有一张真实的竖拍照片才会撞上，所以上面现造了一张。
  */
  const rotatedId = randomUUID();
  const upright = await buildPhotoDerivatives(
    await makeJpeg(600, 400, 6),
    rotatedId,
  );

  created.files.add(upright.thumbUrl);
  created.files.add(upright.mediumUrl);

  check(
    "★ 带 Orientation=6 的照片被旋正了：600 × 400 的横数据记成 400 × 600 的竖图",
    upright.width === 400 && upright.height === 600,
    `实际记下 ${upright.width} × ${upright.height}`,
  );

  const uprightMedium = await sizeOf(upright.mediumUrl);
  check(
    "★ 旋正落实在**像素**上，不只是库里的一个数字",
    uprightMedium?.width === 400 && uprightMedium?.height === 600,
    `派生图实际 ${String(uprightMedium?.width)} × ${String(uprightMedium?.height)}`,
  );

  /* ================================================================== */
  section("C. 收进相册、改、再移出");

  const firstUrl = await store(await makeJpeg(800, 500));
  const secondUrl = await store(await makeJpeg(500, 700));

  const firstId = await makeMediaRow(firstUrl, `probe-gallery-a-${RUN}.jpg`);
  const secondId = await makeMediaRow(secondUrl, `probe-gallery-b-${RUN}.jpg`);

  /*
    拉开两条媒体的上传时间。前台按 `media.created_at` 倒序排 —— 不拉开的话两条几乎
    同一时刻，谁在前变成碰运气，而下面那条排序断言也就失去了意义。
  */
  await db
    .update(media)
    .set({ createdAt: new Date(Date.now() - 60_000) })
    .where(eq(media.id, firstId));

  const collected = await addPhotosFromMedia([firstId]);
  check(
    "一条媒体被收进相册",
    collected.ok && collected.data.added === 1,
    why(collected),
  );

  /* 幂等：同一张再来一次，应当是「跳过」而不是报错或转码第二遍。 */
  const again = await addPhotosFromMedia([firstId]);
  check(
    "★ 重复收同一张是幂等的（跳过，不重转码、不撞唯一索引）",
    again.ok && again.data.added === 0 && again.data.skipped === 1,
    why(again),
  );

  /*
    ★ 一条坏的**不拖垮**一条好的。

    这是「失败一个不影响其余」那句话的实质：站长一次选十张，其中一张是下了一半的
    文件，另外九张应当照样进来。只测「全是坏的」会漏掉这一条 —— 那种情况恰好是整批
    失败，两种实现看起来一样。
  */
  const mixed = await addPhotosFromMedia([secondId, randomUUID()]);
  check(
    "★ 一条坏的不会拖垮一条好的（好的照样进来，坏的逐条报出来）",
    mixed.ok && mixed.data.added === 1 && mixed.data.failed.length === 1,
    why(mixed),
  );

  /* 全都失败时给出一个明确的失败 —— 界面才有话可说，而不是「加了 0 张」。 */
  const allBad = await addPhotosFromMedia([randomUUID()]);
  check(
    "全部失败时返回一个明确的失败（而不是安静地加进去 0 张）",
    !allBad.ok,
    why(allBad),
  );

  const all = await listPhotos();
  const first = all.find((photo) => photo.url === firstUrl);
  const second = all.find((photo) => photo.url === secondUrl);

  check("列表里能读到刚收进来的两条", Boolean(first && second));

  /*
    ── 排序按**上传时间** ────────────────────────────────────────────────
    站主的口径是「按照上传时间排列在这个相册里」。一张 2019 年拍的照片今天导进来，
    位置应当取决于今天。上面把第一条的上传时间往前推了一分钟，所以它应当排在后面。

    ⚠️ 而 `gallery_photos` 自己也有一列 `created_at`，两条**几乎同时**创建 ——
    这条断言盯的正是「实现用的是 media.created_at，不是照片行自己的」。
  */
  const order = all.map((photo) => photo.id);
  check(
    "★ 排序按媒体的上传时间，不是照片行自己的创建时间",
    Boolean(first && second && order.indexOf(second.id) < order.indexOf(first.id)),
    "后上传的那条应当排在前面",
  );

  const updated = await updatePhotoMeta({
    id: first!.id,
    title: "探针标题",
    description: "探针描述",
    tags: ["甲", "乙"],
  });
  const after = await getPhotoById(first!.id);

  check(
    "标题、描述、标签能改，且读回来是新值",
    updated.ok && after?.title === "探针标题" && after?.tags.join(",") === "甲,乙",
    why(updated),
  );

  /* 选择器给出的默认候选是相册分类那一档 —— 上面那两条应当都在里面。 */
  const candidates = await listAlbumCandidates(200);
  check(
    "相册的候选媒体里能找到刚造的这两条",
    candidates.some((row) => row.id === firstId) &&
      candidates.some((row) => row.id === secondId),
  );

  /* ================================================================== */
  section("D. 契约：交出去的东西被裁过");

  /*
    ⚠️ 这一段是这一域当初迁到数据契约的**理由**。在迁移之前，裁剪写在服务层的
    `toView()` 里 —— 那是个「记得裁」的保证；现在它是结构上的：`project()` 按契约的
    `fields` 出白名单，多带的一律出不去。

    下面直接往库里写一对坐标，绕过服务层 —— 因为服务层**本来就**会把 EXIF 里的 GPS
    存下来（那是有意的，站主说位置信息作预留）。真正要证明的是：存了，但**交不出去**。
  */
  await db
    .update(galleryPhotos)
    .set({ gpsLatitude: 31.2397, gpsLongitude: 121.4998 })
    .where(eq(galleryPhotos.id, first!.id));

  const projected = await getPhotoById(first!.id);
  const keys = Object.keys(projected ?? {}).sort();

  check(
    "★ GPS 两列不外泄（库里存着，交到前端的那一份里没有）",
    projected !== null &&
      !("gpsLatitude" in projected) &&
      !("gpsLongitude" in projected),
    `实际字段：${keys.join(", ")}`,
  );

  check(
    "内部的 mediaId 与 updatedAt 同样不出现在对外形状里",
    projected !== null && !("mediaId" in projected) && !("updatedAt" in projected),
  );

  /*
    ⚠️ `typeof null` 是 `"object"` —— 所以不能只写 `typeof takenAt !== "object"`，
    那会把「没有拍摄时间」这种情况误判成 Date。
  */
  const takenKind =
    projected?.takenAt === null ? "null" : typeof projected?.takenAt;

  check(
    "★ 时间戳对外是 ISO 字符串，不是 Date",
    (takenKind === "null" || takenKind === "string") &&
      typeof projected?.createdAt === "string",
    `takenAt 是 ${takenKind}，createdAt 是 ${typeof projected?.createdAt}`,
  );

  check(
    "对外形状里该有的都在（标题、三档图、宽高、格式、大小）",
    [
      "title",
      "description",
      "tags",
      "url",
      "thumbUrl",
      "mediumUrl",
      "thumbhash",
      "width",
      "height",
      "mimeType",
      "sizeBytes",
    ].every((key) => key in (projected ?? {})),
  );

  /* ================================================================== */
  section("E. 移出相册：删的是策展记录，不是原图");

  const beforeDelete = await getPhotoById(first!.id);
  const removed = await deletePhoto(first!.id);
  const afterDelete = await getPhotoById(first!.id);

  check(
    "删得掉，且删完读不到",
    removed.ok && afterDelete === null,
    why(removed),
  );

  /*
    ══════════════════════════════════════════════════════════════════════
      ★ E2：原图必须还在
    ══════════════════════════════════════════════════════════════════════
    原图是 `media` 行，而它可能还挂在文章封面、瞬息附件、评论配图上。在相册里顺手
    删掉它，会得到一个「文章封面突然没了」的故障 —— 而那个故障与此处完全无关，找起来
    要绕好几个弯。

    这一条读**库**（media 行还在），下一条读**盘**（文件也还在）。
  */
  const stillThere = await getMediaById(firstId);
  check("★ 原图的媒体行还在（删相册不等于删文件）", stillThere !== null);

  const originalBuffer = await readBack(beforeDelete!.url);
  check(
    "★ 原图文件也还在盘上",
    originalBuffer !== null && originalBuffer.byteLength > 0,
  );

  const derivedGone = await readBack(beforeDelete!.thumbUrl);
  check(
    "那一份派生图被清掉了（它只属于相册，没有别人在用）",
    derivedGone === null,
  );

  /* ================================================================== */
  section("F. 收尾检查");

  /* 上面每一条都从全量列表里找，这里确认探针没有把列表撑大。 */
  const finalList = await listPhotos();
  check(
    "探针造出来的照片只剩一条（另一条刚被删掉）",
    finalList.filter((photo) => [firstUrl, secondUrl].includes(photo.url))
      .length === 1,
  );

  const secondPhoto = finalList.find((photo) => photo.url === secondUrl);
  if (secondPhoto) await deletePhoto(secondPhoto.id);

}

/*
  未捕获的错误要么是「环境不具备」，要么是「探针自身出错」。两者都不能只置退出码：
  汇总行必须与退出码指向同一档，否则把红读成绿（此前 `main().catch` 置 1 而不进
  `failures`，收尾照样打印「0 条失败」—— 同一份输出里两个事实互相矛盾）。

  分档照仓库的四档：0 通过 / 1 判据失败 / 2 未执行 / 3 异常。
*/
let fatal: { environment: boolean; reason: string } | null = null;

/*
  连不上库的错误属于「未执行」，不是判据失败。

  要沿 `cause` 链找：drizzle 把 pg 的连接错误包了一层，外层只有一句通用的
  「Failed query」，只看最外层会把「未执行」误判成「已执行且不成立」。
*/
const ENVIRONMENT_CODES = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT"];
const ENVIRONMENT_TEXT = /ECONNREFUSED|getaddrinfo|ENOTFOUND|connect ECONNREFUSED|Connection refused/;

function isEnvironmentError(error: unknown, depth = 0): boolean {
  if (error === null || error === undefined || depth > 5) return false;

  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && ENVIRONMENT_CODES.includes(code)) return true;

  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (ENVIRONMENT_TEXT.test(text)) return true;

  return isEnvironmentError((error as { cause?: unknown }).cause, depth + 1);
}

main()
  .catch((error) => {
    console.error(error);
    fatal = isEnvironmentError(error)
      ? { environment: true, reason: "缺可连的数据库" }
      : {
          environment: false,
          reason: error instanceof Error ? error.message : String(error),
        };
  })
  .finally(async () => {
    /* ------------------------------- 清场 ------------------------------- */
    //
    // 先删掉本探针的落盘目录（连同文件）。放在 removeObject 之前，且不依赖远端可达：
    // removeObject 会遍历全部目标（含停用的），远端不可达时该函数会抛，抛出之后
    // 后续步骤不再执行，而本层目录由探针自造、用固定名，直接删最稳。
    await rm(GALLERY_DIR, { recursive: true, force: true });
    //
    // 顺序：先删相册行（否则外键挡着删不掉媒体行），再删媒体行，最后删文件。
    //
    // ⚠️ 派生图要**在删行之前**读出来 —— 行没了就不知道那三档的 URL 了。正常路径上
    // `deletePhoto` 已经清过一遍，这一段是给「上面某一条断言抛了」准备的。
    for (const id of created.media) {
      const [photo] = await db
        .select({
          thumbUrl: galleryPhotos.thumbUrl,
          mediumUrl: galleryPhotos.mediumUrl,
        })
        .from(galleryPhotos)
        .where(eq(galleryPhotos.mediaId, id))
        .limit(1);

      if (photo) {
        await removeObject(photo.thumbUrl);
        await removeObject(photo.mediumUrl);
      }

      await db.delete(galleryPhotos).where(eq(galleryPhotos.mediaId, id));
      await db.delete(media).where(eq(media.id, id));
    }

    for (const url of created.files) {
      await removeObject(url);
    }

    /*
      目录面残留。

      只查库行与文件时，「每次运行留一个随机名空目录」永远查不出来：名字各不相同，
      既无固定名可比对，也不在文件计数里。此处比对运行前后的目录集合：任何多出来的
      目录都是残留；本探针的落盘目录用固定名，因此删得掉也查得到。
    */
    const dirsAfterRun = await listProbeDirs();
    const addedDirs = dirsAfterRun.filter(
      (name) => !dirsBeforeRun.includes(name),
    );
    const galleryLeft = await dirExists(GALLERY_DIR);

    /*
      两条都必须是 `check()`，不能只 `console.log("✗ …")` 加置退出码。

      汇总行是「N 条通过，M 条失败」，此前打印在 `finally` 之前：收尾里发现的残留
      进不了计数，于是同一份输出里「0 条失败」与退出码 1 互相矛盾。只看汇总行、
      或按「N 通过 / M 失败」解析台账的人会把红判成绿。
    */
    check(
      "落盘目录已删（固定名 probe/gallery）",
      !galleryLeft,
      galleryLeft ? "目录仍在" : "",
    );
    check(
      "probe/ 下目录数与运行前一致",
      addedDirs.length === 0,
      addedDirs.join(", "),
    );

    console.log(
      `\n目录残留：新增 ${addedDirs.length} 个，本探针落盘目录${galleryLeft ? "仍在" : "已删"}`,
    );

    await closeDb();

    /*
      汇总放在最后：收尾里发现的问题也要算进去。汇总行与退出码必须同源 ——
      同一档的两种呈现，而不是各说各话。
    */
    if (fatal !== null) {
      if (fatal.environment) {
        console.log(`\n=== 相册探针：未执行 —— ${fatal.reason} ===`);
        process.exitCode = 2;
      } else {
        console.log(`\n=== 相册探针：探针自身出错，判据未执行完 —— ${fatal.reason} ===`);
        process.exitCode = 1;
      }
      return;
    }

    console.log(`\n=== 相册探针：${passed} 条通过，${failures.length} 条失败 ===`);

    if (failures.length > 0) {
      for (const failure of failures) console.log(`  ✗ ${failure}`);
      process.exitCode = 1;
    }
  });
