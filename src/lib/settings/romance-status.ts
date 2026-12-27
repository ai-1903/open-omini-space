/**
 * 浪漫绮绘的状态建议键。
 *
 * 状态列 `romance_entries.status` 存自由文本，不锁枚举：相关键仅为前台与管理端
 * 下拉的建议值，站主也可写自定义状态词。纯数据，客户端组件可直接 import。
 */

export type RomanceStatusKey =
  | "watching"
  | "planned"
  | "completed"
  | "cleared"
  | "dropped"
  | "backlog";

export type RomanceStatusOption = {
  key: RomanceStatusKey;
  label: string;
};

/** 通用标签（电影/动漫等共用的中性词）。 */
export const ROMANCE_STATUS_LABELS: Record<RomanceStatusKey, string> = {
  watching: "观看中",
  planned: "计划中",
  completed: "已看完",
  cleared: "已通关",
  dropped: "已退坑",
  backlog: "吃灰",
};

/** 完整建议清单。 */
export const ROMANCE_STATUS_OPTIONS: readonly RomanceStatusOption[] = (
  Object.keys(ROMANCE_STATUS_LABELS) as RomanceStatusKey[]
).map((key) => ({ key, label: ROMANCE_STATUS_LABELS[key] }));

/** 状态所属的内容类型（与 `romance_entries.kind` 的取值一致）。 */
export type RomanceKindForStatus = "movie" | "novel" | "anime" | "game";

/**
 * 按类型给出的建议状态。
 *
 * 电影与动漫共用「观看」语义；小说换成「阅读」、游戏换成「游玩」，通关等词只出现
 * 在对应用户能理解的类型里。
 */
export const ROMANCE_STATUS_OPTIONS_BY_KIND: Record<
  RomanceKindForStatus,
  readonly RomanceStatusOption[]
> = {
  movie: [
    { key: "planned", label: "计划中" },
    { key: "watching", label: "观看中" },
    { key: "completed", label: "已看完" },
    { key: "backlog", label: "吃灰" },
    { key: "dropped", label: "已退坑" },
  ],
  anime: [
    { key: "planned", label: "计划中" },
    { key: "watching", label: "观看中" },
    { key: "completed", label: "已看完" },
    { key: "backlog", label: "吃灰" },
    { key: "dropped", label: "已退坑" },
  ],
  novel: [
    { key: "planned", label: "计划中" },
    { key: "watching", label: "阅读中" },
    { key: "completed", label: "已读完" },
    { key: "backlog", label: "吃灰" },
    { key: "dropped", label: "已退坑" },
  ],
  game: [
    { key: "planned", label: "计划中" },
    { key: "watching", label: "游玩中" },
    { key: "cleared", label: "已通关" },
    { key: "backlog", label: "吃灰" },
    { key: "dropped", label: "已退坑" },
  ],
};

/**
 * 把存储值映射成显示标签。
 *
 * 已知键返回对应标签；未知文本原样返回（站主自定义状态词）；null/空串返回 null。
 */
export function romanceStatusLabel(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;

  const trimmed = value.trim();

  if (trimmed === "") return null;

  const key = trimmed as RomanceStatusKey;

  return ROMANCE_STATUS_LABELS[key] ?? trimmed;
}
