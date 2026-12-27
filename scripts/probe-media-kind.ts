/**
 * 「媒体还是文件」的判定。
 *
 *   npx tsx scripts/probe-media-kind.ts
 *
 * 判据是 mimeType 而不是集合 —— 而 mime 字符串在真实世界里五花八门（大小写、
 * 空值、`application/octet-stream` 这种「我不知道」），所以这里钉的是边界。
 */

import {
  fileKindLabel,
  isFileMime,
  isMediaMime,
} from "../src/lib/media-kind";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail === "" ? "" : `\n      ${detail}`}`);
  }
}

console.log("\n媒体 / 文件");

ok("image/png 是媒体", isMediaMime("image/png"));
ok("video/mp4 是媒体", isMediaMime("video/mp4"));
ok(
  "image/svg+xml 也是媒体（按前缀判，不是白名单，新格式不用改代码）",
  isMediaMime("image/svg+xml"),
);
ok(
  "大小写不影响判断（mime 规范要求小写，而上传途径不一定守规矩）",
  isMediaMime("IMAGE/PNG"),
);

ok("application/zip 是文件", isFileMime("application/zip"));
ok("application/pdf 是文件", isFileMime("application/pdf"));
ok("text/markdown 是文件", isFileMime("text/markdown"));
ok(
  "音频算文件：相册是平铺的视觉网格，而音频没有一帧画面可以铺上去",
  isFileMime("audio/mpeg"),
);

ok(
  "两个判据互为反面（不允许出现「既不是媒体也不是文件」的第三种）",
  ["image/png", "application/zip", "audio/mpeg", ""].every(
    (mime) => isMediaMime(mime) !== isFileMime(mime),
  ),
);

console.log("\n类型说明");

ok("pdf 给中文名", fileKindLabel("application/pdf") === "PDF");
ok("zip 给中文名", fileKindLabel("application/zip") === "ZIP 压缩包");
ok(
  "octet-stream 退回扩展名（它不是可信判据，但比「未知类型」有用）",
  fileKindLabel("application/octet-stream", "课程设计.zip") === "ZIP 文件",
);
ok(
  "连扩展名都没有时说未知类型，而不是编一个",
  fileKindLabel("", "没有扩展名的文件") === "未知类型",
);
ok(
  "冷门的 mime 原样显示：编一个好听的说法不如把原始值摆出来，至少搜得到",
  fileKindLabel("application/vnd.ms-access") === "application/vnd.ms-access",
);

console.log(`\n通过 ${pass}，失败 ${fail}`);

process.exit(fail === 0 ? 0 : 1);
