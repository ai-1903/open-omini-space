/**
 * 离线检查编辑器菜单注册表。无需数据库、浏览器或网络，不写入文件。
 * 运行：pnpm exec tsx scripts/probe-editor-context-menu.ts
 */
import assert from "node:assert/strict";
import { createContextMenuRegistry } from "../src/components/editor/context-menu/registry";

const left = createContextMenuRegistry<{ selected: boolean }>();
const right = createContextMenuRegistry<{ selected: boolean }>();
const copy = { id: "copy", group: 2, order: 1, visible: (context: { selected: boolean }) => context.selected };
const unregisterCopy = left.register(copy);
left.register({ id: "undo", group: 1, order: 1 });
assert.throws(() => left.register({ id: "copy", group: 2, order: 2 }), /copy/);
assert.deepEqual(left.items({ selected: true }).map(({ id }) => id), ["undo", "copy"]);
assert.deepEqual(left.items({ selected: false }).map(({ id }) => id), ["undo"]);
assert.deepEqual(right.items({ selected: true }), []);
unregisterCopy();
left.register(copy);
unregisterCopy();
assert.deepEqual(left.items({ selected: true }).map(({ id }) => id), ["undo", "copy"]);
console.log("编辑器上下文菜单注册表通过");
