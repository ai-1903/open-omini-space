import type { Media } from "@/lib/db/schema";

/**
 * 外链载入的结果怎么落到界面状态上。纯函数，因此判据可以逐条钉住。
 *
 * 最要紧的一条：失败不算载入成功，也就不能置为已选。该判断此前写在组件里，只能
 * 靠读源码确认；抽到本模块之后，探针能直接断言「失败时 select 恒为 false」。
 *
 * 服务端不联网探测可达性，因此 `error` 只覆盖校验与登记失败（例如地址形状不合法、
 * 目标分类不存在）。图片能不能显示要等浏览器加载，属另一件事。
 */
export type ExternalLoadResult =
  | { ok: true; data: { media: Media } }
  | { ok: false; message: string };

export type ExternalLoadState =
  | { status: "ok"; media: Media; select: boolean }
  | { status: "error"; message: string; select: false };

export function resolveExternalLoad(
  result: ExternalLoadResult,
  options: { multiple: boolean },
): ExternalLoadState {
  if (!result.ok) {
    return { status: "error", message: result.message, select: false };
  }

  /*
    多选时只把新行放进网格，不替作者做选择；单选时「载入完即选中」是唯一说得通的
    默认，与上传完直接选中同一条理由。
  */
  return {
    status: "ok",
    media: result.data.media,
    select: !options.multiple,
  };
}
