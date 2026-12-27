/**
 * 上传扩展名的黑白名单。
 *
 *   npx tsx scripts/probe-media-extensions.ts
 *
 * 四条规则里最容易写反的是**优先级**：黑名单压过白名单。而写反了不会有任何
 * 报错 —— 站主只是会发现「我禁了 zip，怎么还是能传」。所以这里逐条钉住。
 */

import {
  DEFAULT_ATTACHMENT_MAX_MB,
  DEFAULT_EXTENSION_POLICY,
  MAX_ATTACHMENT_MAX_MB,
  MIN_ATTACHMENT_MAX_MB,
  clampAttachmentMb,
  conflictingExtensions,
  parseExtensionSettings,
} from "../src/lib/settings/extensions";
import {
  DEFAULT_ALLOWED_EXTENSIONS,
  acceptExtensionsOf,
  extensionOf,
  judgeExtension,
  normaliseExtension,
  type MediaExtensionList,
} from "../src/lib/media-extensions";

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

const list = (allow: string[], deny: string[]): MediaExtensionList => ({ allow, deny });

console.log("\n取扩展名");

ok("普通文件名", extensionOf("报告.docx") === "docx");
ok("大写归一", extensionOf("REPORT.PDF") === "pdf");
ok("只取最后一段（a.tar.gz 的扩展名是 gz）", extensionOf("a.tar.gz") === "gz");
ok("点开头的文件没有扩展名", extensionOf(".gitignore") === "");
ok("以点结尾的没有扩展名", extensionOf("奇怪的文件.") === "");
ok("没有点的没有扩展名", extensionOf("README") === "");

ok("规范化去掉开头的点", normaliseExtension(".ZIP") === "zip");
ok("规范化去空白", normaliseExtension("  psd ") === "psd");

console.log("\n四条规则");

ok(
  "白名单为空时百无禁忌",
  judgeExtension("随便什么.xyz", list([], [])).allowed,
);
ok(
  "白名单非空且命中：放行",
  judgeExtension("报告.docx", list(["docx"], [])).allowed,
);
ok(
  "白名单非空且未命中：拒",
  judgeExtension("脚本.sh", list(["docx"], [])).allowed === false,
);
ok(
  "黑名单命中：拒",
  judgeExtension("包.zip", list([], ["zip"])).allowed === false,
);

console.log("\n优先级：黑名单压过白名单（最容易写反的一条）");

{
  const both = judgeExtension("包.zip", list(["zip"], ["zip"]));

  ok(
    "同时命中两边时拒，而不是放行",
    both.allowed === false,
    JSON.stringify(both),
  );
  ok(
    "拒的理由是 denied（不是 not-allowed）—— 调用方靠它给不同的提示",
    both.allowed === false && both.reason === "denied",
    JSON.stringify(both),
  );
}

console.log("\n可执行文件：允许，但带警告");

{
  const exe = judgeExtension("安装包.exe", list([], []));

  ok("允许通过（不拦截）", exe.allowed, JSON.stringify(exe));
  ok(
    "但带 executable 警告",
    exe.allowed && exe.warning === "executable",
    JSON.stringify(exe),
  );
  ok(
    "普通文档没有警告",
    (() => {
      const v = judgeExtension("报告.docx", list([], []));
      return v.allowed && v.warning === undefined;
    })(),
  );
}

console.log("\n默认白名单");

ok(
  "默认是白名单（非空），不是百无禁忌",
  DEFAULT_ALLOWED_EXTENSIONS.length > 0,
  String(DEFAULT_ALLOWED_EXTENSIONS.length),
);
ok(
  "默认含站主要求的那几类",
  ["docx", "pages", "zip", "rar", "tar", "tgz", "gz", "txt", "md", "rtf", "pdf", "psd", "sketch", "fig", "ipa", "apk", "dmg", "iso"].every(
    (ext) => DEFAULT_ALLOWED_EXTENSIONS.includes(ext),
  ),
);
ok(
  "默认不含 exe 与 sh（白名单收得紧，可执行文件要站主自己加）",
  !DEFAULT_ALLOWED_EXTENSIONS.includes("exe") &&
    !DEFAULT_ALLOWED_EXTENSIONS.includes("sh"),
);

/* -------------------------------------------------------------------------- */
/* 收敛：库里那份 JSON → 一个可信的策略对象                                     */
/* -------------------------------------------------------------------------- */
{
  const parsed = parseExtensionSettings({
    backend: { allow: [".ZIP", " zip ", "RAR"], deny: ["exe"] },
    frontend: { allow: [], deny: [] },
    attachmentMaxMb: 12,
  });

  ok(
    "扩展名规范化：去点、转小写、去空格",
    parsed.backend.allow.join(",") === "zip,rar",
    parsed.backend.allow.join(","),
  );
  ok(
    "同一项写两遍只留一个",
    parsed.backend.allow.filter((ext) => ext === "zip").length === 1,
    parsed.backend.allow.join(","),
  );
  ok(
    "空白名单保持空（语义是「不限制」，不能被悄悄补上默认值）",
    parsed.frontend.allow.length === 0 && parsed.frontend.deny.length === 0,
    JSON.stringify(parsed.frontend),
  );
  ok("体积读回来了", parsed.attachmentMaxMb === 12, String(parsed.attachmentMaxMb));

  /*
    ⚠️ 缺一项时补出厂值，而不是把整份配置打回默认。

    与 `parsePolicySettings` 同一条：站主改过的东西必须留下来 —— 一个只写了
    `backend` 的历史值不应该让 `frontend` 与体积一起丢掉。
  */
  const partial = parseExtensionSettings({ backend: { allow: ["zip"], deny: [] } });

  ok(
    "只给了一侧时，另一侧回退到出厂值",
    partial.frontend.allow.length === DEFAULT_EXTENSION_POLICY.frontend.allow.length,
    String(partial.frontend.allow.length),
  );
  ok(
    "同样的情形下，保住了给出来的那一侧",
    partial.backend.allow.join(",") === "zip",
    partial.backend.allow.join(","),
  );
  ok(
    "体积缺省时回退出厂值",
    partial.attachmentMaxMb === DEFAULT_ATTACHMENT_MAX_MB,
    String(partial.attachmentMaxMb),
  );

  /* 坏值 */
  const broken = parseExtensionSettings({
    backend: { allow: [1, null, "", "...", {}, "zip"], deny: "not-an-array" },
    frontend: null,
    attachmentMaxMb: "abc",
  });

  ok(
    "非字符串、规范化后为空的项都丢掉，剩下那个留着",
    broken.backend.allow.join(",") === "zip",
    broken.backend.allow.join(","),
  );
  ok(
    "数组形状不对时当成空名单，而不是抛异常",
    broken.backend.deny.length === 0,
    JSON.stringify(broken.backend.deny),
  );
  ok(
    "体积不是数时回退出厂值（**不是回退到 0** —— 那会让上传永远失败）",
    broken.attachmentMaxMb === DEFAULT_ATTACHMENT_MAX_MB,
    String(broken.attachmentMaxMb),
  );
  ok(
    "整个值是 null 时也能收敛出一份完整的出厂配置",
    parseExtensionSettings(null).backend.allow.length ===
      DEFAULT_EXTENSION_POLICY.backend.allow.length,
  );
}

/* -------------------------------------------------------------------------- */
/* 体积的区间                                                                   */
/* -------------------------------------------------------------------------- */
{
  ok(
    "低于下限的被抬到下限",
    clampAttachmentMb(0) === MIN_ATTACHMENT_MAX_MB,
    String(clampAttachmentMb(0)),
  );
  ok(
    "高于上限的被压到上限",
    clampAttachmentMb(9999) === MAX_ATTACHMENT_MAX_MB,
    String(clampAttachmentMb(9999)),
  );
  ok(
    "上限就是 Server Action 的请求体上限（填得比它大不会生效，所以不让填）",
    MAX_ATTACHMENT_MAX_MB === 52,
    String(MAX_ATTACHMENT_MAX_MB),
  );
  ok("区间内的数原样留下", clampAttachmentMb(7.5) === 7.5);
}

/* -------------------------------------------------------------------------- */
/* 界面上那句冲突提示                                                            */
/* -------------------------------------------------------------------------- */
{
  const conflicts = conflictingExtensions({
    allow: ["zip", "rar"],
    deny: ["rar", "exe"],
  });

  ok(
    "只挑出**同时在两边**的那些",
    conflicts.join(",") === "rar",
    conflicts.join(","),
  );
  ok("没有冲突时是空数组", conflictingExtensions({ allow: ["zip"], deny: [] }).length === 0);
}

/* -------------------------------------------------------------------------- */
/* 选择框的 accept                                                              */
/* -------------------------------------------------------------------------- */
{
  ok(
    "名单变成带点的扩展名",
    acceptExtensionsOf({ allow: ["zip", "pdf"], deny: [] }).join(",") === ".zip,.pdf",
    acceptExtensionsOf({ allow: ["zip", "pdf"], deny: [] }).join(","),
  );

  /*
    ⚠️ 空白名单返回**空数组**，不是空串、也不是「全部」。

    它的语义是「不限制」，而调用方据此**整个不给 `accept` 属性** ——
    `accept=""` 在浏览器里是「什么都不让选」，与「不限制」正好相反。
    那一步由调用方做，这里钉住的是「它拿得到空数组」这个输入。
  */
  const unlimited = acceptExtensionsOf({ allow: [], deny: ["exe"] });

  ok(
    "空白名单返回空数组（调用方据此不写 accept，而不是写一个空串）",
    unlimited.length === 0,
    JSON.stringify(unlimited),
  );

  const withDeny = acceptExtensionsOf({ allow: ["zip", "rar", "pdf"], deny: ["rar"] });

  ok(
    "黑名单里那些要扣掉：留着一个注定被拒的扩展名只会让人白选一次",
    withDeny.join(",") === ".zip,.pdf",
    withDeny.join(","),
  );
  ok(
    "两边都在时，黑名单说了算（与判定同一条优先级）",
    !withDeny.includes(".rar"),
    withDeny.join(","),
  );
}

console.log(`\n通过 ${pass}，失败 ${fail}`);

process.exit(fail === 0 ? 0 : 1);
