/** 离线 DOM 探针：不联网、不写库；仅挂载真实灯箱与封面组件，卸载后清理 DOM。非浏览器布局验收。 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

async function main() {
  const dom = new JSDOM('<!doctype html><html><body><button id="trigger">打开</button><div id="app"></div></body></html>', { url: "http://localhost", pretendToBeVisual: true });
  for (const key of ["window", "document", "HTMLElement", "Element", "Node", "HTMLImageElement", "SVGElement", "MutationObserver"] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : key === "document" ? dom.window.document : dom.window[key] });
  }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window) });
  const { ImageLightbox } = await import("../src/components/media/image-lightbox");
  const root = createRoot(document.getElementById("app")!);
  let closes = 0;
  const trigger = document.getElementById("trigger")!;
  trigger.focus();
  try {
    await act(async () => root.render(<ImageLightbox images={[{ id: "one", url: "/one.png", alt: "示例", ageRating: "all" }]} index={0} direction={1} onClose={() => { closes++; }} onNavigate={() => {}} isRevealed={() => true} onRevealedChange={() => {}} />));
    assert.equal(document.body.style.overflow, "", "滚动锁不改变 sticky 元素的 body 祖先");
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () => dialog.querySelector("img")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.equal(closes, 0, "点击图片不关闭");
    await act(async () => dialog.querySelector("a")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true })));
    assert.equal(closes, 0, "原图控件不关闭灯箱");
    assert.ok(dialog.contains(document.activeElement), "打开后焦点进入灯箱");
    const firstControl = dialog.querySelector("a")!;
    await act(async () => firstControl.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })));
    assert.equal(document.activeElement?.getAttribute("aria-label"), "关闭", "Shift+Tab 环绕至最后控件");
    await act(async () => document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    assert.equal(document.activeElement, firstControl, "Tab 环绕至首个控件");
    await act(async () => dialog.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.equal(closes, 1, "遮罩空白关闭");
    await act(async () => window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(closes, 2, "Escape 关闭");
    await act(async () => dialog.querySelector("img")!.dispatchEvent(new dom.window.Event("error")));
    assert.ok(dialog.querySelector('[aria-label="图片加载失败"]'), "灯箱加载失败有明确状态");
    await act(async () => root.render(<ImageLightbox images={[{ id: "one", url: "/renewed.png", alt: "示例", ageRating: "all" }]} index={0} direction={1} onClose={() => { closes++; }} onNavigate={() => {}} isRevealed={() => true} onRevealedChange={() => {}} />));
    assert.equal(dialog.querySelector("img")?.getAttribute("src"), "/renewed.png", "同一图片更新地址后重新加载");
    await act(async () => root.unmount());
    assert.equal(document.activeElement, trigger, "卸载后恢复触发焦点");
    assert.equal(document.documentElement.style.overflow, "", "释放滚动锁");
    window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(closes, 2, "卸载后移除 Escape 监听");
    const { lockPageScroll } = await import("../src/lib/browser-scroll-lock");
    document.documentElement.style.overflow = "auto";
    const releaseA = lockPageScroll();
    const releaseB = lockPageScroll();
    releaseA();
    releaseA();
    assert.equal(document.documentElement.style.overflow, "hidden", "嵌套弹层中释放一层仍保持锁定，重复释放无副作用");
    releaseB();
    assert.equal(document.documentElement.style.overflow, "auto", "最后一层退出恢复原始样式");
    document.documentElement.style.overflow = "";

    const { MediaThumb } = await import("../src/components/media/media-thumb");
    const coverRoot = createRoot(document.getElementById("app")!);
    try {
      await act(async () => coverRoot.render(<MediaThumb media={{ url: "/broken.jpg", mimeType: "image/jpeg" }} />));
      await act(async () => document.querySelector("#app img")!.dispatchEvent(new dom.window.Event("error")));
      assert.ok(document.querySelector('[aria-label="封面加载失败"]'), "封面失败有占位");
      await act(async () => coverRoot.render(<MediaThumb media={{ url: "/new.jpg", mimeType: "image/jpeg" }} />));
      assert.equal(document.querySelector("#app img")?.getAttribute("src"), "http://localhost/new.jpg", "更换封面后不沿用旧错误状态");
      await act(async () => coverRoot.render(<MediaThumb media={null} />));
      assert.equal(document.querySelector("#app img"), null, "移除封面不遗留旧图");
    } finally { await act(async () => coverRoot.unmount()); }

    const hydrationHost = document.createElement("div");
    const stableCover = <MediaThumb media={{ url: "/stable.jpg", mimeType: "image/jpeg" }} />;
    hydrationHost.innerHTML = renderToString(stableCover);
    document.body.append(hydrationHost);
    const serverImage = hydrationHost.querySelector("img");
    let hydrationRoot: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => { hydrationRoot = hydrateRoot(hydrationHost, stableCover); });
      assert.ok(hydrationHost.querySelector("img") === serverImage, "地址水合为绝对路径时保留同一封面节点");
    } finally {
      await act(async () => hydrationRoot?.unmount());
      hydrationHost.remove();
    }

    const { ImageView } = await import("../src/components/editor/node-renderers/image");
    const { LinkedImageBoundary } = await import("../src/components/media/image-interaction");
    // 与 tsx 加载的生产组件使用同一个 CJS 导出，避免条件导出生成两份 Context。
    const runtimeRequire = createRequire(import.meta.url);
    const { LexicalComposerContext }: typeof import("@lexical/react/LexicalComposerContext") = runtimeRequire("@lexical/react/LexicalComposerContext");
    const { createEditor }: typeof import("lexical") = runtimeRequire("lexical");
    const editor = createEditor({ editable: false });
    const imageRoot = createRoot(document.getElementById("app")!);
    const imageView = <LexicalComposerContext.Provider value={[editor, { getTheme: () => null }]}><ImageView src="/body.jpg" altText="正文图片" /></LexicalComposerContext.Provider>;
    try {
      await act(async () => imageRoot.render(imageView));
      const image = document.querySelector<HTMLImageElement>("#app img")!;
      assert.equal(image.tabIndex, 0, "只读正文图片支持键盘");
      await act(async () => image.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      assert.ok(document.querySelector('[role="dialog"]'), "Lexical 正文图片打开共享灯箱");
      await act(async () => imageRoot.render(<LinkedImageBoundary>{imageView}</LinkedImageBoundary>));
      assert.equal(document.querySelector("#app img")?.getAttribute("role"), null, "链接图片保持链接语义");
      const { MarkdownImage } = await import("../src/components/site/markdown-image");
      await act(async () => imageRoot.render(<LinkedImageBoundary><MarkdownImage src="/linked.jpg" alt="链接图片" /></LinkedImageBoundary>));
      assert.equal(document.querySelector("#app button"), null, "Markdown 链接图片不嵌套按钮");
      await act(async () => imageRoot.render(<MarkdownImage src="/ordinary.jpg" alt="正文图片" />));
      await act(async () => document.querySelector("#app button")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
      assert.ok(document.querySelector('[role="dialog"]'), "普通 Markdown 图片保留灯箱能力");
    } finally { await act(async () => imageRoot.unmount()); }
    console.log("PASS 灯箱图片/控件/空白/Escape、焦点恢复、嵌套锁清理、封面错误/更换/移除、Lexical 与链接图片语义");
  } finally {
    if (document.querySelector('[role="dialog"]')) await act(async () => root.unmount());
    dom.window.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
