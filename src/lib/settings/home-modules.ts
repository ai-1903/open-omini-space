/**
 * 首页多功能区的模块形状、默认顺序与默认文案。
 *
 * 值是 JSON 数组，顺序即前台渲染顺序；每项只带自身配置，类型由 `type` 区分。
 * 本文件是纯数据与类型（注册表要加载默认值），校验在
 * `lib/validation/home-modules.ts`。
 */

/** 三种列表模块的条数上下限。前端编辑器与校验共用同一份。 */
export const HOME_MODULE_LIMITS = {
  posts: { min: 1, max: 10, default: 3 },
  gallery: { min: 1, max: 12, default: 7 },
  moments: { min: 1, max: 10, default: 3 },
} as const;

/** 标题模块：三行文案，均可留空，全部留空时前台不渲染。 */
export type HomeHeadingModule = {
  type: "heading";
  eyebrow: string;
  title: string;
  description: string;
};

export type HomePostsModule = {
  type: "posts";
  /** 显示几条。 */
  limit: number;
};

export type HomeGalleryModule = {
  type: "gallery";
  /** 显示几张。 */
  limit: number;
};

export type HomeMomentsModule = {
  type: "moments";
  /** 显示几条。 */
  limit: number;
};

/** 更新频率。统计由组件自行读取，无需配置。 */
export type HomeUpdateFrequencyModule = {
  type: "updateFrequency";
};

/** 自定义 HTML。只由站长在后台填写，前台原样插入。 */
export type HomeCustomHtmlModule = {
  type: "customHtml";
  html: string;
};

/** 自定义 iframe。前台以 sandbox 隔离。 */
export type HomeCustomIframeModule = {
  type: "customIframe";
  url: string;
  title: string;
  height: number;
};

export type HomeModule =
  | HomeHeadingModule
  | HomePostsModule
  | HomeGalleryModule
  | HomeMomentsModule
  | HomeUpdateFrequencyModule
  | HomeCustomHtmlModule
  | HomeCustomIframeModule;

export type HomeModuleType = HomeModule["type"];

/** 后台「添加模块」里显示的类型名。 */
export const HOME_MODULE_TYPE_LABELS: Record<HomeModuleType, string> = {
  heading: "标题",
  posts: "文章列表",
  gallery: "相册",
  moments: "动态",
  updateFrequency: "更新频率",
  customHtml: "自定义 HTML",
  customIframe: "自定义 iframe",
};

/**
 * 默认标题文案。
 *
 * 与首页原先写死的三行一致：未配置模块列表时，前台看到的首页与升级前相同。
 */
export const DEFAULT_HOME_HEADING: HomeHeadingModule = {
  type: "heading",
  eyebrow: "Writing",
  title: "Latest posts",
  description: "Notes and longer pieces, published from the dashboard.",
};

/** 相册块的默认标题。原先写死在首页相册区域上方。 */
export const DEFAULT_HOME_GALLERY_HEADING: HomeHeadingModule = {
  type: "heading",
  eyebrow: "Gallery",
  title: "Things I keep looking at",
  description:
    "A small, unedited selection — some photographed, some drawn by other people.",
};

/**
 * 默认模块顺序。
 *
 * 标题、文章、相册标题、相册 —— 与改动前的首页逐块对应，作为未配置时的兼容布局。
 */
export const DEFAULT_HOME_MODULES: HomeModule[] = [
  { ...DEFAULT_HOME_HEADING },
  { type: "posts", limit: HOME_MODULE_LIMITS.posts.default },
  { ...DEFAULT_HOME_GALLERY_HEADING },
  { type: "gallery", limit: HOME_MODULE_LIMITS.gallery.default },
];

/** 新建一个空配置的模块，用于后台的「添加」。 */
export function createHomeModule(type: HomeModuleType): HomeModule {
  switch (type) {
    case "heading":
      return { type: "heading", eyebrow: "", title: "", description: "" };
    case "posts":
      return { type: "posts", limit: HOME_MODULE_LIMITS.posts.default };
    case "gallery":
      return { type: "gallery", limit: HOME_MODULE_LIMITS.gallery.default };
    case "moments":
      return { type: "moments", limit: HOME_MODULE_LIMITS.moments.default };
    case "updateFrequency":
      return { type: "updateFrequency" };
    case "customHtml":
      return { type: "customHtml", html: "" };
    case "customIframe":
      return { type: "customIframe", url: "", title: "", height: 360 };
  }
}
