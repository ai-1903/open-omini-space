import { PageLoading } from "@/components/perf/loading-quote";

/**
 * 这一页在等数据时显示的东西。
 *
 * 用全站统一的那一块：整屏的加载动画，期间不显示别的内容。
 * 理由写在 `components/perf/brand-loader.tsx` 里那段「它和骨架屏是两个东西」——
 * 一句话：等的是**这一页**，不是这一页里的某一块。
 */
export default function Loading() {
  return <PageLoading />;
}
