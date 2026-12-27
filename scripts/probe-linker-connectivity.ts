/**
 * 连接检测判定的探针。
 *
 *   npx tsx scripts/probe-linker-connectivity.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是「一次超时就把一个好站判死」
 * ══════════════════════════════════════════════════════════════════════════
 * 这一块做错的方式非常安静：判定逻辑本身跑得好好的、不报错、每次都给一个结论，
 * 只是那个结论**是错的** —— 一个慢站被判成失联、一次网络抖动被写成永久状态。
 * 而代价落在站主身上：他会去处理一批其实好着的站，或者删掉一个正常的友链。
 *
 * 所以这个探针不测「函数返回了 online」这种形状，它逐条钉住三件事：
 *
 * 1. **`inconclusive` 什么都不改。** 超时与 4xx/5xx 说明不了任何事，
 *    它们**不该让计分往前走**。这一条最容易写成「失败就 +1」。
 * 2. **要连续两次确定失败才判失联。** 一次不够 —— 见文件头。
 * 3. **计数是「连续」的。** 通一次之后必须清零，否则一个偶尔抖一下的站
 *    会在几个周期之后莫名其妙被标成失联。
 *
 * 不连网、不连库：判定是纯函数。
 */

import {
  classifyProbeError,
  latencyTierOf,
  LINKER_PROBE_CONCURRENCY,
  LINKER_PROBE_TTL_MS,
  needsProbe,
  nextProbeState,
  OFFLINE_AFTER_FAILURES,
  type LinkerProbeState,
} from "../src/lib/linker/connectivity";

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

const UNKNOWN: LinkerProbeState = {
  reachability: "unknown",
  latencyMs: null,
  consecutiveFailures: 0,
};

const ONLINE: LinkerProbeState = {
  reachability: "online",
  latencyMs: 180,
  consecutiveFailures: 0,
};

/* -------------------------------------------------------------------------- */

section("延迟档位");

ok("<=300ms 是很快", latencyTierOf(0) === "fast" && latencyTierOf(300) === "fast");
ok("301..1000 是正常", latencyTierOf(301) === "normal" && latencyTierOf(1000) === "normal");
ok("1001..3000 是偏慢", latencyTierOf(1001) === "slow" && latencyTierOf(3000) === "slow");
ok("3000 以上是很慢", latencyTierOf(3001) === "verySlow" && latencyTierOf(60000) === "verySlow");

/*
  ⚠️ **慢不等于不通。** 这一条钉住的是「延迟档位不参与生死判定」——
  一个 5 秒才回应的站是活着的，它照旧该是 `online`。
*/
ok(
  "很慢的站仍然是 online（延迟档位不参与生死判定）",
  nextProbeState(UNKNOWN, { kind: "ok", latencyMs: 5000, status: 200 })
    .reachability === "online",
);

section("★ 通了：计数清零、延迟记下来");

const afterOk = nextProbeState(UNKNOWN, { kind: "ok", latencyMs: 120, status: 200 });

ok("状态是 online", afterOk.reachability === "online");
ok("延迟记下来了", afterOk.latencyMs === 120);
ok("失败计数是 0", afterOk.consecutiveFailures === 0);

/*
  ⚠️ 这一条钉的是「**连续**」二字。保留历史总数会让这个字段变成另一回事 ——
  而一个偶尔抖一下的站，会在攒够次数之后莫名其妙被标成失联。
*/
ok(
  "失败过之后再通，计数清零（它是连续的，不是总数）",
  nextProbeState(
    { reachability: "unknown", latencyMs: null, consecutiveFailures: 5 },
    { kind: "ok", latencyMs: 90, status: 200 },
  ).consecutiveFailures === 0,
);

section("★ 不可信的结果：什么都不改");

for (const outcome of [
  { kind: "inconclusive" as const, reason: "超时" },
  { kind: "inconclusive" as const, reason: "HTTP 503" },
  { kind: "inconclusive" as const, reason: "TLS 错误" },
]) {
  const next = nextProbeState(ONLINE, outcome);

  /*
    ⚠️ **本节的重点。** 超时可能只是网络抖了；4xx/5xx 说明**那台机器活着**、
    只是这一条请求没成。两种都不该让计分往前走 —— 把它判成失联会让站主
    删掉一个正常的友链。
  */
  ok(`${outcome.reason} 不改变可访问状态`, next.reachability === "online");
  ok(`${outcome.reason} 不让失败计数往前`, next.consecutiveFailures === 0);
  ok(`${outcome.reason} 保留原来的延迟`, next.latencyMs === 180);
}

/*
  反过来：一个**已经失联**的站，一次超时也不该把它改回「不知道」——
  那比保留「不可访问」更没信息量。
*/
ok(
  "已经失联的站，一次超时不会把它变回「不知道」",
  nextProbeState(
    { reachability: "offline", latencyMs: null, consecutiveFailures: 2 },
    { kind: "inconclusive", reason: "超时" },
  ).reachability === "offline",
);

section("★ 确定的失败：要连续两次才判失联");

const afterFirstFailure = nextProbeState(UNKNOWN, {
  kind: "failed",
  reason: "域名解析不了",
});

ok("第一次失败还不算失联", afterFirstFailure.reachability !== "offline");
ok("但计数已经走到 1", afterFirstFailure.consecutiveFailures === 1);

const afterSecondFailure = nextProbeState(afterFirstFailure, {
  kind: "failed",
  reason: "域名解析不了",
});

ok(
  `连续 ${OFFLINE_AFTER_FAILURES} 次失败才判失联`,
  afterSecondFailure.reachability === "offline",
  afterSecondFailure.reachability,
);
ok("计数走到 2", afterSecondFailure.consecutiveFailures === 2);

/*
  ⚠️ **延迟要清掉。** 上一次的 200ms 配着现在的「失联」显示，会让人以为
  那个站是「慢到失联」，而事实是这一次它根本没回。
*/
ok(
  "失败时把延迟清掉（不留下一个配不上的旧值）",
  nextProbeState(ONLINE, { kind: "failed", reason: "连接被拒" }).latencyMs === null,
);

section("抖动：一失败一通");

/*
  ⚠️ 一个「偶尔抖一下」的站不该被标成失联。这条走一遍完整的两步：
  失败 → 通 → 失败，最后状态必须还是 online。
*/
let state: LinkerProbeState = ONLINE;

state = nextProbeState(state, { kind: "failed", reason: "连接被拒" });
ok("抖一下之后不是失联", state.reachability !== "offline");

state = nextProbeState(state, { kind: "ok", latencyMs: 150, status: 200 });
ok("恢复之后是 online", state.reachability === "online");
ok("计数回到 0", state.consecutiveFailures === 0);

state = nextProbeState(state, { kind: "failed", reason: "连接被拒" });
ok(
  "再抖一下**仍然**不是失联（因为前一次失败已经被清零）",
  state.reachability !== "offline",
  state.reachability,
);

section("真的挂了：连续失败");

let down: LinkerProbeState = ONLINE;
for (let index = 0; index < OFFLINE_AFTER_FAILURES; index += 1) {
  down = nextProbeState(down, { kind: "failed", reason: "域名解析不了" });
}

ok("连续失败之后判成失联", down.reachability === "offline", down.reachability);

const recovered = nextProbeState(down, { kind: "ok", latencyMs: 200, status: 200 });
ok("恢复之后立刻回到 online", recovered.reachability === "online");
ok("计数清零", recovered.consecutiveFailures === 0);

section("不需要改动输入");

const original: LinkerProbeState = {
  reachability: "online",
  latencyMs: 100,
  consecutiveFailures: 0,
};

nextProbeState(original, { kind: "failed", reason: "x" });

ok(
  "判定不改输入对象（纯函数）",
  original.reachability === "online" && original.consecutiveFailures === 0,
);

section("★ 错误分类：域名没了 = 确定的失败");

/*
  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这一节是一个**真实 bug 的回归断言**
  ══════════════════════════════════════════════════════════════════════════
  第一版在 `probe.ts` 里就地用正则测 `error.message`。而 Node 的 `fetch`
  （undici）把底层错误包了一层：域名解析不了时 `message` 永远是 `"fetch failed"`，
  `ENOTFOUND` 在 `error.cause.code` 里。

  于是**每一个不存在的域名都落进了 `inconclusive`** —— 而那一档什么都不改。
  后果是：**死掉的站永远不会被标成失联**，整块功能等于没有作用。
  它不报错、不留日志，只是那个站一直显示「可访问」。

  📌 判定那一侧的断言全绿也拦不住它 —— 那些断言喂进去的是**已经分好类的结果**，
  而分错类的那一步在它上游。所以分类必须能单独测，而这就是那一组断言。
  📌 它是**真连一次**才发现的（冒烟测试跑了三个真实地址）。
*/
ok(
  "ENOTFOUND 是确定的失败",
  classifyProbeError("ENOTFOUND / getaddrinfo ENOTFOUND nope.example / fetch failed") ===
    "failed",
);
ok("ECONNREFUSED 是确定的失败", classifyProbeError("ECONNREFUSED") === "failed");
ok("ECONNRESET 是确定的失败", classifyProbeError("ECONNRESET") === "failed");
ok("EHOSTUNREACH 是确定的失败", classifyProbeError("EHOSTUNREACH") === "failed");
ok(
  "地址本身不合法也是确定的失败",
  classifyProbeError("ERR_INVALID_URL") === "failed",
);

/*
  ⚠️ **反向的那一半同样重要。** 下面这些是「我们说不清」的，
  归到 `inconclusive`（什么都不改）—— 把它们算成失败会让一批好站在
  一次网络抖动之后被判死。
*/
ok(
  "超时归不可信",
  classifyProbeError("超过 8 秒没有回应") === "inconclusive",
);
ok(
  "TLS 出错归不可信",
  classifyProbeError("unable to verify the first certificate") === "inconclusive",
);
ok(
  "一句光秃秃的 fetch failed 归不可信",
  classifyProbeError("fetch failed") === "inconclusive",
  "⚠️ 这正是那个 bug 的形状：只有它时什么都判不出来",
);

section("缓存：该不该重测");

const now = 1_800_000_000_000;

ok("从来没测过 → 要测", needsProbe(null, now));
ok("刚测过 → 不测", !needsProbe(new Date(now), now));
ok(
  "刚过 TTL 的一半 → 不测",
  !needsProbe(new Date(now - LINKER_PROBE_TTL_MS / 2), now),
);
ok(
  "超过 TTL → 要测",
  needsProbe(new Date(now - LINKER_PROBE_TTL_MS - 1), now),
);
ok(
  "正好到 TTL → 要测",
  needsProbe(new Date(now - LINKER_PROBE_TTL_MS), now),
);

/*
  ⚠️ 并发上限必须存在。没有它时，几十上百条链接会一次全发出去、占满出站连接，
  而那是在**与前台访客抢同一份资源** —— 症状是「加了个后台任务之后站点开始卡」。
*/
ok(
  "探测的并发有上限",
  LINKER_PROBE_CONCURRENCY > 0 && LINKER_PROBE_CONCURRENCY < 32,
  String(LINKER_PROBE_CONCURRENCY),
);

/* -------------------------------------------------------------------------- */

console.log(`\n${pass} 条通过，${fail} 条失败。`);
process.exit(fail === 0 ? 0 : 1);
