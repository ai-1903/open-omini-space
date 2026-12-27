import {
  $getNodeByKey,
  $getState,
  $setState,
  createState,
  type LexicalEditor,
  type LexicalNode,
  type SerializedLexicalNode,
} from "lexical";

/**
 * 图片节点在正文里的版式（居中 / 通栏），以及把其持久化所需的两段补丁。
 *
 * 
 * 为什么用 NodeState
 * 
 * 与 `align-last.ts` 同一个机制：`createState()` 是 Lexical 给任意节点附加
 * 自定义字段的官方途径，值会随 `exportJSON()` 序列化成一个 `$` 键，读回来也在。
 *
 * 图片节点未合适的现成字段可存布局 —— `width` / `height` 是真实像素尺寸，
 * `caption` 是说明文字，`altText` 是无障碍文本，`accent` 是上游给配色留的空位。
 * 往任何一个里塞「居中还是通栏」，都是在让该字段同时表达两件事。
 *
 * 但上游的装饰节点不会自动带上 NodeState，此是本文件存在的一半理由。
 *
 * `@haklex/rich-headless` 的 26 个装饰节点是 `headlessDecorator()` 批量造出来的，
 * 此类节点的 `exportJSON()` 只写 `{ type, version, ...propKeys }`、未展开
 * `super.exportJSON()`，而状态正是在基类该层被写进 `$` 的；`importJSON()` 也
 * 不走 `updateFromJSON()`，读回来时同样接不住。
 *
 * 实测（2026-10-27，headless editor）：
 *
 * · 不补：`$setState` 设 `full` -> `exportJSON()` 里未 `$` -> 重新解析后读回
 * `center`。不报错，只是刷新一下版式就没了。
 * · 补上此两段之后：`{"type":"image","src":"…","$":{"imageLayout":"full"}}`
 * 往返成立。
 *
 * 所以 `installImageLayoutPersistence()` 替此两条路径接上一段：导出时把
 * `this.__state.toJSON()` 摊进结果，导入时补一次 `updateFromJSON()`。补的是
 * 基类该两条通用路径，不新增字段、不改 `type`、也不改注册表。
 *
 * 补丁不由本文件 import 上游的节点类，而是由调用方把类传进来
 * （`node-renderers/index.tsx` 本来就 import 了 `ImageNode`）。理由：本文件还有
 * 一个前台读者（`rich-content/index.tsx` 要读 `$` 里的版式），而前台不需要、
 * 也不该为此段补丁把完完整 `@haklex/rich-headless` 拖进客户端包。
 *
 * 其必须在任何一次解析之前装好 —— 否则编辑器读进来的第一份文档就已经
 * 丢掉 `$` 了。安装点在 `node-renderers/index.tsx` 的 `installNodeRenderers()`：
 * 该侧是「给该批装饰节点装运行期行为」的唯一入口，且早于 `LexicalComposer` 的
 * 首次解析（`rich-text-editor.tsx` 在模块加载时调用其）。
 */

/** 状态的键名。其会出现在序列化结果的 `$` 对象里。 */
export const IMAGE_LAYOUT_KEY = "imageLayout";

/**
 * 两种版式。
 *
 * `center` 是默认值，所以其不写进 JSON（与 `align-last.ts` 该条一致：
 * 默认值等于「没设过」）。老文档里未该键，读出来就是 `center`，观感不变。
 */
export type ImageLayout = "center" | "full";

export const IMAGE_LAYOUT_CENTER: ImageLayout = "center";
export const IMAGE_LAYOUT_FULL: ImageLayout = "full";

/** 落在 DOM 上的属性名。样式与探针都按其读，省得两处各认一个字符串。 */
export const IMAGE_LAYOUT_ATTR = "data-image-layout";

/**
 * 节点状态：此图居中还是通栏。
 *
 * `parse` 只认 `"full"`；其余（含 `undefined`、篡改过的值）一律回到 `center`。
 * 一个坏值不该让整篇文章渲染不出来，也不该凭空变成第三种版式。
 */
export const imageLayoutState = createState(IMAGE_LAYOUT_KEY, {
  parse: (value: unknown): ImageLayout =>
    value === IMAGE_LAYOUT_FULL ? IMAGE_LAYOUT_FULL : IMAGE_LAYOUT_CENTER,
});

/**
 * 从 `$` 该对象里读版式。
 *
 * 前台正文不经过 Lexical（其直接走序列化后的 JSON，见 `rich-content/core.tsx`），
 * 所以该条路只能从 JSON 里读 —— 与 `core.tsx` 里 `alignLastAttrs` 同一个处境。
 */
export function imageLayoutOfState(state: unknown): ImageLayout {
  if (typeof state !== "object" || state === null) return IMAGE_LAYOUT_CENTER;

  const value = (state as Record<string, unknown>)[IMAGE_LAYOUT_KEY];

  return value === IMAGE_LAYOUT_FULL ? IMAGE_LAYOUT_FULL : IMAGE_LAYOUT_CENTER;
}

/**
 * 从一份序列化节点里读版式。传进来的可以是一次 `exportJSON()` 的结果，也可以是
 * 前台该份库里的 JSON —— 两者形状相同。
 */
export function imageLayoutOfSerialized(node: unknown): ImageLayout {
  if (typeof node !== "object" || node === null) return IMAGE_LAYOUT_CENTER;

  return imageLayoutOfState((node as { $?: unknown }).$);
}

/** 从节点实例上读版式。只能在 `editor.read()` / `editor.update()` 里调用。 */
export function imageLayoutOfNode(node: LexicalNode): ImageLayout {
  return $getState(node, imageLayoutState);
}

/**
 * 改一张图的版式。
 *
 * 按 nodeKey 定位，不依赖选区 —— 与 `writeGallery` 同一条理由：写入只要该块还在，
 * 光标在哪儿都无所谓（工具条点开弹层时焦点已经不在图片上了）。
 */
export function setImageLayout(
  editor: LexicalEditor,
  nodeKey: string,
  layout: ImageLayout,
): void {
  editor.update(
    () => {
      const node = $getNodeByKey(nodeKey);

 // 类型对不上说明该块已经被换掉了（撤销、内容重载）—— 什么都不做。
      if (node === null || node.getType() !== "image") return;

 /*
        用 updater 而不是直接赋值：Lexical 会先比一次默认的相等判据，值没变就不把
        节点标脏。直接赋值在「点开布局弹层又选了当前项」时也会产生一次无意义的写入。
 */
      $setState(node, imageLayoutState, (previous) =>
        previous === layout ? previous : layout,
      );
    },
    { discrete: true },
  );
}

/* */
/* 持久化补丁 */
/* */

/**
 * 补丁要摸到的该两条原型/静态方法。
 *
 * 上游把类型信息丢了（`index.d.ts` 只有 `ImageNode` 是 `KlassConstructor<typeof
 * LexicalNode>`），所以形状在此处自身写一遍 —— 断言只留在该个类型后面。
 */
type PersistableNodeClass = {
  prototype: {
    exportJSON: () => Record<string, unknown>;
 /** `NodeState` 的内部字段；有状态时才有值。 */
    __state?: { toJSON: () => Record<string, unknown> };
  };
  importJSON: (json: Record<string, unknown>) => LexicalNode;
};

let persistenceInstalled = false;

/**
 * 让图片节点的 NodeState 能进 JSON、也能读回来。幂等。
 *
 * 补的是「导出时带上 `$`」「导入时修状态」此两条上游漏掉的通用路径，见文件头。
 * 只补图片节点：相册的版式是其自身的 `layout` 字段（见 `writeGallery`），不需要状态。
 */
export function installImageLayoutPersistence(
  imageNodeClass: unknown,
): void {
  if (persistenceInstalled) return;

  persistenceInstalled = true;

  const klass = imageNodeClass as PersistableNodeClass;

  const originalExport = klass.prototype.exportJSON;
  const originalImport = klass.importJSON;

  klass.prototype.exportJSON = function (this: {
    __state?: { toJSON: () => Record<string, unknown> };
  }): Record<string, unknown> {
    const json = originalExport.call(this);
    const state = this.__state ? this.__state.toJSON() : undefined;

 // 没设过状态时原始形状一字不改 —— 老文档不会被补上空的 `$`。
    return state === undefined ? json : { ...json, ...state };
  };

  klass.importJSON = function (
    this: unknown,
    json: Record<string, unknown>,
  ): LexicalNode {
    const node = originalImport.call(this, json);

 /*
      原始 `importJSON` 只把 propKeys 抄进去；`updateFromJSON()` 才是基类里把 `$`
      读回 NodeState 的该步。两者都要，缺一不成立。
 */
    node.updateFromJSON(json as SerializedLexicalNode);

    return node;
  };
}
