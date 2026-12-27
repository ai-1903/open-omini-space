import { $findMatchingParent, $insertNodeToNearestRoot } from "@lexical/utils";
import {
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $insertNodes,
  $isElementNode,
  $isRangeSelection,
  $parseSerializedNode,
  $getSelection,
  type LexicalEditor,
  type LexicalNode,
  type RangeSelection,
  type SerializedLexicalNode,
} from "lexical";

import { createSpoiler } from "./create-nodes";
import { isRichBlockNode } from "./nodes/rich-blocks";

/**
 * 块级操作：插入、搬移、复制、删除。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它们在这里，而不在插件组件里
 * ══════════════════════════════════════════════════════════════════════════
 * 这些操作全部是**对树的结构性改动**，而结构性改动的错法恰恰是最不吭声的那种：
 * 顺序错了、块丢了、复制出来的副本与原件共享同一个实例 —— 页面上都不会当场
 * 报错，要等作者翻回去看才发现。
 *
 * 它们写在组件里就没法钉住：探针跑不了 React、更跑不了鼠标拖拽。抽成一组
 * 只依赖 `editor` 的函数之后，`scripts/probe-lexical.ts` 能把每一种顺序组合
 * 都跑一遍 —— 而**插件与探针用的是同一份实现**，这正是探针有意义的前提。
 *
 * ⚠️ 每个函数内部都自己开 `editor.update()`，调用方不必也不能再包一层。
 *
 * ⚠️ 一律用 `{ discrete: true }`。
 *
 * `editor.update()` 默认是**排队**的：回调要等到下一个微任务才执行。这几个函数
 * 全都由一次明确的用户动作触发（点一下、松一次手），而且调用方**当场**就要用到
 * 结果 —— `duplicateBlock` 要把新块的 key 交出去，`removeBlock` 之后控件要立刻
 * 收起来。不落成离散更新的话，回调还没跑函数就已经返回了，拿到的是空。
 *
 * 这个错法很安静：界面看起来照常，只是「返回的 key 永远是 null」。它是被
 * `scripts/probe-lexical.ts` 里那一节块操作探针逼出来的。
 */

/**
 * 在某个块**下面**插入一个空段落，并把光标落进去。
 *
 * 「+」的语义是「我要在这里接着写」，所以插入完要选起来 —— 只插不选的话，
 * 作者还得再点一下才能开始打字。
 */
export function insertParagraphAfter(editor: LexicalEditor, key: string): void {
  editor.update(() => {
    const node = $getNodeByKey(key);

    if (!node) return;

    const paragraph = $createParagraphNode();

    node.insertAfter(paragraph);
    paragraph.selectStart();
  }, { discrete: true });

  editor.focus();
}

/**
 * 把一个块搬到另一个块的**前面或后面**。
 *
 * ⚠️ 必须**先摘下来再插**：Lexical 的节点同一时刻只能挂在一个位置，
 * 直接插会抛「节点已有父级」。摘除不会让 `anchor` 失效 —— 目标块不是被摘的
 * 那一个（同一个块的自我搬移在上面就被挡掉了）。
 *
 * ⚠️ `before` 的含义是「相对于**摘除之前**的文档顺序」。这没问题，而且是唯一
 * 说得通的口径：作者看到的是拖动前的那一版，指示线画的也是那一版的落点。
 */
export function moveBlock(
  editor: LexicalEditor,
  sourceKey: string,
  targetKey: string,
  before: boolean,
): void {
  if (sourceKey === targetKey) return;

  editor.update(() => {
    const source = $getNodeByKey(sourceKey);
    const anchor = $getNodeByKey(targetKey);

    if (!source || !anchor || source.is(anchor)) return;

    source.remove();

    if (before) anchor.insertBefore(source);
    else anchor.insertAfter(source);
  }, { discrete: true });
}

/**
 * 把一个节点连同它整棵子树序列化。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么不能直接 `node.exportJSON()`
 * ══════════════════════════════════════════════════════════════════════════
 * Lexical 0.49 里，`ElementNode.exportJSON()` 返回的那个对象**`children` 永远是
 * 空数组**（见 `LexicalElementNode.ts` 里 `children: []` 那一行）。子节点是由
 * `EditorState.toJSON()` 内部一个**没有公开导出**的 `$exportNodeToJSON()` 填进去的。
 *
 * 所以 `node.exportJSON()` 拿到的是一个**空壳**：类型、格式、自定义字段都在，
 * 里面一个字没有。用它去 `$parseSerializedNode`，复制出来的就是一个空段落。
 *
 * 这个错法极其安静 —— 复制出来的块**看起来就是「那一块被清空了」**，作者多半
 * 会以为是自己误删。它是被 `scripts/probe-lexical.ts` 里那条「副本内容与原件
 * 一致」逼出来的：先前那版只断言了「块数 +1」和「表格变体带过去了」，两条都过，
 * 而副本其实是空的。
 *
 * 这里做的就只是把 `$exportNodeToJSON()` 那几行照抄一遍。
 */
function serializeSubtree(node: LexicalNode): SerializedLexicalNode {
  const json = node.exportJSON();

  if ($isElementNode(node)) {
    // 元素节点的 `exportJSON()` 一定带 `children` 数组（只是空的），
    // 但 `SerializedLexicalNode` 这个联合类型上没有它 —— 只能断言。
    const children = (json as unknown as { children: SerializedLexicalNode[] })
      .children;

    for (const child of node.getChildren()) {
      children.push(serializeSubtree(child));
    }
  }

  return json;
}

/**
 * 复制一个块连同它全部内容，副本插在它下面。返回副本的 key。
 *
 * ⚠️ 走「序列化 → `$parseSerializedNode`」绕一圈，而不是复用同一个实例：
 * Lexical 的节点是**有身份的**，同一个实例不能同时出现在两处。
 *
 * ⚠️ 也**不要**绕 `editor.parseEditorState()` 再 `read()` 取子节点 —— 那样拿到
 * 的节点属于**另一个 EditorState**（另一套节点注册表），插进当前这棵树会出问题。
 * `$parseSerializedNode` 才是为「在同一个 update 里造一个新节点」准备的那把工具。
 *
 * 走序列化的顺带好处：节点自己的自定义字段会一起带过去 —— 表格的样式变体
 * （`variant`）就是这么保住「复制出来的还是三线表」的。
 */
export function duplicateBlock(
  editor: LexicalEditor,
  key: string,
): string | null {
  let copyKey: string | null = null;

  editor.update(() => {
    const node = $getNodeByKey(key);

    if (!node) return;

    const cloned = $parseSerializedNode(serializeSubtree(node));

    node.insertAfter(cloned);
    copyKey = cloned.getKey();
  }, { discrete: true });

  return copyKey;
}

/**
 * 删掉一个块。
 *
 * ⚠️ 删完如果整篇空了，补一个空段落。
 *
 * Lexical 的 root **不允许为空**（`setEditorState` 会直接抛
 * "the editor state's root node never becomes empty"）。作者删掉全文最后一个块
 * 是完全正常的操作，不兜住的话下一次 `onChange` 就炸在编辑器里，而症状是
 * 一片空白加一句运行时错误 —— 看起来像是文档丢了。
 */
export function removeBlock(editor: LexicalEditor, key: string): void {
  editor.update(() => {
    $getNodeByKey(key)?.remove();

    if ($getRoot().getChildrenSize() === 0) {
      $getRoot().append($createParagraphNode());
    }
  }, { discrete: true });
}

/**
 * 把一个节点插到当前光标处。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 块级节点**不能**用 `$insertNodes`
 * ══════════════════════════════════════════════════════════════════════════
 * `$insertNodes` 的语义是「插在当前选区处」—— 对一段文字里的行内节点是对的，
 * 对块级节点却是**往当前段落里面塞一张卡片、一个公式块、一条分割线**。
 * 那些东西不可能住在段落里，Lexical 于是把它们丢掉。
 *
 * 症状是「点了没反应」：不报错、不提示、编辑器纹丝不动。分诊时很容易归到
 * 「按钮坏了」，而按钮那一段完全正确。
 *
 * 这个错法不是读代码读出来的，是**对照出来的**：同一个文件里两条插入路径用了
 * 不同的 API，而只有一条能用 —— 表格与提示区走的是 `$insertNodeToNearestRoot`，
 * 它们一直是好的；而分割线、居中公式、链接卡片走的是 `$insertNodes`，全都不动。
 *
 * 所以这里按 `isInline()` 分派：行内节点插在选区处，块级节点先走到最近的根。
 *
 * 📌 探针里同时钉住了**反面**（直接用 `$insertNodes` 插块级节点会丢），
 * 否则这一条看起来只是风格选择，下次有人顺手改回去也不会有人发现。
 */
export type NodeFactory = () => LexicalNode;

/**
 * 光标此刻所在的**容器块**（提示区 / 横幅），不在容器里时返回 `null`。
 *
 * ⚠️ 标签不算容器 —— 它是行内的，收的是文本，没有「里面」可言。
 */
function containerAtCaret(): LexicalNode | null {
  const selection = $getSelection();

  if (!$isRangeSelection(selection)) return null;

  return $findMatchingParent(
    selection.anchor.getNode(),
    (candidate) =>
      isRichBlockNode(candidate) && !candidate.isInline(),
  );
}

/**
 * 光标所在那一层的**块级节点**，且它得是容器的直接子节点。
 *
 * ⚠️ 加上「直接子节点」这一条是必需的：容器内部的层级可能更深（比如以后支持
 * 列表），只按「最近的块级祖先」找会把节点插到中间那一层去，结构就歪了。
 */
function blockAtCaret(): LexicalNode | null {
  const selection = $getSelection();

  if (!$isRangeSelection(selection)) return null;

  const container = containerAtCaret();

  if (container === null) return null;

  return $findMatchingParent(
    selection.anchor.getNode(),
    (candidate) =>
      $isElementNode(candidate) &&
      !candidate.isInline() &&
      candidate.getParent() === container,
  );
}

export function insertNode(editor: LexicalEditor, create: NodeFactory): void {
  editor.update(
    () => {
      /*
        ⚠️ 节点是**在这里面**造的，不是在调用处造好了传进来。

        本仓所有扩展节点都经 `create-nodes.ts` 的 `nodeOf()` 构造，而它用的是
        `$parseSerializedNode` —— 那个 API 要取「当前编辑器」，**只能在
        `editor.update()` / `editor.read()` 里调用**，在外面调会抛
        「Unable to find an active editor」。

        先前工具栏正是「先造节点、再开 update」：造的那一步在编辑器上下文之外，
        于是每一次插入都在抛异常。症状与块级节点那条一模一样（点了没反应），
        但成因完全不同 —— 这也是为什么这一节要收工厂而不是收节点。

        📌 判据：**凡是靠 `editor.update()` 才能成立的构造，就不能在它外面发生。**
      */
      const node = create();

      if (node.isInline()) {
        $insertNodes([node]);
        return;
      }

      /*
        ══════════════════════════════════════════════════════════════════════
        ⚠️ 光标在容器里时，块级节点要落进**那个容器**，不是文档根
        ══════════════════════════════════════════════════════════════════════
        `$insertNodeToNearestRoot` 顾名思义是走到**最近的 root**。这个语义对顶层
        是对的，对「光标正在提示区里面」就是错的 —— 实测它不但把分隔线甩到容器外，
        还会**把容器从光标处劈成两个**，作者的提示区凭空断了。

        📌 探针里钉住了这两面：容器内嵌得进去、容器没被劈开，以及**光标不在容器里
        时行为与从前一致**（最后那条是防这一改把顶层带偏）。

        所以先问一句「光标此刻在不在一个容器块里」，在的话插在那个容器内部。
        判据是**光标所在的那个块级祖先的父节点是不是容器**，不是「有没有容器祖先」：
        容器里还可以有别的层级，插错层会让结构歪掉。

        📌 这一条与「回车」那条是同一天补的，成因也一样 —— 容器先前根本没有段落
        子节点，光标进不去，所以这两个问题都摸不着。等光标能进去了，它们才显出来。
      */
      const container = containerAtCaret();

      if (container !== null) {
        const block = blockAtCaret();

        if (block !== null) {
          block.insertAfter(node);
        } else {
          $insertNodeToNearestRoot(node);
        }
      } else {
        $insertNodeToNearestRoot(node);
      }

      /*
        ⚠️ 插入一个**空的容器块**之后，光标要落进它里面。

        提示区、横幅、标签是可以就地打字的容器，而作者按的意图是「在这儿写一段
        提示」。光标留在块**后面**的话，他要先点一下块里面才能打字 —— 而那一下
        点击在空块上并不好点（它只有一个框的高度）。

        判据是「这是个**内容还空着**的容器块」，不是「它是这三种类型」：这样以后
        再加别的容器块时不用回来改这里。

        ⚠️ 而判据看的是 `getTextContentSize()`（**内容**空不空），不是
        `getChildrenSize()`（**子节点数**）。这两个先前是同一个数，容器块改成
        「自带一个空段落」之后它们就分家了 —— 一个刚插进来、一个字都没有的提示区，
        子节点数是 1（那个空段落），内容长度才是 0。

        按子节点数判的话这里会**静默失灵**：光标被留在块外面，而作者看到的就是
        「插进来了，但还得再点一下才能打字」—— 而那个块只有一个框那么高，并不好点。
      */
      if ($isElementNode(node) && node.getTextContentSize() === 0) {
        node.selectStart();
      }
    },
    { discrete: true },
  );
}

/**
 * 剧透的开关：把选中的文字包成剧透，或者把选中的剧透拆掉。
 *
 * 同一按钮，按下时的意思取决于选中的文字此刻在哪一层：
 *
 *   选中的文字已经被剧透包着   拆掉该层，文字退回正文
 *   其余情形                   把选中的包成剧透
 *
 * 未选中任何文字时不做任何事。此处是刻意的：加一个空的剧透会留下一个无内容的行内
 * 节点，光标落进去也写不出字（空元素节点在 Lexical 里无位置可落），屏幕上只剩一条
 * 盖着的细边，而作者看到的是「按了没反应，还多出一条删不掉的黑条」。工具栏按钮在
 * 同一条件下置灰，故该路径正常操作走不到 —— 保留判据是为了让函数自身也说得通。
 *
 * 空剧透的退路仍在 `node-renderers/spoiler.ts`：该处给节点补上 `collapseAtStart`，
 * 于是一段剧透的内容被逐字删空之后，在该段开头按一次退格即可整条摘掉。
 *
 * 为什么剧透能就地打字，而提示区不能：
 *
 * `spoiler` 是 `ElementNode`（实测 `isDecorator() === false`），文字是真的
 * 子节点，所以光标进得去、也能就地写字。提示区、横幅、标签是 `DecoratorNode`，
 * 正文存在字段上，光标进不去，所以需要另配一个面板。
 */
export function insertSpoiler(editor: LexicalEditor): void {
  editor.update(
    () => {
      const selection = $getSelection();

      if (!$isRangeSelection(selection)) return;

      // 未选中文字 —— 见上方说明，不做任何事。
      if (selection.isCollapsed()) return;

      /*
        选中的文字本就被剧透包着 —— 方向是「关」。不先判的话，按第二次会在剧透里
        再套一层，而作者按按钮的意思是取消。
      */
      const existing = spoilersTouchedBy(selection);

      if (existing.length > 0) {
        for (const node of existing) unwrapSpoiler(node);
        return;
      }

      /*
        全空白的选区不包。

        选一个空格再点按钮，出来的是一个宽度等于空格的色块 —— 看上去就是正文里凭空
        多出一条短横线，而其内部无内容可看。
      */
      if (!selection.getTextContent().trim()) return;

      /*
        只在同一个块内部的选区上动手。

        跨块的选区（从一段中间拉到下一段）里，`extract()` 交出来的是段落本身。把段落
        塞进一个行内的剧透里，Lexical 会抛「不能在行内节点里放块级节点」。

        拒掉而不是「滤掉块级的再接着包」：滤掉等于把选中的段落从文档里删掉，只包住
        剩下的零星内容 —— 作者看到的是「加了剧透，第三段不见了」。
      */
      const anchorTop = selection.anchor.getNode().getTopLevelElement();

      if (anchorTop === null) return;
      if (anchorTop !== selection.focus.getNode().getTopLevelElement()) return;

      const spoiler = createSpoiler();

      /*
        `create-nodes` 的工厂返回类型统一是 `LexicalNode`（内部走
        `$parseSerializedNode`，类型信息在上游就丢了）。剧透是 ElementNode 这件事
        在此处再收一次口 —— 判错的话下面 `append` 的调用会炸。
      */
      if (!$isElementNode(spoiler)) return;

      /*
        搬的是 `extract()` 交出来的一组节点，不是「从第一个开始往后数」。

        `extract()` 把选中的节点摘下来并交出来。摘完之后，紧跟其后的兄弟仍然是行内
        的（同一段的后半截），按「后面还有几个行内的」去数会一路吞到段尾 —— 作者看到
        的是「我选了三个字，结果整段后半截都进了黑条」。
      */
      const picked = selection.extract();
      const first = picked[0];

      if (first === undefined) return;

      first.insertBefore(spoiler);

      for (const node of picked) spoiler.append(node);
    },
    { discrete: true },
  );
}

/**
 * 从某个节点往上找最近的一层剧透。不在剧透里时返回 `null`。
 */
function spoilerAncestorOf(start: LexicalNode): LexicalNode | null {
  let node: LexicalNode | null = start;

  while (node !== null) {
    if (node.getType() === "spoiler" && $isElementNode(node)) return node;

    node = node.getParent();
  }

  return null;
}

/**
 * 选区碰到的剧透，去重后交出来。
 *
 * 一个剧透里可能有好几个节点（文字、加粗、标签），逐个收集会出现重复 —— 不去重
 * 的话「取消」会把同一层拆两遍，而第二次拆的是一个已经不在树上的节点。
 */
function spoilersTouchedBy(selection: RangeSelection): LexicalNode[] {
  const found = new Map<string, LexicalNode>();

  for (const node of selection.getNodes()) {
    const spoiler = spoilerAncestorOf(node);

    if (spoiler) found.set(spoiler.getKey(), spoiler);
  }

  return Array.from(found.values());
}

/**
 * 拆掉一层剧透：把里面的子节点提到原来的位置上，再把空壳摘掉。
 *
 * 顺序不能反。先摘空壳再提子节点的话，子节点会随壳一起没 —— 而作者看到的是
 * 「我按了一下取消，里面的字全不见了」。
 */
function unwrapSpoiler(spoiler: LexicalNode): void {
  if (!$isElementNode(spoiler)) return;

  for (const child of spoiler.getChildren()) spoiler.insertBefore(child);

  spoiler.remove();
}
