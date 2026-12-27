/**
 * 「档案在哪里改」那张判定表的探针。
 *
 *   npx tsx scripts/probe-profile-entry.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是几件「错了不会报错，只会让人白跑一趟」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**身份中心关着的时候要回「本地」。** 这一条最容易漏，而漏了的后果是：一个
 *     从没启用过身份中心的站，用户会被告知「去身份中心改」—— 而那个中心不存在，
 *     他既找不到入口，也没有别的地方可改。
 *
 * 二、**从站且没有远端时回 `null`，不是回一个本地可改。** `getFederation()` 返回
 *     `null` 有两种成因（没连过、连过但密钥解不开），两种都不该让用户看到一个
 *     「更改」按钮而点下去什么都不发生。
 *
 * 三、**拼远端地址时抹掉末尾斜杠。** `https://id.example.com/` 与
 *     `https://id.example.com` 都能被存进 `remote_issuer`，不抹的话拼出来带双斜杠 ——
 *     多数服务器容忍它，但那个地址不是我们能验证的，所以按最严的写法来。
 *
 * 四、**地址那一半与本站那一页同源。** 它拼在一个远端域名后面，`pnpm check:routes`
 *     验证不了它。两处各写一遍字面量的话，改地址时漏掉的会是别人站点上的一个 404。
 *
 * ⚠️ 纯函数，不连库、不读设置。
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import { PROFILE_EDIT_PATH, USER_CENTER_ROOT } from "../src/lib/account-nav";
import { decideProfileEdit } from "../src/lib/profile-entry";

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

const HUB = { enabled: true, role: "hub" } as const;
const SPOKE = { enabled: true, role: "spoke" } as const;
const OFF = { enabled: false, role: "hub" } as const;
const OFF_SPOKE = { enabled: false, role: "spoke" } as const;

function main(): void {
  section("① 本地可改的两种情形");

  ok(
    "身份中心关着：本地可改（这一条漏了的话，一个没启用过中心的站会把人往不存在的中心送）",
    decideProfileEdit({ mode: OFF, remoteIssuer: null })?.kind === "local",
  );
  ok(
    "关着的时候哪怕库里留了一台远端，也还是本地可改",
    decideProfileEdit({ mode: OFF_SPOKE, remoteIssuer: "https://id.example.com" })?.kind ===
      "local",
  );
  ok(
    "本站是身份源（主站）：本地可改",
    decideProfileEdit({ mode: HUB, remoteIssuer: null })?.kind === "local",
  );
  ok(
    "主站不因为库里有一条远端记录就改去别处",
    decideProfileEdit({ mode: HUB, remoteIssuer: "https://id.example.com" })?.kind ===
      "local",
  );

  section("② 从站");

  const remote = decideProfileEdit({
    mode: SPOKE,
    remoteIssuer: "https://id.example.com",
  });

  ok("从站 + 有远端：去远端", remote?.kind === "remote");
  ok(
    "地址拼对了",
    remote?.kind === "remote" &&
      remote.url === `https://id.example.com${PROFILE_EDIT_PATH}`,
    remote?.kind === "remote" ? remote.url : "",
  );
  ok(
    "地址是绝对的（它会离开本站，相对地址没有意义）",
    remote?.kind === "remote" && /^https?:\/\//.test(remote.url),
  );

  ok(
    "从站 + 没连上远端：连入口都没有（回 null，不是回本地可改）",
    decideProfileEdit({ mode: SPOKE, remoteIssuer: null }) === null,
  );

  section("③ 末尾斜杠");

  const withSlash = decideProfileEdit({
    mode: SPOKE,
    remoteIssuer: "https://id.example.com/",
  });
  ok(
    "带末尾斜杠的 issuer 拼出来没有双斜杠",
    withSlash?.kind === "remote" &&
      withSlash.url === `https://id.example.com${PROFILE_EDIT_PATH}`,
    withSlash?.kind === "remote" ? withSlash.url : "",
  );

  const manySlashes = decideProfileEdit({
    mode: SPOKE,
    remoteIssuer: "https://id.example.com///",
  });
  ok(
    "连着好几个斜杠也一起抹掉",
    manySlashes?.kind === "remote" &&
      manySlashes.url === `https://id.example.com${PROFILE_EDIT_PATH}`,
    manySlashes?.kind === "remote" ? manySlashes.url : "",
  );

  section("④ 地址那一半与本站同源");

  /*
    ⚠️ 这一条是这一份里唯一能拦住「改地址漏一处」的检查。

    那个地址拼在一个远端域名后面 —— `pnpm check:routes` 只验证本站的路由，
    它验证不了拼出来的那个。所以这里直接断言它与 `USER_CENTER_ROOT` 是同一个来源。
  */
  ok(
    "PROFILE_EDIT_PATH 从 USER_CENTER_ROOT 派生",
    PROFILE_EDIT_PATH.startsWith(USER_CENTER_ROOT),
    PROFILE_EDIT_PATH,
  );
  /*
    ⚠️ 断言的是「它在磁盘上真的有一页」，不是「它等于某个字面量」。

    写死一个字符串的话，路由改名时这个探针会跟着一起改，而**待验证的那件事**其实
    是「这个地址在本站打得开」。地址是 `/account/user-center/profile` 还是别的，
    探针不该有意见 —— 它该管的是那两处（导航与拼给远端的地址）指着同一页。
  */
  ok(
    "它在磁盘上有一页",
    existsSync(
      join(
        process.cwd(),
        "src/app/(site)",
        `${PROFILE_EDIT_PATH}/page.tsx`,
      ),
    ),
    PROFILE_EDIT_PATH,
  );
}

/* -------------------------------------------------------------------------- */

let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

process.on("beforeExit", () => {
  if (reported) return;

  reported = true;
  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
});

try {
  main();
} catch (error) {
  console.error("✗ 探针自己出错了：", error);
  process.exitCode = 1;
  reported = true;
}
