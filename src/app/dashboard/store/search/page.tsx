import { Search } from "@/components/dashboard/store/search";
import { title, Empty } from "@/components/dashboard/store/shared";
import { catalog } from "@/lib/apps/store-catalog";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[] }>;
}) {
  const { category } = await searchParams;
  const initial = typeof category === "string" ? category.slice(0, 256) : "";
  const { apps, available } = await catalog();
  return (
    <>
      <h1 className={title}>搜索</h1>
      {available ? (
        <Search key={initial} initial={initial} apps={apps} />
      ) : (
        <Empty message="暂时无法连接应用商店" />
      )}
    </>
  );
}
