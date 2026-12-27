import "server-only";

import { updateTag } from "next/cache";
import { cache } from "react";

import { adapterFor } from "./adapters";
import { project, projectAll } from "./project";
import {
  tagFor,
  type CollectionDescriptor,
  type Page,
  type Query,
  type Requester,
  type Visibility,
} from "./contract";

/**
 * Data 管理模块 —— 程序与数据之间那一层契约的入口。
 *
 * 全文见 `docs/data-contract.md`。这里只说三件**读代码时最容易搞错**的事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一、它**不是**一个查询层，是**边界层**
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ 它刻意**不做**「万能查询构造器」。复杂查询（全文检索、`exists` 子查询、
 * 聚合、窗口函数）留在各域自己的函数里 —— 那些函数**返回契约类型**，
 * 但它们怎么写 SQL 是这个模块不管的事。
 *
 * 📌 判据：**它管的是「什么能出去」，不是「怎么查」。**
 * 一旦它开始实现 join、实现 DSL，它就在重新发明一个更差的 Drizzle ——
 * 那正是这个设计最可能失败的方式。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  二、每一个返回值都过 `project()`
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 取数层交上来的是「可能多带了字段的对象」，**裁剪只发生在 `project.ts` 那一处**。
 * 所以「某个 adapter 忘了裁剪」这件事在结构上做不到 —— 见那个文件的文件头。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三、`Requester` 是一次**声明**，不是一次证明
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 本站是一个进程，模块之间没有沙箱。任何模块都能说自己是谁。
 *
 * ⚠️ 所以它**不是一道安全边界** —— 与 `lib/settings/domains.ts` 里
 * `canReadByExposure` 上面那段是同一个判断，别读了这段还把它当边界用。
 *
 * 它真正做的两件事：
 *   1. **默认收窄**：不传就是「未登录访客」，而不是「什么都能看」；
 *   2. **让「谁在读这个值」在代码里可见、可 grep**。
 *
 * 真正的保证来自别处，而且已经在生效：行级过滤写在 SQL 里（`adapters.ts`），
 * 字段级裁剪只有一处（`project.ts`）。
 */

/* -------------------------------------------------------------------------- */
/* 谁会读                                                                      */
/* -------------------------------------------------------------------------- */

/** 不传 `Requester` 时的身份。⚠️ **收窄的那一侧**，不是放开的那一侧。 */
export const ANONYMOUS: Requester = {
  domain: "site",
  userId: null,
  editor: false,
};

/**
 * 这一次读**允许看到哪一档**。`null` = 不允许，调用方应当得到空结果。
 *
 * ⚠️ 判据是**「能不能过 RSC 边界」**，不是「这个值敏不敏感」——
 * 见 `contract.ts` 里 `Visibility` 上面那段。
 *
 * ⚠️ **未登录时返回 `null`（不取），而不是「取了再过滤」。**
 * 差别在成本与泄漏面：先取回来再丢掉，那个值已经进了这一次请求的内存与日志。
 */
export function resolveVisibility(
  descriptor: CollectionDescriptor<object>,
  requester: Requester,
): Visibility | null {
  switch (descriptor.readable) {
    case "public":
      return "public";
    case "member":
      return requester.userId ? "member" : null;
    case "editor":
      return requester.editor ? "editor" : null;
    case "system":
      /*
        ⚠️ `system` 是唯一「不过 RSC 边界」的那一档，但它在这里**不返回 null**
        —— 返回 null 会让服务端自己也读不到，而它本来就是**给服务端读的**。
        它挡住的是「被交给客户端组件」，而那件事发生在更上层的序列化上，
        不是在这里能拦的。
      */
      return "system";
  }
}

/* -------------------------------------------------------------------------- */
/* 读                                                                          */
/* -------------------------------------------------------------------------- */

function requireAdapter(id: string) {
  const adapter = adapterFor(id);

  if (!adapter) {
    throw new Error(
      `集合「${id}」还没有取数实现。它在 collections.ts 里登记了契约，` +
        "但 adapters.ts 里没有对应的一条。两处必须同时加。",
    );
  }

  return adapter;
}

/**
 * 取一页。
 *
 * ⚠️ **不给 `total`**，理由见 `contract.ts` 的 `Query.cursor`。
 * 需要总数的地方显式调 `count()` —— 让代价写在调用点上。
 */
export async function list<T extends object>(
  descriptor: CollectionDescriptor<T>,
  query: Query = {},
  requester: Requester = ANONYMOUS,
): Promise<Page<T>> {
  const visibility = resolveVisibility(descriptor as CollectionDescriptor<object>, requester);

  // 不允许读 —— **空结果，不是抛错**。
  // 「你看不到」与「这里坏了」是两件事，混成一个会让调用方分不清该重试还是该放弃。
  if (visibility === null) return { items: [], nextCursor: null };

  const fetched = await requireAdapter(descriptor.id).list(query, visibility);

  return {
    items: projectAll(descriptor, fetched.rows),
    nextCursor: fetched.nextCursor,
  };
}

/**
 * 取一条。
 *
 * ⚠️ 外面包了 React 的 `cache()` —— **一次渲染里调两次只会查一次库。**
 *
 * 这不是优化，是修一个真实的重复：文章详情页的 `generateMetadata` 与页面体
 * 各调一次同一个函数（`services/articles.ts` 的 `viewCount` 那条注释里就记着
 * 「一次请求被调用两次」）。`cache()` 让那件事变成一次查询，而且**不需要
 * 调用方知道**。
 *
 * 📌 只包 `get` 不包 `list`：`cache()` 的键是**参数引用**，而 `list` 的
 * `Query` 每次都是新对象字面量，包了也命中不了 —— 那会是一个看起来在工作、
 * 实际什么都没做的缓存。**只写不挂的缓存比没有缓存更坏**（项目里已有的判据）。
 */
export const get = cache(
  async <T extends object>(
    descriptor: CollectionDescriptor<T>,
    idOrSlug: string,
    requester: Requester = ANONYMOUS,
  ): Promise<T | null> => {
    const visibility = resolveVisibility(
      descriptor as CollectionDescriptor<object>,
      requester,
    );

    if (visibility === null) return null;

    const row = await requireAdapter(descriptor.id).get(idOrSlug, visibility);

    return row ? project(descriptor, row) : null;
  },
);

/* -------------------------------------------------------------------------- */
/* 缓存标签                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 这个集合的数据变了 —— 让挂着它标签的缓存失效。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 标签是**派生**的，不是手写的 —— 这一条修的是项目里一笔旧账
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `co-work.md` 坑 15：「**只写不挂的缓存标签比没有标签更坏** —— 一个看起来在
 * 工作、实际什么都没做的标签。」`SETTINGS_TAG` 与 `ARTICLES_TAG` 都因此删掉了
 * （记录在 `lib/cache-tags.ts`）。
 *
 * 那笔账的根源是「标签的写与挂是两件事，靠人记得成对」。这里把标签**从集合 id
 * 派生**（`tagFor`），所以「同一个集合在读写两侧被写成两个不同的标签」在结构上做不到。
 *
 * ⚠️ 但它治的是**名字对不上**，不是**没人挂**。截至 2026-09-15，全库依然没有任何
 * `cacheTag()`，所以这个方法**当前是一次空转**（`updateTag` 只作用于挂着该标签的
 * 缓存条目）。它仍然留着，因为它是给读取侧与将来的插件/官方扩展用的公开接口 ——
 * 契约层的对外形状里已经写着这个标签名了。
 * 📌 因此：**挂上之前不要指望它生效**；哪天某处真的加了 `"use cache"` 并用
 * `cacheTag()` 挂了这个派生标签，它才开始做事。判据与完整记录见 `lib/cache-tags.ts`。
 *
 * ⚠️ 它要在 **Server Action 里**调用。从脚本里调会抛 —— 那是对的，
 * 脚本里本来就该直接看库，而不是走缓存。
 */
export function invalidate(descriptor: { id: string }): void {
  updateTag(tagFor(descriptor));
}
