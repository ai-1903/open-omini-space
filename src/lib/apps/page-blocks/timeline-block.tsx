import { Markdown } from "@/components/markdown";

import {
  newBlockId,
  type PageTimelineBlock,
  type PageTimelineItem,
} from "./contract";

/**
 * 时间线块：按数组顺序竖向排列，不折叠。
 *
 * 版式取参考站的「经历」一节：左侧时间列 104px、右侧标题与正文，轴线与节点圆点
 * 用绝对定位的装饰元素画出（轴线只到末节点）。时间文本允许任意内容并保持
 * nowrap；窄屏改为上下排列，时间列收进正文上方。
 *
 * 正文复用全局 Markdown 渲染，字号与行距按节点的次级密度收窄：15px / 1.95。
 * 本模块不写 "use client"：前台在服务端渲染。
 */

export const TYPE = "timeline" as const;

export function emptyBlock(): PageTimelineBlock {
  return { id: newBlockId(), type: TYPE, items: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function parseItem(value: unknown): PageTimelineItem | null {
  if (!isRecord(value)) return null;

  const { id, time, title, content, image } = value;

  if (!isIdentifier(id)) return null;
  if (typeof time !== "string") return null;
  if (typeof title !== "string") return null;
  if (typeof content !== "string") return null;
  if (typeof image !== "string") return null;

  return { id: id.trim(), time, title, content, image };
}

/** 只判形状，长度与节点上限由块列表校验给出。 */
export function parseBlock(value: unknown): PageTimelineBlock | null {
  if (!isRecord(value)) return null;
  if (value.type !== TYPE) return null;
  if (!isIdentifier(value.id)) return null;
  if (!Array.isArray(value.items)) return null;

  const items: PageTimelineItem[] = [];

  for (const raw of value.items) {
    const item = parseItem(raw);
    if (item === null) return null;
    items.push(item);
  }

  return { id: value.id.trim(), type: TYPE, items };
}

/** 四项全空的节点不占位，编辑时留下的空行不会撑出一段空白。 */
function hasItemContent(item: PageTimelineItem): boolean {
  return (
    item.time.trim() !== "" ||
    item.title.trim() !== "" ||
    item.content.trim() !== "" ||
    item.image.trim() !== ""
  );
}

/**
 * 正文的字号覆盖。
 *
 * Markdown 组件按整页正文的 16px / 28px 排版；时间线的节点是次级密度，参考站取
 * 15px / 1.95。覆盖写在容器上，段落与列表由后代选择器接住，不改全局正文。
 */
const MARKDOWN_CLASS = [
  "mt-1.5",
  "[&_p]:my-1.5 [&_p]:text-[15px] [&_p]:leading-[1.95] [&_p]:text-muted-foreground",
  "[&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
  "[&_ul]:my-2 [&_ul]:ml-5 [&_ul]:text-[15px] [&_ul]:leading-[1.95]",
  "[&_ol]:my-2 [&_ol]:ml-5 [&_ol]:text-[15px] [&_ol]:leading-[1.95]",
  "[&_li]:text-[15px] [&_li]:leading-[1.95]",
  "[&_blockquote]:my-2",
].join(" ");

export function TimelineBlockView({ block }: { block: PageTimelineBlock }) {
  const items = block.items.filter(hasItemContent);

  if (items.length === 0) return null;

  return (
    <ol className="m-0 list-none p-0">
      {items.map((item, index) => (
        <li
          key={item.id}
          className="relative grid grid-cols-[104px_minmax(0,1fr)] gap-x-4 pb-6 pl-8 last:pb-0 max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-x-0 max-sm:gap-y-1.5"
        >
          <span
            aria-hidden
            className="absolute top-[7px] left-[5px] size-3 rounded-full border-2 border-muted-foreground/40 bg-background"
          />
          {index === items.length - 1 ? null : (
            <span
              aria-hidden
              className="absolute top-[7px] bottom-0 left-[10px] w-0.5 bg-border"
            />
          )}

          <span className="pt-0.5 text-[13px] leading-[1.95] whitespace-nowrap text-muted-foreground">
            {item.time}
          </span>

          <div className="min-w-0">
            {item.title === "" ? null : (
              <p className="text-[15px] leading-[1.6] font-semibold">
                {item.title}
              </p>
            )}

            {item.content === "" ? null : (
              <Markdown content={item.content} className={MARKDOWN_CLASS} />
            )}

            {item.image === "" ? null : (
              // eslint-disable-next-line @next/next/no-img-element -- 地址来自媒体库或外站，不列举进 next/image 的远端清单
              <img
                src={item.image}
                alt=""
                loading="lazy"
                className="mt-3 w-full max-w-md rounded-xl border border-border/60"
              />
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export { TimelineBlockEditor, TimelineBlockEditor as BlockEditor } from "./timeline-block-editor";
export { TimelineBlockView as BlockView };
