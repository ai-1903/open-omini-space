"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { MessagesSquareIcon, PencilIcon } from "lucide-react";
import * as React from "react";

import { BlockEllipsis } from "@/components/editor/block-ellipsis";
import { useChatForm } from "@/components/editor/chat-form";

import { writeChat } from "@/lib/lexical/create-nodes";
import type {
  ChatMessage,
  ChatParticipant,
} from "@/lib/lexical/node-shapes";
import { cn } from "@/lib/utils";

/**
 * 对话框（Chat）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ `participants` 与 `messages` 的元素形状是**我方定义的**
 * ══════════════════════════════════════════════════════════════════════════
 * 上游只给了 `variant: "user-agent"` 与两个空数组，**没有给元素形状**。
 *
 * 所以这里定一份：
 *
 *   participants: [{ id, name, avatar? }]
 *   messages:     [{ id, sender, content }]   // sender 是某个 participant 的 id
 *
 * 📌 `variant: "user-agent"` 这个名字说明它原本是「一问一答」那种两人对话。
 * 但形状本身没有把参与者限制成两个 —— 所以这里也**不按两人写死**：
 * 谁发的由 `sender` 决定，两个人的对话只是「参与者恰好两个」的特例。
 *
 * ⚠️ 连不上的引用要能显示出来，不能静默丢掉。「`sender` 指向一个不存在的参与者」
 * 在编辑期很常见（删了一个参与者、还没改消息），静默丢掉会让那一条消息**整条消失**,
 * 而作者会以为自己没写。
 */


/*
  `CHAT_FIELDS` 与 `useInsertForm` 已经跟着这次改动去掉了 —— 编辑对话不再走
  那套「标量字段」的弹窗，改用 `chat-form.tsx` 里那个结构化的。
*/

export function usableParticipants(value: unknown): ChatParticipant[] {
  if (!Array.isArray(value)) return [];

  return value.filter(
    (item): item is ChatParticipant =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as { id?: unknown }).id === "string" &&
      typeof (item as { name?: unknown }).name === "string",
  );
}

function usableMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];

  return value.filter(
    (item): item is ChatMessage =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as { sender?: unknown }).sender === "string" &&
      typeof (item as { content?: unknown }).content === "string",
  );
}

/**
 * 给每个参与者一个头像底色。
 *
 * ⚠️ 哈希的是 **id 而不是名字** —— 名字改一个字底色就换一个，看起来像换了个人。
 * 而 id 是稳定的。
 *
 * 用语义色的六个色相轮着来，不写具体色值：换主题时它们跟着变，
 * 且 `pnpm check:colors` 会拦硬编码的颜色。
 */
const AVATAR_TONES = [
  "bg-note/15 text-note",
  "bg-success/15 text-success",
  "bg-warning/15 text-warning",
  "bg-caution/15 text-caution",
  "bg-important/15 text-important",
  "bg-neutral/15 text-neutral",
] as const;

function toneFor(id: string): string {
  let hash = 0;

  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }

  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

function initialOf(name: string): string {
  // 取首字。中文取一个字、拉丁取一个字母 —— `Array.from` 而不是 `[0]`，
  // 后者会把 emoji 和部分汉字切成半个码位，显示成一个方块。
  return Array.from(name.trim())[0] ?? "?";
}

export function ChatView({
  participants,
  messages,
  nodeKey,
}: {
  participants: unknown;
  messages: unknown;
  /** 由渲染件表在 `decorate` 里额外传进来。改这一块要靠它定位。 */
  nodeKey?: string;
}) {
  const [editor] = useLexicalComposerContext();
  const editable = editor.isEditable();
  const openChatForm = useChatForm();

  const people = usableParticipants(participants);
  const list = usableMessages(messages);

  /**
   * 打开编辑框。
   *
   * ⚠️ 传进去的是**结构化的那一份**（参与者与消息各一组），不是拼出来的一段文字。

  上一版传的是 `chatScriptOf(list, people)` —— 一段「一行一句」的文字，作者在
  一个多行框里改它，出来再解析回结构。那条路现在退到表单里的「批量粘贴」，
  而主路是结构化的：改中间某一句不必在一整段文字里找那一行，调顺序有上下按钮，
  删一个参与者会**看得见**哪几条消息因此没了发言人。

  ⚠️ 参与者要一起传 —— 头像存在他们身上，不在消息上。只传消息的话，作者设过的
  头像在编辑框里看不见，而那会让他以为「头像没保存」。
  */
  const edit = React.useCallback(async () => {
    if (nodeKey === undefined) return;

    const next = await openChatForm({ participants: people, messages: list });

    // ⚠️ 取消时什么都不做，**不是清空**。
    if (next === null) return;

    writeChat(editor, nodeKey, next);
  }, [editor, nodeKey, openChatForm, people, list]);

  const byId = new Map(people.map((person) => [person.id, person]));

  return (
    /*
      ⚠️ 用边框把整块圈起来，且**给它一个浅底**。

      对话框不是正文，是一段被引用进来的别处对话。没有边界的话，读者的眼睛会
      顺着上一段的最后一句直接读进第一句发言 —— 而那句话是**别人说的**。
      边界要一眼看得出「从这里开始不是作者在说话」。
    */
    <div className="group relative">
      <div className="my-5 rounded-xl border border-border bg-muted/30 p-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <MessagesSquareIcon className="size-3.5 shrink-0" aria-hidden />
          对话
        </div>

      {list.length === 0 ? (
        <p className="px-1 py-2 text-sm text-muted-foreground">（还没有消息）</p>
      ) : (
        <ul className="space-y-3">
          {list.map((message) => {
            const person = byId.get(message.sender);

            return (
              <li key={message.id} className="flex gap-2.5">
                {person?.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={person.avatar}
                    alt=""
                    className="mt-0.5 size-6 shrink-0 rounded-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <span
                    aria-hidden
                    className={cn(
                      "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-medium",
                      toneFor(message.sender),
                    )}
                  >
                    {person ? initialOf(person.name) : "?"}
                  </span>
                )}

                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-muted-foreground">
                    {/*
                      ⚠️ 认不出的 `sender` 显示成那串 id 本身，不显示「未知」。

                      「未知」把「谁说的」这条信息整个抹掉了，而作者需要看到那个
                      id 才知道该把它改回哪一个参与者。
                    */}
                    {person?.name ?? message.sender}
                  </div>

                  <div className="text-sm leading-relaxed whitespace-pre-wrap">
                    {message.content}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      </div>

      {/*
        ⚠️ 只在编辑器里给。前台摆一个点不动的按钮是在许一个空诺 ——
        与相册、下载卡片那两处同一个判据。
      */}
      {editable && nodeKey !== undefined ? (
        <BlockEllipsis
          label="对话"
          items={[
            {
              label: "编辑",
              icon: PencilIcon,
              onSelect: () => void edit(),
            },
          ]}
        />
      ) : null}
    </div>
  );
}
