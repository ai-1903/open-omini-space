/**
 * 天气数据的公共形状。
 *
 * 客户端安全：只含类型与错误码，不 import `server-only`。服务端读取逻辑在
 * `lib/services/cloud/weather.ts`，页面与组件从本模块取得类型与错误文案。
 */

/** 一日预报。取不到的字段为 `null`。 */
export type WeatherForecastDay = {
  /** 日期，YYYY-MM-DD。 */
  date: string;
  textDay: string | null;
  textNight: string | null;
  iconDay: string | null;
  tempMax: number | null;
  tempMin: number | null;
};

/** 逐五分钟降水。`precip` 单位为毫米。 */
export type WeatherMinutelyPoint = {
  /** ISO 8601 时间。 */
  time: string;
  precip: number | null;
  /** rain / snow / none。 */
  type: string | null;
};

/** 实时空气质量。 */
export type WeatherAir = {
  aqi: number | null;
  category: string | null;
  pm2p5: number | null;
  pm10: number | null;
};

/** 生效中的气象预警。 */
export type WeatherWarning = {
  title: string;
  typeName: string | null;
  level: string | null;
  text: string | null;
};

/** 生活指数。 */
export type WeatherIndex = {
  name: string;
  category: string | null;
  text: string | null;
};

/** 天气快照。字段缺失时用 `null`，不用 0 或空串冒充真实读数。 */
export type WeatherSnapshot = {
  location: { id: string; name: string };
  /** 观测时间，ISO 8601；来源未给出时为 `null`。 */
  observedAt: string | null;
  /** 摄氏度，保留原始数值精度。 */
  temperature: number | null;
  feelsLike: number | null;
  /** 天气现象文字，例如「晴」。 */
  text: string | null;
  /** 图标代码，由调用方决定映射到哪套图标。 */
  icon: string | null;
  /** 相对湿度百分比。 */
  humidity: number | null;
  windDirection: string | null;
  /** 风力等级，保留来源的文字形式（例如「3-4」）。 */
  windScale: string | null;
  provider: "qweather";
  /** 十日预报。取下失败时省略该字段，实时读数仍可用。 */
  forecast?: readonly WeatherForecastDay[];
  /** 未来两小时逐五分钟降水。 */
  minutely?: readonly WeatherMinutelyPoint[];
  /** 分钟降水的一句话摘要。 */
  minutelySummary?: string | null;
  /** 实时空气质量。 */
  air?: WeatherAir | null;
  /** 生效中的预警。 */
  warnings?: readonly WeatherWarning[];
  /** 今日生活指数，取前若干条。 */
  indices?: readonly WeatherIndex[];
  /** 服务端组装该快照的时间，ISO 8601。 */
  updatedAt: string;
};

/**
 * 错误分类。
 *
 * `not-enabled` 与 `not-configured` 是本站配置问题，页面应引导去设置；其余是外部
 * 依赖问题，可重试，但不承诺成功。
 */
export type WeatherErrorCode =
  | "not-enabled"
  | "not-configured"
  | "invalid-config"
  | "upstream-rejected"
  | "upstream-unavailable"
  | "timeout"
  | "malformed-response";

export type WeatherResult =
  | { ok: true; data: WeatherSnapshot }
  | { ok: false; code: WeatherErrorCode; message: string };

/** 面向界面的错误文案。中性陈述，不暴露密钥与完整上游地址。 */
export const WEATHER_ERROR_MESSAGES: Record<WeatherErrorCode, string> = {
  "not-enabled": "集成气象尚未启用。",
  "not-configured": "尚未填写和风天气的 API Host 与 JWT 凭据。",
  "invalid-config": "气象服务配置无效，请检查 API Host 与 JWT 凭据。",
  "upstream-rejected": "气象服务拒绝了本次请求。",
  "upstream-unavailable": "气象服务暂时不可用。",
  timeout: "气象服务响应超时。",
  "malformed-response": "气象服务返回的数据无法识别。",
};
