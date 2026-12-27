/*
  国家/地区代码 → 主时区。初始化向导第 2 步用。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这是一份**手工维护的数据**，而且没有依赖可以替代它
  ══════════════════════════════════════════════════════════════════════════
  运行时的 `Intl.supportedValuesOf("timeZone")` 给得出 418 个 IANA 时区，
  但它**没有国家这一维** —— 时区名里是城市（`Asia/Shanghai`），不是国家。
  所以要「输入国家代码自动带出时区」，只能自己带一份映射。

  ── 维护约定 ────────────────────────────────────────────────────────────
  · 每个国家给**一个主时区**（人口最多、或首都所在的那一个）。跨多时区的大国
    （美、俄、澳、巴西…）取首都那个，用户可在界面上改成任何一个 IANA 时区 ——
    这个表只是**默认值**，不是限制。
  · 代码是 ISO 3166-1 alpha-2 大写。
  · 表里没有的国家**不是错误**：向导允许直接手输 IANA 时区名。

  ── 为什么不做成「全量 249 个」─────────────────────────────────────────
  站主说的是「列一个**常用**国家列表」。摆一份 249 行的表并不会让它更准
  （手工抄 249 行比抄 50 行更容易错），而超出这张表的输入有手工那条路兜着。
  要扩就往后加，**改的时候顺手核一下 IANA 名字还在不在** ——
  时区名是会被合并与改名的（`Asia/Calcutta` → `Asia/Kolkata` 那类）。
*/

/** 一个可选项：国家代码 → { 名称, 主时区 }。 */
export type CountryEntry = {
  /** ISO 3166-1 alpha-2，大写。 */
  code: string;
  /** 中文名。 */
  name: string;
  /** 主时区的 IANA 名。 */
  timeZone: string;
};

/**
 * 常用国家/地区，**按中文名排序**（列表里按这个顺序出现，读起来自然）。
 */
export const COUNTRIES: readonly CountryEntry[] = [
  { code: "AE", name: "阿联酋", timeZone: "Asia/Dubai" },
  { code: "AR", name: "阿根廷", timeZone: "America/Argentina/Buenos_Aires" },
  { code: "AT", name: "奥地利", timeZone: "Europe/Vienna" },
  { code: "AU", name: "澳大利亚", timeZone: "Australia/Sydney" },
  { code: "BD", name: "孟加拉国", timeZone: "Asia/Dhaka" },
  { code: "BE", name: "比利时", timeZone: "Europe/Brussels" },
  { code: "BR", name: "巴西", timeZone: "America/Sao_Paulo" },
  { code: "CA", name: "加拿大", timeZone: "America/Toronto" },
  { code: "CH", name: "瑞士", timeZone: "Europe/Zurich" },
  { code: "CL", name: "智利", timeZone: "America/Santiago" },
  { code: "CN", name: "中国", timeZone: "Asia/Shanghai" },
  { code: "CO", name: "哥伦比亚", timeZone: "America/Bogota" },
  { code: "CZ", name: "捷克", timeZone: "Europe/Prague" },
  { code: "DE", name: "德国", timeZone: "Europe/Berlin" },
  { code: "DK", name: "丹麦", timeZone: "Europe/Copenhagen" },
  { code: "EG", name: "埃及", timeZone: "Africa/Cairo" },
  { code: "ES", name: "西班牙", timeZone: "Europe/Madrid" },
  { code: "FI", name: "芬兰", timeZone: "Europe/Helsinki" },
  { code: "FR", name: "法国", timeZone: "Europe/Paris" },
  { code: "GB", name: "英国", timeZone: "Europe/London" },
  { code: "GR", name: "希腊", timeZone: "Europe/Athens" },
  { code: "HK", name: "中国香港", timeZone: "Asia/Hong_Kong" },
  { code: "HU", name: "匈牙利", timeZone: "Europe/Budapest" },
  { code: "ID", name: "印度尼西亚", timeZone: "Asia/Jakarta" },
  { code: "IE", name: "爱尔兰", timeZone: "Europe/Dublin" },
  { code: "IL", name: "以色列", timeZone: "Asia/Jerusalem" },
  { code: "IN", name: "印度", timeZone: "Asia/Kolkata" },
  { code: "IR", name: "伊朗", timeZone: "Asia/Tehran" },
  { code: "IT", name: "意大利", timeZone: "Europe/Rome" },
  { code: "JP", name: "日本", timeZone: "Asia/Tokyo" },
  { code: "KR", name: "韩国", timeZone: "Asia/Seoul" },
  { code: "KZ", name: "哈萨克斯坦", timeZone: "Asia/Almaty" },
  { code: "MA", name: "摩洛哥", timeZone: "Africa/Casablanca" },
  { code: "MO", name: "中国澳门", timeZone: "Asia/Macau" },
  { code: "MX", name: "墨西哥", timeZone: "America/Mexico_City" },
  { code: "MY", name: "马来西亚", timeZone: "Asia/Kuala_Lumpur" },
  { code: "NG", name: "尼日利亚", timeZone: "Africa/Lagos" },
  { code: "NL", name: "荷兰", timeZone: "Europe/Amsterdam" },
  { code: "NO", name: "挪威", timeZone: "Europe/Oslo" },
  { code: "NP", name: "尼泊尔", timeZone: "Asia/Kathmandu" },
  { code: "NZ", name: "新西兰", timeZone: "Pacific/Auckland" },
  { code: "PE", name: "秘鲁", timeZone: "America/Lima" },
  { code: "PH", name: "菲律宾", timeZone: "Asia/Manila" },
  { code: "PK", name: "巴基斯坦", timeZone: "Asia/Karachi" },
  { code: "PL", name: "波兰", timeZone: "Europe/Warsaw" },
  { code: "PT", name: "葡萄牙", timeZone: "Europe/Lisbon" },
  { code: "RO", name: "罗马尼亚", timeZone: "Europe/Bucharest" },
  { code: "RU", name: "俄罗斯", timeZone: "Europe/Moscow" },
  { code: "SA", name: "沙特阿拉伯", timeZone: "Asia/Riyadh" },
  { code: "SE", name: "瑞典", timeZone: "Europe/Stockholm" },
  { code: "SG", name: "新加坡", timeZone: "Asia/Singapore" },
  { code: "TH", name: "泰国", timeZone: "Asia/Bangkok" },
  { code: "TR", name: "土耳其", timeZone: "Europe/Istanbul" },
  { code: "TW", name: "中国台湾", timeZone: "Asia/Taipei" },
  { code: "UA", name: "乌克兰", timeZone: "Europe/Kyiv" },
  { code: "US", name: "美国", timeZone: "America/New_York" },
  { code: "VN", name: "越南", timeZone: "Asia/Ho_Chi_Minh" },
  { code: "ZA", name: "南非", timeZone: "Africa/Johannesburg" },
];

/** 按国家代码取一条（大小写不敏感）。取不到返回 `null`。 */
export function countryByCode(code: string): CountryEntry | null {
  const normalized = code.trim().toUpperCase();
  if (normalized.length === 0) return null;

  return COUNTRIES.find((entry) => entry.code === normalized) ?? null;
}
