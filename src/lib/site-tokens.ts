/**
 * 站点变量 —— **一处注册表，所有「可以填占位符」的文本共用它**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它存在的理由：这个项目已经有**两套**这样的名字了
 * ══════════════════════════════════════════════════════════════════════════
 * 搜索框的提示文字用 `{site.domain}` / `{site.title}`（`settings/search.ts`），
 * 页脚用 `{year}` / `{site_name}`（更早的一批）。两套的写法不一样，而当时那个
 * 「不是笔误」的判断是对的 —— 页脚那一套要改就得连带一次数据迁移。
 *
 * 但代价已经出现了：**站主在两个设置页里看到的是两套术语表**，而第三处要加的时候
 * 该跟哪一套，没有答案。Linker 要的正是第三处（站点标题 / 链接 / 深浅色 icon /
 * 描述 / 标语），且管理员明确要求 `{XXX.XXXX}` 这种点分写法。
 *
 * 所以这里把**站点变量**本身做成一处注册表：名字、含义、取值方式全在这里。
 * 各个设置项各自的 token 清单（如果有特殊项）仍然可以有自己的，但
 * **凡是「站点的某个属性」这一类，只有这一份**。
 *
 * ── ⚠️ 与搜索/页脚那两套的关系（今天不改，但方向定下来了）──────────────
 * 这一轮**不动**那两处的数据与解析 —— 它们各自的 token 已经写进了站主配好的值里，
 * 改名字等于让那些值失效。方向是：**将来它们各自迁移到这一份上**，迁移时把旧写法
 * 作为**别名**接受（见下面的 `LEGACY_ALIASES`），那样既不动数据、也不动站主的肌肉记忆。
 *
 * 📌 `LEGACY_ALIASES` 今天就写好并使用，即使 Linker 自己用不到它 —— 它让「迁移」
 * 变成一次**只改设置项、不改站主值**的动作，而那正是一件不会拖到最后变成考古的事。
 *
 * ── 这个文件是纯数据 + 纯函数 ──────────────────────────────────────────
 * 它被服务端组件、客户端组件与探针同时加载：不 import `server-only`、不读库、
 * 不 import React。取值的那一半在 `lib/services/site-tokens.ts`。
 */

/**
 * 一个站点变量。
 *
 * `key` 是**接口**：它会被站主敲进输入框、被存进设置、被写进文档。
 * 改它等于把已经填好的值作废（旧值还在库里，但没人认它，也不会报错）。
 */
export type SiteToken = {
  /** 含花括号的完整写法，例如 `{site.title}`。 */
  key: string;
  /** 后台「可用变量」列表里显示的名字。 */
  label: string;
  /** 一句话说明它取的是哪一个设置。 */
  description: string;
};

/**
 * 全部站点变量。
 *
 * ⚠️ **顺序就是后台那个列表的顺序**，按「站主最可能先用到哪个」排，
 * 不是按字母 —— 一张按字母排的变量表在中文界面里没有可读性。
 */
export const SITE_TOKENS: readonly SiteToken[] = [
  {
    key: "{site.title}",
    label: "站点标题",
    description: "站点标题设置中的名称。",
  },
  {
    key: "{site.url}",
    label: "站点链接",
    description: "站点的完整地址，含 https://。",
  },
  {
    key: "{site.slogan}",
    label: "站点标语",
    description: "站点标语设置中的一句话。",
  },
  {
    key: "{site.description}",
    label: "站点描述",
    description: "站点描述设置中的介绍文字。通常比站点标语长。",
  },
  {
    key: "{site.icon.light}",
    label: "浅色图标",
    description: "浅色模式下页头站点图标的地址。",
  },
  {
    key: "{site.icon.dark}",
    label: "深色图标",
    description: "深色模式下页头站点图标的地址。",
  },
];

/** 变量名 → 说明。查不认识的变量时返回 `undefined`。 */
export const SITE_TOKEN_BY_KEY: ReadonlyMap<string, SiteToken> = new Map(
  SITE_TOKENS.map((token) => [token.key, token]),
);

/**
 * 旧写法 → 新写法。
 *
 * ⚠️ **这是一张迁移用的桥，不是第二个真相。** 它让「把某个设置项从旧 token 迁到
 * 这一份上」变成一次**只改设置项代码**的动作：站主已经配好的值里那些旧写法照旧
 * 展开得出来，不必写数据迁移、也不必去通知任何人改文案。
 *
 * 📌 一个旧写法在这里出现，前提是**它的含义与新写法完全一致**。含义有细微差别的
 * （比如 `{site.domain}` 取的是主机名而不是整条地址）**不要**映射过来 ——
 * 那种「差不多」正是会安静地改掉站主文案的那种错。它要迁移时得在自己的设置项里
 * 单独处理。
 */
export const LEGACY_ALIASES: ReadonlyMap<string, string> = new Map([
  ["{site_name}", "{site.title}"],
]);

/**
 * 展开一段文本里的站点变量。
 *
 * ── 三条判据 ────────────────────────────────────────────────────────────
 *   1. **认不出来的变量原样留着。** 不删、不换成空串 —— 站主在界面上会看到一个
 *      自己没写过的 `{site.xxx}` 留在那儿，那就是「这个变量不存在」最好的提示；
 *      换成空串则表现为「我写的东西不见了」，而没有人会怀疑是变量名写错了。
 *   2. **别名与新写法结果相同。** 见 `LEGACY_ALIASES`。
 *   3. **不做任何转义。** 展开结果作为文本节点交给 React，会被自动转义 ——
 *      因此这里没有 XSS 面，也就不需要转义处理（与 `expandSearchText` 同一个判断）。
 *
 * 📌 值缺失时给空串。⚠️ 但**不要**用它去判断「这一项配了没有」—— 见下面那条。
 */
export function expandSiteTokens(
  text: string,
  values: SiteTokenValues,
): string {
  let result = text;

  for (const [legacy, canonical] of LEGACY_ALIASES) {
    result = result.split(legacy).join(canonical);
  }

  for (const token of SITE_TOKENS) {
    const value = valueFor(token.key, values);
    result = result.split(token.key).join(value);
  }

  return result;
}

/**
 * 这一段文本里用了哪些站点变量。
 *
 * ⚠️ 后台的「预览」要用它，而**不是**用「展开前后一不一样」来判断 ——
 * 展开前后一样也可能是因为那几个变量**恰好都是空值**，而那时站主会以为
 * 「变量没生效」。判据要打在「文本里出现了哪些 key」上，不打在结果上。
 */
export function tokensUsedIn(text: string): SiteToken[] {
  const normalized = [...LEGACY_ALIASES].reduce(
    (carry, [legacy, canonical]) => carry.split(legacy).join(canonical),
    text,
  );

  return SITE_TOKENS.filter((token) => normalized.includes(token.key));
}

/** 这一段文本里有没有写了但不存在的 `{site.*}`。 */
export function unknownSiteTokensIn(text: string): string[] {
  const found = text.match(/\{site\.[a-zA-Z0-9_.]+\}/g) ?? [];
  const normalized = [...LEGACY_ALIASES].reduce(
    (carry, [legacy, canonical]) => carry.split(legacy).join(canonical),
    text,
  );

  return [
    ...new Set(
      (normalized.match(/\{site\.[a-zA-Z0-9_.]+\}/g) ?? found).filter(
        (token) => !SITE_TOKEN_BY_KEY.has(token),
      ),
    ),
  ];
}

/* -------------------------------------------------------------------------- */
/* 取值                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 展开一段文本要用到的全部值。
 *
 * ⚠️ **它是一份快照，不是几个设置项的句柄** —— 传进来就定死了。
 * 那样「同一个页面上两处文案展开出不同结果」就不可能发生（各自读一次设置的话，
 * 开发模式下工作副本与快照的差别会让它们不一致）。
 */
export type SiteTokenValues = {
  title: string;
  url: string;
  slogan: string;
  description: string;
  iconLight: string;
  iconDark: string;
};

/** 全空的取值 —— 全新安装、或某一项读不到时用。 */
export const EMPTY_SITE_TOKEN_VALUES: SiteTokenValues = {
  title: "",
  url: "",
  slogan: "",
  description: "",
  iconLight: "",
  iconDark: "",
};

function valueFor(key: string, values: SiteTokenValues): string {
  switch (key) {
    case "{site.title}":
      return values.title;
    case "{site.url}":
      return values.url;
    case "{site.slogan}":
      return values.slogan;
    case "{site.description}":
      return values.description;
    case "{site.icon.light}":
      return values.iconLight;
    case "{site.icon.dark}":
      return values.iconDark;
    default:
      return "";
  }
}
