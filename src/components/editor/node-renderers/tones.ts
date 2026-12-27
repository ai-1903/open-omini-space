import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  LightbulbIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";

/**
 * 六种语气 —— 与「设置 - 外观 - 色彩」里那六个别名义色是同一套 token。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要单独一份
 * ══════════════════════════════════════════════════════════════════════════
 * 提示区（`alert-quote`）与横幅（`banner`）用的是**同一个字段名与同一组取值**
 * （`alertType` / `bannerType`，都取 note / success / …），只差呈现方式。
 *
 * 原先这张表躺在 `alert-quote.tsx` 里。横幅要用的那一刻它就变成了第二份 ——
 * 而两份「六个别名色」的拷贝必然会漂移，漂移的表现是「同一个语气在提示区是蓝的、
 * 在横幅里是绿的」。所以提到这里，两边都从这里取。
 *
 * 颜色一律走语义 token（`--note` / `--success` …），不写具体色值：换主题时要
 * 跟着变，而且 `pnpm check:colors` 会拦硬编码的颜色。
 */

export const TONES = {
  note: {
    label: "提示",
    icon: InfoIcon,
    className: "border-note/30 bg-note/10 text-note",
  },
  success: {
    label: "成功",
    icon: CircleCheckIcon,
    className: "border-success/30 bg-success/10 text-success",
  },
  warning: {
    label: "警告",
    icon: TriangleAlertIcon,
    className: "border-warning/30 bg-warning/10 text-warning",
  },
  caution: {
    label: "危险",
    icon: CircleAlertIcon,
    className: "border-caution/30 bg-caution/10 text-caution",
  },
  important: {
    label: "重要",
    icon: LightbulbIcon,
    className: "border-important/30 bg-important/10 text-important",
  },
  neutral: {
    label: "备注",
    icon: InfoIcon,
    className: "border-neutral/30 bg-neutral/10 text-neutral",
  },
} satisfies Record<
  string,
  { label: string; icon: LucideIcon; className: string }
>;

export type Tone = keyof typeof TONES;

/**
 * 读节点上的语气。
 *
 * ⚠️ 老数据可能没有这个字段（早期版本写进去的节点，或者别人手工改过库），
 * 退回 `note` 而不是抛错 —— 这里抛错等于整篇文章渲染不出来。
 */
export function toneOf(value: unknown): Tone {
  return typeof value === "string" && value in TONES ? (value as Tone) : "note";
}

/** 拿语气那一组样式。`toneOf` 之后再查表，这两步总是连在一起。 */
export function tone(value: unknown): (typeof TONES)[Tone] {
  return TONES[toneOf(value)];
}
