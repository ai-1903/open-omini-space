/**
 * Cookie 的 `Secure` 属性探针：**它该由请求的协议决定，而不是由构建模式决定**。
 *
 *   npx tsx scripts/probe-cookie-security.ts
 *
 * 不写库、不起服务、不需要 `.env` —— 它测的是一个纯函数，外加一道源码闸。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是一次真实故障
 * ══════════════════════════════════════════════════════════════════════════
 * 站内六处 Cookie 此前都写 `secure: process.env.NODE_ENV === "production"`，
 * 把「正式构建」当成了「https」。本项目的容器自己不终止 TLS，于是正式测试栈落在
 * 「正式构建 + 明文 http」这个组合里，发给浏览器的是一枚 `Secure` 的会话 Cookie。
 *
 * Safari 在明文连接上会**直接丢掉**带 `Secure` 的 cookie（Chrome 与 Firefox 把
 * localhost 当可信源，照收）—— 后台登录因此表现为「密码对了、提示成功、随即被踢回
 * 登录页」，而真正发生的是那枚令牌从来没被存下来。
 *
 * ── 为什么这一段要作为注释留在这里 ────────────────────────────────────────
 * 这个 Bug 的错法不对称：判宽了是多一个属性，判严了是**整个后台在某些浏览器上
 * 登不进去**。所以下面除了真值表，还有一道源码闸 —— 防止下一次新增 Cookie 的人
 * 顺手把 `NODE_ENV` 写回去。
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { isSecureProtocol } from "@/lib/security/cookie-security";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    pass += 1;
    console.log(`  ✓ ${label}`);
    return;
  }

  fail += 1;
  console.error(`  ✗ ${label}\n      实际 ${a}\n      期望 ${b}`);
}

/* -------------------------------------------------------------------------- */
/* 一、判据的真值表                                                             */
/* -------------------------------------------------------------------------- */

console.log("\n判据：这一次请求是不是 https\n");

/*
  这一条就是那个 Bug 本身。
  `http` 是正式测试栈真正走的那条路 —— 它必须判成「不发 Secure」。
*/
check("明文 http 不发 Secure", isSecureProtocol("http"), false);
check("https 发 Secure", isSecureProtocol("https"), true);

// 反向代理用 `X-Forwarded-Proto $scheme` 时给的就是这两个值，大小写不保证。
check("大小写不敏感", isSecureProtocol("HTTPS"), true);
check("两端空白不算数", isSecureProtocol("  https  "), true);

/*
  代理可能把这个头追加成一串。取第一段 —— 最外层那个写进去的是浏览器实际用的协议。
  与 `services/setup.ts` 的 `detectSiteOrigin()` 同一种取法。
*/
check("追加成一串时取第一段", isSecureProtocol("https, http"), true);
check("追加成一串时取第一段（反向）", isSecureProtocol("http, https"), false);

/*
  拿不到证据时按「不是 https」处理：容器自己是明文监听，没有证据就不该替它声称。
  ⚠️ 这个方向的错法是「少一个属性」，反过来的错法是「后台登不进去」。
*/
check("头缺失判为不 Secure", isSecureProtocol(null), false);
check("空串判为不 Secure", isSecureProtocol(""), false);
check("认不出来的值判为不 Secure", isSecureProtocol("wss"), false);
check("只有逗号判为不 Secure", isSecureProtocol(","), false);

/* -------------------------------------------------------------------------- */
/* 二、源码闸：不许再把构建模式当成协议                                          */
/* -------------------------------------------------------------------------- */

console.log("\n源码闸\n");

const SRC = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
      continue;
    }
    if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/*
  ⚠️ **扫的是代码，不是注释。**

  这个仓库的注释密度很高，而 `cookie-security.ts` 的文档段里**原样引用过**那句
  旧写法（它讲的就是这件事）。不把注释摘掉的话，闸一会在改对之后仍然报错 ——
  第一版就是这么翻的：代码已改干净，探针却在报 `cookie-security.ts:14`。

  摘法是个近似，够用即可：
    · 整行以 `*` / `//` / `/*` 开头 → 整行都是注释，丢掉；
    · 行尾的 `//` 之后丢掉 —— 但 `://` 不算（那是 URL，不是注释）。

  📌 它只会**漏**判、不会误判：漏判的代价是这个闸对某一行失效，而不是挡住正确的代码。
  两处闸都有这个性质，所以宁可宽松。
*/
function codeLines(lines: string[]): string[] {
  return lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("*") || trimmed.startsWith("//")) return "";
    if (trimmed.startsWith("/*")) return "";

    const at = line.indexOf("://");
    const cut = line.indexOf("//");
    return cut !== -1 && cut > at ? line.slice(0, cut) : line;
  });
}

const files = walk(SRC).map((file) => ({
  path: relative(process.cwd(), file),
  lines: codeLines(readFileSync(file, "utf8").split("\n")),
}));

/*
  闸一：`secure:` 的取值里不许再出现 `NODE_ENV`。

  只认「同一行里既有 `secure:` 又有 `NODE_ENV`」这一种写法 —— 它正好是当初那六处的
  形状。注释里提到它不算（`cookie-security.ts` 的文档段就在讲这件事）。
*/
const legacy = files.flatMap(({ path, lines }) =>
  lines.flatMap((line, index) =>
    line.includes("secure:") && line.includes("NODE_ENV")
      ? [`${path}:${index + 1}`]
      : [],
  ),
);

check("没有一处还在用 NODE_ENV 判 Secure", legacy, []);

/*
  闸二：每一处 `httpOnly: true` 附近都得有 `secure`。

  cookie 选项对象就那么几行，所以「往后看 12 行」足够覆盖同一个对象 ——
  而漏掉 `secure` 的后果正是这个探针要防的那件事。这一条挡的是**新增 Cookie 的人**，
  不是那六处（它们已经改完了）。
*/
const missingSecure = files.flatMap(({ path, lines }) =>
  lines.flatMap((line, index) => {
    if (!line.includes("httpOnly: true")) return [];

    const window = lines.slice(index, index + 12).join("\n");
    return /\bsecure\b/.test(window) ? [] : [`${path}:${index + 1}`];
  }),
);

check("每处 httpOnly 旁边都有 secure", missingSecure, []);

/* -------------------------------------------------------------------------- */

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
