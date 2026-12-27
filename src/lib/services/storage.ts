import "server-only";

import { AwsClient } from "aws4fetch";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import { isPaidResourceKey } from "@/lib/modules/commerce-core-seam";
import { listStorageTargets } from "@/lib/services/storage-targets";
import { logSystem } from "@/lib/logs/write";

/**
 * 上传文件的存储边界。**这是整个项目里唯一知道「文件存在哪儿」的模块。**
 *
 * ── 为什么要有这一层 ────────────────────────────────────────────────────
 * 在此之前，落盘与删除的逻辑散在四个地方（站点资源、头像、媒体库、上传通道），每一处
 * 都直接 import `node:fs`、自己拼路径、自己判断 URL 前缀。那种写法把「本地磁盘」这个
 * 实现细节焊进了业务代码里 —— 换成 S3 就不再是「替换一个模块」，而是把四处一起重写，
 * 且每一处都要重新想一遍路径穿越怎么防。
 *
 * 现在只有这一层碰文件系统。上对象存储时要改的，是 `putObject` 与 `removeObject` 两个
 * 函数的**实现**，以及 `urlForKey`；调用方一行都不用动。
 *
 * ── URL 空间与存储空间的映射 ────────────────────────────────────────────
 *   存储键（key）：  "site/3f2a….png"  |  "avatars/<userId>/3f2a….png"
 *   对外 URL：       "/uploads/site/3f2a….png"  |  "/uploads/avatars/<userId>/3f2a….png"
 *
 * 换成 S3 时，URL 会变成桶的绝对地址（`https://…/site/3f2a….png`）。届时
 * `keyFromUrl` 要换成从 URL 里反解 key 的实现，而 `removeObject` 接收的仍然是调用方
 * 手上那个 URL —— 这是刻意的：**调用方只持有 URL，不该知道 key 长什么样**。
 *
 * ── 落盘位置：`storage/uploads/`，**不在 `public/` 下** ────────────────────
 * 运行时上传的东西是**数据**，不是源码：它不属于这个仓库的历史，也不该随一次
 * `git clone` 传播。`storage/` 已在 `.gitignore` 与 `.dockerignore` 里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这一段是一个真实故障换来的，动这个路径之前请读完
 * ══════════════════════════════════════════════════════════════════════════
 * 原先文件写在 `public/uploads/`，靠 Next 的静态资源服务端出去。**那在正式构建下
 * 不成立**：`next build` 出来的服务器会在**启动那一刻**把 `public/` 递归扫成一张
 * 快照表，之后只认表里的路径。于是「启动前就在的文件」200、「启动之后上传的文件」
 * 一律 404 —— 上传明明成功、文件明明在磁盘上、`file` 也认得出是合法 JPEG，就是取不到。
 *
 * 症状的迷惑之处在于**开发环境完全正常**：dev server 每次请求现查文件系统，没有快照。
 * 所以这个 bug 只在正式栈里出现，而且是「上传全坏、但每一条日志都是干净的」。
 *
 * 结论：**`public/` 只放构建时已知的静态资源**，运行时数据一律走下面这两个函数的
 * 读路径（`statObject` / `openObject`），由 `app/uploads/[...key]/route.ts` 端出去。
 * 那个 route handler 的存在理由就是这一条，不是「多一层转发」。
 *
 * 顺带修掉的第二个问题：`.dockerignore` 原先没有排除 `public/uploads/`，于是宿主机上
 * **开发栈**的上传文件会进 build context、被打进生产镜像，而 Docker 首次创建命名卷时
 * 会从镜像那个目录复制一份进卷 —— 两套栈的文件就此串台。现在这个目录不在 `public/` 下，
 * 且 `.dockerignore` 明确排除，两头都堵上了。
 */

/** 对外 URL 的前缀。**它与落盘位置无关** —— 换路径、换 S3 都不改它。 */
const PUBLIC_PREFIX = "/uploads";

/**
 * 本地实现的落盘根目录。只有本模块知道这个路径。
 *
 * `process.cwd()` 在三种跑法下都指向项目根：standalone 容器（`/app` + `server.js`）、
 * 开发容器（`/app`，宿主目录 bind mount 进来）、宿主机直接 `pnpm dev`。
 */
const ROOT = path.join(process.cwd(), "storage", "uploads");

/**
 * 扩展名 → Content-Type。
 *
 * ── 为什么这张表在这一层 ────────────────────────────────────────────────
 * 「`mp4` 是 `video/mp4`」是一条**事实**，不是某个上传通道的策略。上传通道那边那几张
 * 表回答的是另一个问题（「头像允许哪些类型」），方向也相反（mime → 扩展名）。
 *
 * ⚠️ **它与上传白名单必须一起改。** 目前能落盘的扩展名来自三处：
 * `services/site-assets.ts`（图片 / 图标 / 视频）、`services/avatars.ts`、
 * `validation/comment-images.ts`。新增一种类型的表现是「上传成功、但显示不出来」——
 * 因为 `next.config.ts` 给 `/uploads/:path*` 下发了 `X-Content-Type-Options: nosniff`，
 * 类型报错的文件浏览器会直接拒绝渲染，而不是猜。
 *
 * 拿不准的类型给 `application/octet-stream` 是**安全**的（同样因为 nosniff），
 * 只是会在浏览器里变成下载。
 */
/** 由键的扩展名推出 Content-Type；认不出的扩展名按二进制处理。 */
function contentTypeForKey(key: string): string {
  const extension = path.extname(key).slice(1).toLowerCase();

  return CONTENT_TYPE_BY_EXTENSION[extension] ?? "application/octet-stream";
}

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  /*
    ── 附件那一批 ────────────────────────────────────────────────────────
    2026-09-16 补。它们是「媒体扩展」那张白名单放行之后**真的能落盘**的类型 ——
    上面那条注释要求两张表一起改，这就是那一次。

    ⚠️ 这里**只登记安全的那些**。判断标准是一条：这个类型被浏览器当成文档渲染时，
    它能不能在本站源上执行脚本。pdf、txt、markdown、json、csv 都不能；而 html、
    htm、js、xml（可以带 XSLT）能，**所以它们不在这里** —— 它们会落到
    octet-stream，在 nosniff 下变成一次下载，那正是附件该有的待遇。

    `svg` 在上面，它是个例外：能内嵌脚本，但它由 `next.config.ts` 给
    `/uploads/:path*` 下发的 sandbox CSP 兜住，而站点图标那条路还多一道内容扫描。
  */
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json",
  csv: "text/csv; charset=utf-8",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  heic: "image/heic",
  ico: "image/x-icon",
};

/**
 * 一个 key 允许的最大段数（以 `/` 分隔）。
 *
 * 站点资源是 2 段（`site/x.png`），头像是 3 段（`avatars/<userId>/x.png`）。限制段数
 * 不是洁癖 —— 它让「`..` 能不能穿出根目录」这个问题的答案是「不可能」，而不是「取决于
 * 我们有没有在每一层都记得过滤」。
 *
 * 这个数**必须**大于等于现有key形状的最大段数：写成 2 时头像会整条存不上（`putObject`
 * 抛错、`keyFromUrl` 返回 null），而那两条路径在类型上都是合法的，编译期看不出来。
 */
const MAX_KEY_SEGMENTS = 3;

/**
 * 校验一个 key 是不是本模块生成过的形状。
 *
 * 三道一起挡：段数、每段的字符集、以及显式排除 `.` 与 `..`。字符集里没有 `/`，所以
 * 段内也不可能再藏一个分隔符。
 */
function isSafeKey(key: string): boolean {
  const segments = key.split("/");

  if (segments.length === 0 || segments.length > MAX_KEY_SEGMENTS) return false;

  return segments.every(
    (segment) =>
      segment !== "" &&
      segment !== "." &&
      segment !== ".." &&
      /^[A-Za-z0-9._-]+$/.test(segment),
  );
}

/** 存储键 → 对外 URL。 */
export function urlForKey(key: string): string {
  return `${PUBLIC_PREFIX}/${key}`;
}

/**
 * 对外 URL → 存储键。
 *
 * 不是本模块生成的地址就返回 null —— 传给 `removeObject` 的外站地址、跟着仓库走的
 * `public/images/…`、以及 `data:` URL 都会走到这个分支，然后被安静地忽略。
 */
export function keyFromUrl(url: string): string | null {
  const prefix = `${PUBLIC_PREFIX}/`;
  if (!url.startsWith(prefix)) return null;

  const key = url.slice(prefix.length);
  return isSafeKey(key) ? key : null;
}

/**
 * 写入一个文件，返回它的公开 URL。
 *
 * 文件名由这里生成，调用方只给目录与扩展名 —— 随机名是**存储的职责**（避免同名覆盖、
 * 避免用不可信的原文件名拼路径），放在调用方就等于每个调用方都要各自想一遍。
 */
export async function putObject(options: {
  /**
   * 目标目录，相对于上传根目录。例如 `"site"` 或 `` `avatars/${userId}` ``。
   *
   * 它**不是**任意的：`isSafeKey` 会连目录带文件名一起校验，所以调用方传进来的东西
   * 也过同一道闸。
   */
  directory: string;
  /** 扩展名，不含点。来自白名单映射，不是用户的文件名。 */
  extension: string;
  body: Buffer;
  /**
   * 必须落在访问形态为私有读写的目标上。相册走该路径，见 4.2.3。
   *
   * 不传时可选任意启用目标；并无合用的目标时落本地。
   */
  requirePrivate?: boolean;
  /**
   * 指定落哪个目标。三种取值，区分是刻意的：
   *
   *   undefined  不指定，取第一个可用目标，合用与否由 requirePrivate 决定
   *   null       显式指定本机存储
   *   目标 id    指定该目标
   *
   * 值来自站主在上传前做的选择，因而经由客户端。服务端必须自行校验：目标不存在、
   * 已停用、或不满足 requirePrivate 时抛错，不静默回退。回退会让「选了甲、落到乙」
   * 看起来像一次成功的上传，而站主无从看出差别。
   */
  targetId?: string | null;
}): Promise<{ url: string; key: string; backendId: string | null }> {
  const filename = `${randomBytes(16).toString("hex")}.${options.extension}`;
  const key = `${options.directory}/${filename}`;

  if (!isSafeKey(key)) {
    throw new Error(`[storage] 拒绝写入不安全的键：${key}`);
  }

  const { store, backendId } = await writeBackend({
    requirePrivate: options.requirePrivate,
    targetId: options.targetId,
  });

  await store.put(key, options.body);

  return { url: urlForKey(key), key, backendId };
}

/**
 * 删除一个文件。
 *
 * 接受的是**调用方手上的 URL**，不是 key —— 调用方（媒体表、设置表）存的本来就是 URL。
 * 认不出来的地址安静地忽略：那可能是外站链接、可能是跟着仓库发的静态资源，删除它们
 * 不是这一层该做的事。
 *
 * 文件本就不在时也不报错 —— 结果和删除成功一样。
 */
export async function removeObject(url: string): Promise<void> {
  const key = keyFromUrl(url);
  if (key === null) return;

  /*
    两个后端都删一次。删除是少数动作，多一次调用换的是「不会留下谁也看不见的对象」：
    开启对象存储之前上传的文件在本地盘上，之后在桶里，而调用方手上只有一个 URL。
    两个实现都对「本来就不在」安静，因此重复调用无害。
  */
  for (const store of isPaidResourceKey(key) ? [localBackend] : await readBackends()) {
    await store.remove(key);
  }
}

/* -------------------------------------------------------------------------- */
/* 存储后端                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一个存储后端要能做的四件事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它只认**字节**，不认 Content-Type
 * ══════════════════════════════════════════════════════════════════════════
 * 本地这一份的类型是从**扩展名**查表得来的（见上面 `CONTENT_TYPE_BY_EXTENSION`），
 * 而那个查表留在外面的 `statObject` 里、不进后端 —— 理由是**它是我方命名约定的
 * 一部分，不是存储的属性**：键永远是 `<16 字节 hex>.<扩展名>`，所以类型由文件名
 * 就定死了，与字节存在磁盘上还是桶里无关。
 *
 * 📌 于是 S3 那份实现**不需要**去读对象自己的 ContentType 元数据。读它的话会得到
 * 第二个答案，而两个答案迟早会在某个冷门扩展名上不一致 —— 那时症状是「同一个文件
 * 有时能预览、有时变成下载」。而我们的读取端点只有一个，由它说了算就够了。
 *
 * ── 实现它的时候要注意什么 ──────────────────────────────────────────────
 *  · 键的形状校验（`isSafeKey`）在外面做过了，但 S3 实现**必须再过一次**：
 *    对象存储那边没有「根目录」这个概念，一个含 `..` 的键在本地会被拦下，在桶里
 *    则会变成一个合法但诡异的对象名。
 *  · `open` 的 `range` 是**闭区间**（两端都含），与 HTTP 的 Range 语义一致。
 *  · `remove` 对「本来就不在」要安静 —— 与删除成功等价。
 */
export type StorageBackend = {
  put(key: string, body: Buffer): Promise<void>;
  stat(key: string): Promise<{ size: number } | null>;
  open(
    key: string,
    range?: { start: number; end: number },
  ): Promise<ReadableStream<Uint8Array> | null>;
  remove(key: string): Promise<void>;
};

/** 本地磁盘那份实现。落盘根目录只有它知道。 */
const localBackend: StorageBackend = {
  async put(key, body) {
    const target = path.join(ROOT, key);

    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, body);
  },

  async stat(key) {
    try {
      const info = await stat(path.join(ROOT, key));

      return info.isFile() ? { size: info.size } : null;
    } catch {
      // ENOENT、EACCES、以及路径中间某一段是文件而不是目录 —— 对外都是「没有」。
      return null;
    }
  },

  async open(key, range) {
    const stream = range
      ? createReadStream(path.join(ROOT, key), {
          start: range.start,
          end: range.end,
        })
      : createReadStream(path.join(ROOT, key));

    /*
      调用方 stat 之后文件仍可能被删掉（两个请求之间没有事务）。这里挂一个监听只是
      让那种情况留下一行日志 —— 不吞错误：`Readable.toWeb` 自己那份监听照旧会把
      错误传给 web 流的消费者。
    */
    stream.on("error", (error) => {
      console.error("[storage] 读取失败:", key, error);
    });

    return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
  },

  async remove(key) {
    try {
      await unlink(path.join(ROOT, key));
    } catch {
      // 已经不在了。与删除成功等价。
    }
  },
};

/**
 * 存储失败的四类。读取端点据此决定响应码，见 `docs/air-data.md` 第 4.3 节。
 *
 * 分开的意义只有一条：别让一种失败伪装成另一种。桶不可达与对象不存在若都落成
 * 404，症状就与 `public/` 快照故障一模一样 —— 全站图片静默 404、日志干净、
 * 排查方向被带偏。
 */
export type StorageErrorKind =
  | "not_found"
  | "unreachable"
  | "unauthorized"
  | "malformed";

export class StorageError extends Error {
  readonly kind: StorageErrorKind;

  constructor(kind: StorageErrorKind, message: string) {
    super(message);
    this.name = "StorageError";
    this.kind = kind;
  }
}

/**
 * 单次对象存储调用的超时。
 *
 * 本地实现不需要：读磁盘要么很快，要么立刻报错。而网络要走完整条链路。
 * 取 8 秒，与激活客户端的 `TIMEOUT_MS` 同一量级。
 */
const STORAGE_TIMEOUT_MS = 8_000;

export type ObjectStorageConfig = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathPrefix: string;
};

/**
 * 寻址所需的配置：存储目标里与地址有关的列，不含任何凭据。
 *
 * 与 `ObjectStorageConfig` 分开是刻意的：媒体详情给出源对象直链时只需要地址配置，
 * 不应把读写凭据带进该路径。见 `services/media.ts` 的 `resolveDirectMediaUrls`。
 */
export type ObjectAddressConfig = {
  endpoint: string;
  bucket: string;
  pathPrefix: string;
  /**
   * 公开文件链接的 CDN 基址。空值表示公开链接直接使用服务地址（见
   * `publicObjectUrlFor`）。
   */
  cdnUrl?: string;
};

/**
 * 键到对象地址（纯函数，不发请求、不读配置）。
 *
 * 寻址方式由 endpoint 的形状推断，不给站主填。判据只有一条：主机名是否以桶名开头。
 *
 *   以桶名开头   虚拟主机式，路径里不再重复桶名。腾讯云 COS 的默认端点如此：
 *                `https://<桶>-<APPID>.cos.<区域>.myqcloud.com`
 *   不以桶名开头 路径式，路径里带桶名。R2 如此
 *                （`https://<账号ID>.r2.cloudflarestorage.com`），MinIO 也如此。
 *
 * 判错的后果是桶名在路径里出现两次，服务端回 404 —— 而症状看起来像「文件没了」，
 * 不像「地址拼错了」，排查方向会被带偏。
 *
 * 两端斜杠在函数内收一次：写入侧（`services/storage-backends.ts` 的 `normalize`）与
 * 读取侧（`services/storage-targets.ts`）都会归一，本函数再收一次并非重复 —— 公开
 * 直链路径（`publicObjectUrlFor`）直接以表行作入参、不经过前两者，而「拼地址的地方
 * 不应各判一次」。
 */
export function objectUrlFor(config: ObjectAddressConfig, key: string): string {
  const endpoint = config.endpoint.trim().replace(/\/+$/, "");
  const pathPrefix = config.pathPrefix.trim().replace(/^\/+|\/+$/g, "");
  const prefix = pathPrefix === "" ? "" : `${pathPrefix}/`;
  const pathStyle = !endpointHostOf(endpoint).startsWith(`${config.bucket}.`);

  return pathStyle
    ? `${endpoint}/${config.bucket}/${prefix}${key}`
    : `${endpoint}/${prefix}${key}`;
}

/**
 * 公开文件链接：配置了 CDN 基址时用该基址拼接桶内路径；缺少 CDN 配置时返回 null。
 *
 * 判据只有一条：CDN 基址是否非空。
 *
 *   CDN 非空    `{CDN 基址}/{pathPrefix}/{key}`。CDN 以桶为源站时，回源路径就是桶内
 *               键，与桶在服务地址里是虚拟主机式还是路径式无关 —— 该判据只决定
 *               如何访问服务，不决定对象在桶里的位置。
 *   CDN 为空    不产出地址。对象服务的裸域名（R2 等）按服务商要求不能直接暴露给
 *               访客，调用方此时继续使用站内 `/uploads` 地址；前台媒体仍由读取端点
 *               端出字节，不把访客引向服务地址。
 *
 * 不带桶名：CDN 一般按桶配置源站，把桶名拼进公开地址会让每个目标都需要另一条回源
 * 规则。
 *
 * 私有目标不经过本函数：签名地址必须指向服务地址，见 `services/gallery.ts` 的说明。
 */
export function publicObjectUrlFor(
  config: ObjectAddressConfig,
  key: string,
): string | null {
  const cdnUrl = (config.cdnUrl ?? "").trim().replace(/\/+$/, "");
  if (cdnUrl === "") return null;

  const pathPrefix = config.pathPrefix.trim().replace(/^\/+|\/+$/g, "");
  const prefix = pathPrefix === "" ? "" : `${pathPrefix}/`;

  return `${cdnUrl}/${prefix}${key}`;
}

/**
 * endpoint 的主机名。
 *
 * 解析不出来时返回空串，于是上面的判断落到路径式。路径式至少会把桶名留在路径里，
 * 而不会将其省略。
 */
function endpointHostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return "";
  }
}

/**
 * 对象存储的一份实现。签名由 `aws4fetch` 完成，见 `signedFetch`。
 *
 * 导出是为了让探针拿一个真实配置直接驱动四个操作。走目标表的话，探针得先把配置写进
 * 库里 —— 配置的写入属于另一层，写进来会把被测路径与配置读取混在一起。
 * `ObjectStorageConfig` 一并导出，理由相同。
 */
export function objectStorageBackend(config: ObjectStorageConfig): StorageBackend {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    // R2 要求 region 为 auto；空值与 us-east-1 会别名过去，显式写出来更清楚。
    region: config.region,
  });

  /**
   * 唯一的签名与发送点。
   *
   * 换 SDK、换签名库都只改此处 —— 上面的调用方拿到的永远是一个 `Response`。
   */
  async function signedFetch(key: string, init: RequestInit): Promise<Response> {
    /*
      第二次校验。外面已经查过一遍，但对象存储并无「根目录」的概念：
      一个含 `..` 的键在本地会被拦下，在桶里却是一个合法且诡异的对象名。
    */
    if (!isSafeKey(key)) {
      throw new StorageError("malformed", `[storage] 拒绝访问不安全的键：${key}`);
    }

    try {
      return await client.fetch(objectUrlFor(config, key), {
        ...init,
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      /*
         连不上对象存储属运行时故障，无「谁」可以归因（也可能由访客的读请求
        触发），所以走系统日志而不是行为事件。key 是标识符，可以留；凭据与签名
        不进 detail。
      */
      await logSystem({
        level: "error",
        event: "storage.unreachable",
        message: "连不上对象存储。",
        detail: { key, reason },
      });

      throw new StorageError(
        "unreachable",
        `[storage] 连不上对象存储（${key}）：${reason}`,
      );
    }
  }

  /** 非 2xx 响应折成对应类别。404 由各调用方自行判，见下。 */
  async function failure(response: Response, key: string): Promise<StorageError> {
    const kind: StorageErrorKind =
      response.status === 401 || response.status === 403
        ? "unauthorized"
        : "malformed";

    /*
      带上服务端给出的错误码。只报状态码时，403 分不出是签名错、区域错还是权限不足，
      而三者的处置完全不同 —— 实测撞过一次：把 R2 的 region（auto）用在腾讯云 COS 上，
      签名摘要对不上，回的正是 403。错误体里有 SignatureDoesNotMatch 一类的码，
      看一眼就知道该改哪里。

      读不出来就退回状态码，不让诊断信息本身成为新的失败点。
    */
    let code = "";

    try {
      const body = await response.text();
      code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1] ?? "";
    } catch {
      code = "";
    }

    /*
       非 2xx 且非 404：属配置或权限层面的故障，站主需要看到。404 由调用方
       自行判，此类是「对象不存在」，不该写系统日志 —— 否则一次正常的历史清理
      会刷出成百条 error。
    */
    await logSystem({
      level: "error",
      event: "storage.rejected",
       message: `对象存储拒绝了本次请求（HTTP ${response.status}）。`,
      detail: { key, status: response.status, code, kind },
    });

    return new StorageError(
      kind,
      `[storage] 对象存储返回 ${response.status}${code === "" ? "" : ` ${code}`}（${key}）`,
    );
  }

  return {
    async put(key, body) {
      const response = await signedFetch(key, {
        method: "PUT",
        /*
          显式带上 Content-Length。

          线上实测：缺此头时腾讯云 COS 回 411 MissingContentLength，上传失败，而界面上
          只有一句「保存文件时出错」——错误码与该句之间隔着签名库与 fetch 两层。

          `body` 抵达此处已是 Buffer，byteLength 即即将发出的字节数。不能指望运行时
          自行推导：请求体经签名库包装之后，长度不再由原始字节数得出，fetch 因而改用
          分块传输，而对象存储一侧不接受分块的 PUT。
        */
        headers: {
          "Content-Length": String(body.byteLength),
          /*
            必须显式写 Content-Type。对象存储不会按键的扩展名推导，缺省会
            存成 application/octet-stream；公有读目标上的文件随后由 CDN 直接回源，
            浏览器拿到错误类型后 SVG 不会按图片渲染（栅格图往往还能靠内容嗅探）。
          */
          "Content-Type": contentTypeForKey(key),
        },
        body: body as unknown as BodyInit,
      });

      if (!response.ok) throw await failure(response, key);
    },

    async stat(key) {
      const response = await signedFetch(key, { method: "HEAD" });

      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response, key);

      const length = Number(response.headers.get("content-length"));

      return { size: Number.isFinite(length) ? length : 0 };
    },

    async open(key, range) {
      const headers = new Headers();

      /*
        S3 的 Range 是闭区间（`bytes=<start>-<end>`），与本接口的语义一致，
        因此直接换算，不需要加减一。
      */
      if (range) headers.set("range", `bytes=${range.start}-${range.end}`);

      const response = await signedFetch(key, { method: "GET", headers });

      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response, key);

      return response.body;
    },

    async remove(key) {
      const response = await signedFetch(key, { method: "DELETE" });

      // 删除一个不存在的对象时 S3 回 204，与本地实现「安静地成功」一致。
      if (!response.ok && response.status !== 404) {
        throw await failure(response, key);
      }
    },
  };
}

/**
 * 写入落在哪一个后端上。
 *
 * 目标表按顺序排，取第一个合用的；并无合用的目标时用本地实现。
 *
 * `requirePrivate` 供相册使用：只挑访问形态为私有读写的目标，并无合用时落本地。
 * 理由见 `docs/air-data.md` 第 4.2.3 节 —— 相册走签名地址，而该链成立的前提是
 * 私有桶加唯一入口。
 *
 * 返回值里带上目标 id，好让调用方将其记进媒体行。本地是 `null`。
 */
async function writeBackend(
  options: { requirePrivate?: boolean; targetId?: string | null } = {},
): Promise<{
  store: StorageBackend;
  backendId: string | null;
}> {
  /*
    显式指定本机。本机始终可写，也始终在私有的一侧，因此不受 requirePrivate 约束，
    与「并无合用目标时落本地」同一条口径。
  */
  if (options.targetId === null) {
    return { store: localBackend, backendId: null };
  }

  /*
    `enabled` 只管写入的选取。停用的目标不接新对象，但其中已有的对象仍要读得到、
    删得掉 —— 见 `listStorageTargets` 的说明。
  */
  const targets = (await listStorageTargets()).filter((target) => target.enabled);
  const usable = options.requirePrivate
    ? targets.filter((target) => target.access === "private")
    : targets;

  if (options.targetId !== undefined) {
    const chosen = usable.find((target) => target.id === options.targetId);

    /*
      抛错而不是回退到第一个可用目标。指定目标是一个明确的动作，落空说明提交上来的
      值已经过时（目标刚被停用）或本就不该出现，两种情况都该让本次上传当场失败。
    */
    if (chosen === undefined) {
      throw new StorageError(
        "malformed",
        `[storage] 指定的存储目标不可用：${options.targetId}`,
      );
    }

    return { store: objectStorageBackend(chosen), backendId: chosen.id };
  }

  const target = usable[0];

  return target === undefined
    ? { store: localBackend, backendId: null }
    : { store: objectStorageBackend(target), backendId: target.id };
}

/**
 * 读取路径要依次问的后端：所有启用目标按顺序，最后是本地。
 *
 * 「开启对象存储后只管新上传的、不管存量」的口径有一个直接后果：本地盘上的旧文件
 * 仍然要读得到。而键是随机 hex 且永不复用（删除只让地址失效），各目标之间的键不会
 * 冲突，因此按顺序回退是安全的。
 *
 * 全部目标都要试，并非只试排序最靠前的一个 —— 站主换一个桶之后，旧桶里的对象
 * 仍然要能取到。把配置做成一张表的原因就在此，见 `docs/air-data.md` 第 4.2.1 节。
 *
 * 只在「确实不存在」时回退，不在「取不到」时回退。桶不可达时若也去问下一个，一次
 * 网络故障就会被伪装成「文件不在」，正是要防的形状。
 */
async function readBackends(): Promise<StorageBackend[]> {
  const targets = await listStorageTargets();

  return [...targets.map(objectStorageBackend), localBackend];
}

/** 一个对象在存储里的样子 —— 只有元信息，没有内容与路径。 */
export type StoredObject = {
  /** 字节数。 */
  size: number;
  /** 由扩展名推出。见上面 `CONTENT_TYPE_BY_EXTENSION`。 */
  contentType: string;
};

/**
 * 查一个键对应的对象，**不读内容**。
 *
 * 认不出来的键、文件不在了、目标其实是个目录 —— 三种情况都是 `null`。调用方（读取
 * 端点）对它们的态度也确实相同：404。
 *
 * 独立的理由不只是「先问大小再决定读多少」：`openObject` 那边的错误是**异步**来的
 * （流要等第一个 chunk 才知道文件打不开），先 stat 一次能让绝大多数「根本没有这个文件」
 * 在还来得及返回一个干净 404 的时候就结束。
 */
export async function statObject(key: string): Promise<StoredObject | null> {
  if (!isSafeKey(key)) return null;

  let stored: { size: number } | null = null;

  for (const store of isPaidResourceKey(key) ? [localBackend] : await readBackends()) {
    stored = await store.stat(key);
    if (stored !== null) break;
  }

  if (stored === null) return null;

  /*
    ⚠️ 类型在这里算，不在后端那一层 —— 见 `StorageBackend` 上面那段：
    它是**我方命名约定**的一部分（键永远是 `<hex>.<扩展名>`），不是存储的属性。
  */
  return {
    size: stored.size,
    contentType: contentTypeForKey(key),
  };
}

/**
 * 打开一个对象的可读流。
 *
 * `range` 是**闭区间字节范围**（两端都含），由调用方解析 HTTP `Range` 头算出来 ——
 * HTTP 语义留在端点里，这一层只认字节数。视频拖动进度条靠的就是它：没有 206 的话，
 * 浏览器每次找位置都要从头下载整个文件。
 *
 * ⚠️ 调用方**必须先 `statObject`**：文件不存在时 `createReadStream` 的报错不在返回值
 * 里，而是流上稍后冒出来的一个 `error` 事件 —— 那时响应头已经发出去了，只能得到一个
 * 半截响应。
 */
export async function openObject(
  key: string,
  range?: { start: number; end: number },
): Promise<ReadableStream<Uint8Array> | null> {
  if (!isSafeKey(key)) return null;

  for (const store of isPaidResourceKey(key) ? [localBackend] : await readBackends()) {
    const stream = await store.open(key, range);
    if (stream !== null) return stream;
  }

  return null;
}
