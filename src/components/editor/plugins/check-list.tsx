"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { registerCheckList } from "@lexical/list";
import * as React from "react";

/**
 * 待办列表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么需要它 —— 这是本项目第二个「命令没人听」的缺陷
 * ══════════════════════════════════════════════════════════════════════════
 * `INSERT_CHECK_LIST_COMMAND` **不是** `ListPlugin` 注册的。
 *
 * Lexical 把列表拆成了两个扩展：
 *
 *   `ListExtension`      无序、有序、以及那几条列表操作命令
 *   `CheckListExtension` 待办那一条命令，加上勾选、方向键、Esc 那几样
 *
 * 而 `@lexical/react` 的 `ListPlugin` 只调 `registerList`，也就是**只有前一个**。
 * 待办那一份在这条路上从来没有被装上 —— 于是工具栏按下按钮时：
 *
 *   `dispatchCommand` 返回 `false`，什么也不发生。不报错、不提示、界面纹丝不动。
 *
 * 这与分隔线那次是**同一个形状**（那条命令由 `@lexical/extension` 的
 * `HorizontalRuleExtension` 注册，而那个扩展从没装上）。两次的教训是同一条：
 *
 *   **命令定义在，不等于有人在听。**
 *
 * 派发之前先问一句「谁注册了它」—— 而最省事的验证方式是看 `dispatchCommand`
 * 的返回值，它在没人处理时是 `false`。那几个按钮的调用点全都没有看那个返回值，
 * 所以两条缺陷都是"静默"的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 `registerCheckList` 而不是挂 `CheckListExtension`
 * ══════════════════════════════════════════════════════════════════════════
 * 扩展要经 `LexicalExtensionComposer` 装，而那会改变编辑器的组装方式 —— 为一条
 * 命令换掉整个装配方式，代价与收益不成比例。
 *
 * `registerCheckList` 是那个扩展内部真正干活的那个函数，它被导出了，直接调它等价。
 */

export function CheckListPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => registerCheckList(editor), [editor]);

  return null;
}
