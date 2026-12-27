/**
 * 协议按钮与项目地址按钮共用的样子。
 *
 * 两者并排出现在同一条的下方，一个跳站外、一个开弹窗 —— 形状不一样的话，读的人会
 * 以为是两类东西。放在一处而不是各写一份，是因为一边是服务端渲染的链接、一边是
 * 客户端组件里的按钮，分开写就没有东西拦着两边走散。
 */
export const OSS_PILL_CLASS =
  "inline-flex cursor-pointer items-center rounded-full border border-border/70 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground";
