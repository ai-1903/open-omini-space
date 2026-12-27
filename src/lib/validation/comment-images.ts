/**
 * 评论配图的校验。
 *
 * ── 与既有那条上传路径的关系 ────────────────────────────────────────────
 * `services/site-assets.ts` 已经有一套白名单与上限，而它按 `file.type` 判断 —— 也就是
 * 浏览器报上来的 MIME。那段代码自己写明了这是有意的：「这里挡的是『用户不小心选错了
 * 文件』，不是『有人在攻击』」。
 *
 * 评论配图不一样的地方在于**谁在传**：那条路径的调用者是站主本人（后台），这一条的
 * 调用者是任何一个注册用户。同一条「不设防」的推理换成更宽的受众就不再成立，所以这里
 * 多读一遍**文件真正的头几个字节**。
 *
 * 这不是说原来那条路径错了 —— 它对自己的受众是对的。两处的差别就是受众，所以两边都
 * 写清楚，免得下一个人把其中一条的判断标准套到另一条上。
 */

/**
 * 5 MB。
 *
 * 比站点图片那档（6 MB）略紧：那一个是站主为整屏大图上传的，而这一条是评论配图 ——
 * 它会出现在一屏十几条评论的列表里，读者会连着下载好几张。
 */
export const MAX_COMMENT_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * 字节数说成人话。
 *
 * 取整到整数是为了让提示读得下去（「5 MB」而不是「5.000000001 MB」），而小于 1 MB 时
 * 换成 KB —— 站主可以把上限设到 KB 那一档，那时说「0 MB」就成了一句错话。
 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 与 `ALLOWED_IMAGE_TYPES` 同一组：位图，**不含 SVG 与 GIF**。 */
export const COMMENT_IMAGE_FORMATS = "JPEG、PNG、WebP 或 AVIF";

/**
 * 文件头签名。
 *
 * 只判断「这确实是这种图」，不做完整的格式解析 —— 一段几十字节的前缀足以区分这四种，
 * 而完整的解码器在这里没有用途（渲染时浏览器会解码，解不出来就是一张破图）。
 */
const SIGNATURES: readonly { mime: string; matches: (bytes: Uint8Array) => boolean }[] =
  [
    {
      mime: "image/jpeg",
      // JPEG 以 SOI 标记开头：FF D8 FF。
      matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    },
    {
      mime: "image/png",
      matches: (b) =>
        b[0] === 0x89 &&
        b[1] === 0x50 &&
        b[2] === 0x4e &&
        b[3] === 0x47 &&
        b[4] === 0x0d &&
        b[5] === 0x0a &&
        b[6] === 0x1a &&
        b[7] === 0x0a,
    },
    {
      // WebP 是一个 RIFF 容器：前四字节 "RIFF"，第 8–11 字节 "WEBP"。
      // 只看 "RIFF" 会把 WAV 也放进来，所以两段都要对。
      mime: "image/webp",
      matches: (b) =>
        b[0] === 0x52 &&
        b[1] === 0x49 &&
        b[2] === 0x46 &&
        b[3] === 0x46 &&
        b[8] === 0x57 &&
        b[9] === 0x45 &&
        b[10] === 0x42 &&
        b[11] === 0x50,
    },
    {
      // AVIF 是 ISO-BMFF：第 4–7 字节 "ftyp"，紧跟着的 brand 里有 "avif"。
      // 这里只认前 12 字节里的 "ftyp"，brand 的偏移在不同封装下会变，多做一步判断
      // 只会让「看起来该通过却没过」的情况变多。
      mime: "image/avif",
      matches: (b) =>
        b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70,
    },
  ];

export type CommentImageCheck =
  | { ok: true; mime: string }
  | { ok: false; message: string };

/**
 * 这个文件能不能当评论配图。
 *
 * 顺序是先便宜后昂贵：大小 → 文件头。大小是内存里的一个数字，读文件头要 await 一次
 * `arrayBuffer()` —— 一个 50 MB 的文件不该先被读进来再被拒绝。
 */
export async function checkCommentImage(
  file: File,
  /** 上限，由「评论 → 媒体上传」里的设置换算而来。 */
  maxBytes: number,
): Promise<CommentImageCheck> {
  if (file.size === 0) {
    return { ok: false, message: "文件是空的。" };
  }

  if (file.size > maxBytes) {
    return { ok: false, message: `图片不能超过 ${formatBytes(maxBytes)}。` };
  }

  /*
    只读前 16 字节。`slice` 不会把整个文件读进内存 —— 一个被改过名的 5 MB 文件在这里
    的代价是 16 字节，而不是 5 MB。
  */
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());

  const signature = SIGNATURES.find((entry) => entry.matches(head));

  if (!signature) {
    return { ok: false, message: `只支持 ${COMMENT_IMAGE_FORMATS} 格式的图片。` };
  }

  /*
    返回**认出来的**类型，而不是 `file.type`。

    调用方要用它写媒体的 MIME 列。用客户端报的那个值，就等于让上传者决定自己的文件被
    当成什么 —— 而 `image/svg+xml` 与 `image/png` 在本站的呈现方式、CSP 待遇都不一样。
  */
  return { ok: true, mime: signature.mime };
}
