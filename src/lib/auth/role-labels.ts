import type { UserRole } from "@/lib/db/schema";

/**
 * 三个角色在**界面上**叫什么。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它单独一个文件（而不是写在下拉框那个组件里）
 * ══════════════════════════════════════════════════════════════════════════
 * 同一个角色名在后台出现两次，而它们**必须长得一样**：
 *
 *   - 用户列表里那一列（`@/components/dashboard/users-table`）
 *   - 新建/编辑用户时的下拉框（`@/components/dashboard/user-form`）
 *
 * 一份写在表格里、一份写在下拉里的话，漂移的表现是「列表里叫『订阅者』、
 * 下拉里叫『普通用户』」—— 两边各自看起来都对，而没有任何地方会报错。
 *
 * ── ⚠️ 它与 `lib/settings/registry.ts` 里那一份的关系 ─────────────────────
 * 设置系统里「新账号默认角色」那一项也列了这三个角色（措辞相同）。**没有合并**，
 * 理由是它们回答的不是同一个问题：那边是「以后注册的人默认给什么」，
 * 这里是「现在把这个人改成什么」—— 合并的收益（少一处文案）小于耦合的代价
 * （改一个设置项要动两页界面）。
 *
 * 但**措辞必须一致**，两处都改的时候请一起改。那边在 `registry.ts` 的
 * `users.registration.defaultRole` 上，搜「订阅者」就能找到。
 *
 * 📌 纯数据，**不 import 任何服务端模块** —— 它要同时被服务端页面与客户端组件读。
 */

/** 名字。列表里那一列用这个。 */
export const ROLE_LABELS = {
  admin: "管理员",
  editor: "编辑",
  user: "订阅者",
} as const satisfies Record<UserRole, string>;

/**
 * 一句话说明。下拉框下面那行小字用这个。
 *
 * ⚠️ `admin` 那句是**刻意说得最重**的：改角色是这张表单上唯一一个会把
 * 「能改整个站点」交出去的动作，而它看起来只是下拉框里的一个选项。
 */
export const ROLE_DESCRIPTIONS = {
  admin: "可修改站点的全部设置，包括其他账号。",
  editor: "可撰写内容与审核评论；不包含站点设置的修改权限。",
  user: "仅限前台使用。",
} as const satisfies Record<UserRole, string>;

/**
 * 下拉框的选项，按「权限从低到高」排。
 *
 * ⚠️ **顺序是有意的**：给一个人提权时，鼠标是从上往下走的；把 `admin` 放在最下面，
 * 它就不是「顺手划过的那一项」。
 */
export const ROLE_OPTIONS: readonly {
  value: UserRole;
  label: string;
  description: string;
}[] = [
  { value: "user", ...pick("user") },
  { value: "editor", ...pick("editor") },
  { value: "admin", ...pick("admin") },
];

function pick(role: UserRole) {
  return { label: ROLE_LABELS[role], description: ROLE_DESCRIPTIONS[role] };
}
