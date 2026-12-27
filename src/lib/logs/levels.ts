/**
 * 日志的级别与通道：取值、界面上的名字、各用什么颜色。
 *
 * 本模块是取值的唯一真源。`schema.ts` 里该表的 CHECK 约束写的是同一组取值，
 * 两处要一起改 —— 改一处而漏另一处的表现是一类日志写不进去，而报错来自数据库层。
 *
 * 纯数据，不碰数据库：服务端组件与客户端组件都要按此渲染，而读取层带 `server-only`，
 * 客户端组件引不进来。
 */

/** `info` 一般信息，`success` 操作完成，`warning` 需要注意，`error` 失败。 */
export type LogLevel = "info" | "success" | "warning" | "error";

/**
 * `system` 站点运行时，`operation` 管理员的写操作，`ui` 访客浏览器里发生的事。
 *
 * `ui` 是 2026-09-20 加的，为内测的 UI Sysdiagnose 包服务。与另两个通道最要紧的差别
 * 在产生速率：前两个由服务端产生，一个安静的站点一天几十条；`ui` 由访客的浏览器产生，
 * 一个出问题的页面几秒钟能刷出几百条。所以该通道有自己的条数上限，见 `prune.ts` 的
 * `LOG_MAX_PER_CHANNEL`。
 */
export type LogChannel = "system" | "operation" | "ui";

export const LOG_LEVELS: readonly LogLevel[] = [
  "info",
  "success",
  "warning",
  "error",
];

export const LOG_CHANNELS: readonly LogChannel[] = [
  "system",
  "operation",
  "ui",
];

export const LOG_LEVEL_LABELS: Record<LogLevel, string> = {
  info: "一般",
  success: "成功",
  warning: "警告",
  error: "错误",
};

export const LOG_CHANNEL_LABELS: Record<LogChannel, string> = {
  system: "系统日志",
  operation: "操作日志",
  ui: "UI 日志",
};

/**
 * 级别对应的胶囊样式：空心 —— 描边加文字色，底色透明。
 *
 * 颜色走语义色 token（`globals.css` 已注册 `--success` / `--warning` / `--caution` /
 * `--neutral`），不写死十六进制。
 *
 * 四档的分派与 `theme.ts` 里的语义一致：一般用中性灰（一般并非警告），成功用绿，
 * 警告用黄，失败用红。一般一档刻意不用蓝色 —— 蓝是 `--note`，表达的是「值得读一遍
 * 的说明」，而一般日志只是一条流水，用蓝会让整张表看起来处处需要关注。
 */
export const LOG_LEVEL_CLASSES: Record<LogLevel, string> = {
  info: "border-neutral/40 text-neutral",
  success: "border-success/40 text-success",
  warning: "border-warning/40 text-warning",
  error: "border-caution/40 text-caution",
};

/** 校验来自地址栏的字符串是不是合法级别。不是就当作未筛选，而不是当成错误。 */
export function isLogLevel(value: string): value is LogLevel {
  return (LOG_LEVELS as readonly string[]).includes(value);
}

/** 同上，用于通道。 */
export function isLogChannel(value: string): value is LogChannel {
  return (LOG_CHANNELS as readonly string[]).includes(value);
}

/**
 * 库里的 level 是一个字符串。认不出时按原样显示、按一般档上色，不抛错 ——
 * 一个没见过的取值不该让整页日志渲染失败。
 */
export function levelLabelOf(value: string): string {
  return isLogLevel(value) ? LOG_LEVEL_LABELS[value] : value;
}

export function levelClassOf(value: string): string {
  return isLogLevel(value)
    ? LOG_LEVEL_CLASSES[value]
    : LOG_LEVEL_CLASSES.info;
}

/**
 * 该档日志要不要显示「操作者」列。
 *
 * 只有操作通道有操作者（另两档的 actor_id 恒为 NULL），所以只有该档多一列。
 * 做成函数而不是在页面里写一个 channel === "operation"：判据能被探针按取值
 * 验，而不是只靠「源码里是否含某两个字符串」—— 后者用一句注释就能骗过去。
 */
export function showsActorColumn(channel: LogChannel): boolean {
  return channel === "operation";
}

/**
 * 操作者的显示值：uuid 前 8 位，无操作者时一个破折号。
 *
 * 与身份中心两页同一条口径：不为显示去目录里取名字（每行一次查询），
 * 前 8 位够把日志行与「用户」页对上。
 */
export function actorLabel(actorId: string | null): string {
  return actorId ? actorId.slice(0, 8) : "—";
}
