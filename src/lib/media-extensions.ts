/**
 * 上传扩展名的白名单与黑名单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  四条规则，顺序就是优先级
 * ══════════════════════════════════════════════════════════════════════════
 *   ① 命中黑名单            拒（**黑名单级别最高**，压过白名单）
 *   ② 白名单非空且未命中    拒
 *   ③ 白名单为空            放行（「不设置就是百无禁忌」）
 *   ④ 放行但是可执行文件    放行，**附一条警告**
 *
 * ⚠️ ① 在 ② 之前，这是站主明确要的语义：黑名单是用来**收回**某几个的。
 *
 * 两份名单都在，而某一条同时命中两边时，站主的意图几乎一定是「我本来让它过，
 * 后来单独把它禁了」—— 反过来（「我禁了一大片，又单独放行一个」）要表达的话，
 * 该做的是把它从黑名单里拿掉。让白名单压过黑名单会把这件事弄反：一条「禁止 zip」
 * 的黑名单会被一个「允许 zip」的白名单悄悄消解，而站主不会发现。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 后台与前台是两份独立的名单
 * ══════════════════════════════════════════════════════════════════════════
 * 它们的**上传者不同**：后台是站主自己，前台是访客与登录用户。
 *
 * 同一条规则对这两边从来不是同一件事：站主要传 `.dmg` 给自己的随笔挂附件，
 * 而访客在评论区传 `.dmg` 则几乎只有一种解释。合成一份的话，站主放宽自己那一侧
 * 的同时也放开了访客那一侧 —— 而那不是他想要的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 可执行文件能被允许，但一定带警告
 * ══════════════════════════════════════════════════════════════════════════
 * 这里是**不做拦截**的：站在站主那一侧，他可能真的要把自己的安装包挂出来
 * （`.dmg`、`.iso` 就在默认白名单里）。
 *
 * 所以这件事在界面上以**警告**呈现，而不是拒绝：拦下来只会逼站主去找别的办法，
 * 而那个办法通常更糟（传到一个不设防的地方再链过来）。说清楚后果，让他自己决定。
 */

/** 一份名单。两个数组都是**小写、不带点**的扩展名。 */
export type MediaExtensionList = {
  /** 允许的扩展名。**空数组 = 不限制**。 */
  allow: readonly string[];
  /** 禁止的扩展名。**永远优先于 `allow`**。 */
  deny: readonly string[];
};

/** 后台与前台各一份。 */
export type MediaExtensionPolicy = {
  /** 后台（站主自己上传）。 */
  backend: MediaExtensionList;
  /** 前台（访客与登录用户在评论等处上传）。 */
  frontend: MediaExtensionList;
};

/** 判定结果。 */
export type ExtensionVerdict =
  | {
      allowed: true;
      /**
       * 允许，但有话要说。
       *
       * 眼下只有一个取值：`executable`（这是可执行文件）。留成联合是为了让
       * 以后加别的警告时，调用方那个 `switch` 会被类型检查逼着补一支。
       */
      warning?: "executable";
    }
  | { allowed: false; reason: "denied" | "not-allowed" };

/**
 * 常见扩展名的分组，给设置界面做「快捷选择」用。
 *
 * ⚠️ 它**只是候选**，不是白名单本身。站主从这里勾几组加进去，也可以自己敲一个
 * 不在表里的 —— 后者是必须支持的（新格式天天有，而这张表不会跟着更新）。
 */
export const COMMON_EXTENSION_GROUPS = [
  {
    id: "document",
    label: "Office 文档",
    extensions: ["doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "rtf"],
  },
  {
    id: "iwork",
    label: "iWork 文档",
    extensions: ["pages", "numbers", "key", "keynote"],
  },
  {
    id: "archive",
    label: "压缩包",
    extensions: ["zip", "rar", "7z", "tar", "tgz", "gz", "bz2", "xz"],
  },
  {
    id: "text",
    label: "纯文本",
    extensions: ["txt", "md", "markdown", "json", "xml", "yaml", "yml"],
  },
  {
    id: "pdf",
    label: "PDF",
    extensions: ["pdf"],
  },
  {
    id: "audio",
    label: "音频",
    extensions: ["mp3", "wav", "flac", "aac", "ogg", "m4a", "opus"],
  },
  {
    id: "design",
    label: "设计稿",
    extensions: ["psd", "ai", "sketch", "fig", "xd", "afdesign"],
  },
  {
    id: "package",
    label: "安装包与镜像",
    extensions: ["ipa", "apk", "dmg", "iso", "pkg", "deb", "rpm"],
  },
] as const;

/**
 * 默认白名单 —— 上面那几组合起来。
 *
 * ⚠️ 它是**白名单**（不是黑名单），也就是「除这些以外都不收」。
 *
 * 站主要的「不设置就是百无禁忌」是**空名单**的语义，而这个默认值恰恰相反：它是
 * 一份收得比较紧的起点。这样做是因为新装的站默认前台上传是开着的 —— 起点宽松的
 * 话，站主在还不知道有这项设置之前，就已经允许任何人往他站上放任意文件了。
 */
export const DEFAULT_ALLOWED_EXTENSIONS: readonly string[] = [
  ...COMMON_EXTENSION_GROUPS.flatMap((group) => group.extensions),
];

/**
 * 可执行文件。
 *
 * ⚠️ 这张表**不参与拒绝**，只参与警告 —— 见文件头那一段。
 *
 * 它也列不全（每个平台都有自己的那一套），而那正是它只用来提示的原因：漏掉一个
 * 的后果是「少一条警告」，不是「放进来一个危险文件」—— 后者由白名单负责。
 */
const EXECUTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  "exe",
  "msi",
  "bat",
  "cmd",
  "com",
  "scr",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "app",
  "apk",
  "ipa",
  "dmg",
  "pkg",
  "deb",
  "rpm",
  "jar",
  "vbs",
  "js",
]);

/**
 * 从一个文件名里取出扩展名。
 *
 * ⚠️ 返回**小写、不带点**的那一段；取不到时返回空串。
 *
 * 取的是**最后一个点**后面那一段，所以 `a.tar.gz` 得到 `gz` —— 那是它真正的
 * 后缀，`tar.gz` 是一个「复合后缀」，而这一类没有统一的拆法（`d.ts` 该算 `ts`，
 * `a.b.c` 该算 `c`）。按最后一段判是唯一说得清的规则。
 *
 * ⚠️ 点开头且没有别的点的文件名（`.gitignore`）**没有扩展名**。
 * 把它当扩展名的话，站主会看到白名单里出现一个叫 `gitignore` 的条目。
 */
export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");

  if (dot <= 0 || dot === filename.length - 1) return "";

  return filename.slice(dot + 1).toLowerCase();
}

/** 把一个扩展名规范化：去点、去空白、转小写。站主手敲的那一份要过这一道。 */
export function normaliseExtension(raw: string): string {
  return raw.trim().replace(/^\.+/, "").toLowerCase();
}

/**
 * 判一个文件能不能上传。
 *
 * @param filename 文件名。只看扩展名，**不信 mimeType** —— 见下面那段。
 *
 * ⚠️ 判据是**扩展名**，不是 mimeType。
 *
 * mimeType 由浏览器按**内容或扩展名**猜，而它对冷门格式经常给
 * `application/octet-stream`（「我不知道」）。拿它判的话，站主在白名单里写
 * `psd`，而一个 `.psd` 大概率会被判成 octet-stream 从而拒掉 —— 那看起来像是
 * 「我明明放行了它」。
 *
 * 而扩展名是站主写在名单里的那个东西，两边对齐。⚠️ 它不是安全边界：
 * 一个改了后缀的文件能骗过它。这里挡的是**误传**，不是恶意 —— 真正的防线是
 * 「本站不提供静态托管，上传目录一律以附件下发」那条。
 */
/**
 * 这一条是不是可执行文件。
 *
 * ⚠️ 它**不参与判定**，只用来在设置界面上给一句提示。判定那一支用的是同一个
 * `EXECUTABLE_EXTENSIONS`，但表现是「放行 + 附一条 warning」，不是拒绝。
 */
export function isExecutableExtension(extension: string): boolean {
  return EXECUTABLE_EXTENSIONS.has(normaliseExtension(extension));
}

/**
 * 一份名单里有哪些是可执行文件。
 *
 * ⚠️ 给界面用，也可以喂一个**空白名单** —— 那是「不限制」的语义，此时**所有**可
 * 执行文件都在准入范围内。所以这个函数的返回值不等于「名单里列着的那几个」，
 * 调用方要自己把「名单为空」这件事讲清楚（见设置页）。
 */
export function executablesAmong(extensions: readonly string[]): string[] {
  return extensions.filter((extension) => isExecutableExtension(extension));
}

/**
 * 一份名单 → `<input accept>` 里那几条。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它是**从名单算出来的**，不能写死
 * ══════════════════════════════════════════════════════════════════════════
 * 扩展名名单是站主可配的，而 `accept` 写死的话会得到一句与事实相反的话：
 * 站主在设置里加了 `epub`，界面上那个选择框仍然只让他挑图片与视频 —— 他选不出来，
 * 于是会以为「加了没用」。
 *
 * 这与「上传说明」那条是同一条判据（那些「不超过 1 MB」的文字曾经也写死在组件里，
 * 站主把上限改成 4 MB 之后界面还在说 1 MB）。
 *
 * ── 返回值是空数组时，调用方必须**整个不要给 `accept`** ──────────────────
 * 空白名单的语义是「不限制」。而 `accept=""` 与「没有 accept 属性」在浏览器里是
 * 两件不同的事：前者会变成**什么都不让选**。所以这里返回空数组来表达「不限制」，
 * 由调用方把它翻译成「不写这个属性」。
 *
 * 黑名单里那些要扣掉 —— 判定那条规则是黑名单优先，`accept` 却比服务端更早一步，
 * 留着一个注定会被拒的扩展名只会让人白选一次。
 */
export function acceptExtensionsOf(list: MediaExtensionList): string[] {
  if (list.allow.length === 0) return [];

  const denied = new Set(list.deny);

  return list.allow
    .filter((extension) => !denied.has(extension))
    .map((extension) => `.${extension}`);
}

export function judgeExtension(
  filename: string,
  list: MediaExtensionList,
): ExtensionVerdict {
  const ext = extensionOf(filename);

  // ① 黑名单最高。
  if (ext !== "" && list.deny.includes(ext)) {
    return { allowed: false, reason: "denied" };
  }

  // ② 白名单非空时，必须命中。
  if (list.allow.length > 0 && !list.allow.includes(ext)) {
    return { allowed: false, reason: "not-allowed" };
  }

  // ③ 走到这里就是放行了（白名单为空时「百无禁忌」也落在这一支）。
  if (EXECUTABLE_EXTENSIONS.has(ext)) {
    return { allowed: true, warning: "executable" };
  }

  return { allowed: true };
}
