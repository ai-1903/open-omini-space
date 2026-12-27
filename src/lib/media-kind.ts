/**
 * 「这是媒体，还是一个普通文件」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  判据是 mimeType，不是它被传到哪个集合
 * ══════════════════════════════════════════════════════════════════════════
 * 库里只有一张 `media` 表，靠 `media_collections` 分门别类。而「集合」回答的是
 * **它是干什么用的**（站点图标 / 头像 / 相册 / 评论配图），不是**它是什么**。
 *
 * 两者会不一致，而且不一致是正常的：一张 `.zip` 被传到相册集合，它仍然是一个
 * 压缩包。按集合判的话，它会以「媒体」的身份出现在相册页里，渲染成一个破损的
 * 方块 —— 因为它没有缩略图。
 *
 * 所以**能不能预览**这件事只能按事实判，而事实写在 `mimeType` 里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 音频算哪一种：算**文件**
 * ══════════════════════════════════════════════════════════════════════════
 * 按「媒体」这个词的通常含义它该算媒体，但这里不这么分，理由是**相册是一个
 * 平铺的视觉网格**：
 *
 *   图与视频    有一帧画面可以铺上去
 *   音频        没有。它在那个网格里只能是一块带个音符图标的色板
 *
 * 而一块色板与一张缩略图混在一起，网格就不好看了 —— 那不是「少了一点」，是
 * 「多了一种不该在那儿的东西」。所以音频归到文件，在列表里按文件名与时长呈现。
 *
 * 📌 这条判断只影响**显示形态**，不影响存储：音频与图片一样存在 `media` 表里，
 * 一样有 `durationSeconds`，将来要把它请回相册只是改这一个函数。
 */

/** 相册平铺展示的那两类。 */
const MEDIA_PREFIXES = ["image/", "video/"] as const;

/**
 * 这一份算媒体吗。
 *
 * ⚠️ 判据是前缀而不是白名单。
 *
 * 白名单（`image/png`、`image/jpeg`…）看着更严谨，代价是**新的图片格式要改代码**。
 * 而 `image/svg+xml`、`image/avif`、`image/heic` 这些在浏览器里早就都认 —— 漏掉
 * 一个的表现是「传了一张图，它出现在文件列表里」，而没有任何东西提示为什么。
 */
export function isMediaMime(mimeType: string): boolean {
  const type = mimeType.toLowerCase();

  return MEDIA_PREFIXES.some((prefix) => type.startsWith(prefix));
}

/** 反过来那一面。用它的地方比上面多，所以也给它一个名字。 */
export function isFileMime(mimeType: string): boolean {
  return !isMediaMime(mimeType);
}

/**
 * 文件类型的一句话说明，给列表用。
 *
 * ⚠️ 它**不猜**扩展名，只念 mimeType 里那一段。
 *
 * 从文件名尾巴上取 `.zip` 看着更亲切，而那个尾巴是**可以撒谎的** —— 一个改了
 * 后缀的 `.exe` 会显示成 zip。这里显示的东西要能让站主判断「这个东西该不该在
 * 这里」，那就不能是文件名自己说的那一套。
 */
export function fileKindLabel(mimeType: string, filename = ""): string {
  const type = mimeType.toLowerCase();

  /*
    浏览器与上传途径都不可靠时 mimeType 可能是空的，或者就是
    `application/octet-stream`（「我不知道」）。那时退回扩展名 —— 它不是可信的
    判据，但比「未知类型」这句话有用。
  */
  if (type === "" || type === "application/octet-stream") {
    const ext = filename.includes(".")
      ? filename.split(".").pop()?.toUpperCase()
      : undefined;

    return ext === undefined || ext === "" ? "未知类型" : `${ext} 文件`;
  }

  /*
    常见的几类给中文，其余给 mimeType 的主要部分。

    `application/pdf` → 「PDF」；`application/zip` → 「ZIP 压缩包」。剩下那些
    冷门的（`application/vnd.openxmlformats-…`）原样显示 mimeType —— 编一个好听
    的说法不如把原始值摆出来，至少搜得到。
  */
  const known: Record<string, string> = {
    "application/pdf": "PDF",
    "application/zip": "ZIP 压缩包",
    "application/x-zip-compressed": "ZIP 压缩包",
    "application/x-7z-compressed": "7Z 压缩包",
    "application/x-rar-compressed": "RAR 压缩包",
    "application/gzip": "GZIP 压缩包",
    "application/x-tar": "TAR 归档",
    "application/json": "JSON",
    "application/xml": "XML",
    "application/msword": "Word 文档",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      "Word 文档",
    "application/vnd.ms-excel": "Excel 表格",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      "Excel 表格",
    "application/vnd.ms-powerpoint": "PowerPoint 演示文稿",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      "PowerPoint 演示文稿",
    "text/plain": "纯文本",
    "text/markdown": "Markdown",
    "text/csv": "CSV",
    "audio/mpeg": "MP3 音频",
    "audio/wav": "WAV 音频",
    "audio/ogg": "OGG 音频",
    "audio/flac": "FLAC 音频",
  };

  return known[type] ?? type;
}
