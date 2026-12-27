"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ClipboardPasteIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { chatFromScript } from "@/lib/lexical/chat-script";
import type {
  ChatMessage,
  ChatParticipant,
} from "@/lib/lexical/node-shapes";
import { cn } from "@/lib/utils";

/**
 * 编辑一段对话的表单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它此前是一个多行文本框，里面写「一行一句」
 * ══════════════════════════════════════════════════════════════════════════
 * 那个写法（`甲：内容`，头像写在 `甲[地址]：内容`）**能work**，而且粘一段现成的
 * 对话直接就能用 —— 但它有几个绕不过去的地方：
 *
 *   · 加一个头像要记得那对方括号，而**表单里没有任何地方写着它**（只有占位文案）；
 *   · 改中间某一句，得在一整段文字里找到那一行；
 *   · 调顺序靠剪切粘贴；
 *   · 删掉一个参与者之后，引用他的那些消息会变成一个认不出的名字，而作者不容易
 *     看出是哪几条。
 *
 * 所以主体改成结构化的：上面一栏参与者，下面一条条消息行。**脚本那种写法没有
 * 删掉**，它退到「批量粘贴」那一个入口里 —— 粘一段进来一次性填满，之后在结构化的
 * 界面里改。两条路都在，各自做自己擅长的事。
 *
 * ── 它是一个 Provider + 一个 promise，不是 `useModal`
 * ──  项目那套弹窗（`components/feedback/modal.tsx`）的字段是**标量**的：一行
 * 标签、一个输入框、一个结果字符串。这一块要的是一组可以增删、可以调序的行，而
 * 那不是「字段」，是**一个小型编辑器**。
 *
 * 做成 promise 是因为调用方（工具栏那条插入路径、渲染件那条编辑路径）都在等一个
 * 结果 —— 与 `useInsertForm` 同一个形状，于是那两处的改法也就只是换一个 hook。
 *
 * ⚠️ 弹窗会抢焦点，而插入依赖编辑器的选区 —— 拿到结果之后**必须**先把焦点要回
 * 编辑器再插。这条约定落在调用方（见 `editor-toolbar.tsx` 里 `insertNode` 上面
 * 那一段），这里不替它们做。
 */

export type ChatDraft = {
  participants: ChatParticipant[];
  messages: ChatMessage[];
};

type OpenChatForm = (initial: ChatDraft) => Promise<ChatDraft | null>;

const ChatFormContext = React.createContext<OpenChatForm | null>(null);

/**
 * 打开对话表单，等作者改完。
 *
 * 提交了返回那一份草稿，取消（Esc、点背景、取消按钮）返回 `null`。
 *
 * ⚠️ 拿到 `null` 时**什么都不要做** —— 取消的语义是「这一趟不算数」，
 * 而不是「用空的一份把它清掉」。编辑一条已经存在的对话时，后者会把它清空。
 */
export function useChatForm(): OpenChatForm {
  const open = React.useContext(ChatFormContext);

  if (open === null) {
    throw new Error("useChatForm 必须放在 ChatFormProvider 里面");
  }

  return open;
}

export function ChatFormProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = React.useState<{
    initial: ChatDraft;
    resolve: (value: ChatDraft | null) => void;
  } | null>(null);

  const open = React.useCallback<OpenChatForm>(
    (initial) =>
      new Promise((resolve) => {
        setRequest({ initial, resolve });
      }),
    [],
  );

  const close = React.useCallback(
    (value: ChatDraft | null) => {
      setRequest((current) => {
        // 先把 promise 结掉，再卸下弹窗 —— 反过来的话，resolve 之后这一次渲染
        // 可能已经把 request 清空，于是连同下面那个 `?.` 一起丢掉这次结果。
        current?.resolve(value);

        return null;
      });
    },
    [],
  );

  return (
    <ChatFormContext.Provider value={open}>
      {children}
      {request === null ? null : (
        <ChatFormDialog
          /*
            ⚠️ `key` 让每一次打开都是一个**新实例**。

            没有它的话，state 只在第一次挂载时初始化一次 —— 打开第二个对话块时
            看到的会是上一个块的内容。那是一种很吓人的错：作者改的是 A，保存进了 B。
          */
          key={request.initial.messages.map((m) => m.id).join(",")}
          initial={request.initial}
          onClose={close}
        />
      )}
    </ChatFormContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */
/* 弹窗本体                                                                    */
/* -------------------------------------------------------------------------- */

function ChatFormDialog({
  initial,
  onClose,
}: {
  initial: ChatDraft;
  onClose: (value: ChatDraft | null) => void;
}) {
  const [draft, setDraft] = React.useState<ChatDraft>(initial);

  /**
   * 给新行发 id。
   *
   * ⚠️ 用计数器而不是 `crypto.randomUUID()`：id 会写进节点数据，而一个随机的
   * id 在库里读起来没有任何信息，调试时也认不出是哪一次编辑加进去的。计数器从
   * 已有的最大值往后接，于是同一个对话块里不会撞。
   *
   * 参与者与消息**各用一个计数器** —— 共用一个的话，加三个参与者之后第一条消息
   * 的 id 会从 m4 开始，读起来像丢了三条。
   */
  const nextId = React.useRef({
    participant: highestIndex(initial.participants, "p") + 1,
    message: highestIndex(initial.messages, "m") + 1,
  });

  function updateParticipant(index: number, patch: Partial<ChatParticipant>) {
    setDraft((current) => ({
      ...current,
      participants: current.participants.map((person, at) =>
        at === index ? { ...person, ...patch } : person,
      ),
    }));
  }

  function removeParticipant(index: number) {
    setDraft((current) => {
      const gone = current.participants[index];
      if (gone === undefined) return current;

      return {
        participants: current.participants.filter((_, at) => at !== index),
        /*
          ⚠️ 引用他的消息**不清空、也不删掉**，只把 `sender` 置空。

          删掉那些消息等于「改一个参与者顺手删了三条发言」，而作者会以为是自己
          误删了；把 sender 留着则会让那几条显示成一个查不到的名字。置空之后它们
          变成「没有发言人」那一种，界面上看得见、改得动 —— 见下面那个选项。
        */
        messages: current.messages.map((message) =>
          message.sender === gone.id ? { ...message, sender: "" } : message,
        ),
      };
    });
  }

  function addParticipant() {
    const id = `p${nextId.current.participant}`;
    nextId.current.participant += 1;

    setDraft((current) => ({
      ...current,
      participants: [...current.participants, { id, name: "" }],
    }));
  }

  function addMessage(after?: number) {
    const id = `m${nextId.current.message}`;
    nextId.current.message += 1;

    setDraft((current) => {
      const at = after === undefined ? current.messages.length : after + 1;
      const next = [...current.messages];
      // 新的一条默认跟着上一条的发言人 —— 连着写同一人时少点一次。
      const sender = current.messages[Math.max(at - 1, 0)]?.sender ?? "";

      next.splice(at, 0, { id, sender, content: "" });

      return { ...current, messages: next };
    });
  }

  function moveMessage(index: number, delta: -1 | 1) {
    setDraft((current) => {
      const to = index + delta;
      if (to < 0 || to >= current.messages.length) return current;

      const next = [...current.messages];
      const [moved] = next.splice(index, 1);
      if (moved === undefined) return current;
      next.splice(to, 0, moved);

      return { ...current, messages: next };
    });
  }

  function removeMessage(index: number) {
    setDraft((current) => ({
      ...current,
      messages: current.messages.filter((_, at) => at !== index),
    }));
  }

  const filled = draft.messages.filter((message) => message.content.trim() !== "");

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose(null);
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          className={cn(
            "surface-scrim fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm",
            "transition-opacity",
            "data-[starting-style]:opacity-0 data-[ending-style]:opacity-0",
          )}
        />

        <DialogPrimitive.Viewport className="fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto p-4">
          <DialogPrimitive.Popup
            /* 进出场与标准弹窗共用 `.modal-motion` 一处定义，见 src/styles/motion.css 第五节。 */
            className={cn(
              "modal-motion relative flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-2xl border border-border/70 bg-popover shadow-2xl",
              "transition-all",
            )}
          >
            <DialogPrimitive.Close
              render={
                <button
                  type="button"
                  aria-label="关闭"
                  className="absolute top-3 right-3 z-10 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-4" />
                </button>
              }
            />

            <div className="shrink-0 p-6 pb-4">
              <DialogPrimitive.Title className="text-base font-semibold tracking-tight">
                编辑对话
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">
                先写下说话的人，再一句一句写。同一个人说多句时不用重复写名字。
              </DialogPrimitive.Description>
            </div>

            {/* 内容区自己滚 —— 一条对话可能有几十行。 */}
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6">
              <Participants
                people={draft.participants}
                onChange={updateParticipant}
                onRemove={removeParticipant}
                onAdd={addParticipant}
              />

              <Messages
                messages={draft.messages}
                people={draft.participants}
                onChange={(index, patch) =>
                  setDraft((current) => ({
                    ...current,
                    messages: current.messages.map((message, at) =>
                      at === index ? { ...message, ...patch } : message,
                    ),
                  }))
                }
                onMove={moveMessage}
                onRemove={removeMessage}
                onAdd={addMessage}
              />

              <PasteIn
                draft={draft}
                onApply={(next) => setDraft(next)}
              />
            </div>

            <div className="flex shrink-0 items-center justify-end gap-3 border-t border-border/60 p-4">
              {/*
                一句都没写时不让提交 —— 一个空对话框在正文里只是一块占地方的边框。
                判据是**有内容的条数**，不是行数：作者点几下「加一条」再取消，
                留下的是几行空壳，而不是他想说的东西。
              */}
              <Button
                type="button"
                variant="ghost"
                onClick={() => onClose(null)}
              >
                取消
              </Button>
              <Button
                type="button"
                disabled={filled.length === 0}
                onClick={() =>
                  onClose({
                    /*
                      提交前**丢掉空行** —— 它们是编辑过程中的残留，不是内容。
                      留着的话渲染出来是一串空气泡，而作者会以为哪里坏了。
                    */
                    participants: draft.participants.filter(
                      (person) => person.name.trim() !== "",
                    ),
                    messages: filled,
                  })
                }
              >
                确定
              </Button>
            </div>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/* -------------------------------------------------------------------------- */
/* 参与者                                                                      */
/* -------------------------------------------------------------------------- */

function Participants({
  people,
  onChange,
  onRemove,
  onAdd,
}: {
  people: readonly ChatParticipant[];
  onChange: (index: number, patch: Partial<ChatParticipant>) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <Label className="text-xs font-normal text-muted-foreground">
          说话的人
        </Label>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[11px]"
          onClick={onAdd}
        >
          <PlusIcon className="size-3" />
          加一个
        </Button>
      </div>

      {people.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
          还没有。加了之后，下面每一条消息就能从里面挑一个发言人。
        </p>
      ) : (
        <ul className="space-y-2">
          {people.map((person, index) => (
            <li key={person.id} className="flex items-center gap-2">
              <Input
                value={person.name}
                placeholder="名字"
                aria-label={`第 ${index + 1} 个说话的人的名字`}
                onChange={(event) =>
                  onChange(index, { name: event.target.value })
                }
                className="text-xs"
              />
              <Input
                value={person.avatar ?? ""}
                placeholder="头像地址（可留空）"
                aria-label={`第 ${index + 1} 个说话的人的头像地址`}
                onChange={(event) =>
                  onChange(index, {
                    // 空串在节点形状里等于「没有头像」—— 存 `""` 会让渲染件
                    // 走到「有头像但取不到」那条路上，画出一个空框。
                    avatar:
                      event.target.value.trim() === ""
                        ? undefined
                        : event.target.value,
                  })
                }
                className="text-xs"
              />

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`删掉${person.name === "" ? `第 ${index + 1} 个说话的人` : person.name}`}
                onClick={() => onRemove(index)}
                className="shrink-0 text-muted-foreground hover:text-destructive"
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 消息                                                                        */
/* -------------------------------------------------------------------------- */

/** 「没有发言人」在 Select 里的取值。它与 `ChatMessage.sender` 的空串是同一个。 */
const NOBODY = "__nobody__";

function Messages({
  messages,
  people,
  onChange,
  onMove,
  onRemove,
  onAdd,
}: {
  messages: readonly ChatMessage[];
  people: readonly ChatParticipant[];
  onChange: (index: number, patch: Partial<ChatMessage>) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (index: number) => void;
  onAdd: (after?: number) => void;
}) {
  /*
    ⚠️ 发言人的选项里**含「没有发言人」**那一个。

    它是真实存在的一种数据：老文档里「没有冒号的那一整行」解析出来就是这样
    （见 `chat-script.ts`），而删掉一个参与者之后引用他的消息也落到这里。
    不给这个选项的话，那几条消息在编辑器里会显示成一个认不出的名字 ——
    看得见、改不动。
  */
  const items = [
    { value: NOBODY, label: "（没有发言人）" },
    ...people
      .filter((person) => person.name.trim() !== "")
      .map((person) => ({ value: person.id, label: person.name })),
  ];

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <Label className="text-xs font-normal text-muted-foreground">对话</Label>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[11px]"
          onClick={() => onAdd()}
        >
          <PlusIcon className="size-3" />
          加一句
        </Button>
      </div>

      {messages.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
          还没有内容。加一句之后，每一句都能单独调顺序。
        </p>
      ) : (
        <ol className="space-y-2">
          {messages.map((message, index) => (
            <li key={message.id} className="flex items-start gap-2">
              <Select
                value={message.sender === "" ? NOBODY : message.sender}
                onValueChange={(next) =>
                  onChange(index, {
                    sender: next === null || next === NOBODY ? "" : next,
                  })
                }
                items={items}
              >
                <SelectTrigger
                  className="w-32 shrink-0 text-xs"
                  aria-label={`第 ${index + 1} 句的发言人`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Textarea
                value={message.content}
                rows={2}
                placeholder="这一句说什么"
                aria-label={`第 ${index + 1} 句的内容`}
                onChange={(event) =>
                  onChange(index, { content: event.target.value })
                }
                className="min-h-0 flex-1 resize-y text-xs"
              />

              <div className="flex shrink-0 flex-col">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`把第 ${index + 1} 句往上挪`}
                  disabled={index === 0}
                  onClick={() => onMove(index, -1)}
                  className="text-muted-foreground"
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`把第 ${index + 1} 句往下挪`}
                  disabled={index === messages.length - 1}
                  onClick={() => onMove(index, 1)}
                  className="text-muted-foreground"
                >
                  <ArrowDownIcon />
                </Button>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`删掉第 ${index + 1} 句`}
                onClick={() => onRemove(index)}
                className="shrink-0 text-muted-foreground hover:text-destructive"
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ol>
      )}

      {messages.length > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[11px] text-muted-foreground"
          onClick={() => onAdd(messages.length - 1)}
        >
          <PlusIcon className="size-3" />
          在末尾再加一句
        </Button>
      ) : null}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 批量粘贴                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 把一段「一行一句」的文字读进来，填满上面那两栏。
 *
 * ⚠️ 它**替换**而不是追加。

  追加看起来更安全，但结果是「粘了一次、又粘一次」变成两份连在一起，而作者要的
  多半是「刚才那份不对，换一份」。替换之后撤销的办法是**再粘一次旧的** —— 而
  这个弹窗里没有撤销，所以把语义定成替换、并在这里写明，比给一个含糊的追加好。

  📌 解析用的是 `chat-script.ts` 里那一对函数 —— 与「导出对话」那条路是同一份。
  自己再写一遍解析的话，两边认的写法迟早不一样，而作者会以为是粘贴坏了。
 */
function PasteIn({
  draft,
  onApply,
}: {
  draft: ChatDraft;
  onApply: (next: ChatDraft) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");

  function apply() {
    const parsed = chatFromScript(text);
    if (parsed.messages.length === 0) return;

    /*
      ⚠️ 解析出来的参与者 id 是**他们的名字**（`chatFromScript` 就是这么定的），
      而这里已经有的那些用的是 `p1` 之类。直接塞进去会让同一个人的 id 有两套，
      于是「发言人」那个下拉会多出一个重名的选项，而消息指向哪一个全看运气。

      所以按**名字**对一次：已经有的沿用它的 id，没有的才新建。名字是这两条路
      之间唯一可靠的共同点。
    */
    const idByName = new Map(
      draft.participants
        .filter((person) => person.name.trim() !== "")
        .map((person) => [person.name.trim(), person.id]),
    );

    let next = draft.participants.length;

    const participants = [...draft.participants];

    for (const person of parsed.participants) {
      if (idByName.has(person.name)) continue;

      const id = `p${next}`;
      next += 1;
      idByName.set(person.name, id);
      participants.push({ ...person, id });
    }

    onApply({
      participants,
      messages: parsed.messages.map((message) => ({
        ...message,
        sender: idByName.get(message.sender) ?? "",
      })),
    });

    setText("");
    setOpen(false);
  }

  return (
    <section className="space-y-3 border-t border-border/60 pt-5">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ClipboardPasteIcon className="size-3.5" />
        批量粘贴一段对话
      </button>

      {open ? (
        <div className="space-y-2">
          <Textarea
            value={text}
            rows={5}
            autoFocus
            placeholder={"甲：这个模块加载不上去\n乙：dmesg 里报什么"}
            aria-label="批量粘贴的对话"
            onChange={(event) => setText(event.target.value)}
            className="text-xs"
          />

          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              一行一句，用冒号分开。读进来会替换上面那两栏，不是追加。
            </p>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={text.trim() === ""}
              onClick={apply}
            >
              读进来
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * 已有 id 里最大的那个序号。
 *
 * ⚠️ 认不出的 id（作者手工改过、或者从别处搬来的）**跳过**，不当成 0。
 * 拿它去算的话，计数器会从 0 重新开始，于是新加的那一行与已有的某一行撞 id ——
 * 而撞了之后 React 会把两条当成同一条，编辑其中一行会同时改到另一行。
 */
function highestIndex(
  items: readonly { id: string }[],
  prefix: string,
): number {
  let highest = 0;

  for (const item of items) {
    if (!item.id.startsWith(prefix)) continue;

    const rest = item.id.slice(prefix.length);
    if (!/^\d+$/.test(rest)) continue;

    highest = Math.max(highest, Number(rest));
  }

  return highest;
}
