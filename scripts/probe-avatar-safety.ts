/**
 * 「删头像时只删得掉自己的」那条判定的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-avatar-safety.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是这条链路上唯一的防线
 * ══════════════════════════════════════════════════════════════════════════
 * `removeObject()` 收 URL 就删，它不知道文件是谁的 —— 那是它的正确形状，因为它
 * 同时服务于媒体表与设置表。但头像按人分目录，于是多出一个别处没有的失败方式：
 * `users.avatar_url` 那一列若存着别人的路径（改库、迁移写歪、某处写错），本人
 * 下一次换头像时删掉的会是别人的文件。
 *
 * 而它的失败**不会报错**：受害者只是有一天发现自己的头像没了。
 *
 * ⚠️ 纯函数，不碰文件系统、不连库。
 */

import { avatarKeyBelongsTo } from "../src/lib/services/avatars";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";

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

/** 归属判定的唯一入口 —— 与 `removeAvatarFile()` 里那一句逐字相同。 */
function owns(key: string): boolean {
  return avatarKeyBelongsTo(key, ME);
}

function main(): void {
  console.log("── 自己的");

  ok("自己目录下的文件", owns(`avatars/${ME}/abc123.png`));
  ok("自己的另一个文件", owns(`avatars/${ME}/xyz.jpg`));

  console.log("\n── 别人的（这些是这条防线的全部意义）");

  ok("别人目录下的文件", !owns(`avatars/${OTHER}/abc123.png`));
  ok("别人目录下的文件，而两者 uuid 前缀相同", !owns(`avatars/${OTHER}/a.png`));

  /*
    ⚠️ 这一条是最要紧的：判据里的末尾斜杠少写的话，`avatars/<我>/` 会前缀匹配上
    `avatars/<我>xxx/...` —— 而 uuid 后面接着写是合法的目录名。那就是「删到别人」
    最短的一条路。
  */
  ok(
    "自己的 uuid 后面接着写了别的东西的目录",
    !owns(`avatars/${ME}-extra/abc.png`),
    `avatars/${ME}-extra/abc.png`,
  );
  ok(
    "自己的 uuid 作为前缀、但目录是另一个",
    !owns(`avatars/${ME}0/abc.png`),
  );

  console.log("\n── 路径穿越与其它形态");

  ok("往上跳一级", !owns(`avatars/${ME}/../${OTHER}/a.png`));
  ok("另一个顶层目录", !owns(`media/${ME}/a.png`));
  ok("没有 avatars 前缀", !owns(`${ME}/a.png`));
  ok("空键", !owns(""));

  /*
    ⚠️ 那条穿越能被挡下，是因为这条判据**自己**也排掉了带 `..` 的键，而不是靠前缀。

    前缀判定是纯字符串的，它不解析路径：`avatars/<我>/../<别人>/a.png` 确实以自己
    那一段开头，所以只看前缀的话它会通过，而它指向的是别人的目录。

    存储层还有一道（`keyFromUrl()` 里的 `isSafeKey()`），但那是另一个职责下的判据
    —— 这里不依赖它，理由是那一层将来因为任何原因放宽时，这里不该跟着一起失效，
    而失效方向是放行。
  */
  ok("带 .. 的键，即使前缀是自己的", !owns(`avatars/${ME}/../${OTHER}/a.png`));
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
