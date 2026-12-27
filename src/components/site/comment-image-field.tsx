"use client";

import { ImagePlusIcon, Loader2Icon, XIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  removeCommentImageAction,
  uploadCommentImageAction,
} from "@/lib/actions/comments";
import { MAX_COMMENT_IMAGES } from "@/lib/settings/comments";

/**
 * 评论配图的上传与移除。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  图片是附件，不是正文里的一段 Markdown
 * ══════════════════════════════════════════════════════════════════════════
 * 上传成功后这里做的不是「往正文里插一句 `![](地址)`」，而是把图片登记进一份清单，提交
 * 时随表单一起送出去。两个原因：
 *
 *   1. 评论正文的 Markdown 白名单**不放行 `img`**（见 `markdown.tsx`）。放行它等于把
 *      外链图片、图床和读者 IP 泄露一起请进来。
 *   2. 附件与正文分开之后，「这条评论有几张图、按什么顺序」由一个外键说了算，而不是由
 *      正文里一段随时可能被编辑坏的地址决定。
 *
 * ── 移除是真删 ──────────────────────────────────────────────────────────
 * 点移除会把媒体行与磁盘上的文件一起去掉（见 `removeCommentImageAction` 的说明）。
 * 所以这个操作**不需要二次确认**：它发生在提交之前，图片还只是一个待用的附件，而「我
 * 不要这张了」的意图是明确的 —— 为它弹一个确认框，只是在给一个可撤销的动作加摩擦。
 *
 * ── 顺序就是提交顺序 ────────────────────────────────────────────────────
 * 下面的隐藏输入按数组顺序渲染，而 `formData.getAll("mediaIds")` 的输出顺序就是它们在
 * DOM 里的顺序。所以「作者排图的顺序」不需要额外记录 —— 它就是渲染顺序。
 */
export type CommentImageItem = { id: string; url: string };

export function CommentImageField({
  value,
  onChange,
  canUpload,
  maxLabel,
}: {
  value: CommentImageItem[];
  onChange: (next: CommentImageItem[]) => void;
  /** 未登录时为 false：上传要求登录（见 `uploadCommentImageAction`）。 */
  canUpload: boolean;
  /** 上限的人话写法（「5 MB」），来自设置。 */
  maxLabel: string;
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const remaining = MAX_COMMENT_IMAGES - value.length;

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;

    setBusy(true);
    setError(null);

    const next = [...value];
    /*
      逐张上传，而不是一次提交多张。

      既有的上传动作一次只收一个文件，而让它支持多选要改的是那条**站主用的**路径。
      这里循环调用不会有问题：序列化反而比并发更合适 —— 顺序就是最终的排列顺序，而并发
      完成次序不定，就得再补一套「按什么排」的逻辑。
    */
    for (const file of Array.from(files).slice(0, remaining)) {
      const formData = new FormData();
      formData.set("file", file);

      const result = await uploadCommentImageAction(formData);

      if (!result.ok) {
        setError(result.message);
        break;
      }

      next.push(result.data);
    }

    onChange(next);
    setBusy(false);

    // 清空 input，否则再选**同一张**图片不会触发 change，看起来像按钮失灵。
    if (inputRef.current) inputRef.current.value = "";
  }

  async function handleRemove(id: string) {
    setBusy(true);
    setError(null);

    const result = await removeCommentImageAction(id);

    if (result.ok) {
      onChange(value.filter((item) => item.id !== id));
    } else {
      setError(result.message);
    }

    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2">
      {/* 缩略图按上传顺序排列 —— 与提交后的呈现顺序一致。 */}
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {value.map((item) => (
            <li key={item.id} className="relative">
              {/*
                用户自己刚传的图，地址是本站生成的，所以原生 `<img>` 够用 —— 与顶栏头像
                同一条理由。这里也不该有 `next/image` 的尺寸优化：它会给每张图生成一层
                包装与占位，而这是一个 64px 的预览格。
              */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.url}
                alt=""
                className="size-16 rounded-lg border border-border/60 object-cover"
              />
              <button
                type="button"
                onClick={() => handleRemove(item.id)}
                disabled={busy}
                aria-label="移除这张图片"
                className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {/*
        提交时带出去的那串 id。渲染在 DOM 里的顺序就是 `getAll` 的顺序。
      */}
      {value.map((item) => (
        <input key={item.id} type="hidden" name="mediaIds" value={item.id} />
      ))}

      {canUpload ? (
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            multiple
            hidden
            onChange={(event) => void handleFiles(event.target.files)}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground"
            disabled={busy || remaining <= 0}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <ImagePlusIcon className="size-3.5" aria-hidden />
            )}
            上传图片
          </Button>
          <span className="text-xs text-muted-foreground">
            {remaining > 0
              ? `最多 ${MAX_COMMENT_IMAGES} 张，每张不超过 ${maxLabel}`
              : `已达上限 ${MAX_COMMENT_IMAGES} 张`}
          </span>
        </div>
      ) : null}

      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
