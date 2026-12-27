/**
 * LRC 歌词解析。
 *
 * 纯函数，不读文件、不碰 React：解析规则、时间轴与「当前行」计算放在本模块，界面只负责
 * 显示与交互。歌曲的歌词是站主按 LRC 文本填进 `musicTrack.lyrics` 的，因此解析结果
 * 完全由输入文本决定。
 *
 * 支持的写法：
 * - 时间标签 `[mm:ss.xx]`；两位到三位小数按十位/百位/毫秒换算，一位小数按十分之一秒；
 * - 一行带多个时间标签（同一句在多个时刻重复出现）；
 * - 元信息标签（`[ti:…]`、`[ar:…]`、`[offset:…]` 等）直接忽略；
 * - 空文本行忽略，避免在歌词面板里留下一段段看不见的间隔。
 *
 * 不支持（也不该由前端猜）：逐字时间轴、多语言并列、翻译行。上述格式需要独立数据结构，
 * 现在写进解析器只会在显示时被误当成主歌词。
 */

export type LrcLine = {
  /** 歌词行开始的毫秒数。 */
  timeMs: number;
  /** 歌词行的文本，已去掉时间标签与首尾空白。 */
  text: string;
};

const TIMESTAMP_PATTERN = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
const META_PATTERN = /^\[(ti|ar|al|au|by|offset|re|ve|length):[^\]]*\]\s*/i;

/** 时间标签里的毫秒位换算。`5` 对应 100ms，`50` 对应 500ms，`500` 对应 500ms。 */
function fractionToMs(fraction: string | undefined): number {
  if (fraction === undefined || fraction === "") return 0;

  const value = Number.parseInt(fraction, 10);
  if (!Number.isFinite(value)) return 0;

  if (fraction.length === 1) return value * 100;
  if (fraction.length === 2) return value * 10;

  return value;
}

/**
 * 解析 LRC 文本。
 *
 * 返回按时间升序排序的行；同一毫秒出现多行时保持原文先后顺序（`Array.sort`
 * 在现代 JS 引擎里是稳定排序）。不含带时间标签的文本时返回空数组 —— 界面据此
 * 显示「纯音乐」，而不是显示一个空面板。
 */
export function parseLrc(raw: string | null | undefined): LrcLine[] {
  if (raw === null || raw === undefined) return [];

  const text = raw.replace(/\r\n?/g, "\n");
  const lines: LrcLine[] = [];

  for (const sourceLine of text.split("\n")) {
    const line = META_PATTERN.test(sourceLine.trim())
      ? sourceLine.trim().replace(META_PATTERN, "")
      : sourceLine;

    if (line.trim() === "") continue;

    const stamps: number[] = [];
    TIMESTAMP_PATTERN.lastIndex = 0;

    for (let match = TIMESTAMP_PATTERN.exec(line); match !== null; match = TIMESTAMP_PATTERN.exec(line)) {
      const minutes = Number.parseInt(match[1], 10);
      const seconds = Number.parseInt(match[2], 10);

      if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) continue;
      if (seconds > 59) continue;

      stamps.push(minutes * 60_000 + seconds * 1_000 + fractionToMs(match[3]));
    }

    if (stamps.length === 0) continue;

    const body = line.replace(TIMESTAMP_PATTERN, "").trim();

    if (body === "") continue;

    for (const timeMs of stamps) {
      if (timeMs < 0) continue;
      lines.push({ timeMs, text: body });
    }
  }

  return lines.sort((left, right) => left.timeMs - right.timeMs);
}

/**
 * 当前时间对应的歌词行下标。
 *
 * 返回最后一个 `timeMs <= timeMs` 的行；还没到第一行时返回 `-1`。用二分而不是
 * `findIndex`：歌词可能几百行，而该函数在每次 `timeupdate` 都会被调用。
 */
export function activeLrcIndex(
  lines: readonly LrcLine[],
  currentTimeMs: number,
): number {
  if (lines.length === 0) return -1;
  if (currentTimeMs < lines[0].timeMs) return -1;

  let low = 0;
  let high = lines.length - 1;
  let result = 0;

  while (low <= high) {
    const middle = (low + high) >> 1;

    if (lines[middle].timeMs <= currentTimeMs) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return result;
}

/** 下一行的时间（毫秒），用于「未到任何歌词行时点击行跳转」等边界。 */
export function nextLrcTimeMs(
  lines: readonly LrcLine[],
  currentTimeMs: number,
): number | null {
  const index = activeLrcIndex(lines, currentTimeMs);
  const next = lines[index + 1];

  return next === undefined ? null : next.timeMs;
}
