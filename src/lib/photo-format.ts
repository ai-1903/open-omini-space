/**
 * 相册用到的数值格式化。
 *
 * ── 为什么在 `lib/` 而不是组件旁边 ──────────────────────────────────────
 * 瀑布流的悬停说明与详情面板都要用同一批函数，而那两个组件一个挂在服务的
 * 渲染路径上、一个是纯客户端。放在这里，两边都能取，也就不必让其中一个去
 * 导入另一个的文件。
 *
 * ⚠️ 这些函数**只负责把已有的值写成给人看的样子**，不做判断、不兜底业务语义。
 * 「这个字段为空时显示什么」属于界面的事，留在各自的组件里 —— 那两处对
 * 「没有拍摄时间」的说法本来就不一样。
 */

/**
 * 给人看的文件大小。
 *
 * ⚠️ 与 `formatMaxSize()`（设置页那个）**不是同一个函数，别合并**：那个说的是
 * 「上限」，形状固定（`6 MB`、`500 KB`）；这个说的是「实际大小」，需要一个有效
 * 数字（`2.4 MB`、`812 KB`）。合并的结果必然是其中一个显示得别扭。
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;

  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 光圈，形如 `f/2.8`。
 *
 * 先 `toFixed(1)` 再转回数字，是为了砍掉 EXIF 里常见的浮点尾巴
 * （`2.8000000000000003`）—— 而 `2.0` 也要显示成 `f/2`，不是 `f/2.0`。
 */
export function formatAperture(value: number): string {
  return `f/${Number(value.toFixed(1))}`;
}

/** 焦距，形如 `35 mm`。小数尾巴的处理同光圈。 */
export function formatFocalLength(value: number): string {
  return `${Number(value.toFixed(1))} mm`;
}

/**
 * 快门速度。
 *
 * EXIF 里的写法有两种，且**两种都常见**：分数串（`1/250`）与秒数（`2.5`）。
 * 分数串原样保留 —— 相机给的就是这个，换算成 `0.004 s` 反而不如原样好读。
 */
export function formatExposure(value: string): string {
  const trimmed = value.trim();
  if (trimmed.includes("/")) return `${trimmed} s`;

  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) return trimmed;

  // 一秒以上直接写秒；不足一秒的换算成分数，那正是它在相机上显示的样子。
  if (seconds >= 1) return `${Number(seconds.toFixed(2))} s`;

  return `1/${Math.round(1 / seconds)} s`;
}

/** 拍摄时间：`2026 年 5 月 4 日`。日期来自 ISO 字符串，只取日期部分。 */
export function formatTakenAt(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-");
  if (!year || !month || !day) return iso.slice(0, 10);

  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
}

/** 图片格式：`image/jpeg` → `JPEG`。 */
export function formatImageFormat(mimeType: string): string {
  return mimeType.replace("image/", "").toUpperCase();
}

/**
 * 这张照片是不是 Apple 设备拍的；是的话是哪一种。
 *
 * ── 为什么只看机型，不看厂商 ────────────────────────────────────────────
 * 直觉上该先判 `cameraMake === "Apple"`，但那会**漏**掉一批：有些相机 App 与导出
 * 工具只写 `Model: iPhone 14 Pro` 而 make 留空，或者写成 `Apple Inc.`、`apple`。
 * 而机型那一栏里出现 `iPhone` / `iPad` 这件事本身就已经是充分证据 —— 没有别的厂商
 * 会这么命名。
 *
 * 所以判据是**机型里有没有那个词**，且不区分大小写。
 *
 * ⚠️ 认不出来就返回 `null`，不猜。iPod touch、以及只写了 `Apple` 而没有机型的
 * EXIF，都会落到 `null` —— 那时界面上一行都不显示，而不是显示一个可能说错的徽章。
 */
export function appleDeviceOf(
  cameraModel: string | null,
): "iPhone" | "iPad" | null {
  const model = cameraModel?.toLowerCase() ?? "";

  if (model.includes("iphone")) return "iPhone";
  if (model.includes("ipad")) return "iPad";

  return null;
}
