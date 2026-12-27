import assert from "node:assert/strict";
import { bindModalSizeMotion } from "../src/components/ui/use-modal-size-motion";

// 纯 DOM/ResizeObserver/WAAPI 替身；不验证浏览器排版、焦点或动画观感。
let callback: () => void = () => {};
let disconnected = false;
const observed: unknown[] = [];
class Observer {
  constructor(cb: () => void) { callback = cb; }
  observe(node: unknown) { observed.push(node); }
  disconnect() { disconnected = true; }
}
const original = globalThis.ResizeObserver;
Object.defineProperty(globalThis, "ResizeObserver", { value: Observer, configurable: true });
const calls: { frames: Keyframe[]; cancelled: boolean }[] = [];
let currentWidth = 420;
let currentHeight = 102;
const shell = {
  style: { width: "", height: "" },
  get offsetWidth() { return currentWidth; },
  get offsetHeight() { return currentHeight; },
  animate(frames: Keyframe[]) {
    const call = { frames, cancelled: false }; calls.push(call);
    return { cancel() { call.cancelled = true; } };
  },
};
const natural = { style: { width: "" }, offsetHeight: 100 };
const guide = { clientWidth: 420 };
// 替身只实现被测边界读取的方法和字段，不冒充完整 DOM。
const element = (value: object) => value as HTMLDivElement;
try {
  const cleanup = bindModalSizeMotion(element(shell), element(natural), element(guide), false);
  assert.equal(shell.style.height, "102px");
  assert.equal(natural.style.width, "418px");
  assert.deepEqual(observed, [guide, natural]);
  assert.equal(calls.length, 0);
  natural.offsetHeight = 600; callback();
  assert.equal(shell.style.height, "602px");
  assert.equal(calls.length, 1);
  currentHeight = 230; currentWidth = 400;
  natural.offsetHeight = 80; guide.clientWidth = 350; callback();
  assert.equal(calls[0].cancelled, true);
  assert.deepEqual(calls[1].frames[0], { width: "400px", height: "230px" });
  assert.deepEqual(calls[1].frames[1], { width: "350px", height: "82px" });
  assert.equal(natural.style.width, "348px");
  callback(); assert.equal(calls.length, 2);
  cleanup(); assert.equal(disconnected, true); assert.equal(calls[1].cancelled, true);
  calls.length = 0;
  const reducedCleanup = bindModalSizeMotion(element(shell), element(natural), element(guide), true);
  natural.offsetHeight = 150; callback(); assert.equal(shell.style.height, "152px"); assert.equal(calls.length, 0);
  reducedCleanup();
  console.log("modal size substitute: resize, overflow-to-short, interruption, stable target, cleanup, reduced motion passed");
} finally {
  Object.defineProperty(globalThis, "ResizeObserver", { value: original, configurable: true });
}
