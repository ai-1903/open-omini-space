/**
 * 拼一个搜索地址。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它单独一个文件，而不是待在搜索框组件里
 * ══════════════════════════════════════════════════════════════════════════
 * 它原本写在 `components/site/search-field.tsx` 里，而那个文件带 `"use client"` ——
 * 服务端组件 import 那样的模块时，拿到的是一个**客户端引用**而不是函数本身，调用
 * 它会直接报「attempted to call a client function from the server」。
 *
 * 而搜索页那一头也要拼地址（「继续加载」那条链接）。两边必须用同一个函数：分头写
 * 的话，从结果页点类别与点「继续加载」会拼出两种地址，而它们本该只差一个 `limit`。
 *
 * ⚠️ 它是**纯函数、无依赖**，两端都能加载。
 */

/**
 * 空的部分不写进地址。
 *
 * 「全部」这一档不产生 `kind`，空关键词不产生 `q`，默认的每页条数不产生 `limit` ——
 * 于是 `/search` 恰好就是那个首页，不需要第二个地址去表示同一件事。
 */
export function searchHref(params: {
  q?: string;
  kind?: string | null;
  limit?: number;
}): string {
  const search = new URLSearchParams();

  const keyword = params.q?.trim() ?? "";
  if (keyword !== "") search.set("q", keyword);
  if (params.kind) search.set("kind", params.kind);
  if (params.limit !== undefined) search.set("limit", String(params.limit));

  const query = search.toString();
  return query === "" ? "/search" : `/search?${query}`;
}
