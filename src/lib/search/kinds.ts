/**
 * 搜索类型表：搜索结果可以收窄到的类型。
 *
 * 类型清单有四个消费方：搜索页筛选条、结果条类别名、后台索引面板、查询层类型
 * 归一。四处各写一份清单时，新增一种内容必然漏掉其中一处，表现为按类型筛不出
 * 某类，或同一个类型在不同页面显示两个名称。顺序与名称只在此文件定义，其余
 * 位置从本文件派生。
 *
 * 本文件为纯数据（无 server-only、不读库、不碰 React）：筛选条与结果条均为
 * 客户端组件，需要直接加载。约束与 lib/nav.ts、lib/apps.ts 相同。
 *
 * 「全部」不在表中：该选项对应不筛选，而本表描述的是可筛选值。把「全部」写成
 * 一项时，查询层需要额外判断该项表示不筛选，与未知类型落回全部形成两套语义。
 * 筛选条在第一项自行补「全部」。
 *
 * 旧地址：?kind=feature 与 ?kind=essay 是上线过的取值，可能已被收藏或外链。
 * 两者分别归入 page 与 article，由 normalizeKind 在查询入口完成映射；结果中的
 * kind 只会是表内 id。
 */

/** 一种可筛选的搜索类型。 */
export type SearchKindDefinition = {
  id: string;
  label: string;
  /**
   * 旧地址中出现过的写法。
   *
   * 别名仅用于接受输入，不出现在结果中。结果给出 id，同一类内容在筛选条、
   * 结果条与统计中只有一个名称。
   */
  aliases?: readonly string[];
};

/**
 * 全部类型，按筛选条显示顺序排列。
 *
 * 顺序有产品含义：决定筛选条从左到右的排列，也决定前端按何种顺序整理地址中的
 * 多个 kind 参数。修改顺序属于界面改动，不只是数据调整。
 */
export const SEARCH_KINDS: readonly SearchKindDefinition[] = [
  { id: "page", label: "页面", aliases: ["feature"] },
  { id: "article", label: "文章", aliases: ["essay"] },
  { id: "moment", label: "动态" },
  { id: "photo", label: "照片" },
  { id: "romance", label: "书架" },
  { id: "music", label: "音乐" },
  { id: "travel", label: "旅迹" },
  { id: "liveText", label: "一言" },
  { id: "linker", label: "友链" },
];

/** 类型 id，按显示顺序。 */
export const SEARCH_KIND_ORDER: readonly string[] = SEARCH_KINDS.map(
  (kind) => kind.id,
);

const LABELS: ReadonlyMap<string, string> = new Map(
  SEARCH_KINDS.map((kind) => [kind.id, kind.label]),
);

/**
 * 别名到正式 id 的映射。
 *
 * 别名与 id 撞车时以 id 为准：先放别名、后放 id，后者覆盖前者。将来某个别名
 * 被提升为正式 id 时，两处同时写入也不会命中旧映射。
 */
const ALIASES: ReadonlyMap<string, string> = new Map([
  ...SEARCH_KINDS.flatMap((kind) =>
    (kind.aliases ?? []).map((alias) => [alias, kind.id] as const),
  ),
  ...SEARCH_KINDS.map((kind) => [kind.id, kind.id] as const),
]);

/**
 * 类型中文名。无法识别时原样返回。
 *
 * 原样返回而非空串：新增一种内容而名称尚未补充时，页面显示 book 而非空白；
 * 可识别的读者能理解含义，空白不携带信息。
 */
export function labelOfKind(kind: string): string {
  return LABELS.get(kind) ?? kind;
}

/**
 * 别名归一。未知取值原样返回。
 *
 * 不执行「无法识别即丢弃」：调用方得到的结果仍是字符串，是否可用由查询层按
 * 索引中是否存在该类判断。归一在此只回答「该取值是否为某个正式 id 的别名」。
 */
export function normalizeKind(kind: string): string {
  const trimmed = kind.trim();
  return ALIASES.get(trimmed) ?? trimmed;
}

/**
 * 按类型表顺序排列并去重。
 *
 * 先归一再去重：地址中同时出现 article 与 essay 时，两者表示同一类，去重后
 * 只剩一条。无法识别的取值接在已知类型之后、保持首次出现顺序；丢弃会造成
 * 手改地址静默少一类。
 */
export function orderedKinds(kinds: Iterable<string>): string[] {
  const rank = new Map(SEARCH_KIND_ORDER.map((id, index) => [id, index]));
  const unique: string[] = [];

  for (const raw of kinds) {
    const normalized = normalizeKind(raw);
    if (!unique.includes(normalized)) unique.push(normalized);
  }

  return unique.sort((a, b) => {
    const left = rank.get(a);
    const right = rank.get(b);
    if (left === undefined && right === undefined) return 0;
    if (left === undefined) return 1;
    if (right === undefined) return -1;
    return left - right;
  });
}
