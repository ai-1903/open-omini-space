"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { setCommentHiddenAction } from "@/lib/actions/comments";

/**
 * 我的评论：一条一行，可以藏起来、也可以放回去。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 「隐藏」的对外效果是「等同删除」
 * ══════════════════════════════════════════════════════════════════════════
 * 服务端那条判据落在 `publiclyReadable()` 上，文章页的主列表与评论计数都从它走。
 * 所以藏起来之后那条评论在别人那里没了、计数里也少了；而**他自己还看得见**，
 * 也放得回去 —— 那一页不过滤这一列，正是为了这一点。
 *
 * 站主与管理员也看得见（他要能处理投诉）。
 *
 * 所以界面上的话可以说死：**「已隐藏，别人看不到」是真的。**
 *
 * ── ⚠️ 一处要写清的分工 ──────────────────────────────────────────────────
 * **主页那份取数不分视角** —— 本人看自己的主页也看不到藏起来的那些。也就是说
 * 「我藏起来的那条评论去哪了」这个问题**只有这一页答得了**。所以这一页要把它
 * 说清楚，否则人会以为评论丢了。
 */
export type MyCommentItem = {
  id: string;
  /** 已锁定的那些是空串 —— 服务层抹掉的，见 `listMyComments`。 */
  content: string;
  hiddenByAuthor: boolean;
  /** 它挂在哪。目标是文章给地址，是瞬息就没有地址（瞬息没有 slug）。 */
  target: { label: string; href: string | null };
  createdAt: string;
};

export function MyCommentsPanel({ comments }: { comments: MyCommentItem[] }) {
  const [items, setItems] = React.useState(comments);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  async function toggle(id: string, hidden: boolean): Promise<void> {
    setBusy(id);
    setMessage(null);

    const result = await setCommentHiddenAction({ commentId: id, hidden });

    setBusy(null);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    /*
      ⚠️ 就地把这一行改掉，**不重取整页**。

      服务端那边已经 `revalidatePath` 了，但这一页的数据是「我自己的评论」——
      藏起一条不会让别的行发生变化。就地改省掉一次往返，而人按的是那一行上的按钮。
    */
    setItems((current) =>
      current.map((item) =>
        item.id === id ? { ...item, hiddenByAuthor: result.data.hidden } : item,
      ),
    );
  }

  if (items.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border/70 p-6 text-center text-sm text-muted-foreground">
        你还没有发过评论。
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-muted-foreground">
        隐藏之后别人看不到这条评论，文章的评论计数也不再算它。你自己仍然看得到，
        随时可以放回去。
      </p>

      {message !== null ? (
        <p className="text-sm text-destructive">{message}</p>
      ) : null}

      <ul className="space-y-3">
        {items.map((item) => (
          <li
            key={item.id}
            className="rounded-xl border border-border/70 px-4 py-3"
          >
            <p className="text-sm leading-relaxed">
              {item.content.trim() === "" ? (
                <span className="text-muted-foreground">
                  这条评论的正文已被隐藏。
                </span>
              ) : (
                item.content
              )}
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>
                发在
                {item.target.href === null ? (
                  `「${item.target.label}」`
                ) : (
                  <a
                    href={item.target.href}
                    className="underline underline-offset-2 hover:no-underline"
                  >
                    {item.target.label}
                  </a>
                )}
              </span>
              <span>·</span>
              <span>{item.createdAt.slice(0, 10)}</span>

              {item.hiddenByAuthor ? (
                <span className="ml-auto inline-flex items-center gap-1 text-foreground">
                  <EyeOffIcon aria-hidden className="size-3.5" />
                  已隐藏
                </span>
              ) : null}

              <Button
                size="sm"
                variant="ghost"
                className={item.hiddenByAuthor ? "ml-auto" : undefined}
                disabled={busy === item.id}
                onClick={() => void toggle(item.id, !item.hiddenByAuthor)}
              >
                {item.hiddenByAuthor ? (
                  <>
                    <EyeIcon aria-hidden className="size-3.5" />
                    放回去
                  </>
                ) : (
                  <>
                    <EyeOffIcon aria-hidden className="size-3.5" />
                    隐藏
                  </>
                )}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
