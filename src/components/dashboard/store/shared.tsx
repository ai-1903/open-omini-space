import Link from "next/link";
import Image from "next/image";
import { Blocks, PackageOpen } from "lucide-react";
import type { StoreApp } from "@/lib/apps/store-schema";
import { cn } from "@/lib/utils";
export const root = "/dashboard/store";
export const action =
  "inline-flex items-center justify-center whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background hover:opacity-80";
export const panel = "rounded-2xl bg-card p-5 sm:p-7";
export const title = "text-3xl font-semibold tracking-tight";
export function Icon({ src, large }: { src?: string; large?: boolean }) {
  const style = cn(
    "shrink-0 rounded-[23%] object-cover",
    large ? "size-24 sm:size-32" : "size-14",
  );
  return src ? (
    <Image
      unoptimized
      referrerPolicy="no-referrer"
      src={src}
      alt=""
      width={160}
      height={160}
      className={style}
    />
  ) : (
    <span
      className={cn(
        style,
        "grid place-items-center bg-background text-muted-foreground",
      )}
    >
      <Blocks size={large ? 44 : 24} />
    </span>
  );
}
export function Empty({ message }: { message: string }) {
  return (
    <div className="grid min-h-64 place-items-center content-center gap-4 rounded-2xl bg-card text-center">
      <PackageOpen className="text-muted-foreground" size={36} />
      <p>{message}</p>
      <Link className={action} href={root + "/sideload"}>
        侧载安装
      </Link>
    </div>
  );
}
export function Shelf({
  apps,
  columns = 3,
  compact = false,
}: {
  apps: StoreApp[];
  columns?: 1 | 2 | 3;
  compact?: boolean;
}) {
  return (
    <div
      className={
        compact
          ? "divide-y rounded-2xl bg-card px-4"
          : cn(
              "grid gap-4",
              columns === 3
                ? "sm:grid-cols-2 xl:grid-cols-3"
                : columns === 2 && "sm:grid-cols-2",
            )
      }
    >
      {apps.map((app) => (
        <Link
          key={app.appId}
          href={root + "/apps/" + app.appId}
          className={cn(
            "flex min-w-0 items-center gap-4 rounded-xl bg-card hover:bg-muted",
            compact ? "py-3" : "p-5",
          )}
        >
          <Icon src={app.icon} />
          <div className="min-w-0">
            <h3 className="truncate font-semibold">{app.name}</h3>
            <p className="truncate text-sm text-muted-foreground">
              {app.subtitle || app.summary || app.category || app.version}
            </p>
          </div>
        </Link>
      ))}
    </div>
  );
}
