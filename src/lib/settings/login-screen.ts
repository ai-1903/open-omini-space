/**
 * 独立登录页的配置形状。
 *
 * 与 `chrome.ts`、`hero.ts` 同一条分界：类型、常量与默认值住在该模块，设置注册表要
 * 加载该模块，而注册表不得引入 zod；校验在 `lib/validation/login-screen.ts`。
 *
 * 值存进 `site_settings` 的 `appearance.loginScreen`（JSONB），因此以后增加一种背景
 * 或一个开关都无需改表。
 */

/** 两种排版方式。 */
export const LOGIN_LAYOUTS = [
  {
    id: "split",
    label: "两侧布局",
    description: "站点图标与标题在左，登录表单在右。",
  },
  {
    id: "center",
    label: "中心布局",
    description: "站点图标与标题在上，登录表单在下方居中。",
  },
] as const;

export type LoginLayout = (typeof LOGIN_LAYOUTS)[number]["id"];

export const loginLayoutIds = LOGIN_LAYOUTS.map((layout) => layout.id) as [
  LoginLayout,
  ...LoginLayout[],
];

/**
 * 打勾列表的默认条目。
 *
 * 站主可以增删改并调序，因此该常量只是初值。默认三句与登录对话框的说明同源：登录后
 * 可以管理个人资料、参与评论，管理员账号还可以进入后台。
 */
export const LOGIN_CHECKLIST: readonly string[] = [
  "管理个人资料",
  "参与评论",
  "管理员账号可进入后台",
];

/** 打勾列表的上限。编辑器与校验共用同一个数。 */
export const LOGIN_CHECKLIST_MAX = 6;

/** 单条的长度上限。 */
export const LOGIN_CHECKLIST_ITEM_MAX_LENGTH = 40;

/** 遮罩的两档：自动按深浅模式各取一组默认值，自定义由站长分别指定。 */
export const LOGIN_MASK_MODES = [
  {
    id: "auto",
    label: "默认（自动）",
    description: "浅色模式铺 80% 白色遮罩，深色模式铺 70% 黑色遮罩。",
  },
  {
    id: "custom",
    label: "自定义",
    description: "浅色模式与深色模式分别指定遮罩颜色与不透明度。",
  },
] as const;

export type LoginMaskMode = (typeof LOGIN_MASK_MODES)[number]["id"];

export const loginMaskModeIds = LOGIN_MASK_MODES.map((mode) => mode.id) as [
  LoginMaskMode,
  ...LoginMaskMode[],
];

export type LoginMaskSide = {
  /** `#rrggbb`。 */
  color: string;
  /** 0 到 100，单位是百分数。 */
  opacity: number;
};

export type LoginMask =
  | { mode: "auto" }
  | {
      mode: "custom";
      light: LoginMaskSide;
      /**
       * 深色模式沿用浅色模式的遮罩色，与「外观 - 色彩」里的品牌色同步开关属于同一种
       * 交互。打开时 `dark.color` 仍保存在配置里，只是不再参与渲染。
       */
      darkFollowsLight: boolean;
      dark: LoginMaskSide;
    };

/** 浅色模式下的自动遮罩：80% 白。 */
export const AUTO_MASK_LIGHT: LoginMaskSide = { color: "#ffffff", opacity: 80 };

/** 深色模式下的自动遮罩：70% 黑。 */
export const AUTO_MASK_DARK: LoginMaskSide = { color: "#000000", opacity: 70 };

/** 六种背景样式。 */
export const LOGIN_BACKGROUND_TYPES = [
  { id: "color", label: "颜色", description: "以单一颜色铺满背景。" },
  { id: "gradient", label: "渐变", description: "两端颜色之间按角度过渡。" },
  { id: "diffuse", label: "弥散", description: "两团品牌色光斑相互交叠。" },
  { id: "tech", label: "科技", description: "网状点线沿背景铺开。" },
  { id: "image", label: "图片", description: "单张静态图片铺满背景。" },
  {
    id: "video",
    label: "视频",
    description: "循环播放、静音、无播放控件的视频。",
  },
] as const;

export type LoginBackgroundType = (typeof LOGIN_BACKGROUND_TYPES)[number]["id"];

export const loginBackgroundTypeIds = LOGIN_BACKGROUND_TYPES.map(
  (background) => background.id,
) as [LoginBackgroundType, ...LoginBackgroundType[]];

/**
 * 图片与视频共有的四组参数。
 *
 * 弥散与科技由渲染层绘制，颜色与渐变各只有一个取值，四组参数只对图片与视频有意义。
 */
type LoginMediaBackground = {
  src: string;
  mask: LoginMask;
  /** 模糊等级，0 到 200，单位是像素。 */
  blur: number;
  /** 饱和度，0 到 300，单位是百分数。 */
  saturation: number;
};

export type LoginBackground =
  | { type: "diffuse" }
  | { type: "tech" }
  | { type: "color"; color: string }
  | { type: "gradient"; from: string; to: string; angle: number }
  | ({ type: "image" } & LoginMediaBackground)
  | ({ type: "video" } & LoginMediaBackground);

export type LoginScreen = {
  layout: LoginLayout;
  /** 打勾列表的条目。空数组表示前台不显示该列表。 */
  checklist: string[];
  /** 独立页脚。关闭时页面不渲染页脚。 */
  standaloneFooter: boolean;
  /** 页脚文案，支持 `{year}` 与 `{site_name}`。 */
  footerText: string;
  /** 隐藏标题。两种布局都生效。 */
  hideTitle: boolean;
  /** 使用独立横版图标。 */
  wideIcon: boolean;
  /** 横版图标的浅色版本地址。留空时回退到站点图标。 */
  wideIconLight: string;
  /** 横版图标的深色版本地址。留空时回退到站点图标。 */
  wideIconDark: string;
  background: LoginBackground;
};

export const DEFAULT_LOGIN_SCREEN: LoginScreen = {
  layout: "split",
  checklist: [...LOGIN_CHECKLIST],
  standaloneFooter: true,
  footerText: "© {year} {site_name}",
  hideTitle: false,
  wideIcon: false,
  wideIconLight: "",
  wideIconDark: "",
  background: { type: "diffuse" },
};

/**
 * 编辑器里几个取色器的替身值。
 *
 * 用户切到某一类型、尚未取色时，草稿取用此处提供的值，与配置里的默认背景无关。
 */
export const LOGIN_COLOR_FALLBACK = "#0a0a0f";
export const LOGIN_GRADIENT_FROM_FALLBACK = "#0b1220";
export const LOGIN_GRADIENT_TO_FALLBACK = "#1e3a8a";

/** 模糊与饱和度的上限。编辑器与校验共用同一对边界。 */
export const LOGIN_BLUR_MAX = 200;
export const LOGIN_SATURATION_MAX = 300;

/**
 * 前台要呈现的打勾条目。
 *
 * 中心布局不显示打勾列表（管理员 2026-10-11 定的口径），因此布局为中心时一律返回空
 * 数组；条目被站主删光时同样为空，前台整块不显示。该规则收在此处而不是页面里，
 * 探针因此可以直接判。
 */
export function loginChecklistFor(screen: LoginScreen): readonly string[] {
  if (screen.layout === "center") return [];

  return screen.checklist;
}

/**
 * 登录说明里的「登录后可以……。」。
 *
 * 条目为空时退回默认条目：该句说的是账号能做什么，站主删掉的是列表，不是能力；
 * 而且该句必须永远由同一份数据生成，否则默认态与空列表态会各说一套。
 */
export function loginSummary(items: readonly string[] | null | undefined): string {
  const usable = (items ?? []).filter((item) => item.trim() !== "");
  const source = usable.length > 0 ? usable : LOGIN_CHECKLIST;

  return `登录后可以${source.join("，")}。`;
}

/**
 * 配置里的打勾条目，与排版无关。
 *
 * 登录对话框的说明要按站主配置的条目生成：对话框不区分两侧与中心布局，
 * 用 `loginChecklistFor()` 会在中心布局下拿到空数组，说明文案随即退回默认句，
 * 与设置里的条目对不上。
 */
export function loginChecklistItems(screen: LoginScreen): readonly string[] {
  return screen.checklist;
}

/**
 * 把遮罩配置解析成浅色与深色各自的一对值。
 *
 * 自动档返回上面两个常量；自定义档在同步开关打开时，用浅色遮罩色配深色不透明度。
 * 沿用只换色相，不透明度仍归深色模式自行决定。
 */
export function maskSides(mask: LoginMask): {
  light: LoginMaskSide;
  dark: LoginMaskSide;
} {
  if (mask.mode === "auto") {
    return { light: AUTO_MASK_LIGHT, dark: AUTO_MASK_DARK };
  }

  return {
    light: mask.light,
    dark: mask.darkFollowsLight
      ? { color: mask.light.color, opacity: mask.dark.opacity }
      : mask.dark,
  };
}

/**
 * 纯色、渐变与图片铺在背景层上所需的声明。
 *
 * 地址经 `JSON.stringify` 之后才进 `url()`，与 `backgroundToCss` 同一条做法：未转义
 * 的地址可以把后面的声明改写掉。弥散与科技由各自的层渲染，此处返回空对象。
 */
export function loginBackgroundCss(
  background: LoginBackground,
): Record<string, string> {
  switch (background.type) {
    case "color":
      return { backgroundColor: background.color };
    case "gradient":
      return {
        backgroundImage: `linear-gradient(${background.angle}deg, ${background.from}, ${background.to})`,
      };
    case "image":
      return {
        backgroundImage: `url(${JSON.stringify(background.src)})`,
        backgroundPosition: "center",
        backgroundSize: "cover",
      };
    default:
      return {};
  }
}

/** 图片与视频所在层的滤镜声明。其余类型返回 null。 */
export function loginMediaFilter(background: LoginBackground): string | null {
  if (background.type !== "image" && background.type !== "video") return null;

  return `blur(${background.blur}px) saturate(${background.saturation}%)`;
}

/** 该背景类型是否带遮罩、模糊与饱和度三组参数。 */
export function isMediaBackground(
  background: LoginBackground,
): background is Extract<LoginBackground, { type: "image" | "video" }> {
  return background.type === "image" || background.type === "video";
}
