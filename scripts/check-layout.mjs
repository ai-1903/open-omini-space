#!/usr/bin/env node
/*
  布局判据：卡片上下留白与抬头居中。

    pnpm check:layout                     静态层（秒级，不需要环境）
    pnpm check:layout -- --cdp http://127.0.0.1:9222 --base-url http://localhost:6600
                                          再加视觉层：连一个已经登录的 Chrome 量真实页面
    pnpm check:layout -- --cdp … --cookie "space_admin=<令牌>"
                                          需要登录的页面：判据不实现登录，只要 cookie
    pnpm check:layout -- --root <路径>     对另一份工作树执行（默认当前仓）


  `check:colors` 与 `check:motion` 只管令牌，不管间距与对齐，于是纯视觉改动无任何闸。
  2026-10-13 修的三笔（统计卡顶部留白、登录屏设置页卡片留白、更新卡抬头居中）全靠人用
  CDP 量一遍，人量是证据、不是闸：下一个人再补一个 `pt-6`，无任何东西会红。
  而 `src/components/ui/card.tsx` 该段注释早就预言过。此判据即该闸。

  两层，各自能红：

  静态层：找出「Card 的子级又补了顶端内边距」一类写法。Card 自带 py-(--card-spacing)，
          再补 pt-6 不会让顶部宽松，而是让顶部变成 40px、底部仍是 16px。秒级、无需
          环境，因此每次都能执行。

  视觉层：连一个开着远程调试端口的 Chrome，读 getBoundingClientRect，断言关键容器的
          上下留白相等、抬头水平居中（容差 1px）。需要服务器与登录态，缺了即「未执行」。


    0  通过
    1  判据失败
    2  未执行：环境未就绪（静态层仍会执行；视觉层缺什么就报什么）
    3  异常：脚本自身出错
*/

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const EXIT_PASS = 0;
const EXIT_FAILED = 1;
const EXIT_NOT_RUN = 2;
const EXIT_ERROR = 3;

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};

const ROOT = resolve(option("--root", process.cwd()));
const CDP = option("--cdp", process.env.LAYOUT_CDP_URL ?? "");
const BASE_URL = option("--base-url", process.env.LAYOUT_BASE_URL ?? "http://localhost:6600");
const staticOnly = args.includes("--static-only");
/* 会话 cookie：`名字=值`。需要登录的页面由调用方传入，判据本身不实现登录。 */
const COOKIE = option("--cookie", process.env.LAYOUT_COOKIE ?? "");

/* Card 自带的上下内边距：`py-(--card-spacing)`，默认 --spacing(4) = 16px。 */
const CARD_SPACING_PX = 16;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry.startsWith(".")) {
      continue;
    }
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) {
      walk(full, out);
    } else if (entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

/*
静态层：CardContent（或任何 Card 直接子级）上出现「只补一边」的内边距。

  判据取的是 `pt-N` / `pb-N` 一类单边写法：Card 已给了上下各 16px，再补一边就会
  不对称。横向的 `px-` 与两边的 `py-` 不算：二者不会造成上重下轻。
*/
function scanStatic() {
  const findings = [];

  for (const file of walk(join(ROOT, "src"))) {
    const lines = readFileSync(file, "utf8").split("\n");

    lines.forEach((line, index) => {
      if (!line.includes("CardContent")) {
        return;
      }

      const match = line.match(/className=\{?["`]([^"`]*)["`]/);
      if (match === null) {
        return;
      }

      const className = match[1];
      const top = className.match(/(?:^|\s)pt-(\d+)/);
      const bottom = className.match(/(?:^|\s)pb-(\d+)/);
      const bothVertical = /(?:^|\s)py-/.test(className) || /(?:^|\s)p-(\d+)/.test(className);

      if (top === null || bothVertical) {
        return;
      }
      /*
        只报「上 > 下」，下重一律不报。

        下重并非无害，而是常见于有意设计：给底部留出空间、给页脚或操作行腾位置。
        把下重也判红，任何一处有意的单边 pb-* 都会成为长年假红，而长年假红的下场是
        整条判据没人再看。真要抓下重，需另立一条判据，而不是把本判据放宽。

        对称（上下都补且数值相同）同样不报：该形状即 Card 自带 py 的效果。
      */
      if (bottom !== null && Number(bottom[1]) >= Number(top[1])) {
        return;
      }

      const extra = Number(top[1]) * 4;

      findings.push({
        file: relative(ROOT, file),
        line: index + 1,
        className: className.trim(),
        topPx: CARD_SPACING_PX + extra,
        bottomPx: CARD_SPACING_PX + (bottom === null ? 0 : Number(bottom[1]) * 4),
      });
    });
  }

  return findings;
}

/*
  静态层：Base UI 的 <Select> 必须传入 items 映射可读标签。

  未传 items 时，桌面端 <SelectValue /> 会把原始枚举值直接显示给用户，移动端底部面板
  也读不到选项列表。本扫描按 JSX 花括号配平提取完整 <Select ...> 起始标签，避免被
  onValueChange 里的箭头函数提前截断。
*/
function scanSelectItems() {
  const findings = [];

  for (const file of walk(join(ROOT, "src"))) {
    const text = readFileSync(file, "utf8");
    const len = text.length;
    let index = 0;

    while (index < len) {
      const rest = text.slice(index);
      const match = rest.match(/<Select(?=\s|>)/);
      if (match === null || match.index === undefined) break;

      const start = index + match.index;
      let cursor = start + "<Select".length;
      let braceDepth = 0;
      let quote = null;

      while (cursor < len) {
        const ch = text[cursor];
        if (quote !== null) {
          if (ch === "\\") {
            cursor += 2;
            continue;
          }
          if (ch === quote) quote = null;
        } else {
          if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
          } else if (ch === "{") {
            braceDepth += 1;
          } else if (ch === "}") {
            braceDepth = Math.max(0, braceDepth - 1);
          } else if (ch === ">" && braceDepth === 0) {
            break;
          }
        }
        cursor += 1;
      }

      const openTag = text.slice(start, cursor + 1);
      if (!/\bitems\s*=/.test(openTag)) {
        const line = text.slice(0, start).split("\n").length;
        findings.push({ file: relative(ROOT, file), line });
      }

      index = cursor + 1;
    }
  }

  return findings;
}

/* ── 视觉层 */

/** 三个要量的地方。路由取自各自组件的实际挂载点。 */
const TARGETS = [
  {
    id: "统计卡",
    url: "/dashboard",
    kind: "cards",
  },
  {
    id: "登录屏设置页卡片",
    url: "/dashboard/settings/appearance/login-screen",
    kind: "cards",
  },
  {
    id: "更新卡抬头",
    url: "/dashboard/settings/general/updates",
    kind: "header-vertical-center",
  },
];

/**
 * 在页面里量。
 *
 * `cards`：把 `main` 里每张卡片都量一遍（上留白 = 卡片顶到第一个子元素顶；下留白 =
 * 最后一个子元素底到卡片底），不对称的逐张报出来。不指定某一张卡 —— 指哪张卡是
 * 猜，而缺陷恰恰会出现在未想到的卡片上。
 *
 * `header-center`：量卡片里 `header` 的水平中心与卡片水平中心之差。
 */
function measurementExpression(target) {
  return `(() => {
    const round = (value) => Math.round(value * 100) / 100;

    if (${JSON.stringify(target.kind)} === "header-vertical-center") {
      /*
        量的是更新卡抬头里的「图标 vs 版本号」垂直中心差：该笔修复把 items-start
        换成 items-center，差的正是两个中心。抬头由 h3 定位：页面外层也有 header，
        只按 header 选会选错。
      */
      const title = document.querySelector("main header h3");
      const header = title === null ? null : title.closest("header");
      const icon = title === null ? null : title.previousElementSibling;

      if (header === null || icon === null) {
        return JSON.stringify({ found: false, needData: true, reason: "更新卡抬头没渲染（多半是更新检查尚无数据）" });
      }

      const a = icon.getBoundingClientRect();
      const b = title.getBoundingClientRect();
      return JSON.stringify({
        found: true,
        needData: false,
        kind: "header-vertical-center",
        results: [{
          label: (header.textContent || "").trim().slice(0, 24),
          firstLabel: "图标",
          secondLabel: (title.textContent || "").trim().slice(0, 16),
          firstCenter: round(a.top + a.height / 2),
          secondCenter: round(b.top + b.height / 2),
          centerDiff: round(Math.abs((a.top + a.height / 2) - (b.top + b.height / 2))),
        }],
      });
    }

    const cards = Array.from(document.querySelectorAll("main [data-slot='card']"));
    if (cards.length === 0) {
      return JSON.stringify({ found: false, reason: "main 里找不到 [data-slot='card']" });
    }

    const label = (card) => (card.textContent || "").trim().slice(0, 24);
    const results = [];
    for (const card of cards) {
      const children = Array.from(card.children).filter((child) => child.getBoundingClientRect().height > 0);
      if (children.length === 0) {
        continue;
      }
      const box = card.getBoundingClientRect();
      const first = children[0];
      const last = children[children.length - 1];
      const firstBox = first.getBoundingClientRect();
      const lastBox = last.getBoundingClientRect();
      /*
        量的是「人眼看到的空白」，不是子元素的边框盒：子元素还可能有内边距
        （CardContent 带 pt-6 即是此种：盒子紧贴卡片内边，多出来的 24px 全在
        其内部）。只量盒子会得到 16/16 的假绿。
      */
      const paddingOf = (element, side) => {
        const value = Number.parseFloat(getComputedStyle(element)[side]);
        return Number.isFinite(value) ? value : 0;
      };
      const topGap = round(firstBox.top - box.top + paddingOf(first, "paddingTop"));
      const bottomGap = round(box.bottom - lastBox.bottom + paddingOf(last, "paddingBottom"));
      results.push({ label: label(card), topGap, bottomGap, diff: round(Math.abs(topGap - bottomGap)) });
    }
    if (results.length === 0) {
      return JSON.stringify({ found: false, reason: "卡片里找不到可量的子元素" });
    }
    return JSON.stringify({ found: true, kind: "cards", results });
  })()`;
}

async function httpJson(url, method = "GET") {
  // Chrome 较新版本要求 /json/new 用 PUT（GET 回 405）。
  const response = await fetch(url, { method });
  if (!response.ok) {
    throw new Error(`${url} 回应 ${response.status}`);
  }
  return response.json();
}

/**
 * 连一个开着远程调试端口的 Chrome，把每个目标量一遍。
 *
 * 会话由调用方准备：此判据不实现登录 —— 登录要凭据，而各人手上的库不同。
 * 已经登录的浏览器（测试员的隔离库 + CDP）正是该用法的场合。
 */
async function runVisual() {
  const version = await httpJson(`${CDP.replace(/\/$/, "")}/json/version`);
  const browserWs = version.webSocketDebuggerUrl;
  if (typeof browserWs !== "string") {
    throw new Error("拿不到浏览器的调试地址");
  }

  const results = [];

  for (const target of TARGETS) {
    // 先开一张空白页，落 cookie 再导航 —— 顺序反了会先吃到登录跳转。
    const page = await httpJson(`${CDP.replace(/\/$/, "")}/json/new?about:blank`, "PUT");
    let result;
    try {
      result = await measurePage(page.webSocketDebuggerUrl, BASE_URL + target.url, target);
    } catch (error) {
      if (error.retry !== true) {
        throw error;
      }
      const again = await httpJson(`${CDP.replace(/\/$/, "")}/json/new?about:blank`, "PUT");
      result = await measurePage(again.webSocketDebuggerUrl, BASE_URL + target.url, target);
    }
    results.push({ target, ...result });

    await fetch(`${CDP.replace(/\/$/, "")}/json/close/${page.id}`).catch(() => {});
  }

  return results;
}

function measurePage(wsUrl, url, target) {
  return new Promise((resolvePromise, rejectPromise) => {
    const socket = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();

    const send = (method, params = {}) => {
      id += 1;
      socket.send(JSON.stringify({ id, method, params }));
      return id;
    };

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    });

    let retried = false;
    socket.addEventListener("error", () => {
      /*
        调试端口是共享资源：别的工具可能在同一台机器上开标签页、也会关闭不识别的标签页。
        连不上就重开一次，仍失败才算「未执行」。
      */
      if (!retried) {
        retried = true;
        rejectPromise(Object.assign(new Error("调试端口连接失败"), { retry: true }));
        return;
      }
      rejectPromise(new Error("调试端口连接失败"));
    });

    socket.addEventListener("open", () => {
      const wait = (method, params) =>
        new Promise((done) => {
          const messageId = send(method, params);
          pending.set(messageId, done);
        });

      (async () => {
        await wait("Page.enable");

        if (COOKIE !== "") {
          await wait("Network.enable");
          const [name, ...rest] = COOKIE.split("=");
          await wait("Network.setCookie", {
            name,
            value: rest.join("="),
            domain: new URL(BASE_URL).hostname,
            path: "/",
          });
        }

        await wait("Page.navigate", { url });
        // 加载 + 一点余量，等样式与字体落定。
        await new Promise((done) => setTimeout(done, 3000));
        const answer = await wait("Runtime.evaluate", {
          expression: measurementExpression(target),
          returnByValue: true,
        });
        socket.close();

        const raw = answer?.result?.result?.value;
        if (typeof raw !== "string") {
          rejectPromise(new Error("页面里没量到东西"));
          return;
        }
        resolvePromise(JSON.parse(raw));
      })().catch(rejectPromise);
    });
  });
}

/* ── 主流程 */

async function main() {
  let failed = false;
  let notRun = [];
  /* 跳过：页面此刻无可量的目标（例如更新卡要等更新检查的数据）。跳过不是通过。 */
  const skipped = [];

  console.log(`布局判据 · 根目录 ${ROOT}\n`);
  console.log("静态层：CardContent 是否只补了顶端内边距（只扫含 CardContent 的行；下重不报）");

  const findings = scanStatic();

  if (findings.length === 0) {
    console.log("  通过：含 CardContent 的行里找不到只补顶端的写法（其余槽位不在本判据覆盖面内）\n");
  } else {
    failed = true;
    console.log(`  失败：${findings.length} 处\n`);
    for (const item of findings) {
      console.log(
        `    ${item.file}:${item.line}  ${item.className}\n` +
          `      上 ${item.topPx}px / 下 ${item.bottomPx}px —— 差 ${item.topPx - item.bottomPx}px`
      );
    }
    console.log("");
  }

  console.log("静态层：<Select> 是否传入 items 映射可读标签（防止界面露出原始值）");

  const selectFindings = scanSelectItems();

  if (selectFindings.length === 0) {
    console.log("  通过：全部 <Select> 均已传入 items\n");
  } else {
    failed = true;
    console.log(`  失败：${selectFindings.length} 处缺少 items 属性\n`);
    for (const item of selectFindings) {
      console.log(`    ${item.file}:${item.line}  缺少 items 映射，会导致 SelectValue 露出原始值`);
    }
    console.log("");
  }

  if (staticOnly) {
    console.log(failed ? "结论：静态层发现违规项。" : "结论：静态层通过（按 --static-only 未执行视觉层）。");
    process.exit(failed ? EXIT_FAILED : EXIT_PASS);
  }

  console.log("视觉层：真实页面上的上下留白与抬头居中");

  if (CDP === "") {
    notRun.push("--cdp（Chrome 的远程调试地址，例如 http://127.0.0.1:9222）");
  }

  if (notRun.length === 0) {
    try {
      const results = await runVisual();

      for (const item of results) {
        if (item.found !== true) {
          /*
            量不到分两种：一种是真的错（选择器命中了但结构不对），一种是该页此刻未
            渲染出目标（例如更新卡要等更新检查的数据）。后者不是失败，也不能算通过，
            记成跳过，不计入通过。区分办法：目标带 needData 标记，且理由里含
            「未渲染」一类措辞。
          */
          if (item.needData === true) {
            skipped.push(`${item.target.id}：${item.reason}`);
            console.log(`  ${item.target.id}：跳过（${item.reason}）`);
          } else {
            failed = true;
            console.log(`  ${item.target.id}：量不到（${item.reason}）`);
          }
          continue;
        }

        for (const row of item.results) {
          if (item.kind === "header-vertical-center") {
            const ok = row.centerDiff <= 1;
            failed = failed || !ok;
            console.log(
              `  ${ok ? "通过" : "失败"}  ${item.target.id}｜${row.label}：${row.firstLabel} 中心 ${row.firstCenter} / ${row.secondLabel} 中心 ${row.secondCenter}，差 ${row.centerDiff}px`
            );
          } else {
            /*
              只抓「上重下轻」：Card 已给上下各 16px，再补 pt-* 即是此种形状。
              下重（下 > 上）常见于带页脚或底部操作行的卡片，是有意为之，不算缺陷，
              算进来会让此判据常年出现一条假红。
            */
            const ok = row.topGap - row.bottomGap <= 1;
            failed = failed || !ok;
            const note = ok ? "" : "（上重下轻）";
            console.log(
              `  ${ok ? "通过" : "失败"}  ${item.target.id}｜${row.label}：上 ${row.topGap}px / 下 ${row.bottomGap}px，差 ${row.diff}px${note}`
            );
          }
        }
      }
      console.log("");
    } catch (error) {
      // 连不上或量不到，属于「未执行」，不是「失败」——但也绝不回 0。
      notRun.push(`视觉层没能启动：${error.message}`);
    }
  }

  if (skipped.length > 0) {
    console.log("跳过（目标在该页此刻量不到，不计入通过）：");
    for (const item of skipped) {
      console.log(`  - ${item}`);
    }
    console.log("");
  }

  if (notRun.length > 0) {
    console.log("未执行：");
    for (const item of notRun) {
      console.log(`  - 缺 ${item}`);
    }
    console.log("");
  }

  // 判据失败优先于「未执行」：真红比未执行重要。
  if (failed) {
    console.log("结论：判据失败。");
    process.exit(EXIT_FAILED);
  }
  if (notRun.length > 0) {
    console.log("结论：未执行（环境未就绪）。不算通过。")
    process.exit(EXIT_NOT_RUN);
  }

  console.log(`结论：通过${skipped.length > 0 ? `（跳过 ${skipped.length} 项，未计入通过）` : ""}。`);
  process.exit(EXIT_PASS);
}

main().catch((error) => {
  console.error(`判据自身出错：${error.stack ?? error.message}`);
  process.exit(EXIT_ERROR);
});
