/**
 * 首页 Hero 的配置形状。
 *
 * 与 `chrome.ts` 同一条分界：纯数据、类型与默认值在这里（`registry.ts` 要加载它，
 * 而注册表不能碰 zod），校验在 `lib/validation/hero.ts`。理由见 `chrome.ts` 的开头。
 */

/**
 * 两种形态。
 *
 * `id` 会写进配置并被渲染层用来选实现，因此改名等于破坏已有数据；`label` 与
 * `description` 只用于后台的选择界面（以及示意图的图注）。
 */
export const HERO_FORMS = [
  {
    id: "banner",
    label: "横幅",
    description: "带圆角的横幅，嵌于版心之内。其下呈现个人资料与最近文章。",
  },
  {
    id: "fullscreen",
    label: "首屏全屏海报",
    description: "媒体铺满整个首屏，标题与副标题居中覆盖其上。",
  },
] as const;

export type HeroForm = (typeof HERO_FORMS)[number]["id"];

export const heroFormIds = HERO_FORMS.map((form) => form.id) as [
  HeroForm,
  ...HeroForm[],
];

export const HERO_MEDIA_TYPES = [
  { id: "image", label: "图片", description: "单张静态图片。" },
  {
    id: "video",
    label: "视频",
    description: "自动循环播放，静音，无播放控件。",
  },
] as const;

export type HeroMediaType = (typeof HERO_MEDIA_TYPES)[number]["id"];

export const heroMediaTypeIds = HERO_MEDIA_TYPES.map((type) => type.id) as [
  HeroMediaType,
  ...HeroMediaType[],
];

/**
 * 横幅的通栏底色来源。
 *
 * 底色铺在**整个 section** 上，不是那张圆角卡片里 —— 卡片里的图片始终是裁切铺满的，
 * 底色在卡片四周的留白里显出来，像一层从画面里漫出来的光。
 *
 * 三种：不加任何装饰、用同一份媒体放大模糊后的弥散版、或一块自定义纯色。默认是
 * 「无效果」—— 它是在这个设置存在**之前**横幅的样子，一种额外的装饰不该在没人要求
 * 的时候自动出现。
 *
 * 全屏海报没有这个选项：媒体铺满整屏，没有「之外」需要处理。
 */
export const HERO_BACKDROPS = [
  {
    id: "none",
    label: "无效果",
    description: "卡片之外即页面自身的底色。",
  },
  {
    id: "diffuse",
    label: "弥散背景",
    description: "将同一份媒体放大并模糊，铺作通栏底色。",
  },
  {
    id: "color",
    label: "自定义颜色",
    description: "以指定的纯色作为通栏底色。",
  },
] as const;

export type HeroBackdrop = (typeof HERO_BACKDROPS)[number]["id"];

export const heroBackdropIds = HERO_BACKDROPS.map((backdrop) => backdrop.id) as [
  HeroBackdrop,
  ...HeroBackdrop[],
];

export type HeroMedia = {
  type: HeroMediaType;
  /** 媒体地址。站内路径或 http(s)。 */
  src: string;
  /** 仅视频使用：封面图。视频就绪前、或浏览器不播放时显示。可空。 */
  poster: string;
};

export type Hero = {
  form: HeroForm;
  media: HeroMedia;
  /**
   * 仅横幅：通栏底色的来源。
   *
   * 默认「无效果」—— 卡片之外就是页面原有的底色，与加这个设置之前完全一样。底色是
   * 一种额外的装饰，不该在没人要求的时候自动出现。
   */
  backdrop: HeroBackdrop;
  /** 仅横幅且 `backdrop` 为 `color` 时生效。 */
  backdropColor: string;
  /** 仅全屏海报：标题。留空则不显示。 */
  title: string;
  /** 仅全屏海报：副标题。留空则不显示。 */
  subtitle: string;
  /**
   * 仅全屏海报：右侧那个圆形头像。留空则不显示。
   *
   * 挂在 Hero 上而不是复用 `lib/site.ts` 里写死的 `profile`，是因为它属于「这幅海报
   * 长什么样」的一部分。等「通用 → 站点图标」做出来（favicon / 导航栏 / 页脚那套），
   * 这里的默认值可以改成从那里读 —— 那时它才是真正全站唯一的一份站点头像。
   */
  avatar: string;
};

/**
 * 默认配置。
 *
 * 媒体沿用站点原先写死在首页里的那张 `/images/hero.jpg`，所以升级之后首页看不出
 * 变化 —— 只是它现在可以被改了。全屏海报的标题与副标题默认留空：默认形态是横幅，
 * 而一处「两者都空就什么都不显示」的海报是诚实的表达，比擅自拿站名去填要好。
 */
export const DEFAULT_HERO: Hero = {
  form: "banner",
  media: { type: "image", src: "/images/hero.jpg", poster: "" },
  backdrop: "none",
  backdropColor: "#0a0a0f",
  title: "",
  subtitle: "",
  // 沿用首页个人资料区已经在用的那张图，所以切到全屏海报时右侧不会是空的。
  avatar: "/images/avatar.jpg",
};

/** 取某种形态的元数据，用于后台的说明与示意图图注。 */
export function heroFormMeta(id: HeroForm) {
  return HERO_FORMS.find((form) => form.id === id);
}
