/**
 * SVG 内容检查。
 *
 * 单独一个模块而不是长在 `services/site-assets.ts` 里，有两个理由：那里带
 * `server-only`，纯 Node 脚本一 import 就崩，于是这段判定完全没有办法单独测；而它做的
 * 本来就是校验 —— 与 `links.ts` 那几张地址白名单是同一类东西，只是查的不是类型而是
 * 文件内容。
 *
 * ── 它在防线里的位置 ────────────────────────────────────────────────────
 * 这是**第二道**。真正兜底的是 `next.config.ts` 给 `/uploads/:path*` 下发的
 * `Content-Security-Policy: sandbox` —— 浏览器强制执行，绕过不了一个内容扫描器可能
 * 漏掉的写法。
 *
 * 这一层的价值在于：把「上传了一个含脚本的文件」变成一条上传时立刻可见的错误，而不是
 * 一个躺在服务器上、等谁去直接访问才发作的隐患。
 *
 * 因此下面用可读性优先的块列表，不追求穷尽 —— 穷尽本来就做不到，策略上也不该由它
 * 承担。
 */

/**
 * 不该出现在 SVG 里的构造。
 *
 * 每一条对应一种真实的执行或外联路径，而不是「看着可疑」。
 *
 * `<style>` 与内联 `style="…"` **不在**其中：它们是正常 SVG 的组成部分，且在
 * `sandbox` 之下不构成脚本执行面。
 */
const SVG_REJECTIONS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /<\s*script\b/i, label: "内嵌脚本" },
  { pattern: /<\s*foreignObject\b/i, label: "foreignObject 元素" },
  { pattern: /<\s*(iframe|embed|object|audio|video)\b/i, label: "外部内容元素" },
  // 用 `{3,}` 而不是 `\w+`：两个字母的尾巴会误伤文本节点里的「only =」这类词，
  // 三个以上才稳定对应 onerror / onload / onclick。
  { pattern: /\son[a-z]{3,}\s*=/i, label: "内联事件处理器" },
  { pattern: /javascript:/i, label: "javascript: 地址" },
  /*
    只挡实体声明，不挡 DOCTYPE。

    从 Illustrator、Figma 一类软件导出的 SVG 常带
    `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" …>`，它是无害的，挡掉会拒收大量
    正常文件。而 `<!ENTITY` 才是 XXE 与「十亿笑声」那类实体展开攻击的入口。
  */
  { pattern: /<!ENTITY/i, label: "实体声明" },
];

/**
 * 检查一个 SVG 文件的内容。
 *
 * 返回一句拒收说明，通过则返回 `null`。
 */
export function inspectSvg(source: string): string | null {
  /*
    先确认它确实是一个 SVG，而不是改了扩展名的 HTML 或随便一段文本。

    没有根元素的「.svg」在 `<img>` 里只是一个坏图，但直连时它会被按 `Content-Type`
    指向的类型解析 —— 那份类型是我们自己写下去的（`image/svg+xml`），所以真正要防的
    是内容与声明不一致的输入。
  */
  if (!/<svg[\s>]/i.test(source)) {
    return "此文件不是有效的 SVG（未找到 <svg> 根元素）。";
  }

  for (const { pattern, label } of SVG_REJECTIONS) {
    if (pattern.test(source)) {
      // 用括号把 label 括起来，而不是直接接在「含有」后面 —— 标签本身可能以拉丁
      // 字母开头（`javascript:`），不加分隔会和中文字粘连成「含有javascript: 地址」。
      return `SVG 中包含不允许的内容（${label}）。请改用位图，或导出为不含脚本的 SVG。`;
    }
  }

  return null;
}
