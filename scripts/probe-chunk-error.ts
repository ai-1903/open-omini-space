/**
 * chunk 加载失败兜底的探针。
 *
 *   npx tsx scripts/probe-chunk-error.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住两条判据，而不是「函数返回了 true」
 * ══════════════════════════════════════════════════════════════════════════
 * 1. **认得出哪些文案。** 这个兜底的失效方式是「某一种浏览器 / 打包器的措辞没被
 *    匹配到」。那种失效不报错、不让任何页面变红，只是在**那条路径上**悄悄退回
 *    到「根本没有兜底」。所以这里逐个钉住数组里的每一条，而不是挑一个代表性的。
 *
 * 2. **冷却真的挡得住第二次。** 任务书里的判据原话是「再连续触发两次，确认第二次
 *    不会无限刷新」。所以断言的是「第二次**没有调用 reload**」，而不只是「第二次
 *    返回了 false」—— 一个返回 false 却照样重载的实现能满足后者、却不满足判据。
 *
 * 不需要数据库、不需要浏览器、不需要服务器：造一个受控的 `window` 就够了。
 */

import {
  isChunkError,
  tryReloadForChunkError,
} from "../src/lib/chunk-error";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */

const globals = globalThis as unknown as Record<string, unknown>;

type FakeWindow = {
  storage: Map<string, string>;
  reloadCount: () => number;
  restore: () => void;
};

/**
 * 装一个受控的 `window`。
 *
 * `location.reload` 是**计数**而不是真的跳转 —— 探针要能在一次进程里问
 * 「到底重载了几次」，而真实的 `reload()` 不返回、页面也没了。
 *
 * `storageThrows` 模拟无痕模式 / 站点数据被禁：那时访问 `sessionStorage`
 * **本身**就抛（不是 `getItem` 抛）—— 这个区别要紧，因为 `chunk-error.ts`
 * 必须把整个访问包起来才能接住它。
 */
function installWindow(options: { storageThrows?: boolean } = {}): FakeWindow {
  const storage = new Map<string, string>();
  let reloads = 0;

  const fakeWindow = {
    get sessionStorage() {
      if (options.storageThrows) {
        throw new Error("SecurityError: 站点数据被禁用");
      }
      return {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
      };
    },
    location: {
      reload: () => {
        reloads += 1;
      },
    },
  };

  const previous = globals.window;
  globals.window = fakeWindow;

  return {
    storage,
    reloadCount: () => reloads,
    restore: () => {
      globals.window = previous;
    },
  };
}

/* -------------------------------------------------------------------------- */

section("① 认得出的文案：每一条都对应一个真实的抛错来源");

const RECOGNISED: Array<[string, unknown]> = [
  [
    "ChunkLoadError（webpack 的类型名）",
    Object.assign(new Error("Loading failed"), { name: "ChunkLoadError" }),
  ],
  ["webpack 的 js 分块失败", new Error("Loading chunk 42 failed.")],
  ["webpack 的 css 分块失败", new Error("Loading CSS chunk 7 failed.")],
  [
    "原生动态 import 失败（Chrome / Firefox）",
    new TypeError(
      "Failed to fetch dynamically imported module: http://localhost:6600/_next/static/chunks/1.js",
    ),
  ],
  [
    "webpack 5：模块工厂已被回收",
    new Error("but the module factory is not available"),
  ],
  [
    "同上的另一种措辞（别当成拼写错误删掉）",
    new Error("originalFactory is undefined"),
  ],
];

for (const [label, value] of RECOGNISED) {
  ok(label, isChunkError(value));
}

ok(
  "同一个错误以字符串形态传来也认得出",
  isChunkError("Loading chunk 3 failed."),
);

ok(
  "跨 realm 的 Error（只有 message 的普通对象）也认得出",
  isChunkError({ message: "Failed to fetch dynamically imported module" }),
);

section("② 不该认的：认错了会让无关的错误也把页面刷掉");

ok("普通的 TypeError 不是", !isChunkError(new TypeError("x is not a function")));
ok("业务错误不是", !isChunkError(new Error("分类不存在")));
ok("null 不是", !isChunkError(null));
ok("undefined 不是", !isChunkError(undefined));
ok("空字符串不是", !isChunkError(""));
ok("数字不是", !isChunkError(42));
ok("没有 message 的对象不是", !isChunkError({ code: "ENOENT" }));
ok("message 不是字符串的对象不是", !isChunkError({ message: 42 }));

section("③ 冷却：第一次重载，窗口内的第二次不重载");

const first = installWindow();

ok("首次触发返回 true", tryReloadForChunkError() === true);
ok("首次确实调用了 reload", first.reloadCount() === 1);
ok("写入了一个冷却时间戳", first.storage.size === 1);

ok("窗口内的第二次返回 false", tryReloadForChunkError() === false);
ok(
  "窗口内的第二次**没有**调用 reload",
  first.reloadCount() === 1,
  `实际 ${first.reloadCount()} 次 —— 判据要的是「不会无限刷新」`,
);

const third = tryReloadForChunkError();
ok("第三次仍然返回 false", third === false);
ok("reload 计数纹丝不动", first.reloadCount() === 1);

section("④ 冷却窗口的边界");

const key = [...first.storage.keys()][0];

first.storage.set(key, String(Date.now() - 59_000));
ok("59 秒前的那次仍然挡得住", tryReloadForChunkError() === false);
ok("reload 计数还是 1", first.reloadCount() === 1);

first.storage.set(key, String(Date.now() - 61_000));
ok("61 秒前的那次放行", tryReloadForChunkError() === true);
ok("reload 计数变成 2", first.reloadCount() === 2);

first.restore();

section("⑤ 存储不可用（无痕模式 / 站点数据被禁）");

const noStore = installWindow({ storageThrows: true });

ok(
  "访问 sessionStorage 就抛时，仍然重载一次",
  tryReloadForChunkError() === true,
);
ok("并且真的调用了 reload", noStore.reloadCount() === 1);

noStore.restore();

section("⑥ 服务端：没有 window 时什么都不做");

const beforeServer = globals.window;
globals.window = undefined;

ok("没有 window 时返回 false", tryReloadForChunkError() === false);

globals.window = beforeServer;

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
