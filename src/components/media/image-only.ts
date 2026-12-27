/**
 * 图片选择器的 mime 判据。
 *
 * 图片位（封面、图标、相册格）只接受有画面比例的图片。音频在
 * `lib/media-kind.ts` 里归为文件一类，视频虽然算媒体但无图片位需要的比例，
 * 两者都不进入图片选择器。判据取 mime 前缀，与 `isMediaMime` 的取向一致：
 * 新的图片格式不必改代码。
 */
export function isImageMime(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith("image/")
}
