import { $createLinkNode, $isLinkNode, type LinkNode } from "@lexical/link";
import { $findMatchingParent } from "@lexical/utils";
import {
  $createTextNode,
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
} from "lexical";

import { $isLinkCardEnabled, $setLinkCardEnabled } from "./node-shapes";

/**
 * 链接：新建、包住一段文字、改已有的那一条。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三种手势，一条通道
 * ══════════════════════════════════════════════════════════════════════════
 * 作者做这件事有三种处境，而它们要填的是**同一份东西**（一个地址 + 一段显示
 * 文字），只差一开始填什么：
 *
 *   光标在空处      新建一条
 *   选中了一段字    把那一段包起来，显示文字默认就是选中的那段
 *   光标在链接里    改这一条 —— 地址与显示文字都预填成当前的
 *
 * 所以这三种走**同一个表单**、同一个 `applyLink`，只有「预填什么」不同。
 * 分开写三条路的话，「显示文字为空时怎么办」「地址要不要补协议」这类细节会在
 * 三条路里各写一遍，而它们必然漂移。
 *
 * ⚠️ 与自动识别（`AutoLinkPlugin`）的分工：
 *
 *   自动识别  作者**打出**一个地址，它就变成链接。这是常态，不需要任何按钮。
 *   这里      作者要给**一段已经写好的文字**挂地址，或者改一条已有的链接。
 *
 * 后者是前者的补充，不是替代。
 */

export type LinkDraft = {
  url: string;
  text: string;
  /**
   * 前台要不要把一条链接渲染成卡片。
   *
   * 缺省（`undefined`）按开启处理：作者写下的链接默认是一段可预览的卡片，需要保持
   * 普通链接时才显式关闭。开关落在链接节点的 NodeState 上（序列化成 `$` 中的 `card`），
   * 形状与读写见 `node-shapes.ts`。
   *
   * `true` 是默认值，因此不会出现在存下的 JSON 中；只有 `false` 会。
   */
  card?: boolean;
};

export type LinkContext =
  /**
   * 光标在一条已有的链接里：修改该条。
   *
   * `card` 是该链接当前的卡片开关，表单据此预填；提交时原样回传给 `applyLink`，
   * 开关就不会在改地址的过程中被悄悄复位。
   */
  | { mode: "edit"; key: string; url: string; text: string; card: boolean }
  /** 光标在空处、或者选中了一段字 —— 新建。`text` 是选中文字。 */
  | { mode: "create"; text: string };

/**
 * 现在该开哪个模式的表单、预填什么。
 *
 * ⚠️ 只能在 `editor.read()` / `editor.update()` 里调用。
 */
export function readLinkContext(): LinkContext | null {
  const selection = $getSelection();

  if (!$isRangeSelection(selection)) return null;

  const link = $findMatchingParent(selection.anchor.getNode(), $isLinkNode);

  if (link !== null) {
    return {
      mode: "edit",
      key: link.getKey(),
      url: link.getURL(),
      text: link.getTextContent(),
      card: $isLinkCardEnabled(link),
    };
  }

  /*
    ⚠️ 折叠时给空串，不是 `undefined`。

    表单要拿它当预填值，而「没有选中任何字」就是空串 —— 与「选中了一段空的」
    是同一件事。给 undefined 会让调用方多一个分支。
  */
  return {
    mode: "create",
    text: selection.isCollapsed() ? "" : selection.getTextContent(),
  };
}

/** 地址是不是空的。空地址的链接点了没反应，不该被造出来。 */
function usableUrl(url: string): string {
  return url.trim();
}

/**
 * 把一次表单填写的值落到文档上。
 *
 * ⚠️ 它自己开 `editor.update()`，调用方不必也不能再包一层。
 */
export function applyLink(editor: LexicalEditor, draft: LinkDraft): void {
  const url = usableUrl(draft.url);

  if (url === "") return;

  editor.update(
    () => {
      const selection = $getSelection();

      if (!$isRangeSelection(selection)) return;

      const existing = $findMatchingParent(
        selection.anchor.getNode(),
        $isLinkNode,
      );

      if (existing !== null) {
        updateLink(existing, url, draft.text, draft.card);
        return;
      }

      const text = draft.text.trim();

      if (selection.isCollapsed()) {
        /*
          ⚠️ 显示文字空着时用地址本身。

          造一条**看不见**的链接（零个字符的子节点）是最糟的结果：它还在文档里、
          还占着一个位置，而作者在屏幕上找不到它，也删不掉。
        */
        const node = $createLinkNode(url);

        node.append($createTextNode(text === "" ? url : text));
        markCard(node, draft.card);
        $insertNodes([node]);

        return;
      }

      wrapSelection(url, text, draft.card);
    },
    { discrete: true },
  );
}

/**
 * 把「要不要渲染成卡片」写进链接节点。
 *
 * 缺省写 `true`：作者写下的链接默认是卡片。`true` 也是本字段的默认值，而 Lexical 的
 * NodeState 只序列化与默认值不同的项，因此「开启」在文档中表现为缺键，形状与旧文档相同。
 * 读的一方按开启处理（见 `linkCardEnabledOf`），不必区分「作者确认过」与「旧版无此字段」。
 *
 * 关闭才是需要落盘的动作：{"type":"link","url":"…","$":{"card":false}}。
 */
function markCard(link: LinkNode, card: boolean | undefined): void {
  $setLinkCardEnabled(link, card ?? true);
}

/** 改一条已有的链接：地址直接换，显示文字变了才重建子节点。 */
function updateLink(
  link: LinkNode,
  url: string,
  text: string,
  card: boolean | undefined,
): void {
  link.setURL(url);

  /*
    只有表单一侧明确给出取值时才改写开关。

    改已有链接的地址时不应一并改动开关：一条链接是否渲染成卡片，是作者当初的选择，
    不是改地址顺带要决定的事。缺省（`undefined`）因此表示「保持原样」而非「设为开启」。
  */
  if (card !== undefined) $setLinkCardEnabled(link, card);

  const next = text.trim();

  if (next === "" || next === link.getTextContent()) return;

  /*
    ⚠️ `clear()` 之后立刻 append。

    中间不能插入任何会读子节点的操作 —— 清空的那一瞬间链接是空的，而 Lexical
    对空的元素节点有自己的处理（它会往里面塞一个空文本节点）。
  */
  link.clear();
  link.append($createTextNode(next));
}

/**
 * 把选中的文字包进一条链接。
 *
 * ⚠️ 只搬**行内**节点，理由与剧透那条一样：选区横跨两个段落时 `extract()` 交出来
 * 的是整个段落，而把块级节点塞进一条链接里会让 Lexical 抛错 —— 且是在作者按下
 * 按钮那一刻炸的，不是能提前拦住的地方。
 *
 * ⚠️ 与剧透的差别：链接是 `LinkNode`，它只收文本。所以这里**拆开**非文本的行内
 * 节点是没必要的 —— 直接把文本节点搬进去即可，其余的行内节点（行内公式之类）
 * 留在外面，作者的选区会因此断成两截，但不会丢东西。
 */
function wrapSelection(
  url: string,
  text: string,
  card: boolean | undefined,
): void {
  const selection = $getSelection();

  if (!$isRangeSelection(selection)) return;

  const picked = selection.extract().filter((node) => $isTextNode(node));

  if (picked.length === 0) return;

  const first = picked[0];

  if (first === undefined) return;

  const link = $createLinkNode(url);

  markCard(link, card);

  first.insertBefore(link);

  for (const node of picked) link.append(node);

  /*
    ⚠️ 作者改了显示文字时，用他写的那个**换掉**选中的原文。

    没改的话上面搬进去的那几个文本节点就是显示文字，什么都不用做 —— 而「没改」
    在表单里表现为「填的值恰好等于选中的原文」，所以判据是**文本相等**，不是
    「他有没有动过那个框」（表单拿不到后者）。
  */
  const next = text.trim();

  if (next !== "" && next !== link.getTextContent()) {
    link.clear();
    link.append($createTextNode(next));
  }

  // 光标落在链接后面 —— 作者下一步通常是接着写，而不是继续改这条链接。
  link.selectEnd();
}

/** 这一块在不在一条链接里。给工具栏决定开哪个模式用。 */
export function isSelectionInLink(): boolean {
  const selection = $getSelection();

  if (!$isRangeSelection(selection)) return false;

  return $findMatchingParent(selection.anchor.getNode(), $isLinkNode) !== null;
}

/** 给探针用：判断一个节点是不是链接。 */
export { $isLinkNode };
