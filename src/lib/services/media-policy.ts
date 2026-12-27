import "server-only";

import {
  ALL_FORMATS,
  DEFAULT_POLICY,
  EXTENSION_BY_MIME,
  VECTOR_FORMAT,
  clampMb,
  formatAllowList,
  formatMaxSize,
  mbToBytes,
  parsePolicySettings,
  type MediaChannel,
  type MediaFormat,
} from "@/lib/settings/files";
import {
  clampAttachmentMb,
  parseExtensionSettings,
  type ExtensionListSetting,
} from "@/lib/settings/extensions";
import { getCommittedSettingValues } from "@/lib/services/settings";

/**
 * 上传策略：**每个通道能收多大的、收哪几种文件**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个模块存在的理由：从前这些值是五份硬编码
 * ══════════════════════════════════════════════════════════════════════════
 * 「一张图能有多大」曾经散在四处：`site-assets.ts` 三个模块级常量、`avatars.ts`
 * 一个、评论那一对设置项（数字 + 单位，由调用方换算成字节再当参数传进来）。
 *
 * 站主 2026-09-12 把它们收成「设置 → 文件 → 媒体管理」里可改的一套配置。收口之后
 * **只有这一个函数回答那个问题** —— 新增一个上传入口时，要么复用一个现有通道，
 * 要么在 `settings/files.ts` 里加一个通道，而不可能再出现第五处硬编码。
 *
 * ── 读的是**已发布**的那一份 ────────────────────────────────────────────
 * 与评论那套策略同一条判据（`services/comments.ts` 里那段注释）：这些值决定
 * **访客能不能传上来**，而开发模式开着时站主手里有一份还没发布的草稿。上传是服务端
 * 行为，就该按已发布的那一份走 —— 否则草稿里把上限调小，前台访客会立刻开始失败。
 */

/** 一次上传要用的那条规则。 */
export type MediaPolicy = {
  channel: MediaChannel;
  kind: "image" | "video";
  /** 上限，字节。与 `File.size` 直接比。 */
  maxBytes: number;
  /** 上限的人话写法，例如 `6 MB`。错误提示里用它。 */
  maxLabel: string;
  /**
   * MIME → 落盘扩展名。**它就是白名单** —— 不在里面的类型一律拒。
   * 黑名单与「这个通道收不收视频」都已经在构建它的时候扣掉了，调用方不必再判。
   */
  types: ReadonlyMap<string, string>;
  /** 允许的格式的人话写法，例如 `JPEG、PNG 或 WebP`。 */
  formatsLabel: string;
};

/* -------------------------------------------------------------------------- */
/* 解析                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 某个通道现在能收什么。
 *
 * ── `privileged` 是什么 ─────────────────────────────────────────────────
 * 「这次上传走的是不是**后台**那条路」（调用方已经过了 `requireEditor`）。它只影响
 * 一件事：`allowSvgInAdmin` 打开时，后台可以传 SVG 而前台不能。
 *
 * ⚠️ **它由调用方声明，不是这里从会话里推出来的。** 这一层刻意不碰请求上下文
 * （服务层不做鉴权是本项目一贯的分法）—— 而一个「自己判断自己有没有权限」的策略
 * 函数，会把那条界线从 guard 挪到一个没人会去审的服务模块里。
 */
export async function resolveMediaPolicy(
  channel: MediaChannel,
  kind: "image" | "video",
  options: { privileged?: boolean } = {},
): Promise<MediaPolicy> {
  const values = await getCommittedSettingValues(["files.mediaPolicy"]);
  const settings = parsePolicySettings(values.get("files.mediaPolicy"));

  /*
    「应用相册到全部」打开时，**所有通道按相册那套算**。

    ⚠️ 它是覆盖，不是复制：`settings.channels` 里各自的值一个字节都没动
    （站主 2026-09-12 明确要求「保留各自值，关闭 Toggle 后恢复」）。
  */
  const active = settings.applyAlbumToAll
    ? settings.channels.album
    : settings.channels[channel];

  const fallback = DEFAULT_POLICY.channels[channel];
  const allow = kind === "image" ? active.imageAllow : active.videoAllow;
  const block = new Set(kind === "image" ? active.imageBlock : active.videoBlock);
  const maxMb = clampMb(
    kind === "image" ? active.imageMaxMb : active.videoMaxMb,
    kind === "image" ? fallback.imageMaxMb : fallback.videoMaxMb,
  );

  /*
    这个通道收不收视频。

    ⚠️ 判的是**生效的那一份**（`active`，也就是可能被相册覆盖过的那一份），
    不是 `settings.channels[channel]` —— 用后者的话，一键应用之后「相册收视频、
    头像不收」这条差别会失效，而画面上看不出任何异常。
  */
  if (kind === "video" && !active.videoEnabled) {
    return {
      channel,
      kind,
      maxBytes: mbToBytes(maxMb),
      maxLabel: formatMaxSize(maxMb),
      types: new Map(),
      formatsLabel: formatAllowList([]),
    };
  }

  const mimes = allow.filter((mime) => !block.has(mime));

  /*
    SVG 的特许。

    只在**后台路径**、且开关打开时放行 —— 而且它放行的只是「能不能进来」，
    内容扫描（`inspectSvg`）在 `site-assets.ts` 里照样会跑。
  */
  if (options.privileged && settings.allowSvgInAdmin && kind === "image") {
    if (!mimes.includes(VECTOR_FORMAT.value)) {
      mimes.push(VECTOR_FORMAT.value);
    }
  }

  const formats: MediaFormat[] = mimes
    .map((mime) => {
      const extension = EXTENSION_BY_MIME.get(mime);
      return extension ? { value: mime, label: labelOf(mime), extension } : null;
    })
    .filter((format): format is MediaFormat => format !== null);

  const types = new Map<string, string>();
  for (const format of formats) types.set(format.value, format.extension);

  return {
    channel,
    kind,
    maxBytes: mbToBytes(maxMb),
    maxLabel: formatMaxSize(maxMb),
    types,
    formatsLabel: formatAllowList(formats.map((format) => format.label)),
  };
}

function labelOf(mime: string): string {
  return ALL_FORMATS.find((format) => format.value === mime)?.label ?? mime;
}

/* -------------------------------------------------------------------------- */
/* 给人看的那句话                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 一句「这个入口能传什么、能传多大」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一句必须由服务端生成，不能写在各页面里
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-12 报的问题正是这个：站点图标那一页写着「单个文件不超过 1 MB」，
 * 而那个 1 是**写死的** —— 站长把上限改成 4 MB 之后，界面上那句话还在说 1 MB。
 * 那不是「文案有点旧」，是**界面在说一句与事实相反的话**。
 *
 * 所以说明文字与校验走**同一个来源**：`maxLabel` 与 `formatsLabel` 都是上面
 * `resolveMediaPolicy()` 的产物，而它读的正是校验用的那份设置。改一处，两处一起变。
 *
 * ── 措辞（站主 2026-09-13 定的文风）──────────────────────────────────────
 * 陈述式、准确、可操作，不寒暄、不劝告。两句话：先说收什么，再说多大。
 * 顺序不能反 —— 「不超过 1 MB」单独出现时，读的人不知道说的是哪一档。
 */
export function uploadHint(policy: MediaPolicy): string {
  return `支持 ${policy.formatsLabel}。单个文件不超过 ${policy.maxLabel}。`;
}

/** 设置页里几处上传说明需要的那几句。 */
export type UploadHints = {
  /** 站点图标（`general/site-icon`）。 */
  icon: string;
  /** 站点背景图（`admin/login-background`）。 */
  background: string;
  /** 首页 Hero 的图（`appearance/hero`）。 */
  heroImage: string;
  /** 首页 Hero 的视频（`appearance/hero`）。 */
  heroVideo: string;
};

/**
 * 三页设置要的那四句话。
 *
 * ⚠️ **只在需要的那三页调它。** 它会读三次策略（每次一次 `IN (...)`），而设置页
 * 大多数模块与上传无关 —— 让每一页都付这笔开销，与「蝴蝶锁的状态只在那一页读」
 * 是同一条判据（见那个页面里 `PanelContext` 的注释）。
 *
 * 图标与背景图各自取自己那一档（它们上限不同），Hero 的图走 `system`
 * —— 它就是站点自己用的那张大图。
 */
export async function resolveUploadHints(): Promise<UploadHints> {
  const [icon, system, video] = await Promise.all([
    resolveMediaPolicy("icon", "image"),
    resolveMediaPolicy("system", "image"),
    resolveMediaPolicy("video", "video"),
  ]);

  return {
    icon: uploadHint(icon),
    background: uploadHint(system),
    heroImage: uploadHint(system),
    heroVideo: uploadHint(video),
  };
}

/* -------------------------------------------------------------------------- */
/* 前台上传入口要的那一条                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 头像上传的说明与限制 —— 前台的用户中心要用。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不并进上面的 `resolveUploadHints()`
 * ══════════════════════════════════════════════════════════════════════════
 * 那个函数上面写着「只在需要的那三页调它」，理由是它会读三次策略。头像的调用点
 * 在**前台**（用户中心那一页），与设置页那三页出现的时机毫无关系 —— 并进去的话，
 * 每一页都要为它多付一次读取，而那个函数取名与注释都在说它是设置页的东西。
 *
 * 分成两个函数之后，两边各自只读自己那一档。
 *
 * ── 为什么给的是结构而不是一句话 ────────────────────────────────────────
 * 界面要的东西有三样：一句给人看的说明（`text`）、`<input accept>` 那个属性
 * （`accept`）、以及一个提交前的本地检查（`maxBytes`）。只给一句话的话，后面两样
 * 会各自在界面上写死一份 —— 而「界面说着 1 MB、服务端按 2 MB 判」正是
 * `uploadHint()` 上面那段注释里站主报过的那个问题，只是换了个地方复发。
 *
 * ⚠️ 它读的是**已发布版本**的设置（`resolveMediaPolicy` 内部），与上传时校验用的是
 * 同一份 —— 站主改了草稿还没应用时，界面说的与服务器判的一致。
 */
export type AvatarUploadHint = {
  /** 一句话：「支持 JPEG、PNG 或 WebP。单个文件不超过 2 MB。」 */
  text: string;
  /** 允许的 MIME，直接喂给 `<input accept>`。 */
  accept: string[];
  /** 上限，字节。与 `File.size` 直接比，界面可以在提交前先拦一道。 */
  maxBytes: number;
  /** 上限的人话写法，例如 `2 MB`。 */
  maxLabel: string;
};

export async function resolveAvatarUploadHint(): Promise<AvatarUploadHint> {
  /*
    ⚠️ 与 `saveAvatar()` 逐字同一个调用 —— 同一档通道、同样不给 `privileged`。

    两边只要有一处不同（比如这边忘了传、那边传了个 true），界面说的与服务器判的
    就会在 SVG 那一条上分叉：后台可以传 SVG 而前台不能，而头像是用户传的。
  */
  const policy = await resolveMediaPolicy("avatar", "image");

  return {
    text: uploadHint(policy),
    accept: [...policy.types.keys()],
    maxBytes: policy.maxBytes,
    maxLabel: policy.maxLabel,
  };
}

/* -------------------------------------------------------------------------- */
/* 媒体扩展                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一次「非媒体文件」上传要用的那条规则。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `MediaPolicy` 是两个并行的形状，不是同一个东西的两种用法
 * ══════════════════════════════════════════════════════════════════════════
 * `MediaPolicy` 里那个 `types` 是**一张 MIME 表**，而它同时承担了「白名单」与
 * 「落盘扩展名」两件事 —— 那是因为图片与视频的格式就那么几种，一张表列得完。
 *
 * 这一份不能那么做：扩展名**列不完**，而且 `.zip` 的 MIME 在三个浏览器里可能是
 * `application/zip`、`application/x-zip-compressed` 或者空串。所以这里的判据是
 * **扩展名**（`judgeExtension`），落盘扩展名也直接取自文件名，不经过任何表。
 *
 * 📌 两者都住在文件里而不是各开一个模块，是因为它们回答的是同一个问题
 * （「这次上传收不收」），只是管的文件不同。分开之后，「上传准入有几条路」
 * 这件事就没有一个地方读得全了。
 */
export type ExtensionPolicy = {
  /**
   * **该用哪一份名单** —— 后台那份还是前台那份。
   *
   * ⚠️ 返回名单本身而不是一个判定函数：判定是纯逻辑（`judgeExtension`），
   * 不需要每次上传都重新包一层闭包。
   */
  list: ExtensionListSetting;
  /** 上限，字节。与 `File.size` 直接比。 */
  maxBytes: number;
  /** 上限的人话写法，例如 `50 MB`。错误提示里用它。 */
  maxLabel: string;
};

/**
 * 一次「非媒体文件」上传现在收不收、能多大。
 *
 * ── `privileged` 与 `resolveMediaPolicy` 那一个是同名的**同一个意思** ────
 * 「这次上传走的是不是后台那条路」（调用方已经过了 `requireEditor`）。它决定
 * 拿后台那份名单还是前台那份。
 *
 * ⚠️ 同样**由调用方声明**，这一层不碰请求上下文 —— 理由逐字相同，见上面那个
 * 函数的注释。一个「自己判断自己有没有权限」的策略函数会把那条界线从 guard
 * 挪到一个没人会去审的服务模块里。
 */
export async function resolveExtensionPolicy(
  options: { privileged?: boolean } = {},
): Promise<ExtensionPolicy> {
  const values = await getCommittedSettingValues(["files.mediaExtensions"]);
  const settings = parseExtensionSettings(values.get("files.mediaExtensions"));

  const maxMb = clampAttachmentMb(settings.attachmentMaxMb);

  return {
    list: options.privileged === true ? settings.backend : settings.frontend,
    maxBytes: mbToBytes(maxMb),
    maxLabel: formatMaxSize(maxMb),
  };
}
