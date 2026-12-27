import { thumbHashToDataURL } from "thumbhash";

/**
 * 占位哈希（ThumbHash）的解码。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是什么，为什么不是那张 24px 的模糊图
 * ══════════════════════════════════════════════════════════════════════════
 * 入库时把整张图压成十来个 DCT 系数（约 25 字节，base64 之后三十来个字符），
 * 前端拿它**当场解出**一张极小的色块图。相比原先那张 24px 的 webp：
 *
 *   - **按构造就是平滑的**。24px 的图放大之后仍然留着画面的结构（一条地平线、
 *     一堵墙的边），看起来是一张糊掉的照片；ThumbHash 本来就没有高频信息可留，
 *     看起来是「这张图的颜色先到了」。
 *   - **没有文件、没有 URL、不需要签名**。它随 HTML 一起到达。
 *
 * ── 解码放在哪里 ────────────────────────────────────────────────────────
 * 在**用到它的那一侧**解，也就是浏览器。解出来的是一张 PNG 的 data URL ——
 * 把它放进 HTML 会让每一格的字节数翻好几倍，而这个字符串在服务端解一次之后
 * 还要经网络传下来。调用它的都是客户端组件。
 *
 * ── 它为什么安静地返回 `null` ───────────────────────────────────────────
 * 老照片没有这一列（它是在那些照片之后才加的）。所以「解不出来」是**预期内的
 * 一种正常状态**，不是异常：调用方拿 `null` 退回背景色就好。这里不抛 ——
 * 一张占位图解不开不该让整个相册崩掉，而 `thumbHashToDataURL` 遇到长度不对的
 * 输入是会抛的。
 */
export function thumbhashToDataUrl(hash: string | null): string | null {
  if (!hash) return null;

  try {
    /*
      `atob` 在浏览器与 Node 18+ 里都是全局的 —— 这个函数会在服务端预渲染客户端
      组件时被跑到一次，所以两边的可用性都要成立。
    */
    const binary = atob(hash);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.codePointAt(index) ?? 0;
    }

    return thumbHashToDataURL(bytes);
  } catch {
    return null;
  }
}
