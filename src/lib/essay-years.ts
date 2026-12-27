import { instantToZonedParts, type TimeContext } from "./time";

type YearGroup<T> = {
  year: number;
  items: T[];
};

// 输入已按发布时间降序排列，保留组内顺序。
export function groupByYear<T extends { publishedAt: string | null }>(
  essays: readonly T[],
  time: TimeContext,
): YearGroup<T>[] {
  const groups: YearGroup<T>[] = [];

  for (const essay of essays) {
    const year = essay.publishedAt
      ? instantToZonedParts(new Date(essay.publishedAt), time.zone).year
      : Number.NaN;

    const last = groups.at(-1);

    if (last && last.year === year) {
      last.items.push(essay);
      continue;
    }

    groups.push({ year, items: [essay] });
  }

  return groups;
}
