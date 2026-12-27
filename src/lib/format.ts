/**
 * 展示用的格式化。
 *
 * 只做「把数字变成人读得懂的字」这一件事，不涉及任何业务判断 —— 所以它既不是校验
 * 也不是服务，单独一个模块。
 *
 * 所有函数对异常输入都返回一句说明而不是抛错或打印 `NaN`：这些值来自 `os` 与
 * `process`，本身就可能是 0 或缺失，界面不该因为一个数字不好看就崩掉。
 */

/** 字节数 → `1.2 GB` 这样的短串。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "未知";
  if (bytes < 1024) return `${bytes} B`;

  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  // 小于 10 时留一位小数（1.4 GB 比 1 GB 有信息量），再大就取整。
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/**
 * 秒数 → `3 天 4 小时` 这样的短串。
 *
 * 只取最大的两个单位：一个精确到秒的「运行了 3 天 4 小时 17 分 22 秒」并不比「3 天
 * 4 小时」更有用，只是更难读。
 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "未知";

  const total = Math.floor(seconds);
  if (total < 60) return `${total} 秒`;

  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  // 已经有天数时不再往下补分钟 —— 那正是「只取最大两个单位」的意思。
  if (parts.length < 2 && minutes > 0) parts.push(`${minutes} 分`);

  return parts.join(" ") || "不到 1 分";
}
