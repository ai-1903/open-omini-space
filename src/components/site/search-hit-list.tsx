import { LockIcon } from "lucide-react";
import Link from "next/link";

import type { SearchHit } from "@/lib/search/contract";
import { labelOfKind } from "@/lib/search/labels";

/**
 * 搜索结果列表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  封面是**取来的**，不是爬来的
 * ══════════════════════════════════════════════════════════════════════════
 * 每一条命中带的封面来自该内容自己的记录（文章与随笔的外键），不是去它的页面上
 * 抓一次 og:image。后者要么在搜索时发起 N 个请求、要么维护一份会过期的缓存，而
 * 这里本来就有那个值 —— 建索引时一起存进 storeFields 了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  每一条都露出地址
 * ══════════════════════════════════════════════════════════════════════════
 * 与搜索引擎一样，标题上方那一行是「这条内容在站点的哪里」——`站点域名/posts/xxx`。
 *
 * 它不只是装饰。搜索结果是**混合**的：文章、随笔、动态各有各的地址形状，而只看标题
 * 分不出这一条点进去是什么。那一行地址是读者点之前唯一的判据，也是他们能一眼看出
 * 「这两条是同一个专题下的」的线索。
 *
 * 显示的是 `host + path` 而不是完整 URL：`https://` 对读者没有信息量，而它会让每一行
 * 都长出一截 —— 那一截在窄屏上正好把真正有区别的部分挤掉。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  锁定内容只显示标题
 * ══════════════════════════════════════════════════════════════════════════
 * 「搜得到但看不全」的最后一处落点。它在这里是**第三道**，不是唯一一道：
 *
 *   1. 建索引时，锁定内容的 `body` 是空串 —— 正文根本没进索引。
 *   2. 查询时，锁定条目的 `snippet` 与 `highlight` 是 `null` —— 出库时就不给。
 *   3. 这里是渲染层，即使前两道都被改错了，它也只画标题。
 *
 * 封面同样不画。它是元数据而不是正文，所以第一、二道不管它 —— 但一张封面也是
 * 「过多的信息」，而这一层正是决定「看得见多少」的地方。
 */
export function SearchHitList({
  hits,
  siteDomain,
}: {
  hits: readonly SearchHit[];
  /** 站点主机名（不含协议）。与地址拼在一起显示，见文件头。 */
  siteDomain: string;
}) {
  return (
    <ul className="space-y-1">
      {hits.map((hit, index) => (
        <li
          key={`${hit.kind}:${hit.id}`}
          /*
            一条一条地浮上来，而不是十条同时。

            错开 35ms、上限 8 条 —— 不加这个上限的话，一页 30 条时最后一条要等一秒
            才开始动，那读起来不是「列表在展开」，是「页面卡了一会儿」。
          */
          className="search-result-in"
          style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
        >
          <Link
            href={hit.url}
            /*
              ⚠️ `rounded-xl` 与那个 `-mx-3` 是一件事的两半。

              背景是铺满整个 `<a>` 的，而 `<a>` 比文字宽（`px-3`）。不加圆角时，悬停
              高亮会是一块**方角**的灰，压在一列同样宽度的条目里 —— 看起来像选中了整行
              表格，而不是「指着这一条」。

              `-mx-3` 把那一圈内边距向外推，好让文字与上面那排类别对齐；没有它的话，
              悬停背景会从文字左侧 12px 处才开始，整列看起来是缩进的。
            */
            className="group -mx-3 flex gap-4 rounded-xl px-3 py-4 transition-colors duration-(--duration-fast) ease-standard hover:bg-muted/50"
          >
            {hit.cover !== null && !hit.locked ? (
              <div className="relative aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-lg border border-border/70 bg-muted sm:w-32">
                {/* eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生 */}
                <img
                  src={hit.cover}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover"
                />
              </div>
            ) : null}

            <div className="min-w-0 flex-1 py-0.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">
                  {labelOfKind(hit.kind)}
                </span>
                <span className="truncate text-muted-foreground/70">
                  {siteDomain}
                  {hit.url}
                </span>
                {hit.locked ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground">
                    <LockIcon className="size-3" aria-hidden="true" />
                    会员
                  </span>
                ) : null}
              </div>

              <h2 className="mt-1 text-base font-medium text-pretty group-hover:underline sm:text-lg">
                {hit.title}
              </h2>

              {hit.snippet !== null ? (
                <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                  <Highlighted
                    text={hit.snippet}
                    terms={hit.highlight ?? []}
                  />
                </p>
              ) : null}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * 把命中的词标出来。
 *
 * ⚠️ 词表是按**长度降序**排好的（见 `query.ts` 的 `makeHighlight`），这里必须按
 * 那个顺序拼正则 —— 短的词是长的词的子串（「天气」与「气」），先匹配短的，长的就
 * 再也对不上了。正则的择一分支取最左最长以外的**第一个**匹配，所以顺序就是判据。
 *
 * 用 `split` 带捕获组：它会把分隔符本身留在数组里，于是不必自己算偏移量。代价是
 * 得判断每一段是词还是普通文本 —— 用 `Set` 而不是 `includes`，段数可能不少。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 大小写必须忽略，而这件事只有真跑一遍才看得出来
 * ══════════════════════════════════════════════════════════════════════════
 * 索引与查询两边的 token 都是小写的（MiniSearch 会把它们统一小写），而**原文不是**
 * —— 一篇文章标题写着「Markdown」，正文里也是那个大写开头的词。照着 token 去原文里
 * 找，一个都匹配不上，于是摘要里的命中词一个都没标出来。
 *
 * 中文上完全看不出来这件事：中文没有大小写。而只测中文的话，这个缺陷会一直待到
 * 有人搜一个英文词为止。
 */
function Highlighted({
  text,
  terms,
}: {
  text: string;
  terms: readonly string[];
}) {
  if (terms.length === 0) return <>{text}</>;

  const escaped = terms.map(escapeRegExp);
  const wordSet = new Set(terms.map((term) => term.toLowerCase()));

  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));

  return (
    <>
      {parts.map((part, index) =>
        wordSet.has(part.toLowerCase()) ? (
          <mark
            key={index}
            className="rounded-sm bg-primary/15 text-foreground"
          >
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** 用户输入里的正则元字符要转义，否则一个 `(` 就能让整页渲染失败。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
