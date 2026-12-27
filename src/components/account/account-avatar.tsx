"use client";

import { CameraIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/feedback/drawer";
import { removeAvatarAction, uploadAvatarAction } from "@/lib/actions/auth";
import { useMediaUrl } from "@/lib/media/url";

/**
 * 用户中心左栏那个头像，以及换它、去掉它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  上传上限与格式**从服务端读**，不在这里写死
 * ══════════════════════════════════════════════════════════════════════════
 * 站主在「设置 - 文件 - 媒体管理」里能改头像那一档的格式与上限。界面上那句话
 * 自己写一个「不超过 2 MB」的话，站主改成 5 MB 之后，界面说的与服务器判的就
 * 不是一回事 —— 而那种不一致只在有人改过设置之后才出现，本地看不出来。
 *
 * `accept` 同理。写 `image/*` 是个看着更宽松、实际更差的选择：用户能选中一张
 * SVG 或一个 GIF，然后在提交那一刻被服务器拒掉，而他不知道为什么。
 *
 * ── 为什么成功之后要 refresh ────────────────────────────────────────────
 * 头像出现在页头、评论区、公开主页好几处，那些都是服务端渲染的。不刷新的话，
 * 用户会看到「明明传上去了，怎么还是旧的」。
 *
 * ── 为什么走抽屉而不是就地摆一个 input ──────────────────────────────────
 * 左栏那一格只有 48 像素宽。把文件选择与两个按钮全塞在那里，会把整条左栏挤变形。
 * 抽屉里可以说清楚格式与上限，也可以把「移除」放在离「更换」足够远的地方 ——
 * 这两个动作一个可逆一个不可逆，挨着摆容易点错。
 */
export function AccountAvatar({
  avatarUrl,
  nickname,
  hint,
}: {
  avatarUrl: string | null;
  nickname: string;
  hint: {
    /** 那句给用户看的格式与上限说明。 */
    text: string;
    /** 喂给 `input` 的 `accept`。 */
    accept: string[];
    /** 上限，字节。提交前先用它拦一道。 */
    maxBytes: number;
    /** 上限的写法，例如「2 MB」。 */
    maxLabel: string;
  };
}) {
  const router = useRouter();

  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<string | null>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [current, setCurrent] = React.useState(avatarUrl);

  /*
    预览图那一条 object URL 要收回来。

    ⚠️ 用 effect 而不是在 onChange 里 revoke：换第二张图时，上一张的 URL 在那一刻
    还被 <img> 用着，就地 revoke 会让画面闪一下空白。effect 的清理函数在**替换之后**
    才跑，时序正好。
  */
  React.useEffect(() => {
    return () => {
      if (preview !== null) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function pick(event: React.ChangeEvent<HTMLInputElement>): void {
    const chosen = event.target.files?.[0] ?? null;

    setMessage(null);

    if (chosen === null) {
      setFile(null);
      setPreview(null);
      return;
    }

    /*
      大小先在本地拦一道。

      ⚠️ 这是**提示**不是把关：真正的上限在服务端（`saveAvatar`）。本地拦一道只是
      为了让用户不必等一次上传往返才知道文件太大 —— 而那一趟在慢网络上是几秒钟。
    */
    if (chosen.size > hint.maxBytes) {
      setFile(null);
      setPreview(null);
      setMessage(`文件不得超过 ${hint.maxLabel}。`);
      return;
    }

    setFile(chosen);
    setPreview(URL.createObjectURL(chosen));
  }

  async function save(): Promise<void> {
    if (file === null) return;

    setBusy(true);
    setMessage(null);

    const formData = new FormData();
    formData.append("avatar", file);

    const result = await uploadAvatarAction(formData);

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    setCurrent(result.data.avatarUrl);
    close();
    router.refresh();
  }

  async function remove(): Promise<void> {
    setBusy(true);
    setMessage(null);

    const result = await removeAvatarAction();

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    setCurrent(null);
    close();
    router.refresh();
  }

  function close(): void {
    setOpen(false);
    setFile(null);
    setPreview(null);
    setMessage(null);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="更改头像"
        className="group relative block size-12 shrink-0 overflow-hidden rounded-full"
      >
        <Avatar url={current} nickname={nickname} />

        {/*
          悬停时浮出来的那一层。它只是**提示这里能点** —— 不用它承载文字，因为
          48 像素放不下任何一句完整的话。
        */}
        <span className="absolute inset-0 grid place-items-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
          <CameraIcon aria-hidden className="size-4 text-white" />
        </span>
      </button>

      <Drawer
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title="头像"
        description={hint.text}
        width="sm"
      >
        <div className="space-y-5">
          <div className="flex items-center gap-4">
            <span className="size-16 shrink-0 overflow-hidden rounded-full">
              <Avatar url={preview ?? current} nickname={nickname} />
            </span>

            <label className="inline-flex cursor-pointer items-center rounded-md border border-input px-3 py-2 text-sm transition-colors hover:bg-muted">
              选择图片
              <input
                type="file"
                accept={hint.accept.join(",")}
                onChange={pick}
                className="sr-only"
              />
            </label>
          </div>

          {file !== null ? (
            <p className="truncate text-xs text-muted-foreground">
              {file.name}
            </p>
          ) : null}

          {message !== null ? (
            <p className="text-sm text-destructive">{message}</p>
          ) : null}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button disabled={busy || file === null} onClick={() => void save()}>
              {busy ? "正在上传…" : "保存"}
            </Button>

            <Button variant="ghost" onClick={close}>
              取消
            </Button>

            {current === null ? null : (
              /*
                ⚠️「移除」放在最右边并带一个图标，与「保存」隔开。

                这两个动作挨着摆很容易点错，而其中一个是不可逆的 —— 头像删掉之后
                只能重新传一张。
              */
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void remove()}
                className="ml-auto text-destructive hover:text-destructive"
              >
                <Trash2Icon aria-hidden data-icon="inline-start" />
                删除头像
              </Button>
            )}
          </div>
        </div>
      </Drawer>
    </>
  );
}

/**
 * 圆的那个头像。没有图时退回首字母。
 *
 * ⚠️ 用 `next/image` 之外的 `<img>`：头像由用户上传、尺寸不定，而 `next/image`
 * 要的是配置好的远程模式或本地路径。这里用 `object-cover` 把任意宽高比裁成方的，
 * 与公开主页那一处保持同一个形状。
 */
function Avatar({
  url,
  nickname,
}: {
  url: string | null;
  nickname: string;
}) {
  const resolved = useMediaUrl(url);

  if (url === null) {
    return (
      <span
        aria-hidden
        className="grid size-full place-items-center bg-muted text-base font-medium"
      >
        {nickname.slice(0, 1)}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={resolved}
      alt=""
      className="size-full bg-muted object-cover"
      draggable={false}
    />
  );
}
