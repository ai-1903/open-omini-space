/**
 * 内容类型中文名，从 kinds.ts 的类型表派生。
 *
 * 名称有三个消费方，其中两个在客户端（搜索结果的类别筛选、后台索引面板），
 * 一个在服务端。若写在任一组件内，另外两个位置必须复制一份。名称来源只保留
 * kinds.ts 一处，本文件负责展开为「id 到中文名」的查表结构，供按表查名的
 * 调用方继续使用。
 *
 * 本文件为纯数据，无 server-only：lib/search/ 下多数模块带该标记，而本文件
 * 与 kinds.ts、features.ts 不带，原因为客户端组件需要加载。
 */

import { SEARCH_KINDS, labelOfKind } from "./kinds";

export { labelOfKind };

/** 类型 id 到中文名。由类型表派生，不单独维护第二份名称。 */
export const SEARCH_KIND_LABELS: Record<string, string> = Object.fromEntries(
  SEARCH_KINDS.map((kind) => [kind.id, kind.label]),
);
