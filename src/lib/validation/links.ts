import { z } from "zod";

/**
 * 结构化设置里用到的地址形状。
 *
 * 单独一个模块，因为多种设置项都要用：背景的图片、社交项的图标、页脚与导航栏的链接、
 * 首页 Hero 的媒体。这些规则本来只长在 `background.ts` 里，被第二处需要时再抄一遍
 * 就等于有了两份会各自漂移的白名单。
 *
 * ── 为什么是白名单 ──────────────────────────────────────────────────────
 * 下面两个 schema 都只承认少数几个开头，而不是去列举已知的坏协议。黑名单写法总会
 * 漏掉下一个 —— `javascript:`、`data:`、`vbscript:`、`blob:` … 而白名单只要不写
 * 进去就自动被挡在外面。
 */

/**
 * 造一个「站内路径或 http(s) 完整地址」的 schema。
 *
 * 用工厂而不是把规则抄两遍：规则本身一模一样，区别只有报错时那个名词 —— 「图片地址
 * 需要是…」和「媒体地址需要是…」。为此复制六行校验逻辑，就等于给自己留了两个以后
 * 会不一致的白名单。
 */
function externalSrcSchema(noun: string) {
  return z
    .string()
    .trim()
    .min(1, `请填写${noun}。`)
    .refine(
      (value) => value.startsWith("/") || /^https?:\/\//i.test(value),
      `${noun}需要是站内路径（以 / 开头）或 http(s) 开头的完整地址。`,
    );
}

/**
 * 图片地址。
 *
 * 用于背景图、自定义社交图标与视频封面。它们最终都会进 `<img src>` / 内联样式的
 * `url()`，所以 `data:` 也一并拒掉 —— 一个能塞任意载荷的 `data:` URL 在这里没有
 * 任何正当用途。
 */
export const imageSrcSchema = externalSrcSchema("图片地址");

/**
 * 媒体地址：Hero 的图片或视频。
 *
 * 规则与图片地址完全相同（站内路径或 http(s)），只是报错时说的是「媒体」。这里刻意
 * **不**按扩展名限制容器格式 —— 那样会拒掉 CDN 上那种带查询串、没有扩展名的地址，
 * 而真正负责格式把关的是上传通道（`services/site-assets.ts` 的类型白名单）。
 */
export const mediaSrcSchema = externalSrcSchema("媒体地址");

/**
 * 链接地址：站内路径、页面锚点、http(s)、`mailto:`、`tel:`。
 *
 * 比上面两个多放开三种，因为页脚与社交链接要能指向邮箱、电话和同页锚点。
 * 注意 `mailto:` 与 `tel:` 都带着完整的正则尾巴，而不是只认前缀 —— 只认前缀等于放行
 * `mailto:` 后面的任何东西，那正是要避免的。
 */
export const hrefSchema = z
  .string()
  .trim()
  .min(1, "请填写链接地址。")
  .refine(
    (value) =>
      value.startsWith("/") ||
      value.startsWith("#") ||
      /^https?:\/\//i.test(value) ||
      /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(value) ||
      /^tel:\+?[0-9()\-.\s]{3,}$/i.test(value),
    "链接需要是站内路径（/ 开头）、页面锚点（# 开头）、http(s) 完整地址，或 mailto: / tel: 链接。",
  );
