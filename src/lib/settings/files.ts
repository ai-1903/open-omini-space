/**
 * 「文件」设置组：「媒体管理」那一页的数据形状、候选与默认值。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  整个策略是**一个设置项**，不是四十个
 * ══════════════════════════════════════════════════════════════════════════
 * 六个上传通道 × 七个字段 = 四十二条。做成四十二个设置键的话：
 *
 *   - 注册表里会多出一整段同构的样板，每加一个通道要改七处；
 *   - 而**「一键应用全部配置」那个 Toggle 根本表达不出来** —— 它不是「某个键等于
 *     某个值」，而是「这些通道现在都按相册那套算，但各自的值还留着」。
 *
 * 所以它走 `site.icons` 那条路：`control: "custom"` 的一个 JSON 值，加一个
 * 页面里硬编码挂载的定制编辑器（`components/dashboard/media-policy-editor.tsx`）。
 * 形状在这里定义，读的那一侧在 `lib/services/media-policy.ts`。
 *
 * ── 为什么 `applyAlbumToAll` 是**覆盖**而不是**复制** ───────────────────
 * 站主 2026-09-12 定：「把相册那一套应用到全部，**但保留各自值**，关闭 Toggle 后
 * 可以恢复各自值」。所以它是一个开关、不是一个「应用」按钮 —— 打开时各通道按相册
 * 算，关掉时它们各自的配置一个字节都没丢。照着「深色图标上传」那一套做的。
 */

/** 一种可选的媒体格式。 */
export type MediaFormat = {
  /**
   * MIME 类型。
   *
   * ⚠️ 它是这个类型的**主键** —— 比对的另一头是 `File.type`。写成 `image/jpg`
   * （少一个 e）不会报错，只会让那一项**永远选不中**，而界面上看起来一切正常。
   */
  value: string;
  /** 界面上显示的名字。 */
  label: string;
  /** 落盘时用的扩展名。 */
  extension: string;
};

/*
  格式候选分四份。它们**不是**按通道分的 —— 通道可以自己勾选，但能勾的东西来自
  这四份。理由见下面 `ChannelPolicy` 那段：一个通道的黑名单里如果出现一个它自己
  白名单候选之外的格式，站长就永远禁不掉它。
*/

/** 位图：相册、站点资源、评论配图共用。不含 GIF。 */
export const IMAGE_FORMATS = [
  { value: "image/jpeg", label: "JPEG", extension: "jpg" },
  { value: "image/png", label: "PNG", extension: "png" },
  { value: "image/webp", label: "WebP", extension: "webp" },
  { value: "image/avif", label: "AVIF", extension: "avif" },
] as const satisfies readonly MediaFormat[];

/**
 * 头像：位图 **+ GIF**。
 *
 * ⚠️ GIF 只在这一档，**不是笔误**。收口之前头像有自己的一份白名单（`avatars.ts`），
 * 它收 GIF；站点资源那一份不收（那边有条明确的理由：背景层是静态大图，动图与
 * 「动态效果」语义重叠）。两条理由都对，只是针对的东西不同 —— 会动的头像没问题，
 * 会动的 Hero 背景会让「背景层是静态的」这个前提失效。
 */
export const AVATAR_FORMATS = [
  { value: "image/jpeg", label: "JPEG", extension: "jpg" },
  { value: "image/png", label: "PNG", extension: "png" },
  { value: "image/webp", label: "WebP", extension: "webp" },
  { value: "image/gif", label: "GIF", extension: "gif" },
  { value: "image/avif", label: "AVIF", extension: "avif" },
] as const satisfies readonly MediaFormat[];

/**
 * SVG。
 *
 * 它是唯一一种「文件内容本身就是可执行文档」的图片格式。它**不出现在任何通道的
 * 默认白名单里**，只能由「特许从后台上传 SVG」那个 Toggle 放行（见
 * `MediaPolicySettings.allowSvgInAdmin`），而且放行的只有后台那条路径 ——
 * 前台用户传的 SVG 一律不收。
 */
export const VECTOR_FORMAT = {
  value: "image/svg+xml",
  label: "SVG",
  extension: "svg",
} as const satisfies MediaFormat;

/** 视频。不收 MOV —— Safari 认而 Chrome、Firefox 不认，而 iPhone 导出的正是它。 */
export const VIDEO_FORMATS = [
  { value: "video/mp4", label: "MP4", extension: "mp4" },
  { value: "video/webm", label: "WebM", extension: "webm" },
] as const satisfies readonly MediaFormat[];

/**
 * 所有可勾选的格式 —— 白名单与黑名单的候选都是它。
 *
 * ⚠️ **候选必须含 SVG**，即使它默认不被勾选：黑名单的候选若漏掉一个格式，站长就
 * 没有办法禁掉它（选不到的东西 = 禁不了）。SVG 尤其不能漏。
 */
export const ALL_FORMATS = [
  { value: "image/jpeg", label: "JPEG", extension: "jpg" },
  { value: "image/png", label: "PNG", extension: "png" },
  { value: "image/webp", label: "WebP", extension: "webp" },
  { value: "image/gif", label: "GIF", extension: "gif" },
  { value: "image/avif", label: "AVIF", extension: "avif" },
  { value: "image/svg+xml", label: "SVG", extension: "svg" },
  { value: "video/mp4", label: "MP4", extension: "mp4" },
  { value: "video/webm", label: "WebM", extension: "webm" },
] as const satisfies readonly MediaFormat[];

/** MIME → 扩展名，全站一份。派生图、SVG 扫描等地方按它落盘。 */
export const EXTENSION_BY_MIME: ReadonlyMap<string, string> = new Map(
  ALL_FORMATS.map((format) => [format.value, format.extension]),
);

/* -------------------------------------------------------------------------- */
/* 通道                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一个上传入口。
 *
 * ⚠️ 加一个成员时要同时改三处（`CHANNELS`、`CHANNEL_LABELS`、`DEFAULT_POLICY` 的
 * `channels`），而它们是挨着写的 —— 为的是让漏改看起来显眼。类型上的
 * `Record<MediaChannel, …>` 会拦住前两处，第三处漏了会退化成「没有默认值」。
 */
export type MediaChannel =
  | "album"
  | "avatar"
  | "system"
  | "icon"
  | "video"
  | "commentImage";

/**
 * 通道的顺序 —— **就是设置页上卡片的顺序**。
 *
 * `album` 在最前是有意的：站主 2026-09-12 要的「相册的上传放在最上面」，
 * 而且它是「一键应用全部」那个 Toggle 的**来源**（相册那一套是模板）。
 */
export const CHANNELS = [
  "album",
  "avatar",
  "system",
  "icon",
  "video",
  "commentImage",
] as const satisfies readonly MediaChannel[];

export const CHANNEL_LABELS = {
  album: "相册",
  avatar: "头像",
  system: "站点资源",
  icon: "站点图标",
  video: "站点视频",
  commentImage: "评论配图",
} as const satisfies Record<MediaChannel, string>;

/** 一句话说明每个通道管的是什么，显示在卡片的小标题下面。 */
export const CHANNEL_DESCRIPTIONS = {
  album: "相册文件。文章封面与瞬息附件同属本通道。",
  avatar: "用户头像。呈现尺寸为 96 像素。",
  system: "站点自身的图片，用于背景与首页首屏。",
  icon: "站点图标。唯一允许 SVG 的通道，且仅对后台上传生效。",
  video: "首页首屏的循环视频。",
  commentImage: "访客在评论区上传的图片。",
} as const satisfies Record<MediaChannel, string>;

/**
 * 一个通道的完整配置。
 *
 * ⚠️ 几个数组是**可变**的 `string[]`，不是 `readonly string[]` —— 这是被
 * `SettingDescriptor.default: Json` 逼出来的：那个类型里数组是 `Json[]`，
 * 而 `readonly` 数组赋不进去。
 *
 * 我试过保留 `readonly` 再在注册表那侧转换，那会得到两套形状（存的那份与读的那份），
 * 而它们迟早会漂移。这里退一步：**可变的是类型，约定仍然是「不原地改」** ——
 * 所有构造这些值的地方（默认值、收敛函数、编辑器）都返回新对象。
 */
export type ChannelPolicy = {
  /** 图片的最大体积（MB）。 */
  imageMaxMb: number;
  /** 图片白名单 —— MIME 列表。**空数组表示这一档不收图片。** */
  imageAllow: string[];
  /** 图片黑名单。优先级高于白名单。 */
  imageBlock: string[];
  /** 这个通道收不收视频。 */
  videoEnabled: boolean;
  videoMaxMb: number;
  videoAllow: string[];
  videoBlock: string[];
};

/** 「媒体管理」这一页存的那一个 JSON。 */
export type MediaPolicySettings = {
  /**
   * 把「相册」那一套应用到全部通道。
   *
   * ⚠️ 它是**覆盖**不是复制：打开时所有通道按相册那套算，而 `channels` 里各自的值
   * 一个字节都没动 —— 关掉 Toggle 就恢复原样。所以它不能写成「点一下把值抄过去」。
   */
  applyAlbumToAll: boolean;
  /**
   * 特许从后台上传 SVG。
   *
   * 打开之后，**经过 `requireEditor` 的那条路径**在上传时额外放行 SVG（仍然会走
   * `inspectSvg` 的内容扫描）。前台访客那条路完全不受影响 —— SVG 能内嵌脚本，
   * 这一档只给管理员。
   *
   * 📌 站主 2026-09-12 说了它为什么需要：一键「应用相册设置到全部」之后，
   * 所有通道都不收 SVG 了，而后台可能还是要传一个矢量图标。
   */
  allowSvgInAdmin: boolean;
  channels: Record<MediaChannel, ChannelPolicy>;
};

/* -------------------------------------------------------------------------- */
/* 默认值                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 所有的默认值。
 *
 * ⚠️ **每一个数字都与收口之前逐一对应，没有一个是我顺手调的。** 站主 2026-09-12
 * 之前跑着的站点，升级之后的行为应当一模一样 —— 除了下面标了「新增」的那几项
 * （它们在收口之前根本不存在，所以没有「原值」可言）。
 */
export const DEFAULT_POLICY: MediaPolicySettings = {
  applyAlbumToAll: false,
  allowSvgInAdmin: false,
  channels: {
    album: {
      imageMaxMb: 6,
      imageAllow: ["image/jpeg", "image/png", "image/webp", "image/avif"],
      imageBlock: [],
      // 新增：相册从前不收视频。默认关着，站长想收再开。
      videoEnabled: false,
      videoMaxMb: 50,
      videoAllow: ["video/mp4", "video/webm"],
      videoBlock: [],
    },
    avatar: {
      imageMaxMb: 2,
      imageAllow: [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
        "image/avif",
      ],
      imageBlock: [],
      // 新增：头像是图片，不收视频。
      videoEnabled: false,
      videoMaxMb: 50,
      videoAllow: ["video/mp4", "video/webm"],
      videoBlock: [],
    },
    system: {
      imageMaxMb: 6,
      imageAllow: ["image/jpeg", "image/png", "image/webp", "image/avif"],
      imageBlock: [],
      videoEnabled: false,
      videoMaxMb: 50,
      videoAllow: ["video/mp4", "video/webm"],
      videoBlock: [],
    },
    icon: {
      imageMaxMb: 1,
      // ⚠️ SVG **不在默认白名单里**（收口前它在 `ALLOWED_ICON_TYPES` 里）。
      // 现在它由「特许从后台上传 SVG」那个 Toggle 放行 —— 站主要的就是
      // 「在设置页上看得见、能关掉」这一条，写死在白名单里就关不掉了。
      imageAllow: ["image/jpeg", "image/png", "image/webp", "image/avif"],
      imageBlock: [],
      videoEnabled: false,
      videoMaxMb: 50,
      videoAllow: ["video/mp4", "video/webm"],
      videoBlock: [],
    },
    video: {
      // 这一档是给 Hero 的循环视频用的，图片那半边默认全关。
      imageMaxMb: 6,
      imageAllow: [],
      imageBlock: [],
      videoEnabled: true,
      videoMaxMb: 50,
      videoAllow: ["video/mp4", "video/webm"],
      videoBlock: [],
    },
    commentImage: {
      // ⚠️ 这一条是从 `comments.imageMaxSize`（默认 5 MB）迁过来的，数值没改。
      imageMaxMb: 5,
      imageAllow: ["image/jpeg", "image/png", "image/webp", "image/avif"],
      imageBlock: [],
      videoEnabled: false,
      videoMaxMb: 50,
      videoAllow: ["video/mp4", "video/webm"],
      videoBlock: [],
    },
  },
};

/** 上限的取值范围（MB）。下限不是 0：0 会让那一档的上传永远失败，而看起来只是一条规则。 */
export const MIN_MEDIA_MAX_MB = 0.1;
export const MAX_MEDIA_MAX_MB = 1024;

export function mbToBytes(mb: number): number {
  return Math.round(mb * 1024 * 1024);
}

/** 上限的人话写法。不足 1 MB 时换成 KB —— 否则 `Math.round(0.1)` 会写成「0 MB」。 */
export function formatMaxSize(mb: number): string {
  if (mb < 1) return `${Math.round(mb * 1024)} KB`;

  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

/** 把一组标签拼成「只支持 A、B 或 C」。空清单有一句明确的说明，不是空串。 */
export function formatAllowList(labels: readonly string[]): string {
  if (labels.length === 0) return "（当前没有允许任何格式）";
  if (labels.length === 1) return labels[0]!;

  return `${labels.slice(0, -1).join("、")} 或 ${labels.at(-1)}`;
}

export function formatLabelOf(mime: string): string {
  return ALL_FORMATS.find((format) => format.value === mime)?.label ?? mime;
}

/* -------------------------------------------------------------------------- */
/* 收敛：库里存的那份 JSON → 一个可信的策略对象                             */
/* -------------------------------------------------------------------------- */

export function clampMb(raw: unknown, fallback: number): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return fallback;

  return Math.min(Math.max(value, MIN_MEDIA_MAX_MB), MAX_MEDIA_MAX_MB);
}

/** 一串 MIME 收敛成**已知格式**的列表。认不出的值丢掉（而不是原样留着去比对）。 */
function pickMimes(raw: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];

  // `Set<string>` 显式标注：`ALL_FORMATS` 是 `as const`，不标的话这个 Set 的元素
  // 类型是那八个字面量的联合，而下面要拿一个普通的 `string` 去查它 —— 查不进去。
  const known = new Set<string>(ALL_FORMATS.map((format) => format.value));

  return raw.filter(
    (item): item is string => typeof item === "string" && known.has(item),
  );
}

function parseChannel(raw: unknown, fallback: ChannelPolicy): ChannelPolicy {
  const source = (raw ?? {}) as Partial<Record<keyof ChannelPolicy, unknown>>;

  return {
    imageMaxMb: clampMb(source.imageMaxMb, fallback.imageMaxMb),
    imageAllow: pickMimes(source.imageAllow, fallback.imageAllow),
    imageBlock: pickMimes(source.imageBlock, fallback.imageBlock),
    /*
      ⚠️ `videoEnabled` 的判据是**严格等于 true**，不是「truthy」。

      与项目里那些开关同一个写法（见 `services/comments.ts` 里
      「只有**明确为 false** 才算关」那段的反面）：库里的值被改成字符串 "false"
      时，`Boolean("false")` 是 `true` —— 一个拼错的值会让「不收视频」变成「收视频」。
    */
    videoEnabled: source.videoEnabled === true,
    videoMaxMb: clampMb(source.videoMaxMb, fallback.videoMaxMb),
    videoAllow: pickMimes(source.videoAllow, fallback.videoAllow),
    videoBlock: pickMimes(source.videoBlock, fallback.videoBlock),
  };
}

/**
 * 库里存的那份 JSON 收敛成一个完整、可信的策略对象。
 *
 * ⚠️ **每一个字段都单独兜底**，而不是「整个对象认不出就用默认」。理由：站主改过
 * 一项之后，那一项必须留下来 —— 整对象兜底会让「多了一个字段」这种小事把整页配置
 * 打回出厂值。
 *
 * 导出是为了探针能直接喂坏值（见 `scripts/probe-media-policy.ts`）。
 */
export function parsePolicySettings(raw: unknown): MediaPolicySettings {
  const source = (raw ?? {}) as Partial<Record<keyof MediaPolicySettings, unknown>>;

  const channels = {} as Record<MediaChannel, ChannelPolicy>;
  for (const channel of CHANNELS) {
    channels[channel] = parseChannel(
      (source.channels as Record<string, unknown> | undefined)?.[channel],
      DEFAULT_POLICY.channels[channel],
    );
  }

  return {
    // 两个开关同样只认「明确为 true」。
    applyAlbumToAll: source.applyAlbumToAll === true,
    allowSvgInAdmin: source.allowSvgInAdmin === true,
    channels,
  };
}
