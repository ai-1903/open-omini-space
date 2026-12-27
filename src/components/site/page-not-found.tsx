import Link from "next/link";
import { connection } from "next/server";

import { SearchField } from "@/components/site/search-field";
import { Button } from "@/components/ui/button";
import { getCommittedSettingValue } from "@/lib/services/settings";
import {
  DEFAULT_NOT_FOUND_DESCRIPTION,
  DEFAULT_NOT_FOUND_TITLE,
  DEFAULT_SEARCH_PLACEHOLDER,
  expandSearchText,
} from "@/lib/settings/search";
import { getSiteConfig } from "@/lib/site-settings";

/**
 * 404 页面的**内容**。不含页头页脚 —— 那两样由调用它的那一层决定。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么内容单独成一个组件
 * ══════════════════════════════════════════════════════════════════════════
 * 有两个 `not-found.tsx` 要用它，而它们的**外壳不一样**：
 *
 *   `app/not-found.tsx`          根层级 —— root layout 不提供页头页脚，所以自己补
 *   `app/(site)/not-found.tsx`   `(site)` 组内 —— 那一层的 layout 已经提供了，不能再补
 *
 * ── 这里曾经出过一个 bug（2026-09-12 修） ───────────────────────────────
 * 上一版只有根 `not-found.tsx`，它自带页头页脚，注释里论证「这是结构要求的」——
 * 理由是 `(site)` 之外的路由（`/dashboard/xxx`）不经过 `(site)/layout.tsx`，
 * 不自己补就会是裸页面。
 *
 * 那个理由本身没错，但它**漏了一半**：`(site)` 组**内部**的页面自己调 `notFound()` 时
 * （`/posts/<不存在或还是草稿的 slug>`、`/trice/<id>`、`/categories/<slug>`），请求
 * **会**经过 `(site)/layout.tsx`，于是页头页脚渲染一次，根 `not-found.tsx` 又渲染一次 ——
 * 屏幕上出现两套页头页脚。
 *
 * 正确的分层是：**404 的外壳由它所在位置的 layout 决定**，而 not-found 文件只负责
 * 边界以内的东西。所以现在按位置分两个文件，内容这一份只写一遍。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它现在读设置，因此必须显式声明「这是动态的」
 * ══════════════════════════════════════════════════════════════════════════
 * 文案与「要不要放搜索框」都来自「搜索 → 404 页面」（2026-09-14 起）。
 *
 * ⚠️ 没有 `await connection()` 的话，Next 会在**构建时**把这一份烤成一个静态页面 ——
 * 于是站主改了文案之后，404 页永远显示旧的那句，而页面看起来一切正常。这与
 * `app/(site)/essays/page.tsx` 顶上那句是同一条理由。
 */
export async function PageNotFound() {
  await connection();

  const config = await getSiteConfig();

  const [title, description, showSearch, placeholderText] = await Promise.all([
    getCommittedSettingValue("search.notFoundTitle", DEFAULT_NOT_FOUND_TITLE),
    getCommittedSettingValue(
      "search.notFoundDescription",
      DEFAULT_NOT_FOUND_DESCRIPTION,
    ),
    getCommittedSettingValue("search.notFoundSearch", true),
    getCommittedSettingValue("search.placeholder", DEFAULT_SEARCH_PLACEHOLDER),
  ]);

  const placeholder = expandSearchText(placeholderText, {
    title: config.title,
    url: config.url,
  });

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col items-start px-4 py-24 sm:px-6 sm:py-32">
      <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
        404
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
        {title}
      </h1>
      {description.trim() === "" ? null : (
        <p className="mt-3 max-w-md text-pretty leading-relaxed text-muted-foreground">
          {description}
        </p>
      )}

      {/*
        搜索框排在按钮之前：走到这一页的人下一步多半是「找别的东西」，而那一格输入框
        就在手边；「返回首页」是一次离开，放在后面才顺。

        `kinds` 传空数组 —— 404 页不该为了一排类别筛选去建一次索引。那一排在没有
        kinds 时本来就不渲染（见 `SearchField`）。
      */}
      {showSearch ? (
        <div className="mt-8 w-full max-w-md">
          <SearchField
            defaultValue=""
            kinds={[]}
            activeKind={null}
            placeholder={placeholder}
          />
        </div>
      ) : null}

      <div className="mt-8 flex flex-wrap gap-3">
        <Button nativeButton={false} render={<Link href="/" />}>
          返回首页
        </Button>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/posts" />}
        >
          查看文章
        </Button>
      </div>
    </main>
  );
}
