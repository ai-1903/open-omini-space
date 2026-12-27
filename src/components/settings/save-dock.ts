/**
 * 保存栏底座的共享类名。
 *
 * 底色、hairline 与粘底定位在 `globals.css` 的 `.save-dock` 里；毛玻璃用 Tailwind
 * 工具类补上 —— 直接写 `backdrop-filter` 的属性在编译期会被压成只剩 `-webkit-`
 * 前缀的该份，工具类会同时输出标准与前缀两条，浏览器才能拿到模糊。
 *
 * 需要粘底的独立设计编辑器共享此常量。
 */
export const SAVE_DOCK_CLASS =
  "save-dock backdrop-blur-xl backdrop-saturate-[1.08]";
