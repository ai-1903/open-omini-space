"use client";

import { ImagePlusIcon, PlusIcon, XIcon } from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { MediaGalleryModal } from "@/components/media/media-gallery-modal";
import { ModalPresence } from "@/components/ui/modal-presence";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

/**
 * 一组图片地址，渲染成方形网格，可增可删。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  提交的是多个隐藏输入，不是一段 JSON
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `checkbox-list` 同一套约定：同一个 `name` 渲染多个隐藏输入，接收端用
 * `formData.getAll` 一次拿全。这比「把数组序列化进一个字段再在服务端解析」少一层会
 * 出错的地方 —— 后者要约定序列化格式，而格式一变就是数据迁移。
 *
 * **一个都没有时仍然渲染一个空值输入**，那个空哨兵不能省：不渲染任何输入的话，
 * 「用户把图都删光了」与「这一项压根没出现在表单里」（被 `visibleWhen` 藏起来，或者
 * 压根不是这一页的字段）在 `FormData` 里长得一模一样，而两者的正确处理完全相反 ——
 * 前者要清空已存的值，后者要把已存的值原样留着。
 *
 * ── 缩略图是 1:1，而前台的封面是 4:3 ────────────────────────────────────
 * 不是不一致：这里排的是「我有哪些图」，方形网格排得最密、也最容易一眼扫完；前台那边
 * 是「这一篇配哪张图」，按列表卡片的版面裁切。
 */
export function MediaListField({
  id,
  name,
  label,
  hint,
  value,
  maxItems,
  emptyHint,
  onChange,
}: {
  id: string;
  /** 表单字段名。每一项都会以这个名字渲染一个隐藏输入。 */
  name: string;
  label: string;
  hint?: string;
  value: readonly string[];
  maxItems?: number;
  /**
   * 一张都没有时，虚线框里那句话。
   *
   * 错误文案不在这里 —— 调用方（通用的 `Field`）在下面渲染它，见下面那段说明。
   */
  emptyHint: string;
  onChange: (value: string[]) => void;
}) {
  const modal = useModal();

  const [pickerOpen, setPickerOpen] = React.useState(false);

  const full = maxItems !== undefined && value.length >= maxItems;

  function add(url: string) {
    // 同一张图加两次没有意义，网格里出现两格一样的图只会让人以为哪里出了问题。
    if (value.includes(url)) return;
    onChange([...value, url]);
  }

  /**
   * 移除一张。
   *
   * ── 删掉最后一张为什么要问一句 ──────────────────────────────────────────
   * 不是因为「少了一张图」，而是因为**另一个设置项会因此失效**：无封面占位选了
   * 「使用预设图」时，这一项为空是不允许保存的（见注册表的 `requiredWhen`）。删掉
   * 最后一张会让人在下次保存时撞上一句他此刻看不出原因的错误，所以先说清楚。
   *
   * 这里**不**顺手把那个设置项改掉。两个设置项各有各的归属：这一项是一份图片库，
   * 那一项是「怎么显示」；在编辑图片库时顺手改掉显示方式，等于让一次与它无关的操作
   * 产生它没声明的副作用。提示里说清两条出路，由人自己选。
   */
  async function remove(url: string) {
    if (value.length > 1) {
      onChange(value.filter((item) => item !== url));
      return;
    }

    const confirmed = await modal.confirm({
      variant: "warning",
      title: "移除最后一张预设封面？",
      description:
        "「无封面占位」若仍选择「使用预设图」将无法保存，需改选其他项，或再添加一张。",
      primaryLabel: "移除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    onChange([]);
  }

  return (
    <div className="space-y-3">
      <div>
        {/*
          标签指向「添加」按钮：这一项没有一个可以把标签挂上去的输入框（值是若干个隐藏
          输入，它们不可聚焦）。指向那个按钮既是一次真实的关联，也让点标签这件事有结果。
        */}
        <Label htmlFor={`${id}-add`}>{label}</Label>
        {hint ? (
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </div>

      {/* 值的载体。空值哨兵见文件头。 */}
      {value.length === 0 ? (
        <input type="hidden" name={name} value="" />
      ) : (
        value.map((url) => (
          <input key={url} type="hidden" name={name} value={url} />
        ))
      )}

      {/*
        这里**不**写 `aria-invalid`：它是给可聚焦控件的，而 `role="group"` 不在其列
        （照写会被 a11y 规则拦下，也确实不生效）。这一项的错误由调用方在下面渲染成
        一段文字，那本来就比一个挂在容器上的属性更读得出来。
      */}
      <div
        role="group"
        aria-label={label}
        className="space-y-3 rounded-lg bg-muted/30 p-3"
      >
        {value.length === 0 ? (
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="flex w-full flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-4 py-8 text-center transition-colors hover:bg-muted/40"
          >
            <ImagePlusIcon className="size-4 text-muted-foreground" />
            <span className="text-xs text-muted-foreground">{emptyHint}</span>
          </button>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {value.map((url) => (
              <li key={url} className="group relative">
                {/*
                  `alt=""` 是刻意的：这张图的内容由站主自己知道，而它旁边就是一个移除
                  按钮 —— 给它一段描述性文字反而会让读屏用户听两遍。
                */}
                {/* eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生 */}
                <img
                  src={url}
                  alt=""
                  className="aspect-square w-full rounded-lg border border-border/70 object-cover"
                />

                {/*
                  移除按钮悬停才出现。`focus-visible` 也让它出现 —— 只用键盘操作的人
                  拿不到 hover，而这是这一格唯一能做的事。
                */}
                <button
                  type="button"
                  aria-label="移除这张图片"
                  onClick={() => void remove(url)}
                  className="absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-card/85 text-muted-foreground opacity-0 backdrop-blur transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-destructive"
                >
                  <XIcon className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {maxItems === undefined
              ? `共 ${value.length} 张。`
              : `共 ${value.length} 张，上限 ${maxItems} 张。`}
          </p>
          <Button
            id={`${id}-add`}
            type="button"
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => setPickerOpen(true)}
          >
            <PlusIcon />
            添加
          </Button>
        </div>
      </div>

      {/* 外面这层托住退场 —— 见 components/ui/modal-presence.tsx。 */}
      <ModalPresence>
        {pickerOpen ? (
          /*
            不给首屏数据：设置页在打开图库之前不该先查一次相册，而图库自己会拉第一页。
            这里传的文件归「相册」，与文章编辑器里那个用的是同一条上传通道。
          */
          <MediaGalleryModal
            collectionLabel="相册"
            imagesOnly
            onPick={(media) => {
              setPickerOpen(false);
              add(media.url);
            }}
            onClose={() => setPickerOpen(false)}
          />
        ) : null}
      </ModalPresence>
    </div>
  );
}
