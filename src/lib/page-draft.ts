/**
 * 页面编辑器的本地草稿。
 *
 * 为什么存在浏览器里
 *
 * 页面编辑器是整页显式保存：标题、正文、右栏任何一项都要等按下保存才落库。
 * 中途刷新、点错链接、关闭标签页，该时段的内容即丢失。草稿把该时段接上 —— 草稿存在
 * 本浏览器，重新进入同一个页面时填回表单。
 *
 * 草稿不是服务端的页面状态（`draft` / `published`），两者不共用任何一列：前者是
 * 「尚未交上去的字」，后者是「交上去之后对外是否可见」。清掉浏览器数据、换一台设备，
 * 草稿即不存在 —— 上述取舍的另一面，也是草稿不必回答「草稿属于谁」的原因。
 *
 * 恢复时不再比对版本
 *
 * 草稿一律恢复，不判断「服务端对应的一份是否变过」。
 *
 * 此类判断看起来更保险，实际会制造一条新的丢稿路径：保存成功之后 `router.refresh()`
 * 才把服务端对应的一份带回来，而该窗口里继续输入写下的草稿带的是旧指纹 —— 刷新落地
 * 之后草稿被判成过期而删掉，作者的数笔输入随之消失。上述丢稿正是草稿要防的事。
 *
 * 代价写在明处：页面若在别处被改过，旧草稿会连同上述改动一起填回表单。恢复时有一条
 * 提示，保存仍是显式的整页提交 —— 作者有机会核对，而不会像指纹判错时直接丢内容。
 *
 * 与服务端一层的关系
 *
 * 服务端从不读该键，也不能把「是否存在草稿」当成任何判断依据。本模块只在浏览器里
 * 执行，每个函数各自判断 `window` 是否存在。
 */

import type { PageStatus } from "@/lib/services/pages";

/** 存储键前缀。带站点前缀，免得与同域下别的东西撞。 */
const PREFIX = "icerya:page-draft:";

/**
 * 新建页面的键。
 *
 * 新建时尚无 id，而「同一页面」只能指同一个编辑入口 —— 于是所有未保存就离开
 * 的新建页共用同一格，后一次的草稿覆盖前一次的。草稿本来就是一次性的：保存成功时
 * 草稿会被清掉。
 */
const NEW_PAGE_KEY = "new";

/** 页面编辑器的一份完整表单值。 */
export type PageDraftFields = {
  title: string;
  subtitle: string;
  showTitle: boolean;
  showSubtitle: boolean;
  showToc: boolean;
  immersiveNav: boolean;
  status: PageStatus;
  slug: string;
  excerpt: string;
  content: string;
  contentFormat: "markdown" | "lexical";
  templateId: string;
  formData: Record<string, unknown>;
  seoTitle: string;
  seoDescription: string;
  sortOrder: string;
};

/** 草稿的存储键。`null` 表示新建页面。 */
export function pageDraftKey(pageId: string | null): string {
  return `${PREFIX}${pageId ?? NEW_PAGE_KEY}`;
}

function storage(): Storage | null {
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage;
  } catch {
    // 隐私模式下访问 `localStorage` 会抛。
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const STATUSES: readonly PageStatus[] = ["draft", "published"];

/**
 * 逐字段校验一份草稿，有一项不对就丢弃整份。
 *
 * 校验比 `feedback/drafts.ts` 的「逐字段兜底」严格：页面表单里的每一格都会随保存
 * 一起写回库，半份草稿会让标题来自旧稿、正文来自库里，读起来像两次编辑被拼在一起。
 * 丢弃的代价只是少一份本地草稿，混着用的代价是写坏一个页面。
 *
 * `localStorage` 里的内容用户可以改，上一个版本写下的形状也可能与当前版本不同 ——
 * 两条都落在同一个判据上。
 */
function parseFields(value: unknown): PageDraftFields | null {
  if (!isRecord(value)) return null;

  const {
    title,
    subtitle,
    showTitle,
    showSubtitle,
    showToc,
    immersiveNav,
    status,
    slug,
    excerpt,
    content,
    contentFormat,
    templateId,
    formData,
    seoTitle,
    seoDescription,
    sortOrder,
  } = value;

  if (typeof title !== "string" || typeof subtitle !== "string") return null;
  if (typeof showTitle !== "boolean" || typeof showSubtitle !== "boolean") {
    return null;
  }
  const resolvedShowToc = typeof showToc === "boolean" ? showToc : true;
  const resolvedImmersiveNav = typeof immersiveNav === "boolean" ? immersiveNav : false;
  if (typeof status !== "string" || !STATUSES.includes(status as PageStatus)) {
    return null;
  }
  if (typeof slug !== "string" || typeof excerpt !== "string") return null;
  if (typeof content !== "string") return null;
  if (contentFormat !== "markdown" && contentFormat !== "lexical") return null;
  if (typeof templateId !== "string" || templateId === "") return null;
  if (!isRecord(formData)) return null;
  if (typeof seoTitle !== "string" || typeof seoDescription !== "string") {
    return null;
  }
  if (typeof sortOrder !== "string") return null;

  return {
    title,
    subtitle,
    showTitle,
    showSubtitle,
    showToc: resolvedShowToc,
    immersiveNav: resolvedImmersiveNav,
    status: status as PageStatus,
    slug,
    excerpt,
    content,
    contentFormat,
    templateId,
    formData,
    seoTitle,
    seoDescription,
    sortOrder,
  };
}

function readRaw(key: string): string | null {
  const store = storage();
  if (store === null) return null;

  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

/** 键与上一次读到的原始串、解析结果的对应关系。 */
const cache = new Map<
  string,
  { raw: string | null; fields: PageDraftFields | null }
>();

/**
 * 给 `useSyncExternalStore` 的快照。
 *
 * 同一份内容必须回同一个引用：`getSnapshot` 每次返回新对象，React 会认为状态一直
 * 在变，进而无限重渲染。所以按原始串缓存，串未变就不重新解析。
 */
export function getPageDraftSnapshot(
  pageId: string | null,
): PageDraftFields | null {
  const key = pageDraftKey(pageId);
  const raw = readRaw(key);
  const cached = cache.get(key);

  if (cached !== undefined && cached.raw === raw) return cached.fields;

  let fields: PageDraftFields | null = null;

  if (raw !== null && raw !== "") {
    try {
      fields = parseFields(JSON.parse(raw) as unknown);
    } catch {
      // 坏掉的 JSON 当作「无草稿」，不视为会让编辑器白屏的异常。
      fields = null;
    }
  }

  cache.set(key, { raw, fields });

  return fields;
}

/** 服务端不存在 `localStorage`，因此服务端快照恒为「无草稿」。 */
export function getServerPageDraftSnapshot(): PageDraftFields | null {
  return null;
}

const listeners = new Set<() => void>();

/**
 * 订阅草稿的变化。
 *
 * 只有「清掉」会通知（见 `writePageDraft` 的对应段落），因此无需监听 `storage`
 * 事件：别的标签页写入什么，都不影响本页表单里已经填着的值。
 */
export function subscribePageDraft(onChange: () => void): () => void {
  listeners.add(onChange);

  return () => {
    listeners.delete(onChange);
  };
}

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * 写一份草稿。
 *
 * 写完不通知订阅者。写入的内容与表单里的值相同，通知只会换来一次多余的
 * 重渲染；而重渲染会让表单对象换一个引用，进而重新触发本次写入，来回就成环。
 * 清草稿才需要通知 —— 只有清稿时表单的取值确实会变（回到服务端对应的一份）。
 */
export function writePageDraft(
  pageId: string | null,
  fields: PageDraftFields,
): void {
  const store = storage();
  if (store === null) return;

  const key = pageDraftKey(pageId);
  const raw = JSON.stringify(fields);

  try {
    store.setItem(key, raw);
  } catch {
    /*
      写不进去（配额满、隐私模式）时不报错。草稿是顺带做的事，失败不该打断正在编辑
      的人，页面本身仍然照常保存。
    */
    return;
  }

  /*
    让下一次快照直接拿到同一份，不必再解析一遍。

    串未变就不要换缓存里的对象。`getSnapshot` 的返回值由 React 用
    `Object.is` 比对，换一个内容相同的新对象等于告知「状态变了」，于是多渲染一次；
    而渲染可能让表单对象换个引用、再触发一次写入，来回就成震荡。内容相同就保留
    原来的引用。
  */
  if (cache.get(key)?.raw !== raw) {
    cache.set(key, { raw, fields });
  }
}

/**
 * 清掉一份草稿。
 *
 * 保存成功、删除页面、以及「已经不存在未保存的改动」时调用。只有真的删掉了东西才
 * 通知 —— 挂载时该函数会无条件被调一次，挂载调用不构成一次状态变化。
 */
export function clearPageDraft(pageId: string | null): void {
  const key = pageDraftKey(pageId);
  const store = storage();

  let removed = false;

  if (store !== null) {
    try {
      removed = store.getItem(key) !== null;
      store.removeItem(key);
    } catch {
      // 删不掉不影响任何事：下一次写入会覆盖原值。
    }
  }

  cache.delete(key);

  if (removed) notify();
}
