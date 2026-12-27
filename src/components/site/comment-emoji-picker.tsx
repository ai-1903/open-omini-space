"use client";

import { SmileIcon } from "lucide-react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import {
  COMMON_EMOJI,
  KAOMOJI,
  KAOMOJI_BUTTON_LABEL,
} from "@/lib/comment-emoji";
import { cn } from "@/lib/utils";

/**
 * 表情与颜文字的选择面板。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是浮层，而不是就地展开
 * ══════════════════════════════════════════════════════════════════════════
 * 第一版做成就地展开（点一下，网格插在输入框下面）。它有一个不能接受的代价：**它会挤压
 * 评论框本身**。点一次表情，整个表单往下长了二百多像素，而取消之后又缩回去 —— 而这两
 * 跳都发生在输入框**下面**，所以正文的位置会跟着动。正在挑表情的人，眼睛看着的是弹出
 * 的那一格，而输入框在他视线外跳了一次。
 *
 * 浮层不参与文档流，所以打开与关闭都不改变任何东西的位置。这是它在这里唯一需要的性质，
 * 也是它值得多带来一层 portal 与定位逻辑的理由。
 *
 * ── 两个按钮各自一个浮层，而不是一个浮层两块内容 ────────────────────────
 * 每个按钮的浮层里只有它自己那组，点开就是答案 —— 不需要先在一个浮层里再切一次标签。
 * 代价是两份几乎一样的 JSX，而它换来的是「点哪个按钮出哪组东西」这个不用解释的对应。
 *
 * ── 选完不关闭 ──────────────────────────────────────────────────────────
 * 连插两个表情是常事。每插一个就收起浮层，等于强迫人再点一次按钮 —— 而那个按钮正是
 * 唯一能重新打开的入口。关闭靠点空白处或再点一次按钮（Popover 自带）。
 */
export function CommentEmojiPicker({
  onPick,
}: {
  /** 收到一段要插入的文本。调用方负责插入到光标处。 */
  onPick: (text: string) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground"
            >
              <SmileIcon className="size-3.5" aria-hidden />
              Emoji
            </Button>
          }
        />
        <PopoverContent side="top" className="w-auto max-w-[min(22rem,90vw)] p-2">
          <div className="grid grid-cols-8 gap-0.5 sm:grid-cols-10">
            {COMMON_EMOJI.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => onPick(item)}
                className="rounded-md py-1 text-center text-lg transition-colors hover:bg-muted"
              >
                {item}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              /*
                按钮的字就是它自己：一个写着「颜文字」的按钮不如一个本身就是颜文字的
                按钮更说明它是干什么的。那个字符串来自 `lib/comment-emoji.ts`，与面板里
                的清单放在一起 —— 它本来就是那条清单的第一个样本。
              */
              aria-label="颜文字"
              className="h-7 px-2 font-mono text-xs text-muted-foreground"
            >
              {KAOMOJI_BUTTON_LABEL}
            </Button>
          }
        />
        <PopoverContent side="top" className="w-auto max-w-[min(26rem,90vw)] p-2">
          <div className={cn("grid grid-cols-3 gap-0.5 sm:grid-cols-4")}>
            {KAOMOJI.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => onPick(item)}
                className="rounded-md px-1 py-1 text-center font-mono text-[11px] whitespace-nowrap transition-colors hover:bg-muted"
              >
                {item}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
