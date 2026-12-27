/**
 * 离线组件探针：jsdom，不联网、不写库；仅使用内存导航夹具。
 * 验证默认收起、多项展开、独立收起及配置链接保留，不代替浏览器视觉验收。
 * 删除 multiple、改变默认展开值或移除链接均应触发失败；finally 卸载并关闭 DOM。
 */
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

async function main() {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { url: "http://localhost/", pretendToBeVisual: true });
  Object.assign(globalThis, {
    window: dom.window,
    self: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { FooterNavigation } = await import("../src/components/footer-navigation");
  const host = document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<FooterNavigation columns={[
      { title: "ABOUT", links: [{ label: "关于", href: "/about" }] },
      { title: "MORE", links: [{ label: "联系", href: "mailto:hello@example.com" }] },
      { title: "", links: [{ label: "无标题链接", href: "/untitled" }] },
    ]} />));
    const triggers = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
    assert.equal(triggers.length, 2);
    assert.ok(triggers.every((button) => button.getAttribute("aria-expanded") === "false"), "默认全部收起");
    await act(async () => triggers[0].click());
    assert.equal(triggers[0].getAttribute("aria-expanded"), "true");
    await act(async () => triggers[1].click());
    assert.ok(triggers.every((button) => button.getAttribute("aria-expanded") === "true"), "多个分组同时展开");
    const panel = document.getElementById(triggers[0].getAttribute("aria-controls")!);
    assert.equal(panel?.querySelector("a")?.getAttribute("href"), "/about");
    assert.equal(host.querySelector('a[href="mailto:hello@example.com"]')?.getAttribute("target"), null);
    await act(async () => triggers[0].click());
    assert.equal(triggers[0].getAttribute("aria-expanded"), "false");
    assert.equal(triggers[1].getAttribute("aria-expanded"), "true");
    assert.equal(host.querySelectorAll('a[href="/untitled"]').length, 2, "两种呈现保留无标题链接");
    await act(async () => root.render(<FooterNavigation columns={[]} />));
    assert.equal(host.childElementCount, 0, "空配置不留空导航");
    console.log("PASS footer navigation: collapsed, multiple, independent close, links, untitled, empty");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
