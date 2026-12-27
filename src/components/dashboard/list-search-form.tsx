import { SearchIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * 内容列表的搜索框。
 *
 * 用 GET 表单而不是客户端状态：列表页的筛选条件已经在地址栏里（例如 `?status=`），
 * 搜索词跟随同一套查询参数之后，刷新、分享与浏览器前进后退都保持当前结果。回车即提交，
 * 不需要额外的按钮状态。
 *
 * 各列表共用本组件，搜索框的外观与位置因此一致；差异只在 `action` 与占位文案。
 */
export function ListSearchForm({
  action,
  query,
  placeholder,
  /** 提交时保留的其它查询参数（例如当前状态筛选）。 */
  hidden,
  /** 清除搜索后的地址；由调用方按当前筛选条件拼好。 */
  clearHref,
  className,
}: {
  action: string;
  query: string;
  placeholder: string;
  hidden?: Record<string, string | undefined>;
  clearHref: string;
  className?: string;
}) {
  const kept = Object.entries(hidden ?? []).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && entry[1] !== "" && entry[1] !== "all",
  );

  return (
    <form
      action={action}
      method="get"
      className={className ?? "flex flex-wrap items-center gap-2"}
    >
      {kept.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      <Input
        name="q"
        defaultValue={query}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-8 w-44 sm:w-60"
      />

      <Button type="submit" size="sm" variant="outline">
        <SearchIcon data-icon="inline-start" />
        搜索
      </Button>

      {query.trim() === "" ? null : (
        <Button
          nativeButton={false}
          variant="ghost"
          size="sm"
          render={<Link href={clearHref} />}
        >
          清除
        </Button>
      )}
    </form>
  );
}
