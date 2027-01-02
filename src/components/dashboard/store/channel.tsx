import Image from "next/image";
import Link from "next/link";
import { catalog } from "@/lib/apps/store-catalog";
import type { Channel } from "@/lib/apps/store-schema";
import { Empty, root, Shelf, title } from "./shared";
const labels = {
  discover: "探索",
  create: "创意",
  productivity: "效率",
  develop: "开发",
};
export async function ChannelPage({ channel }: { channel: Channel }) {
  const { channels, apps, available } = await catalog();
  const byId = new Map(apps.map((a) => [a.appId, a]));
  const blocks = channels?.[channel]?.blocks
    .map((block, i) => {
      if (block.type === "category-pills")
        return (
          <div key={i} className="flex flex-wrap gap-2">
            {block.categories.map((c) => (
              <Link
                key={c}
                className="rounded-full bg-card px-5 py-2 text-sm hover:bg-muted"
                href={root + "/search?category=" + encodeURIComponent(c)}
              >
                {c}
              </Link>
            ))}
          </div>
        );
      if (block.type === "app-shelf") {
        const items = apps
          .filter((a) => block.appIds.includes(a.appId))
          .sort(
            (a, b) =>
              block.appIds.indexOf(a.appId) - block.appIds.indexOf(b.appId),
          );
        return items.length ? (
          <section key={i}>
            <h2 className="mb-4 text-xl font-semibold">{block.title}</h2>
            <Shelf
              apps={items}
              columns={block.columns}
              compact={block.compact}
            />
          </section>
        ) : null;
      }
      const posters = (
        block.type === "feature-banner" ? [block] : block.posters
      ).filter((p) => byId.has(p.appId));
      return posters.length ? (
        <div key={i} className="grid gap-4 md:auto-cols-fr md:grid-flow-col">
          {posters.map((p) => (
            <Link
              key={p.appId}
              href={root + "/apps/" + p.appId}
              className="overflow-hidden rounded-2xl bg-card"
            >
              <Image
                unoptimized
                referrerPolicy="no-referrer"
                src={p.image}
                alt=""
                width={1280}
                height={600}
                className="h-56 w-full object-cover lg:h-72"
              />
              <div className="p-5">
                <h2 className="text-xl font-semibold">{p.title}</h2>
                <p className="text-sm text-muted-foreground">{p.subtitle}</p>
              </div>
            </Link>
          ))}
        </div>
      ) : null;
    })
    .filter(Boolean);
  const fallback =
    channel === "discover"
      ? apps
      : apps.filter((a) => a.category === labels[channel]);
  return (
    <>
      <h1 className={title}>{labels[channel]}</h1>
      {blocks?.length ? (
        blocks
      ) : fallback.length ? (
        <Shelf apps={fallback} />
      ) : (
        <Empty message={available ? "暂无应用" : "暂时无法连接应用商店"} />
      )}
    </>
  );
}
