"use client";

import { useModal } from "@/components/feedback/modal";
import { OSS_PILL_CLASS } from "@/components/dashboard/oss-pill";

/**
 * 协议按钮：点开一个大型弹窗看协议全文。
 *
 * 只有「不在公开协议表里」的走到本组件（见 lib/legal/oss.ts）。表里的协议有官方站点
 * 可跳，由页面直接渲染成一个外链 —— 外链不需要脚本，也就没有本组件。
 *
 * 弹窗用 lg：协议原文是整页篇幅的东西，sm 尺寸只够放一句问题。content 里给一段
 * 等宽文本并保留换行 —— 协议的行文与缩进本身有意义，重排会读错。
 *
 * 关闭只留一个主要按钮：本档没有任何要做的决定，多一个「取消」反而让人以为自己在
 * 选择什么。
 */
export function OssLicenseButton({
  license,
  text,
  packageName,
}: {
  /** 协议名。没有标注协议名的传「未标注」。 */
  license: string;
  /** 协议原文。空串表示包里没有附。 */
  text: string;
  /** 哪个包的协议。只进 aria-label，不显示。 */
  packageName: string;
}) {
  const modal = useModal();

  const open = () => {
    void modal.open({
      size: "lg",
      variant: "info",
      title: license,
      description:
        text === ""
          ? "这个包没有附带协议原文，需要人工到项目地址核对。"
          : "以下为协议原文。",
      content: (
        <pre className="max-h-[60dvh] overflow-auto text-[11px] leading-relaxed whitespace-pre-wrap">
          {text}
        </pre>
      ),
      primaryLabel: "关闭",
    });
  };

  return (
    <button
      type="button"
      onClick={open}
      aria-label={`${packageName} 的协议全文`}
      className={OSS_PILL_CLASS}
    >
      {license}
    </button>
  );
}
