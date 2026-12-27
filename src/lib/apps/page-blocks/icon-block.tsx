import { ImageOffIcon, UserIcon } from "lucide-react";

import { OutboundAnchor } from "@/components/site/outbound-anchor";
import { cn } from "@/lib/utils";

import { newBlockId, type PageIconBlock, type PageIconItem } from "./contract";

/**
 * 图标块：一组带名称与说明的条目，两种形态共用同一份数据。
 *
 * portrait 把条目图片裁成圆形头像，并用同一张图铺在卡片右侧作极浅背景；
 * app 把图片放进圆角图标框，适合软件与站点入口。参考站桌面两列、窄屏一列；
 * 列数可调，三列以上时头像样式改为纵向排列，避免 64px 头像挤压文字。
 *
 * 本模块不写 "use client"：前台在服务端渲染，编辑器由 client 模块转导出。
 */

export const TYPE = "icon" as const;

export function emptyBlock(): PageIconBlock {
  return {
    id: newBlockId(),
    type: TYPE,
    title: "",
    description: "",
    variant: "portrait",
    columns: 2,
    items: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isVariant(value: unknown): value is PageIconBlock["variant"] {
  return value === "portrait" || value === "app";
}

function isColumnCount(value: unknown): value is PageIconBlock["columns"] {
  return value === 2 || value === 3 || value === 4;
}

function parseItem(value: unknown): PageIconItem | null {
  if (!isRecord(value)) return null;

  const { id, icon, name, description, href } = value;

  if (!isIdentifier(id)) return null;
  if (typeof icon !== "string") return null;
  if (typeof name !== "string") return null;
  if (typeof description !== "string") return null;
  if (typeof href !== "string") return null;

  return { id: id.trim(), icon, name, description, href };
}

/** 只判形状，长度与条目上限由块列表校验给出。 */
export function parseBlock(value: unknown): PageIconBlock | null {
  if (!isRecord(value)) return null;
  if (value.type !== TYPE) return null;
  if (!isIdentifier(value.id)) return null;
  if (typeof value.title !== "string") return null;
  if (typeof value.description !== "string") return null;
  if (!isVariant(value.variant)) return null;
  if (!isColumnCount(value.columns)) return null;
  if (!Array.isArray(value.items)) return null;

  const items: PageIconItem[] = [];

  for (const raw of value.items) {
    const item = parseItem(raw);
    if (item === null) return null;
    items.push(item);
  }

  return {
    id: value.id.trim(),
    type: TYPE,
    title: value.title,
    description: value.description,
    variant: value.variant,
    columns: value.columns,
    items,
  };
}

/**
 * 条目链接只接受站内绝对路径与 http(s) 完整地址。
 *
 * 地址由后台填写，呈现前再判一次，避免 javascript: 一类的取值进入 href。
 * 判据与 lib/validation/links.ts 的 hrefSchema 同向，但不引 zod：前台渲染
 * 不需要为一条链接把校验库带进客户端包。
 */
function safeHref(href: string): string | null {
  const value = href.trim();

  if (value.startsWith("//")) return null;
  if (value.startsWith("/")) return value;
  if (/^https?:\/\//i.test(value)) return value;

  return null;
}

const GRID_CLASSES: Record<PageIconBlock["columns"], string> = {
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
};

/** 条目里是否有可呈现的内容。三项全空的行不占位。 */
function hasItemContent(item: PageIconItem): boolean {
  return (
    item.icon.trim() !== "" ||
    item.name.trim() !== "" ||
    item.description.trim() !== ""
  );
}

function itemLinkLabel(item: PageIconItem): string | undefined {
  if (item.name.trim() !== "") return undefined;
  if (item.description.trim() !== "") return item.description.trim();

  return "打开条目";
}

/** 图片缺失时的占位：尺寸与图片一致，避免文字位置随加载状态跳动。 */
function IconPlaceholder({ shape }: { shape: "avatar" | "frame" }) {
  const Icon = shape === "avatar" ? UserIcon : ImageOffIcon;

  return (
    <span
      aria-hidden
      className="grid size-full place-items-center text-muted-foreground/40"
    >
      <Icon className={shape === "avatar" ? "size-6" : "size-[18px]"} />
    </span>
  );
}

function PortraitCard({
  item,
  compact,
}: {
  item: PageIconItem;
  /** 三列以上时纵向排列，卡片宽度容不下右侧文字。 */
  compact: boolean;
}) {
  const href = safeHref(item.href);
  const className = cn(
    "group relative isolate flex min-h-[134px] min-w-0 items-center gap-7 overflow-hidden rounded-[18px] border border-border bg-card px-6 py-6",
    compact &&
      "lg:flex-col lg:justify-center lg:gap-3 lg:px-5 lg:text-center",
    href !== null &&
      "transition-colors hover:border-border/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  );

  const body = (
    <>
      {item.icon === "" ? null : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- 地址来自媒体库或外站，不列举进 next/image 的远端清单 */}
          <img
            src={item.icon}
            alt=""
            aria-hidden
            loading="lazy"
            className="pointer-events-none absolute top-1/2 right-[-16px] h-[220px] w-[220px] -translate-y-1/2 object-cover opacity-[0.12] saturate-[0.75]"
            style={{
              maskImage: "linear-gradient(90deg, transparent 0%, black 80%)",
              WebkitMaskImage:
                "linear-gradient(90deg, transparent 0%, black 80%)",
            }}
          />
        </>
      )}

      <span className="relative block size-16 shrink-0 overflow-hidden rounded-full border-[3px] border-border bg-muted">
        {item.icon === "" ? (
          <IconPlaceholder shape="avatar" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 地址来自媒体库或外站，不列举进 next/image 的远端清单
          <img
            src={item.icon}
            alt=""
            loading="lazy"
            className="size-full object-cover"
          />
        )}
      </span>

      <span className="relative block min-w-0">
        {item.name === "" ? null : (
          <span className="block text-xl leading-normal font-semibold break-words transition-colors group-hover:text-primary">
            {item.name}
          </span>
        )}
        {item.description === "" ? null : (
          <span className="mt-1.5 block text-sm leading-relaxed text-muted-foreground break-words">
            {item.description}
          </span>
        )}
      </span>
    </>
  );

  if (href === null) return <div className={className}>{body}</div>;

  return (
    <OutboundAnchor
      href={href}
      className={className}
      ariaLabel={itemLinkLabel(item)}
    >
      {body}
    </OutboundAnchor>
  );
}

function AppCard({ item }: { item: PageIconItem }) {
  const href = safeHref(item.href);
  const className = cn(
    "group flex min-w-0 items-center gap-3.5 py-1",
    href !== null &&
      "transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  );

  const body = (
    <>
      <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-muted">
        {item.icon === "" ? (
          <IconPlaceholder shape="frame" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 地址来自媒体库或外站，不列举进 next/image 的远端清单
          <img
            src={item.icon}
            alt=""
            loading="lazy"
            className="size-[31px] object-contain"
          />
        )}
      </span>

      <span className="block min-w-0">
        {item.name === "" ? null : (
          <span
            title={item.name}
            className="block truncate text-base leading-normal font-normal text-foreground transition-colors group-hover:text-primary"
          >
            {item.name}
          </span>
        )}
        {item.description === "" ? null : (
          <span
            title={item.description}
            className="mt-0.5 block truncate text-[13px] leading-relaxed text-muted-foreground"
          >
            {item.description}
          </span>
        )}
      </span>
    </>
  );

  if (href === null) return <div className={className}>{body}</div>;

  return (
    <OutboundAnchor
      href={href}
      className={className}
      ariaLabel={itemLinkLabel(item)}
    >
      {body}
    </OutboundAnchor>
  );
}

export function IconBlockView({ block }: { block: PageIconBlock }) {
  const title = block.title.trim();
  const description = block.description.trim();
  const items = block.items.filter(hasItemContent);

  if (title === "" && description === "" && items.length === 0) return null;

  return (
    <section>
      {title === "" && description === "" ? null : (
        <div className="mb-6">
          {title === "" ? null : (
            <h2 className="text-2xl leading-8 font-semibold tracking-tight">
              {title}
            </h2>
          )}
          {description === "" ? null : (
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              {description}
            </p>
          )}
        </div>
      )}

      {items.length === 0 ? null : (
        <div
          className={cn(
            block.variant === "app" &&
              "rounded-[18px] border border-border bg-card p-4 sm:p-5",
          )}
        >
          <ul
            className={cn(
              "m-0 grid list-none gap-3.5 p-0 sm:gap-[18px]",
              GRID_CLASSES[block.columns],
            )}
          >
            {items.map((item) => (
              <li key={item.id} className="min-w-0">
                {block.variant === "portrait" ? (
                  <PortraitCard item={item} compact={block.columns > 2} />
                ) : (
                  <AppCard item={item} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export { IconBlockEditor, IconBlockEditor as BlockEditor } from "./icon-block-editor";
export { IconBlockView as BlockView };
