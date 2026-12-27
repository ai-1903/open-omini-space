/**
 * 后台搜索框在输入法组字期间的回归探针。
 *
 *   npx tsx scripts/probe-search-ime-composition.tsx
 *
 * 一、判据
 *
 * 该探针钉住「组字中 onChange 仍然写回 state」。搜索框是受控输入：若 `onChange` 在组字
 * 期间不写回，React 会把 DOM 的值重置回上一次渲染的 `value`，而正被改写的输入框会让
 * 浏览器放弃本轮组字（重新 `compositionstart`，`compositionend` 永不发出）。此后
 * `composing` 一直停在真，连英文、数字也一起进不来，症状是用输入法输入一次之后，该框
 * 任何字符都无法输入，且全程不报错。
 *
 * 因此检查不止于「事件是否送达」：组字中键入之后，输入框里的值必须仍在。反过来说，把
 * `handleChange` 改回「组字期直接 return」，第一条断言就会变红，该条正是为上述回退准备。
 *
 * 其余几条钉住同一处修复容易走偏、走偏了也不报错的另外三面：
 *
 *   · 组字期间不发请求。否则中文输入法逐个吐出的拼音字母（`n`、`ni`）会被当成搜索词发出；
 *   · `compositionend` 之后发出请求，且携带最终文本；
 *   · 最终文本与组字中已写回的一致时也发出。该条要求 `composing` 进防抖 effect 的依赖表；
 *     用 ref 记录时该条永不成立，而前一条仍可能偶然通过。
 *
 * 二、环境与边界
 *
 * 需要 jsdom（devDependency）。不连数据库、不联网：`fetch` 由本文件的替身接管，只记下
 * `q` 参数。副作用：DOM 只建在内存中的 jsdom 实例里，不写文件。
 *
 * 夹具是最小的：一份 jsdom 文档加上组件需要的 router context，挂载的是真实的
 * `DashboardSearch`，不复制其处理器，因为复制出来的实现不会随源码一起回退。
 *
 * 该探针替代不了真机：真输入法的时序（Safari 上 `compositionend` 排在确认组字的
 * `keydown` 之前）要在真浏览器里验证，见 `src/lib/ime.ts` 与 `probe-ime.ts` 的说明。
 */

import { JSDOM } from "jsdom";

let pass = 0;
let fail = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

/** 防抖是 200ms（`DEBOUNCE_MS`）。留一倍余量，免得机器慢时把「没发」误判成「发了」。 */
const SETTLE_MS = 450;

type Harness = {
  input: HTMLInputElement;
  /** 组件发出的搜索请求的 `q` 参数，按发出顺序。 */
  queries: string[];
  startComposition: () => Promise<void>;
  /** 改输入框的值并触发 `input`（`onChange`）。`isComposing` 照浏览器在组字期给的值。 */
  change: (text: string, isComposing: boolean) => Promise<void>;
  endComposition: (text: string) => Promise<void>;
  /** 等过防抖窗口，让该发的请求发出去、不该发的一个也没发。 */
  settle: () => Promise<void>;
  unmount: () => Promise<void>;
};

/**
 * 把真实的 `DashboardSearch` 装进一份最小文档。
 *
 * 组件读取 `useRouter()`，而 Next 的该 hook 在 App Router 之外会直接抛出「expected app
 * router to be mounted」，因此本文件提供只实现形状的 router，接到 `AppRouterContext` 上。
 * 探针不点击结果条目，`push` 不会被调用。
 */
async function mount(): Promise<Harness> {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });

  /*
    `navigator` 在 Node 里只有 getter，直接赋值会抛错，因此一律走 defineProperty。
    DOM 一组名字要在 `react-dom/client` 装载之前就位。
  */
  const setGlobal = (key: string, value: unknown): void => {
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  };

  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  setGlobal("HTMLElement", dom.window.HTMLElement);
  setGlobal("HTMLInputElement", dom.window.HTMLInputElement);
  setGlobal("Event", dom.window.Event);
  setGlobal("InputEvent", dom.window.InputEvent);
  setGlobal("CompositionEvent", dom.window.CompositionEvent);
  setGlobal("KeyboardEvent", dom.window.KeyboardEvent);
  setGlobal("Node", dom.window.Node);
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("requestAnimationFrame", (callback: (time: number) => void) =>
    setTimeout(() => callback(Date.now()), 0),
  );
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const queries: string[] = [];
  setGlobal("fetch", async (resource: string | URL | Request) => {
    const url = new URL(String(resource), "http://localhost/");
    queries.push(url.searchParams.get("q") ?? "");
    return {
      ok: true,
      status: 200,
      headers: new Map<string, string>(),
      json: async () => ({ ok: true, data: { hits: [] } }),
    };
  });

  /* 副作用模块要在 DOM 就位之后再装载 —— react-dom/client 一装载就认环境。 */
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { AppRouterContext } = await import(
    "next/dist/shared/lib/app-router-context.shared-runtime.js"
  );
  const { DashboardSearch } = await import("../src/components/dashboard/dashboard-search");

  const router = {
    push: () => {},
    replace: () => {},
    back: () => {},
    forward: () => {},
    refresh: () => {},
    prefetch: () => {},
    /* Next 的类型里该字段是字符串（形如 `_r_0_`），本探针不点结果，用不到。 */
    bfcacheId: "",
  };

  const root = createRoot(dom.window.document.body);

  await React.act(async () => {
    root.render(
      React.createElement(
        AppRouterContext.Provider,
        { value: router },
        React.createElement(DashboardSearch),
      ),
    );
  });

  const input = dom.window.document.querySelector("input");
  if (input === null) throw new Error("组件未能渲染出输入框，夹具本身失效");

  /*
    按浏览器的方式键入：走原型上的 setter 改值，绕过 React 的 value tracker，`input` 事件
    才会真正派到 `onChange`。直接 `input.value = ...` 会被 tracker 判成「值未变」，
    onChange 一次都不执行，夹具于是恒绿，任何缺陷都钉不住。
  */
  const nativeValueSetter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    "value",
  )?.set;
  if (nativeValueSetter === undefined) throw new Error("取不到输入框的 value setter");

  return {
    input,
    queries,
    startComposition: async () => {
      await React.act(async () => {
        input.dispatchEvent(
          new dom.window.CompositionEvent("compositionstart", { bubbles: true }),
        );
      });
    },
    change: async (text, isComposing) => {
      await React.act(async () => {
        nativeValueSetter.call(input, text);
        input.dispatchEvent(
          new dom.window.InputEvent("input", {
            bubbles: true,
            data: text,
            isComposing,
          }),
        );
      });
    },
    endComposition: async (text) => {
      await React.act(async () => {
        nativeValueSetter.call(input, text);
        input.dispatchEvent(
          new dom.window.CompositionEvent("compositionend", {
            bubbles: true,
            data: text,
          }),
        );
      });
    },
    settle: async () => {
      await React.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      });
    },
    unmount: async () => {
      await React.act(async () => {
        root.unmount();
      });
      dom.window.close();
    },
  };
}

async function main(): Promise<void> {
  console.log("\n── 1. 组字中写回（该条变红即输入法输入一次之后框失效）");

  const harness = await mount();
  await harness.startComposition();
  await harness.change("ni", true);

  check(
    "组字中键入之后，输入框里的值还在（onChange 真的写回了 state）",
    harness.input.value === "ni",
    `读到 ${JSON.stringify(harness.input.value)}`,
  );

  await harness.settle();

  check(
    "组字期间不发请求（拼音字母不是搜索词）",
    harness.queries.length === 0,
    `发了 ${harness.queries.length} 次：${harness.queries.join(" / ")}`,
  );

  console.log("\n── 2. 组字结束：应当发出");

  await harness.endComposition("你好");
  await harness.settle();

  check(
    "compositionend 之后发出一笔请求",
    harness.queries.length === 1,
    `发了 ${harness.queries.length} 次`,
  );
  check(
    "带的是最终文本，不是组字中的拼音",
    harness.queries[0] === "你好",
    `q=${JSON.stringify(harness.queries[0] ?? null)}`,
  );

  console.log("\n── 3. 最终文本与组字中已写回的一致时也要发（composing 必须在依赖表里）");

  await harness.startComposition();
  await harness.change("你好", true);
  await harness.endComposition("你好");
  await harness.settle();

  check(
    "文本没变，也要因为「组字结束」再发一笔",
    harness.queries.length === 2,
    `发了 ${harness.queries.length} 次`,
  );

  console.log("\n── 4. 组字收尾之后，普通输入照常");

  await harness.change("abc", false);
  await harness.settle();

  check(
    "组字结束后输入英文能发出检索（composing 未被留在真上）",
    harness.queries.at(-1) === "abc",
    `q=${JSON.stringify(harness.queries.at(-1) ?? null)}`,
  );

  await harness.unmount();

  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
}

/**
 * 退出守卫。
 *
 * 异步探针如果因为某个不 settle 的 promise 提前退出，表现是退出码 0、摘要不打印、
 * 其后一条断言都未执行，看起来是通过。该钩子把上述情形判成失败。
 */
let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("探针在打印结果之前就退出了，属于失败，不是通过。");
  process.exitCode = 1;
});

main()
  .then(() => {
    reported = true;
  })
  .catch((error: unknown) => {
    reported = true;
    console.error("✗ 探针自身出错了：", error);
    process.exitCode = 1;
  });
