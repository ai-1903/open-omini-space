import {
  DEFAULT_ALLOWED_EXTENSIONS,
  normaliseExtension,
  type MediaExtensionList,
} from "@/lib/media-extensions";

/**
 * 「设置 → 文件 → 媒体扩展」的数据形状、默认值与收敛。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与「媒体管理」是两个正交的轴，不是同一件事的两半
 * ══════════════════════════════════════════════════════════════════════════
 * 同一组里另外那一页（`files.mediaPolicy`）管的是**媒体**：一个通道收哪些
 * MIME、能多大。它的候选是一张写死的格式表，因为「图片」就那么几种。
 *
 * 这一页管的是**除了媒体以外的一切**：`.zip`、`.dmg`、`.pdf`、`.psd`……
 * 而那一头**列不完** —— 新格式天天有，这张表不会跟着更新。所以：
 *
 *   媒体管理   按 MIME 判，候选是一张封闭的表
 *   媒体扩展   按扩展名判，候选**不封闭**，允许站主自己敲一个进来
 *
 * 📌 判据也因此在两个不同的地方：那一页是 `resolveMediaPolicy()`，这一页是
 * `judgeExtension()`（住在 `lib/media-extensions.ts`）。两者的规则来源不共享，
 * 这是有意的 —— 硬凑成一套只会让「按 MIME」与「按扩展名」这个真实差别被藏起来。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一个设置项，不是四个
 * ══════════════════════════════════════════════════════════════════════════
 * 后台与前台各一份白名单与黑名单 —— 字面上是四个「清单」。它们仍然收在**一个**
 * JSON 值里，理由与「媒体管理」那一页同一条：它们是一套东西（一份准入策略的
 * 两个面），拆成四个键之后，「这份策略现在长什么样」就没有一个可以整体读写的
 * 东西了 —— 而设置页、服务端判定、探针都要读它。
 *
 * ⚠️ 收在一个 JSON 里**不等于**它们在行为上是一份。`judgeExtension()` 收的是
 * **单边**的 `MediaExtensionList`，调用方自己决定拿后台那半还是前台那半。
 * 合成一份去判会让「站主放宽自己那一侧的同时把访客那侧也放开了」。
 */

/**
 * 一份名单的**存值**形状。
 *
 * ⚠️ 两个数组是**可变**的 `string[]`，不是 `MediaExtensionList` 那个
 * `readonly string[]` —— 这是被 `SettingDescriptor.default: Json` 逼出来的：
 * 那个类型里数组是 `Json[]`，而 `readonly` 数组赋不进去。
 *
 * 📌 与 `lib/settings/files.ts` 里 `ChannelPolicy` 是**同一条**约束、同一个退法：
 * **可变的是类型，约定仍然是「不原地改」** —— 所有构造这些值的地方（默认值、
 * 收敛函数、编辑器）都返回新对象。那边已经为这件事付过一次学费，这里不重蹈。
 *
 * 反方向是通的：判定的那一头收的是 `MediaExtensionList`（只读），而可变的可以
 * 赋给只读的。所以 `judgeExtension(file.name, settings.backend)` 直接成立。
 */
export type ExtensionListSetting = {
  /** 允许的扩展名。**空数组 = 不限制**。 */
  allow: string[];
  /** 禁止的扩展名。**永远优先于 `allow`**。 */
  deny: string[];
};

/** 「媒体扩展」这一页存的那一个 JSON。 */
export type MediaExtensionSettings = {
  /** 后台（站主自己上传）。 */
  backend: ExtensionListSetting;
  /** 前台（访客与登录用户在评论等处上传）。 */
  frontend: ExtensionListSetting;
  /**
   * 附件文件的最大体积（MB）。
   *
   * ⚠️ 它是**两侧共用**的一个数，不跟着上面两份名单各来一份。
   *
   * 「后台放宽一点、前台收紧一点」这种想法在名单那里成立（禁哪些格式是站主的
   * 判断），但体积不是 —— 一个 200 MB 的压缩包对磁盘的占用与**谁传的**无关。
   * 拆成两个数只会让站主以为分开设就有区别，而实际上他得两处都记得改。
   */
  attachmentMaxMb: number;
};

/**
 * 一条扩展名单最多收多少个。
 *
 * ⚠️ 这不是「够不够用」的判断，是**兜底**：这个值来自 jsonb，而 jsonb 里的东西
 * 可能是一段被写坏的历史数据。没有上限时，一条塞了几十万项的数组会让每一次上传
 * 都遍历它一遍 —— 而界面上看起来只是「这一页打开有点慢」。
 *
 * 取 500 是因为它远超任何真实的用法（默认那份才几十项），又不至于让「一不小心
 * 粘进一大段东西」变成一次卡顿。
 */
const MAX_EXTENSIONS_PER_LIST = 500;

/**
 * 一条扩展名最长几个字符。
 *
 * ⚠️ 上限是**必须**的，不是保险。库里那条值会直接进 `judgeExtension()` 的比对，
 * 而一个畸形到几 MB 的「扩展名」会让每次上传都做一次巨大的字符串比较。
 *
 * 取 16 是因为现实里最长的几个（`numbers`、`keynote`、`afdesign`）都不到 10。
 */
const MAX_EXTENSION_LENGTH = 16;

/**
 * 附件体积的取值范围（MB）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 上限被 Server Action 的请求体上限**钉死**
 * ══════════════════════════════════════════════════════════════════════════
 * `next.config.ts` 里 `serverActions.bodySizeLimit` 是 52 MB。上传走的是 Server
 * Action，所以**请求体在到达我们这段代码之前就已经被 Next 拒掉了** —— 一个设成
 * 200 MB 的上限永远不可能生效。
 *
 * 那样的设置比没有还糟：站主把它调到 200，界面上一切正常，而真实的上限仍然是 52，
 * 提示语却写着 200。所以取值范围的上界就取那个数本身 —— 看得见的上限与实际执行的
 * 上限是同一个。
 *
 * 📌 要往上抬，先抬 `next.config.ts` 里那个 `bodySizeLimit`，再抬这里。两处
 * 挨着的理由就是这个。
 */
export const MIN_ATTACHMENT_MAX_MB = 0.1;
export const MAX_ATTACHMENT_MAX_MB = 52;

/** 出厂值。取 50 而不是那个 52 的硬上限：留一点余量给表单里别的字段。 */
export const DEFAULT_ATTACHMENT_MAX_MB = 50;

/**
 * 默认策略。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 两侧都种上那份白名单，而不是「后台留空」
 * ══════════════════════════════════════════════════════════════════════════
 * 「空白名单 = 百无禁忌」是站主明确要的语义，所以后台留空看起来更「方便」。
 * 这里没有那么做，理由是**那份种子清单本身就是为后台挑的**：里面有
 * `ipa`、`apk`、`dmg`、`iso`，而访客往评论区传一个 `.dmg` 几乎只有一种解释。
 * 一份同时列着 `.dmg` 与 `.psd` 的清单，说的是「站主要给自己的随笔挂附件」。
 *
 * 于是两侧同一份起点，站主要放宽哪一侧就在哪一侧加 —— 而**放宽是显式的**，
 * 不会因为「后台反正是自己人」而默认全开。
 *
 * 📌 这条是可以改的，改的就是下面这两行。若站主想要「后台百无禁忌」，把
 * `backend.allow` 换成 `[]` 即可 —— 语义上它就是不设限。
 */
export const DEFAULT_EXTENSION_POLICY: MediaExtensionSettings = {
  backend: {
    allow: [...DEFAULT_ALLOWED_EXTENSIONS],
    deny: [],
  },
  frontend: {
    allow: [...DEFAULT_ALLOWED_EXTENSIONS],
    deny: [],
  },
  // 与 `mediaPolicy` 里 `videoMaxMb` 的出厂值一致 —— 两者都是「大附件」那一档。
  attachmentMaxMb: DEFAULT_ATTACHMENT_MAX_MB,
};

/* -------------------------------------------------------------------------- */
/* 收敛                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一串原始值收敛成一份可用的名单。
 *
 * ⚠️ **每一项都要规范化**，不是原样收下。
 *
 * 库里的值可能来自三个地方：这一页的界面（已经规范化过）、某次手改的 jsonb、
 * 以及将来某个导入功能。而判定那一头比的是**规范化之后的**扩展名 —— 一份写着
 * `.ZIP` 的名单如果原样收下，它永远匹配不上，而界面上看起来一切正常。
 *
 * 规范化之后还要**去重**：重复项不影响结果，但会让名单在界面上越滚越长。
 */
function parseList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<string>();

  for (const item of raw) {
    if (typeof item !== "string") continue;

    const extension = normaliseExtension(item);

    // 规范化之后可能变成空串（`.`、`...`、纯空白），那些丢掉。
    if (extension === "" || extension.length > MAX_EXTENSION_LENGTH) continue;

    seen.add(extension);

    if (seen.size >= MAX_EXTENSIONS_PER_LIST) break;
  }

  return [...seen];
}

function parseSide(raw: unknown, fallback: ExtensionListSetting): ExtensionListSetting {
  const source = (raw ?? {}) as Partial<
    Record<keyof ExtensionListSetting, unknown>
  >;

  /*
    ⚠️ 两个数组各自兜底，但**分别判「有没有给」**，不是「给没给整个对象」。

    与 `parsePolicySettings` 同一条写法与同一条理由：站主改过一项之后那一项必须
    留下来，而「整个对象认不出就回退到出厂值」会让一次小的结构变动把整页配置打回
    默认。这里更具体一点 —— 只填了白名单、没填黑名单，是**完全正常**的一种状态。
  */
  return {
    allow: source.allow === undefined ? [...fallback.allow] : parseList(source.allow),
    deny: source.deny === undefined ? [...fallback.deny] : parseList(source.deny),
  };
}

/**
 * 库里存的那份 JSON 收敛成一个完整、可信的策略对象。
 *
 * 导出是为了探针能直接喂坏值（见 `scripts/probe-media-extensions.ts`）。
 */
export function parseExtensionSettings(raw: unknown): MediaExtensionSettings {
  const source = (raw ?? {}) as Partial<Record<keyof MediaExtensionSettings, unknown>>;

  return {
    backend: parseSide(source.backend, DEFAULT_EXTENSION_POLICY.backend),
    frontend: parseSide(source.frontend, DEFAULT_EXTENSION_POLICY.frontend),
    attachmentMaxMb: clampAttachmentMb(source.attachmentMaxMb),
  };
}

/**
 * 体积收敛到合法区间。
 *
 * ⚠️ 非有限数一律回退到出厂值，**不是**回退到 0。0 会让附件上传**永远失败**，
 * 而它看起来只是一条规则 —— `files.ts` 的 `clampMb()` 有一段同款的说明。
 */
export function clampAttachmentMb(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw);

  if (!Number.isFinite(value)) return DEFAULT_ATTACHMENT_MAX_MB;

  return Math.min(
    Math.max(value, MIN_ATTACHMENT_MAX_MB),
    MAX_ATTACHMENT_MAX_MB,
  );
}

/* -------------------------------------------------------------------------- */
/* 界面用的小件                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 一份名单的读法。
 *
 * ⚠️ 空名单要有一句**明确的说明**，不是空串。
 *
 * 空串在这里会被读成「这一栏还没填」—— 而它的真实意思是「不设限」。这两个意思
 * 差得很远，而一个视觉上的空白同时支持两种读法。这与 `files.ts` 的
 * `formatAllowList()` 是同一条，措辞也对齐。
 */
export function describeExtensionList(list: MediaExtensionList): string {
  if (list.allow.length === 0 && list.deny.length === 0) {
    return "不限制任何扩展名。";
  }

  return `${list.allow.length} 项允许，${list.deny.length} 项禁止。`;
}

/**
 * 同时在两边出现的扩展名。
 *
 * ⚠️ 它们**不是**错误 —— 判定那条规则是「黑名单压白名单」，冲突时禁掉，这是一句
 * 说得清的话。所以它只用来在界面上给一条提示，不用来自动改写名单：
 * 自动把一项从白名单里拿掉，会替站主做一个他没有做过的决定。
 */
export function conflictingExtensions(list: MediaExtensionList): string[] {
  const allowed = new Set(list.allow);

  return list.deny.filter((extension) => allowed.has(extension));
}
