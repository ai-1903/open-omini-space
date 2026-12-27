import type { ChatMessage, ChatParticipant } from "./node-shapes";

/**
 * 对话脚本 —— 「一行一句」那种写法，以及它与结构化数据之间的换算。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么从渲染件里搬了出来
 * ══════════════════════════════════════════════════════════════════════════
 * 这两个函数原本住在 `components/editor/node-renderers/chat.tsx`，那是它们的
 * 第一个消费方。2026-09-18 编辑器那块表单改成结构化的（参与者一栏 + 一条条消息行）
 * 之后，它们**仍然是**被用的 —— 那一栏里有一个「批量粘贴」，粘一段现成的对话就能
 * 一次性填进去，走的就是这里。
 *
 * 而那时表单组件也要 import 它们，渲染件也要 import 表单 —— 两个文件互相 import
 * 绕成一个环。搬到 `lib/` 之后环就没了，顺带这个文件是**纯的**（不 import React、
 * 不 import 任何组件），探针可以直接加载它，不必再桩掉 CSS。
 *
 * ⚠️ 两个函数**必须互为逆运算**。否则「打开编辑框、什么都不改、确定」会把内容改掉
 * —— 那是一种最难发现的损失：作者没做任何修改，而内容变了，他会去怀疑保存、同步、
 * 甚至自己记错了。`scripts/probe-chat-script.ts` 钉着这一条。
 */

/**
 * 一条消息在脚本里的写法：`发言人：内容`。
 *
 * ⚠️ 中英文冒号都要认。
 *
 * 作者在中文输入法下打的是全角 `：`，切到英文就是半角 `:` —— 而这两种他都会用到，
 * 且**分不清自己刚才用的是哪一种**。只认一种的后果是那一行整行被当成内容、
 * 发言人变成空 —— 而界面上看起来只是「这一句没名字」。
 */
const LINE = /^([^[：:\n]{1,24})(?:\[([^\]]*)\])?[：:]/;

/**
 * 把消息拼成脚本。与 `chatFromScript` 是一对，**必须互为逆运算**.
 *
 * 否则「打开编辑器、什么都不改、确定」会改掉内容 —— 那种损失最难发现。
 */
export function chatScriptOf(
  messages: readonly ChatMessage[],
  participants: readonly ChatParticipant[] = [],
): string {
  const avatarOf = new Map(
    participants
      .filter((person) => person.avatar !== undefined && person.avatar !== "")
      .map((person) => [person.id, person.avatar as string]),
  );

  /*
    ⚠️ 头像只写在**这个人第一次出现**的那一行上。

    每行都写一遍的话，作者改一次头像要翻遍整段对话改十几处 —— 而漏掉一处就会出现
    「同一个人两行两个头像」。而且那是**读回来再写出去**会放大的一种写法：往返几次
    之后脚本会越来越长。

    只在首次出现时写，往返就稳定：读进来是什么、写出去还是什么。
  */
  const introduced = new Set<string>();

  return messages
    .map((message) => {
      const avatar = introduced.has(message.sender)
        ? undefined
        : avatarOf.get(message.sender);

      introduced.add(message.sender);

      const head = avatar === undefined ? message.sender : `${message.sender}[${avatar}]`;

      return `${head}：${message.content}`;
    })
    .join("\n");
}

/**
 * 把脚本读回消息与参与者。
 *
 * ── 参与者为什么是**推出来的**，不单独问 ────────────────────────────────
 * 作者写一段对话时脑子里想的是「谁说了什么」，而不是「先定义参与者、再引用它们」。
 * 分两步问会把一件本来连续的事拆开，中间还多出一个「id 要写对」的坑。
 *
 * 所以：按**首次出现的顺序**取不同的发言人当参与者，id 就用名字本身
 * （ChatView 在认不出 sender 时会显示那串 id，用名字至少读得懂）。
 */
export function chatFromScript(script: string): {
  participants: ChatParticipant[];
  messages: ChatMessage[];
} {
  const people: ChatParticipant[] = [];
  const messages: ChatMessage[] = [];

  script
    .split(/\r?\n/)
    .map((line) => line.trim())
    .forEach((line, index) => {
      // 空行跳过 —— 它是排版，不是一条空消息。
      if (line === "") return;

      const match = LINE.exec(line);

      /*
        ⚠️ 没有冒号的那一行**整行当内容**，不是丢掉。

        丢掉的症状是「我明明写了这段，怎么没了」—— 而作者会在好几个地方找原因
        （保存了吗？同步了吗？），最后才发现是少打了一个冒号。
      */
      const who = match ? match[1]!.trim() : "";
      const avatar = match?.[2]?.trim() ?? "";
      const content = match ? line.slice(match[0].length).trim() : line;

      if (who !== "") {
        const known = people.find((person) => person.id === who);

        if (known === undefined) {
          people.push(
            avatar === ""
              ? { id: who, name: who }
              : { id: who, name: who, avatar },
          );
        } else if (avatar !== "") {
          /*
            ⚠️ 后面再写一次头像时**更新它**，而不是忽略。

            作者想改头像，最自然的做法是翻到某一行把地址改掉。忽略后来的那些，
            会让他的改动看起来「没保存」—— 而真相是那一行被当成重复项丢掉了。
          */
          known.avatar = avatar;
        }
      }

      messages.push({ id: `m${index}`, sender: who, content });
    });

  return { participants: people, messages };
}
