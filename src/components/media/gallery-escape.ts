/**
 * 媒体图库里按下 Escape、或点击面板之外时，收起哪一层。
 *
 * 纯函数，组件与探针读同一处。位置选择盖在图库之上，因此浮层开着时先收回浮层，站主
 * 刚选好的文件留着；浮层不在时才关闭图库本身。两种退出方式共用本判据，避免一处
 * 逐层退出、另一处一次关两层。
 */

/** 该收起的层。 */
export type GalleryLayerToClose = "picker" | "gallery";

/** 收哪一层。`pickerOpen` 为真时收浮层，否则关图库。 */
export function resolveGalleryLayer(pickerOpen: boolean): GalleryLayerToClose {
  return pickerOpen ? "picker" : "gallery";
}
