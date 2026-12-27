/**
 * 上传策略的探针 —— **纯函数那一半**。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-media-policy.ts
 *
 * ⚠️ **它不写库、也不读库。** 测的全部是 `lib/settings/files.ts` 里的
 * `parsePolicySettings()` 与常量表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么 `resolveMediaPolicy()` 的覆盖行为**没有**被覆盖
 * ══════════════════════════════════════════════════════════════════════════
 * 要测「一键应用全部配置打开后各通道都按相册算」，得往库里写
 * `files.mediaPolicy` 那一行 —— 而那是**全站的上传策略**：它一改，此刻所有正在
 * 上传的请求（评论配图、头像、站点资源）都会按新的那一份走。
 *
 * 坑 29 的教训正是这个形状（一个只快照了自己夹具的探针，动了全站级状态，收尾时
 * 把不该删的删了）。照着那条判据，正确做法是「按影响面做快照」—— 影响面确实只有
 * 一行，技术上可行；但**这一轮我不做**，理由有两条：
 *
 *   1. 覆盖逻辑只有三行（`settings.applyAlbumToAll ? album : channel`），
 *      读一遍比写一条要备份全站策略的探针便宜；
 *   2. 更值得测的是**收敛**（坏值进来会变成什么），而那正是纯函数这一半。
 *
 * 📌 所以这是一条**已知的覆盖缺口**，写在文件头上而不是留给人猜。
 * 真要补，加一条「备份该行 → 写入 → 断言 → 恢复 → 断言恢复成功」就够了。
 */

import {
  ALL_FORMATS,
  CHANNELS,
  DEFAULT_POLICY,
  EXTENSION_BY_MIME,
  MAX_MEDIA_MAX_MB,
  MIN_MEDIA_MAX_MB,
  clampMb,
  formatMaxSize,
  parsePolicySettings,
} from "@/lib/settings/files";

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

let reported = false;
process.on("exit", () => {
  if (!reported) {
    console.error("\n⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
    process.exitCode = 1;
  }
});

console.log("上传策略 · 纯函数");

/* ── A. 默认值 ─────────────────────────────────────────────────────────── */
section("A. 出厂值是迁移前的那个样子");

{
  /*
    ⚠️ **这几条是这次收口的核心承诺**：站主 2026-09-12 之前跑着的站点，升级之后
    行为应当一模一样。每个数字都是从旧代码里抄过来的，没有一个被顺手调过。
  */
  const c = DEFAULT_POLICY.channels;

  ok("相册 6 MB", c.album.imageMaxMb === 6, String(c.album.imageMaxMb));
  ok("头像 2 MB", c.avatar.imageMaxMb === 2, String(c.avatar.imageMaxMb));
  ok("站点资源 6 MB", c.system.imageMaxMb === 6, String(c.system.imageMaxMb));
  ok("站点图标 1 MB", c.icon.imageMaxMb === 1, String(c.icon.imageMaxMb));
  ok("视频 50 MB", c.video.videoMaxMb === 50, String(c.video.videoMaxMb));
  ok(
    "评论配图 5 MB（从 comments.imageMaxSize 迁来）",
    c.commentImage.imageMaxMb === 5,
    String(c.commentImage.imageMaxMb),
  );

  ok("两个开关默认都关着", !DEFAULT_POLICY.applyAlbumToAll && !DEFAULT_POLICY.allowSvgInAdmin);

  /*
    ⚠️ 下面两条是**刻意保留下来的差别**，不是漏改。

    收口之前头像收 GIF 而相册不收（`avatars.ts` vs `site-assets.ts`，后者有明确
    理由：背景层是静态大图）。合并成一份的话，一批在用的 GIF 头像会**突然传不上来**，
    而且没有任何报错指向这里。
  */
  ok(
    "头像的白名单里有 GIF",
    c.avatar.imageAllow.includes("image/gif"),
    c.avatar.imageAllow.join(","),
  );
  ok(
    "相册的白名单里**没有** GIF",
    !c.album.imageAllow.includes("image/gif"),
  );

  /*
    图标那一档不再默认收 SVG。它现在由「特许从后台上传 SVG」那个开关放行 ——
    站主要的正是「在设置页上看得见、能关掉」，而写死在白名单里就关不掉。
  */
  ok(
    "图标的白名单里**没有** SVG",
    !c.icon.imageAllow.includes("image/svg+xml"),
  );
  ok(
    "但 SVG 仍然是**可勾选**的（否则黑名单里禁不掉它）",
    ALL_FORMATS.some((format) => format.value === "image/svg+xml"),
  );

  ok("每个通道都有一套配置", CHANNELS.every((channel) => Boolean(c[channel])));
  ok(
    "每个格式都有落盘扩展名",
    ALL_FORMATS.every((format) => EXTENSION_BY_MIME.get(format.value) === format.extension),
  );
}

/* ── B. 收敛：坏值进来会变成什么 ───────────────────────────────────────── */
section("B. 收敛");

{
  const d = parsePolicySettings(undefined);
  ok("`undefined` → 出厂值", d.channels.album.imageMaxMb === 6);

  ok("`null` → 出厂值", parsePolicySettings(null).channels.icon.imageMaxMb === 1);
  ok("字符串 → 出厂值", parsePolicySettings("nope").channels.avatar.imageMaxMb === 2);

  /*
    ⚠️ 这一条守的是「只改了一项不该把整页打回出厂值」。整对象兜底是最容易写的
    实现，也是最坏的：站主调好五个通道之后，第六个通道存了一个坏值，五个一起没了。
  */
  const partial = parsePolicySettings({
    channels: { album: { imageMaxMb: 12 } },
  });
  ok("只给了一项 → 那一项生效", partial.channels.album.imageMaxMb === 12);
  ok(
    "没给的项 → 各自的出厂值（不是全丢）",
    partial.channels.avatar.imageMaxMb === 2 && partial.channels.icon.imageMaxMb === 1,
  );

  const messy = parsePolicySettings({
    applyAlbumToAll: "true", // 字符串，不是布尔
    allowSvgInAdmin: 1,
  });
  ok(
    "开关只认**明确为 true**（字符串 \"true\" 不算）",
    !messy.applyAlbumToAll && !messy.allowSvgInAdmin,
  );

  const video = parsePolicySettings({
    channels: { album: { videoEnabled: "yes" } },
  });
  ok("`videoEnabled` 同样只认布尔 true", video.channels.album.videoEnabled === false);

  const unknown = parsePolicySettings({
    channels: {
      album: {
        imageAllow: ["image/jpeg", "application/x-evil", "video/mp4"],
      },
    },
  });
  ok(
    "认不出的 MIME 被丢掉，认得出的留下",
    unknown.channels.album.imageAllow.length === 2 &&
      unknown.channels.album.imageAllow.includes("image/jpeg"),
    unknown.channels.album.imageAllow.join(","),
  );

  const weird = parsePolicySettings({
    channels: { album: { imageMaxMb: 999999, imageBlock: "not-an-array" } },
  });
  ok("越界的上限被夹进范围", weird.channels.album.imageMaxMb <= 1024);
  ok("不是数组的黑名单 → 退回默认（空）", weird.channels.album.imageBlock.length === 0);

  const zero = parsePolicySettings({ channels: { album: { imageMaxMb: 0 } } });
  ok(
    "上限 0 被抬到下限（0 会让那一档永远传不了）",
    zero.channels.album.imageMaxMb > 0,
    String(zero.channels.album.imageMaxMb),
  );

  const negative = parsePolicySettings({ channels: { album: { imageMaxMb: -5 } } });
  ok("负数上限同样被抬到下限", negative.channels.album.imageMaxMb > 0);

  const extra = parsePolicySettings({
    channels: { album: { imageMaxMb: 9 }, notAChannel: { whatever: 1 } },
  });
  ok("多出来的通道被忽略，已认的通道照常", extra.channels.album.imageMaxMb === 9);
}

/* ── C. 上限：那个「输入不了整数」的故障 ───────────────────────────────── */
section("C. 大小上限");

{
  /*
    ══════════════════════════════════════════════════════════════════════
      2026-09-12 站主报的故障：填 6 MB 时提示「两个最接近的有效值为 5.6 和 6.1」
    ══════════════════════════════════════════════════════════════════════
    根因**不在这个函数里**，在输入框的 `step` 上：HTML 数字输入框的有效值是一个
    `min + n × step` 的**网格**，而那个框的 `min` 是 0.1 —— 网格整体偏了半格，
    整数要恰好落在上面得靠浮点精确整除。（修法是把 `step` 改成 `any`，理由是
    「边界该由 min/max 管，不该由步进网格管」，见
    `components/dashboard/media-policy-editor.tsx` 里那段注释。）

    这里能守的是另一半：**一个数进了这道闸就不该再被改动**。网格坏掉时最先失去的
    正是这条性质 —— 填 6、读回来 5.6、再存一次 5.1，而每一步看起来都「成功」了。
  */
  ok(
    "整数原样通过（1 到 12 一个都不被改动）",
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].every(
      (value) => clampMb(value, 1) === value,
    ),
  );

  ok(
    "收敛是幂等的：夹过一次之后再夹一次，还是同一个数",
    [0.1, 0.5, 1, 6, 12.5, 1024].every(
      (value) => clampMb(clampMb(value, 1), 1) === clampMb(value, 1),
    ),
  );

  ok("数字字符串认得出（库里的值可能是字符串）", clampMb("6", 1) === 6);
  ok("认不出的值退回兜底，而不是变成 NaN", clampMb("不知道是什么", 7) === 7);
  ok("NaN 退回兜底", clampMb(Number.NaN, 7) === 7);
  ok("边界值本身是合法的", clampMb(MIN_MEDIA_MAX_MB, 1) === MIN_MEDIA_MAX_MB);
  ok("上边界值本身也是合法的", clampMb(MAX_MEDIA_MAX_MB, 1) === MAX_MEDIA_MAX_MB);

  /*
    不足 1 MB 时换成 KB —— 否则 `Math.round(0.1)` 会写成「0 MB」，
    而「不超过 0 MB」是一句让人以为这一档坏了的话。
  */
  ok(
    "不足 1 MB 的人话写法不写成「0 MB」",
    formatMaxSize(0.1) === "102 KB" && !formatMaxSize(0.1).startsWith("0"),
    formatMaxSize(0.1),
  );
  ok("整数 MB 不带小数点", formatMaxSize(6) === "6 MB", formatMaxSize(6));
}

/* ── D. 结果 ───────────────────────────────────────────────────────────── */
reported = true;

console.log(
  `\n${failures.length === 0 ? "✓" : "✗"} ${passed} 通过，${failures.length} 失败`,
);

if (failures.length > 0) {
  for (const failure of failures) console.error(`   ✗ ${failure}`);
  process.exitCode = 1;
}
