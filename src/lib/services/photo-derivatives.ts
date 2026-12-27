import "server-only";

import exifr from "exifr";
import sharp, { type Sharp } from "sharp";
import { rgbaToThumbHash } from "thumbhash";

import {
  keyFromUrl,
  openObject,
  putObject,
  statObject,
} from "@/lib/services/storage";

/**
 * 照片的**加工**：读 EXIF、生成派生尺寸。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它是单独一个模块
 * ══════════════════════════════════════════════════════════════════════════
 * 它做的是**两件都不查库的事**（解析字节流、转码），而 `services/gallery.ts`
 * 做的是「把这些结果写进表」。分开之后：
 *
 *   - 这一层能被探针直接喂一个 Buffer 测，不需要先造媒体行；
 *   - 两个外部依赖（`sharp` / `exifr`）只在这一个文件里出现 —— 将来换一个
 *     解码器时，改动面就是它。
 *
 * ── 两个依赖各自负责什么 ────────────────────────────────────────────────
 * `exifr` 只读元信息（不碰像素），`sharp` 只碰像素（不解析 EXIF 的业务字段）。
 * 它们都能干对方的活，但各用各的长处：exifr 对「这个文件是哪台相机拍的」更宽容
 * （相机的 EXIF 千奇百怪），而 sharp 的 `metadata()` 足够回答「转正之后多大」。
 */

/** 从文件里读到的一切「关于拍摄」的信息。**每一项都可能为空**。 */
export type PhotoExif = {
  /**
   * 快门按下的那一刻。
   *
   * ⚠️ **它常常是空的**：截图、从聊天软件保存的图、导出的成品图都会丢 EXIF。
   * 而**不要**拿上传时间顶替 —— 那会让界面上「这张拍摄于 2019 年」变成一句谎话。
   */
  takenAt: Date | null;
  cameraMake: string | null;
  cameraModel: string | null;
  lensModel: string | null;
  focalLengthMm: number | null;
  aperture: number | null;
  /** 快门速度的**原文**（`1/250`、`2.5`、`30` 都是常见写法）。 */
  exposureTime: string | null;
  iso: number | null;
  /**
   * 拍摄位置。
   *
   * ⚠️ 解析出来就存着，但**这一轮不显示、也不参与任何判断**（站主：位置信息作
   * 预留）。存下来是因为 EXIF 一旦不处理就没了 —— 而 GPS 是敏感信息，真做展示
   * 之前得先回答「谁看得到」。
   */
  gpsLatitude: number | null;
  gpsLongitude: number | null;
};

const EMPTY_EXIF: PhotoExif = {
  takenAt: null,
  cameraMake: null,
  cameraModel: null,
  lensModel: null,
  focalLengthMm: null,
  aperture: null,
  exposureTime: null,
  iso: null,
  gpsLatitude: null,
  gpsLongitude: null,
};

/**
 * 非空字符串，或者 `null`。
 *
 * EXIF 里的空字符串、纯空白、"unknown" 都是常见的占位值 —— 它们存在库里会让界面
 * 渲染出一行**看不见内容的元信息**（「相机：」后面什么都没有），所以一律折成 `null`。
 */
function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** 有限数字或 `null`。EXIF 里的 0 往往是「没这一项」而不是「真的是 0」（ISO 除外）。 */
function num(value: unknown, { zeroIsNull = true } = {}): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return null;
  if (zeroIsNull && parsed === 0) return null;
  return parsed;
}

/**
 * 读一个图片字节流里的拍摄信息。
 *
 * ⚠️ **它从不抛错。** 一个没有 EXIF 的文件（截图、PNG 导出、被处理过的图）是
 * **正常输入**，不是异常 —— 照片照样该能进相册，只是那一栏空着。所以整个解析包在
 * try 里，任何失败都退回「什么都没有」。
 */
export async function readPhotoExif(buffer: Buffer): Promise<PhotoExif> {
  try {
    const raw = (await exifr.parse(buffer, {
      /*
        只挑我们要的那几个标签。

        ⚠️ 不挑的话，`exifr.parse()` 会把整个 EXIF 块（包括缩略图、厂商私有标签、
        有时几 KB 的 MakerNote）解出来，而其中绝大部分我们再也不会看一眼。
        这不只是性能 —— 一个「顺手存下整个 EXIF」的实现迟早会把 GPS 之类的
        敏感字段带进某个没人审过的界面。
      */
      pick: [
        "DateTimeOriginal",
        "CreateDate",
        "Make",
        "Model",
        "LensModel",
        "FocalLength",
        "FNumber",
        "ExposureTime",
        "ISO",
        "latitude",
        "longitude",
      ],
    })) as Record<string, unknown> | undefined;

    if (!raw) return { ...EMPTY_EXIF };

    /*
      ⚠️ `DateTimeOriginal` 优先，`CreateDate` 兜底。两者都可能缺。

      `exifr` 会把时间解成 `Date`（它按 EXIF 里的时区标记处理），但损坏的相机
      时钟会给出未来的时间 —— 那**不修正**：修了就变成我们编了一个时间，
      而「这张是 2087 年拍的」至少是文件里真实写着的。
    */
    const taken = raw.DateTimeOriginal ?? raw.CreateDate;

    return {
      takenAt: taken instanceof Date && !Number.isNaN(taken.getTime()) ? taken : null,
      cameraMake: text(raw.Make),
      cameraModel: text(raw.Model),
      lensModel: text(raw.LensModel),
      focalLengthMm: num(raw.FocalLength),
      aperture: num(raw.FNumber),
      /*
        快门速度保留**原文**。

        做成数字就得决定「1/250 怎么存」—— 1/250？250？还是 0.004？
        三种都有人用，而三种都会在某个界面上显示成看不懂的东西。EXIF 里那一项
        本来就是「给人读的分数」，原样存下来是最不容易出错的。
      */
      exposureTime: text(
        typeof raw.ExposureTime === "number"
          ? formatExposure(raw.ExposureTime)
          : raw.ExposureTime,
      ),
      // ⚠️ ISO 是唯一「0 也算数」的那一项 —— 虽然实际不会是 0，但这个参数
      // 存在就是为了让调用方一眼看出这里的不一样。
      iso: num(raw.ISO, { zeroIsNull: false }),
      gpsLatitude: num(raw.latitude),
      gpsLongitude: num(raw.longitude),
    };
  } catch {
    // 没有 EXIF、或者它坏得解不出来 —— 两种都是正常情况。
    return { ...EMPTY_EXIF };
  }
}

/** 把 `1/250` 这样的秒数写成 EXIF 那种分数形式。 */
function formatExposure(seconds: number): string {
  if (seconds <= 0) return "";
  if (seconds >= 1) return String(Number(seconds.toFixed(1)));

  return `1/${Math.round(1 / seconds)}`;
}

/** 两档派生尺寸 + 原图（旋正后）的像素尺寸 + 占位哈希。 */
export type PhotoDerivatives = {
  width: number;
  height: number;
  /** 占位图的哈希（ThumbHash），base64。没有对应的文件，见 schema 那一列。 */
  thumbhash: string;
  /** 480 px，瀑布流里那一格。 */
  thumbUrl: string;
  /** 1280 px，点开之后、原图还没到时的那一档。 */
  mediumUrl: string;
};

/**
 * 两档的宽度。
 *
 * 📌 这里原先还有第三档 `blur: 24`（模糊占位）。它被 ThumbHash 取代了 ——
 * 那一个不需要生成文件，只要拿源图算十几个系数，所以它不在这张表里。
 */
const DERIVATIVE_WIDTHS = { thumb: 480, medium: 1280 } as const;

/**
 * 两档的质量。
 *
 * ⚠️ 抽出来是因为 `measurePhoto` 与 `buildPhotoDerivatives` 要用**同一份参数**：
 * 量尺寸走的是 medium 那一档的管线，两处各写一个字面量的话，它们会在某次调参时
 * 分叉 —— 而症状是「相册里那几张的分辨率与别的不一样」，很难联想到是这里。
 */
const DERIVATIVE_QUALITY = { thumb: 80, medium: 82 } as const;

/**
 * 算 ThumbHash 时把源图缩到多大。
 *
 * ⚠️ **100 是上限，不是偏好。** `rgbaToThumbHash` 的文档写死了输入宽高必须 ≤100px，
 * 超了它不会报错、只会给出一个不对的哈希 —— 而症状是占位图的颜色整体偏掉，
 * 看起来像是「颜色算错了」，很难联想到「输入太大了」。
 */
const HASH_MAX_EDGE = 100;

/**
 * 旋正之后的原图像素尺寸。
 *
 * 不能从 metadata() 直接读：读出来的宽高是旋转前的，而 EXIF 的 Orientation 为
 * 5 到 8 时显示器要把画面转 90 度或 270 度，得到的宽高是反的，瀑布流的格子比例
 * 会在图片加载完之后重排。
 *
 * 也不能从派生图的输出去读。本函数原先取 medium 档的 info，而 medium 上限 1280
 * 且 withoutEnlargement：小图确实输出原尺寸，大图会被缩到 1280，于是库里的宽高
 * 记的是派生图的像素数。灯箱按宽高算显示尺寸时另有一道不放大的限制，原图被压在
 * 1280 以内 —— 明明下载并换上了，看起来仍与 1280 档一样大。
 *
 * 读文件头即可，不解码像素，比渲染一张图只为读两个数便宜得多。
 */
async function orientedSize(
  buffer: Buffer,
): Promise<{ width: number; height: number }> {
  const meta = await sharp(buffer, { failOn: "none" }).metadata();

  if (meta.width === undefined || meta.height === undefined) {
    throw new Error("[photo-derivatives] 读不出图片的像素尺寸。");
  }

  const swapped = (meta.orientation ?? 1) >= 5;

  return swapped
    ? { width: meta.height, height: meta.width }
    : { width: meta.width, height: meta.height };
}

/**
 * 生成三档派生图，返回它们的 URL 与原图尺寸。
 *
 * ── ⚠️ `.rotate()` 不是可选的 ──────────────────────────────────────────
 * 手机竖拍的照片，像素数据**本身就是横的**，靠 EXIF 里的 `Orientation` 告诉显示器
 * 转过来。不调用 `.rotate()`（无参数 = 按 EXIF 旋正）的话：
 *
 *   - 存进库的宽高是**反的** → 瀑布流的格子比例全错，整列在图片加载完之后重排；
 *   - 派生图本身也是横的 → 竖拍照片在整个画廊里都是躺着的。
 *
 * 这是这一整个功能里最容易漏、也最难在开发机上发现的一处 —— 手里得有一张真实的
 * 手机竖拍照片才会撞上。
 *
 * 宽高从哪儿来：取自 orientedSize()，也就是原图旋正之后的像素数。不能取派生图
 * 输出的 info，medium 上限 1280，大图会被缩过，记进库的就不是原图尺寸。理由写在
 * orientedSize() 的注释里。
 *
 * ── 派生图存哪儿 ────────────────────────────────────────────────────────
 * `storage/uploads/gallery/<mediaId>/`。按**媒体**分目录而不是按照片：一张媒体
 * 对应一份派生图，而照片行可能还没有 id（它是这一步之后才插进去的）。
 * 原图**不复制** —— 它就是 `media.url`。
 */
export async function buildPhotoDerivatives(
  buffer: Buffer,
  mediaId: string,
): Promise<PhotoDerivatives> {
  /*
    `failOn: "none"` —— 遇到「格式有点小毛病但不影响解码」的文件继续解。

    默认行为是遇到损坏就抛，而这里的输入是**用户上传的照片**：轻微损坏的 JPEG
    在现实里很常见（传输中断、某个 App 写得不太规范），而它们**大多能正常显示**。
    直接拒掉会让站长遇到一个说不清的「上传失败」。
  */
  const source = sharp(buffer, { failOn: "none" }).rotate();

  const [thumb, medium, thumbhash, size] = await Promise.all([
    render(source, DERIVATIVE_WIDTHS.thumb, DERIVATIVE_QUALITY.thumb),
    render(source, DERIVATIVE_WIDTHS.medium, DERIVATIVE_QUALITY.medium),
    buildPlaceholderHash(source),
    orientedSize(buffer),
  ]);

  /*
    顺序不能反：两次 putObject 里后一次失败时，前一次已经落盘，而调用方拿到的是
    抛出的异常、不是 URL。gallery.ts 的 addPhotosFromMedia 仅在写库失败时按已知 URL
    清理两档派生图；两次 putObject 之间失败会留下一个无人引用的对象 —— 本地盘上是
    垃圾文件，对象存储上则是持续计费的对象。本函数不做局部回滚：判断该批要不要
    继续的是调用方。
  */
  const [thumbObject, mediumObject] = await Promise.all([
    putObject({ directory: `gallery/${mediaId}`, extension: "webp", body: thumb }),
    putObject({
      directory: `gallery/${mediaId}`,
      extension: "webp",
      body: medium,
    }),
  ]);

  return {
    width: size.width,
    height: size.height,
    thumbhash,
    thumbUrl: thumbObject.url,
    mediumUrl: mediumObject.url,
  };
}

/** 一张图量出来的东西：旋正后的像素尺寸，加占位哈希。 */
export type PhotoMeasurement = {
  width: number;
  height: number;
  thumbhash: string;
};

/**
 * 只量尺寸与占位哈希，**不落任何文件**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  给谁用的：那些「原图本来就在 `public/` 里」的图
 * ══════════════════════════════════════════════════════════════════════════
 * 相册的种子图随仓库发（`public/images/gallery-*.jpg`），它们是**构建期的静态
 * 资源**，不是上传物。所以它们不该被复制一份进上传存储 —— 复制那一步会引入两条
 * 与运行时位置绑定的依赖（读源文件靠相对路径、写目标靠存储卷），而这两条在
 * A/B 分区部署下都会落空，症状是「刚装好的相册是空的」，且不报任何错。
 *
 * 于是那条路只剩下一半要做：瀑布流需要的**像素尺寸**（`gallery_photos.width`
 * 与 `height` 是 NOT NULL）与占位哈希，仍然必须从字节里算出来。
 * 本支就是另一半。两件事走两条不同的路：尺寸读文件头（orientedSize()），
 * ThumbHash 把像素缩到 HASH_MAX_EDGE 再算。
 *
 * ThumbHash 管线与 buildPhotoDerivatives 共用，不要另写一份。尺寸不再靠渲染
 * 一档 medium 取数，否则会连图一起编码出来再丢掉，只为读两个数字。
 */
export async function measurePhoto(buffer: Buffer): Promise<PhotoMeasurement> {
  const source = sharp(buffer, { failOn: "none" }).rotate();

  const [thumbhash, size] = await Promise.all([
    buildPlaceholderHash(source),
    orientedSize(buffer),
  ]);

  return { ...size, thumbhash };
}

/**
 * 从**存储里的一个地址**算占位哈希。算不出来返回 `null`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它在这里，而调用方是媒体那一边
 * ══════════════════════════════════════════════════════════════════════════
 * `sharp` 只在这一个文件里出现 —— 那是刻意的（见文件头：将来换解码器时，改动面
 * 就是它）。统一上传口要算哈希，但**不该**因此把 sharp 引到媒体服务里去，
 * 所以那一步留在这里，只把一个不需要解码器的入口交出去。
 *
 * ⚠️ 它**不抛**。调用方（`registerMedia`）是在文件已经落盘之后调它的：那个时刻
 * 图已经在存储里了，占位哈希只是锦上添花。为一个解不开的损坏文件让整个上传失败，
 * 是把一件小事升级成一件大事 —— 而站长看到的会是一个说不清的「上传失败」。
 *
 * 三种「算不出来」都是正常的：文件不在存储里（行是别处造的）、格式解不了、
 * 非图片（视频、音频、附件）。
 */
export async function placeholderHashFromUrl(
  url: string,
): Promise<string | null> {
  try {
    const key = keyFromUrl(url);
    if (!key || !(await statObject(key))) return null;

    const stream = await openObject(key);
    if (!stream) return null;

    const buffer = Buffer.from(await new Response(stream).arrayBuffer());

    /*
      `failOn: "none"` 与这一支其它几处同一个理由：用户上传的照片里轻微损坏的
      JPEG 很常见，而它们大多能正常解码。
    */
    return await buildPlaceholderHash(
      sharp(buffer, { failOn: "none" }).rotate(),
    );
  } catch (error) {
    console.error("[media] 算占位哈希失败:", url, error);
    return null;
  }
}

/**
 * 算一张图的占位哈希（ThumbHash，base64）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么单独一个函数，而不是写在 `buildPhotoDerivatives` 里
 * ══════════════════════════════════════════════════════════════════════════
 * 因为**回填要用同一条路径**。老照片是在这一列存在之前进库的，它们要跑一支一次性
 * 脚本补上；而「缩到多少、要不要补 alpha、怎么编码」这三件事如果各写一份，两边的
 * 结果迟早不一致 —— 那种不一致表现为「新图颜色对、老图颜色偏」，极难归因。
 *
 * 收一个 `Sharp` 而不是 Buffer：调用方都已经有一个 `.rotate()` 过、配置好的实例，
 * 传 Buffer 会让这里再解一次码。
 */
export async function buildPlaceholderHash(source: Sharp): Promise<string> {
  /*
    **不出 webp，出原始像素** —— ThumbHash 要的就是 RGBA 数组。

    ⚠️ `ensureAlpha()` 不是可选的：`raw()` 交给我们的通道数跟着源图走
    （灰度图 1 通道、JPEG 3 通道），而 `rgbaToThumbHash` 按 `w * h * 4` 读。
    少了这一句，灰度照片和带透明的 PNG 都会读到错位的数据。

    ⚠️ `Buffer.from(...)` 那一步也是必须的：`toString("base64")` 是 Buffer 的方法，
    而 `rgbaToThumbHash` 交回来的是一个 `Uint8Array`。
  */
  const hash = await source
    .clone()
    .resize({
      width: HASH_MAX_EDGE,
      height: HASH_MAX_EDGE,
      withoutEnlargement: true,
      fit: "inside",
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return Buffer.from(
    rgbaToThumbHash(hash.info.width, hash.info.height, hash.data),
  ).toString("base64");
}

async function render(
  source: Sharp,
  width: number,
  quality: number,
): Promise<Buffer> {
  return (await renderWithInfo(source, width, quality)).data;
}

/**
 * 与 `render` 同一套管线，但要**拿回输出的尺寸**。
 *
 * ⚠️ 两处必须同参，所以都从这里走（见 `DERIVATIVE_QUALITY` 那段）。
 */
async function renderWithInfo(
  source: Sharp,
  width: number,
  quality: number,
): Promise<{ data: Buffer; info: { width: number; height: number } }> {
  /*
    ⚠️ 每次都要从 `source` 克隆一份。

    `sharp` 的实例是**可变且单次**的：同一个实例上连续调两次 `.resize()`，第二次
    会覆盖配置而不是排队。三个尺寸共用一个实例的话，最后只有一档是对的 ——
    而它不会报错，只会让某一档的尺寸悄悄变成另一档的。
  */
  return source
    .clone()
    .resize({ width, withoutEnlargement: true, fit: "inside" })
    .webp({ quality })
    .toBuffer({ resolveWithObject: true });
}
