/**
 * 评论草稿：写在浏览器本地，**不进数据库**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么「草稿」不是 `comment_status` 的一个取值
 * ══════════════════════════════════════════════════════════════════════════
 * 它要解决的只有一件事：写到一半跳走（点开别的文章、关掉标签页）之后回来还能接着写。
 * 而把它做成数据库状态，就要一连回答一串不相干的问题 —— 这条草稿是谁的、要不要登录
 * 才能有草稿、多久清理一次、匿名访客的草稿挂在哪个账号名下、站主在后台该不该看到别人
 * 的半成品。所有这些都没有一个「本地保存」解决不了的用途，而每一个都会带来新的界面和
 * 新的边界情况。
 *
 * 所以：**后台看不到草稿，也不该被理解成漏了一个筛选。** 它就是浏览器里的一段字符串，
 * 清掉浏览器数据就没了，换台设备也带不走 —— 那是这个取舍的另一面。
 *
 * ── 为什么这个模块没有 `"use client"` ────────────────────────────────────
 * 它不用 hook、也不在模块顶层碰浏览器 API，每个函数自己判断 `window` 在不在。这样它
 * 既能被客户端组件安心调用，也不会在被误引入服务端时抛出一个只在那条路径上才出现的错。
 * 真正需要服务端注意的只有一件事：**它存的东西绝不会被读回来**（服务端不读
 * localStorage），所以服务端不该把「有没有草稿」当成任何判断的依据。
 *
 * ── 邮箱不存 ────────────────────────────────────────────────────────────
 * 存的是「会被公开的那几样」：正文、昵称、网址。邮箱不存，尽管那样可以让回访的访客少
 * 填一次 —— 因为 localStorage 是一台共用电脑上**任何后来打开这个站点的人**都能读到的东西，
 * 而邮箱是这里唯一一项不属于「我打算公开写出来的内容」的信息。少填一次邮箱换一个留在他
 * 硬盘上的地址，这个交换不划算。
 */

const PREFIX = "comment-draft:";

/**
 * 单个草稿的体积上限（字符）。
 *
 * 评论正文本身有 3000 字符的上限（见 `MAX_COMMENT_LENGTH`），这里给得比它宽，是因为
 * 存的是三段拼起来的内容。上限的意义是防止一段被改过的数据把 localStorage 撑爆 ——
 * 那会让**整个站点**在浏览器里存不下任何东西，不只是评论草稿。
 */
const MAX_STORED = 8000;

export type CommentDraft = {
  content: string;
  authorName: string;
  authorUrl: string;
};

/**
 * 草稿的存储键。
 *
 * 回复的草稿与顶层评论的草稿**分开存**：同一个人在两条不同的对话里各写一半是常事，
 * 合成一个键会让后写的覆盖先写的，而覆盖是静默的。
 */
function draftKey(articleId: string, parentId: string | null): string {
  return parentId
    ? `${PREFIX}${articleId}:${parentId}`
    : `${PREFIX}${articleId}`;
}

function storage(): Storage | null {
  // 服务端没有 window；隐私模式下 `localStorage` 也可能在访问时抛异常。
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * 读回一份草稿，没有或读不出来时返回 `null`。
 *
 * 解析失败一律当作「没有草稿」而不是抛错：这个键只有本站写得进去，但用户可以在开发者
 * 工具里把它改成任何东西，而一个坏掉的草稿让整个评论区崩掉，是把调试用的操作变成了
 * 拒绝服务。
 */
export function readCommentDraft(
  articleId: string,
  parentId: string | null,
): CommentDraft | null {
  const store = storage();
  if (!store) return null;

  try {
    const raw = store.getItem(draftKey(articleId, parentId));
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;

    const candidate = parsed as Record<string, unknown>;

    return {
      content: typeof candidate.content === "string" ? candidate.content : "",
      authorName:
        typeof candidate.authorName === "string" ? candidate.authorName : "",
      authorUrl:
        typeof candidate.authorUrl === "string" ? candidate.authorUrl : "",
    };
  } catch {
    return null;
  }
}

/**
 * 存一份草稿。三段都空时**删掉那个键**，而不是存一条空记录。
 *
 * 差别在下次回访：存空记录的话，读回来是一份「什么都不记得」的草稿，与「没有草稿」
 * 走的是两条不同分支 —— 而它们该有完全相同的结果。让「没有内容」只有一种表示。
 */
export function writeCommentDraft(
  articleId: string,
  parentId: string | null,
  draft: CommentDraft,
): void {
  const store = storage();
  if (!store) return;

  const isEmpty =
    draft.content.trim() === "" &&
    draft.authorName.trim() === "" &&
    draft.authorUrl.trim() === "";

  if (isEmpty) {
    removeDraft(articleId, parentId);
    return;
  }

  try {
    store.setItem(
      draftKey(articleId, parentId),
      JSON.stringify({
        content: draft.content.slice(0, MAX_STORED),
        authorName: draft.authorName.slice(0, MAX_STORED),
        authorUrl: draft.authorUrl.slice(0, MAX_STORED),
      }),
    );
  } catch {
    /*
      写不进去就算了（配额满、隐私模式禁用）。草稿是便利，不是功能 —— 为它弹一条错误
      只会打断正在写评论的人，而他此刻并不关心 localStorage。
    */
  }
}

/**
 * 删掉一份草稿。**不导出** —— 外部只有「写入」这一个动作。
 *
 * 少一个出口就少一种状态：`writeCommentDraft` 在三段都空时自己会调它，于是「草稿是空的」
 * 与「没有草稿」在存储层永远只有一种表示。多一个 `clear()` 出去，调用方就得自己记得
 * 「清正文的同时要不要留昵称」而那个问题有两个看起来都对的答案。
 */
function removeDraft(
  articleId: string,
  parentId: string | null,
): void {
  const store = storage();
  if (!store) return;

  try {
    store.removeItem(draftKey(articleId, parentId));
  } catch {
    // 同上：删不掉不影响任何事，下次打开时会覆盖它。
  }
}
