/**
 * 前台实时通知的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-realtime.ts
 *
 * ⚠️ 那个 `NODE_OPTIONS` 是必须的：`lib/realtime/bus.ts` 带了 `import "server-only"`，
 * 不带这个条件时脚本根本 import 不进来（报的是 server-only 那一句，不是「文件找不到」）。
 * 同 `co-work.md` 坑 11。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  最要紧的一条是「发布不许抛」
 * ══════════════════════════════════════════════════════════════════════════
 * 调用 `publishRealtimeEvent()` 的地方全都是一句写库成功之后的收尾。实时通知
 * 只是让别人的页面早点知道，它失败了，那次保存仍然是成功的、正确的。
 *
 * 所以下面第 4 节造了一个**一定会抛错**的订阅者，断言两件事：`publish` 本身不
 * 往外抛，且排在它后面的订阅者照样收得到。少了任何一条，都会出现「数据存进去了，
 * 但界面报错」这种最难解释的现象，或者一个写坏的订阅者让整条通道静默失效。
 *
 * 不需要数据库、不需要浏览器。
 */

import {
  publishRealtimeEvent,
  subscribeRealtime,
} from "../src/lib/realtime/bus";
import type { RealtimeEvent } from "../src/lib/realtime/events";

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

/** 收集事件的订阅者。 */
function collector(): { events: RealtimeEvent[]; unsubscribe: () => void } {
  const events: RealtimeEvent[] = [];

  return {
    events,
    unsubscribe: subscribeRealtime((event) => events.push(event)),
  };
}

/* -------------------------------------------------------------------------- */

section("① 一对多：一次发布，所有订阅者都收到");

const first = collector();
const second = collector();

publishRealtimeEvent({
  topic: "settings",
  behavior: "refresh",
  message: "站点设置已更新",
});

ok("第一个订阅者收到", first.events.length === 1);
ok("第二个订阅者收到", second.events.length === 1);

section("② 事件的形状");

const sample = first.events[0];

ok("topic 原样带过来", sample?.topic === "settings");
ok("behavior 原样带过来", sample?.behavior === "refresh");
ok("message 原样带过来", sample?.message === "站点设置已更新");
ok(
  "带一个毫秒时间戳",
  typeof sample?.at === "number" && sample.at > 0,
  `实际 ${String(sample?.at)}`,
);

section("③ 序号单调递增 —— 断线重连将来靠它判断有没有漏");

publishRealtimeEvent({
  topic: "settings",
  behavior: "refresh",
  message: "第二条",
});

ok("第二条的 id 比第一条大 1", second.events[1]?.id === second.events[0].id + 1);
ok("两个订阅者看到的 id 是同一套", first.events[1]?.id === second.events[1]?.id);

section("④ 退订之后不再收到");

first.unsubscribe();

publishRealtimeEvent({
  topic: "moment",
  behavior: "toast",
  message: "有一条新的瞬息",
});

ok("退订的那个停在 2 条", first.events.length === 2, `实际 ${first.events.length}`);
ok("没退订的涨到 3 条", second.events.length === 3, `实际 ${second.events.length}`);

section("⑤ 一个订阅者抛错，不许影响别人，也不许往外抛");

/*
  ⚠️ 注册顺序是这条断言的全部。`Set` 按插入顺序迭代，所以坏订阅者必须排在
  `survivor` **前面** —— 否则它抛错的时候 survivor 早就已经收到过了，这条断言
  无论实现对不对都是绿的。

  本侧第一版正是栽在这里：把 survivor 先注册了，于是变异测试（去掉内层那个
  try/catch）跑出来是 15 通过 0 失败 —— 一条没有牙齿的断言，看起来还很正当。
*/
const bad = subscribeRealtime(() => {
  throw new Error("这个订阅者坏了");
});

const survivor = collector();

let threw = false;

try {
  publishRealtimeEvent({
    topic: "article",
    behavior: "refresh",
    message: "文章内容已更新",
  });
} catch {
  threw = true;
}

ok("publish 本身不往外抛", !threw);
ok(
  "排在坏订阅者后面的那个照样收到",
  survivor.events.length === 1,
  `实际 ${survivor.events.length}`,
);

bad();
survivor.unsubscribe();

section("⑥ 插件可以自定义主题");

const plugin = collector();

publishRealtimeEvent({
  topic: "some-plugin:thing",
  behavior: "toast",
  message: "插件自己的主题",
});

ok("核心不认识的 topic 照样发得出去", plugin.events.length === 1);
ok("topic 原样带过来", plugin.events[0]?.topic === "some-plugin:thing");

plugin.unsubscribe();
second.unsubscribe();

section("⑦ 一个订阅者都没有时，发布不崩");

let crash = false;

try {
  publishRealtimeEvent({
    topic: "settings",
    behavior: "refresh",
    message: "发给人走茶凉的通道",
  });
} catch {
  crash = true;
}

ok("没有订阅者也不抛", !crash);

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
