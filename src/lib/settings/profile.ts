/**
 * 首页那张「站长名片」的内容。
 *
 * 纯数据：类型、默认值与取值收敛函数。注册表要引用默认值，校验层要引用类型，前台与
 * 后台的编辑器都要用 —— 放在这里，三处引用的是同一份。
 *
 * 它对应的设置项是 `appearance.profile`（`custom` 控件），值整份存进 JSONB。
 */

/** 「指示灯」的颜色档位。 */
export const INDICATOR_TONES = [
  { id: "green", label: "绿色" },
  { id: "amber", label: "橙色" },
  { id: "red", label: "红色" },
  { id: "brand", label: "品牌色" },
] as const;

export type IndicatorTone = (typeof INDICATOR_TONES)[number]["id"];

export const indicatorToneIds = INDICATOR_TONES.map((tone) => tone.id) as [
  IndicatorTone,
  ...IndicatorTone[],
];

/**
 * 名片上那一排链接按钮。
 *
 * 与 `SocialEntry`（站点社交链接）是两回事：那个带平台与图标，用来在页脚与海报上画
 * 圆形图标；这个是名片上的文字按钮，带一句 `note` 作 tooltip。`useSocial` 打开时，
 * 名片改用站点的社交链接作为**数据来源**，但画的仍然是这一套按钮 —— 视觉不跟着变。
 */
export type ProfileLink = {
  label: string;
  href: string;
  note: string;
};

export type SiteProfile = {
  /** 头像地址。空串表示没有，此时不渲染头像。 */
  avatar: string;
  name: string;
  handle: string;
  bio: string;
  /**
   * 站长所在时区（IANA 名）。
   *
   * 名片上把这一项显示成 `GMT+8` 这样的偏移标签，用的是统一的 `zoneOffsetLabel` ——
   * 与「时间和地区」里的站点时区是同一套能力，只是可以各填各的：站点时区决定时间怎么
   * 显示，这一项说的是站长人在哪儿（两者经常不同，例如站点按 UTC 记录、人住在 +08:00）。
   */
  timeZone: string;
  /** 名片上的「Working on」。空串表示不显示这一条。 */
  workingOn: string;
  indicator: {
    tone: IndicatorTone;
    text: string;
  };
  links: {
    /**
     * 用站点的社交链接清单，而不是下面手写的那一份。
     *
     * 打开时 `custom` 被忽略、界面上的手写项隐藏 —— 这两件事是同一个开关的两面：
     * 一份数据只有一个来源，界面要跟着显示那唯一的一个。
     */
    useSocial: boolean;
    /** `useSocial` 打开时要显示哪几个社交链接（存的是 `SocialEntry.platform`）。 */
    social: string[];
    /** `useSocial` 关闭时用的手写清单。 */
    custom: ProfileLink[];
  };
};

export const DEFAULT_PROFILE: SiteProfile = {
  avatar: "/images/avatar.jpg",
  name: "icerya",
  handle: "icerya",
  bio: "A quiet place to collect what I'm working on, what I'm reading, and the pictures I keep coming back to.",
  timeZone: "",
  workingOn: "Omini Space",
  indicator: { tone: "green", text: "Open to new ideas" },
  links: {
    useSocial: false,
    social: [],
    /*
      RSS 这一条回到默认值里了 —— 订阅源现在是存在的（`app/rss.xml/route.ts`）。

      它此前被刻意拿掉过：那时 `/rss.xml` 是一个不存在的地址，而全新安装的首页上默认
      挂着一条死链，比少一个入口更坏。当时的注释写着「等订阅功能真做出来再加回去」，
      这就是那一步。
    */
    custom: [
      { label: "GitHub", href: "https://github.com", note: "Code and experiments" },
      { label: "Email", href: "mailto:hello@example.com", note: "Say hello" },
      {
        label: "RSS",
        href: "/rss.xml",
        note: "Posts and essays, when they happen",
      },
    ],
  },
};

/** 一个链接最多多长。防御性的上限：这个值会整份写进 JSONB。 */
export const MAX_PROFILE_LINKS = 12;
export const MAX_PROFILE_NAME_LENGTH = 60;
export const MAX_PROFILE_BIO_LENGTH = 400;

/**
 * 取值收敛：把库里那份可能来自旧版本、或者被人手工改坏的对象收成一个完整的名片。
 *
 * 逐字段回退而不是整份丢弃（与 `parseHero` 的做法相反）。差别在于这张名片的字段彼此
 * 独立：一个坏掉的 `workingOn` 没有理由让头像也跟着回到默认值 —— 那是 Hero 的情况，
 * 那里五种形态互相排斥，缺一个字段整份就不成立。
 */
export function profileValue(value: unknown): SiteProfile {
  if (typeof value !== "object" || value === null) return DEFAULT_PROFILE;

  const raw = value as Partial<Record<keyof SiteProfile, unknown>>;

  const text = (input: unknown, fallback: string): string =>
    typeof input === "string" ? input : fallback;

  const indicator = (
    typeof raw.indicator === "object" && raw.indicator !== null
      ? raw.indicator
      : {}
  ) as { tone?: unknown; text?: unknown };

  const links = (
    typeof raw.links === "object" && raw.links !== null ? raw.links : {}
  ) as { useSocial?: unknown; social?: unknown; custom?: unknown };

  return {
    avatar: text(raw.avatar, DEFAULT_PROFILE.avatar),
    name: text(raw.name, DEFAULT_PROFILE.name),
    handle: text(raw.handle, DEFAULT_PROFILE.handle),
    bio: text(raw.bio, DEFAULT_PROFILE.bio),
    timeZone: typeof raw.timeZone === "string" ? raw.timeZone : "",
    workingOn: text(raw.workingOn, DEFAULT_PROFILE.workingOn),
    indicator: {
      tone: indicatorToneIds.includes(indicator.tone as IndicatorTone)
        ? (indicator.tone as IndicatorTone)
        : DEFAULT_PROFILE.indicator.tone,
      text: text(indicator.text, DEFAULT_PROFILE.indicator.text),
    },
    links: {
      useSocial: links.useSocial === true,
      social: Array.isArray(links.social)
        ? links.social.filter((item): item is string => typeof item === "string")
        : [],
      custom: Array.isArray(links.custom)
        ? links.custom.filter(isProfileLink).slice(0, MAX_PROFILE_LINKS)
        : DEFAULT_PROFILE.links.custom,
    },
  };
}

function isProfileLink(value: unknown): value is ProfileLink {
  if (typeof value !== "object" || value === null) return false;

  const link = value as Partial<ProfileLink>;

  return (
    typeof link.label === "string" &&
    typeof link.href === "string" &&
    typeof link.note === "string"
  );
}
