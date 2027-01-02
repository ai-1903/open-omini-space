"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { ColorPickerButton } from "@/components/ui/color-picker";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAutoHeightMotion } from "@/components/ui/auto-height-motion";
import { EASE, motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * The modal system.
 *
 * Built on Base UI's Dialog, which supplies focus trapping, Escape handling,
 * scroll locking, and `aria-modal` wiring that a hand-rolled overlay tends to
 * get subtly wrong.
 *
 * Exposed as a promise-based API — `await confirm({...})` resolves to whether
 * the primary action was taken — because nearly every call site is an event
 * handler that needs to branch on the user's answer. Declarative JSX would
 * force every caller to thread `open` state and a callback through.
 *
 * Structure, top to bottom, for every size:
 *   title → description → (rich content) → actions
 */

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Sizes.
 * - `sm` — a question and a decision. Messages and confirmations.
 * - `md` — adds a rounded content panel below the description for detail
 *          (formatted text, images, or arbitrary nodes).
 * - `lg` — the same, plus a poster mode that hides the text header entirely.
 * - `xl` — the widest: long-form reading and multi-column grids.
 */
export type ModalSize = "sm" | "md" | "lg" | "xl";

/**
 * Interaction shape. All four land on the same footer of buttons; the
 * difference is which buttons exist and how the primary one is styled.
 *
 * - `info`     — one primary button. Acknowledging something. (sm/md/lg)
 * - `confirm`  — primary + secondary + cancel.
 * - `warning`  — same as confirm but the primary is destructive.
 * - `form`     — primary submit + cancel, with fields rendered from JSON.
 */
export type ModalVariant = "info" | "confirm" | "warning" | "form";

/** A field in a `form` modal, described as data so callers stay declarative. */
export type ModalField = (
  | {
      type: "text" | "number" | "email" | "url";
      name: string;
      label: string;
      defaultValue?: string;
      placeholder?: string;
      required?: boolean;
      description?: string;
      /**
       * 输入框右边的那个按钮 —— 「这一格的值可以由别处挑出来」。
       *
       * ══════════════════════════════════════════════════════════════════
       *  它为什么在**弹窗**这一层，而不是每个调用方自己拼一个表单
       * ══════════════════════════════════════════════════════════════════
       * 需要它的字段都有一个共同形状：值是一个**引用**（一个地址、一个图片 URL），
       * 而它可以由人在别处挑出来 —— 从文件库里挑一个附件、从相册里挑一张图。
       *
       * 让调用方自己写表单的话，`useModal` 那套 promise 化的结果、字段布局、
       * 必填标记都要各写一遍，而它们与「挑一个文件」这件事没有关系。
       *
       * 📌 弹窗**不认识**选择器。它只知道「点一下会拿回一个字符串」—— 挑什么、
       * 怎么挑、挑不到时怎么办，全在 `run` 里面。这是这一层能接受的耦合上限：
       * 再加一点，feedback 就要 import 媒体库了。
       */
      action?: {
        /** 按钮上的字。短一点 —— 它旁边还有一个输入框。 */
        label: string;
        /** 点了之后做什么。返回的字符串写进这一格；返回 `null` 表示不改。 */
        run: () => Promise<string | null>;
      };
      /**
       * 输入时的即时校验。返回一句错误消息，合规时返回 null。
       *
       * 服务端仍是唯一权威：写在该处的规则只决定某一格什么时候变红，绕过界面
       * 直接提交照样会被服务端拦下。两端各写一份是刻意的 —— 一端须经网络往返
       * 才得知值不对，另一端要在打字时就看见。
       */
      validate?: (value: string) => string | null;
    }
  | {
      /**
       * **只写字段**：一个密码框，**值不回显**。
       *
       * ══════════════════════════════════════════════════════════════════
       *  为什么它必须是单独一档，不能拿 `text` 凑
       * ══════════════════════════════════════════════════════════════════
       * 用 `type: "text"` 收一个密钥，意味着它在站长输入时、以及任何路过屏幕的人
       * 眼里都是**明文可见**的 —— 而那与项目里「密钥只显示一次」的那一整套处理
       * 自相矛盾：一边把明文摆在一个必须手动关掉的弹窗里、还配了复制按钮，
       * 另一边却让它在输入框里敞着。
       *
       * ── 「留空」的含义由调用方定，这里不定 ────────────────────────────────
       * 设置系统那边（`ui/secret-field.tsx`）的约定是**空串 = 不修改**，
       * 因为它的「清空」走一个独立动作。但**那不一定适用于所有弹窗** ——
       * 例如「重新连接远端身份中心」时留空就是没填，而不是「别动它」。
       *
       * 所以这一档只负责**渲染**（密码框、不自动填充、密码管理器别来），
       * 空串怎么解释留给调用方 —— 而它必须在那句 `description` 里说清楚。
       *
       * 📌 与 `SecretField` 的区别：那个是**设置系统**里的东西，带一个「重置密钥」
       * 按钮与配套的清除动作；这个只在弹窗里收一个值，不带任何服务端语义。
       */
      type: "secret";
      name: string;
      label: string;
      placeholder?: string;
      required?: boolean;
      description?: string;
      /**
       * 已经有值了。
       *
       * 只影响占位符 —— 换成「已设置（留空表示不修改）」，与设置系统那边同一套说法。
       * **值本身永远不会被回显**，那是这一档存在的理由。
       */
      stored?: boolean;
    }
  | {
      type: "textarea";
      name: string;
      label: string;
      defaultValue?: string;
      placeholder?: string;
      required?: boolean;
      rows?: number;
      description?: string;
    }
  | {
      /**
       * 一个颜色 + 一个不透明度。
       *
       * 提交出去的是**一条 CSS 颜色字符串**（`rgb(12 34 56 / 0.8)`）——
       * 单个值，而不是「红绿蓝透明」四个字段。拿到它的地方（前台）要的是能直接
       * 用的颜色，而拆成四个数字之后每一处渲染都得自己拼一遍，拼错的方式有无数种。
       *
       * ⚠️ 用 `rgb(…)` 而不是十六进制：十六进制没有透明度这一位，而这一档控件
       * **存在的理由就是**要能带透明度。
       */
      type: "color";
      name: string;
      label: string;
      defaultValue?: string;
      description?: string;
    }
  | {
      type: "select";
      name: string;
      label: string;
      defaultValue?: string;
      required?: boolean;
      description?: string;
      options: { value: string; label: string }[];
    }
  | {
      type: "switch";
      name: string;
      label: string;
      defaultValue?: string;
      description?: string;
    }
) & {
  /** 条件显隐：依据当前表单值决定是否展示该字段；显隐变化时由弹窗被动高度动画平滑过渡。 */
  visibleWhen?: (values: Record<string, string>) => boolean;
};

export type ModalButton = {
  label: string;
  /** Return false to keep the modal open (e.g. a failed submit). */
  onClick?: () => boolean | void | Promise<boolean | void>;
};

export type ModalOptions = {
  size?: ModalSize;
  variant?: ModalVariant;
  title: string;
  description?: string;
  /**
   * Detail rendered inside a rounded panel below the description.
   * Strings preserve line breaks; nodes allow images or any custom markup.
   * Medium and above.
   */
  content?: React.ReactNode;
  /**
   * Poster mode (large only): hides the title and description and shows a
   * full-bleed image instead.
   *
   * MVP by design — the intended end state is a parallax image stack, which is
   * deliberately not attempted here.
   */
  poster?: { src: string; alt?: string; caption?: React.ReactNode };
  /** Labels. Defaults depend on the variant; see DEFAULTS below. */
  primaryLabel?: string;
  secondaryLabel?: string;
  cancelLabel?: string;
  /** Secondary action; when omitted the secondary button is not rendered. */
  onSecondary?: ModalButton["onClick"];
  /**
   * 次要按钮的样式。
   *
   * ══════════════════════════════════════════════════════════════════════
   *  ⚠ 一个弹窗里**只能有一个视觉上的主要按钮**
   * ══════════════════════════════════════════════════════════════════════
   * 把次要按钮也画成实心或危险色，就会有两个同等醒目的按钮并排 —— 使用者读不出
   * 「哪个是被推荐的、哪个是我多半要选的」，只能靠逐个读文字来判断，而弹窗的全部意义
   * 正是替他省掉这一步。
   *
   * 所以这个字段基本不该用。两个选项都危险、或者两者轻重相当时，正确的做法是：
   *
   *   - 主要按钮给**更常见的那个意图**（不是更安全的那个），
   *   - 次要按钮保持描边，与「取消」同一档，
   *   - 让 `description` 用文字说清两个选择各自的后果。
   *
   * 「次要」说的是**位置与优先级**，不是「无害」—— 一个丢弃数据的操作确实比「取消」
   * 重，但重量的表达方式是把它写清楚，而不是让它和主要动作抢视线。
   */
  secondaryVariant?: "outline" | "destructive";
  /** Form fields — required by `variant: "form"`. */
  fields?: ModalField[];
  /** Resolves with the submitted form values, or `false` if cancelled. */
  onPrimary?: ModalButton["onClick"];
  /**
   * Whether the user may back out without answering. Defaults to `true`.
   *
   * ══════════════════════════════════════════════════════════════════════
   *  ⚠ 前端弹窗从来不是安全边界
   * ══════════════════════════════════════════════════════════════════════
   * `false` removes every way of leaving the modal *except* its own buttons:
   * no close button, Escape is swallowed, and pressing the backdrop does
   * nothing. It also drops the footer's cancel button — "cancel" is precisely
   * the escape hatch this flag exists to remove, so keeping it would make the
   * flag a lie. A caller that still wants a "later" affordance should say so
   * explicitly with `onSecondary`.
   *
   * What this is *for*: a deadline the user has to acknowledge (the identity
   * centre's binding migration is the first one). What it is **not**: a way to
   * make anything actually mandatory. The user can disable JavaScript, or call
   * the server action directly. The enforcement lives on the server — a modal
   * that cannot be closed is a truthful interface, not a lock.
   *
   * ⚠ Accessibility trade-off, deliberate and known: a modal with no dismissal
   * is a keyboard trap in the WCAG 2.1.2 sense. It is tolerable only because
   * the primary button is a real way out, so use this for "you must choose"
   * and never for "you must wait".
   */
  dismissable?: boolean;
};

export type ModalResult =
  | { action: "primary"; values?: Record<string, string> }
  | { action: "secondary" }
  | { action: "cancel" };

type ModalRequest = Omit<ModalOptions, "onSecondary"> & {
  onSecondary?: ModalButton["onClick"];
};

type ModalContextValue = {
  /** Opens a modal. Resolves with which action the user took. */
  open: (options: ModalOptions) => Promise<ModalResult>;
  /**
   * Convenience for the common case: true when the primary action was taken.
   */
  confirm: (options: ModalOptions) => Promise<boolean>;
};

const ModalContext = React.createContext<ModalContextValue | null>(null);

export function useModal(): ModalContextValue {
  const context = React.useContext(ModalContext);

  if (!context) {
    throw new Error("useModal must be used inside <ModalProvider>.");
  }

  return context;
}

/* -------------------------------------------------------------------------- */
/* Defaults                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * `xl` 与 `media-gallery-modal.tsx` 的选图弹层同宽（`max-w-5xl`）—— 通知正文与
 * 附件栅格在大屏上才有舒展的余地。
 */
const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
};

/**
 * 弹窗的高度上限。
 *
 * ── 为什么必须有这一条 ──────────────────────────────────────────────────
 * 没有它的时候，弹窗按内容自由生长：一张大图加几行详情就能顶出屏幕，而外层那个
 * `overflow-y-auto` 救不了场 —— 它上面是 `items-center`（垂直居中），内容一旦比容器高，
 * 溢出的部分会**同时向上下两端**跑，顶端那段滚不到，标题和关闭按钮就此消失。
 *
 * ── 两个取值的 min ──────────────────────────────────────────────────────
 *   `98dvh`            —— 需求：不超过屏幕总高度的 98%。
 *   `calc(100dvh-2rem)` —— 外层容器有 `p-4`（上下共 2rem）。不扣掉它的话，98% 加上
 *                          内边距就会在矮屏上超过 100%，仍然溢出。
 *
 * 短屏上后者更小、高屏上前者更小，取 min 就对两边都成立。用 `dvh` 而不是 `vh`：移动端
 * 浏览器的地址栏收放会改变可视高度，`vh` 认的是那个更大的值，于是弹窗底部会被地址栏
 * 盖住一截。
 *
 * 这条上限对所有调用方生效 —— 任何一个弹窗都不该需要自己去想这件事。
 */
const POPUP_MAX_HEIGHT = "min(98dvh, calc(100dvh - 2rem))";

const DEFAULT_LABELS: Record<
  ModalVariant,
  { primary: string; secondary?: string; cancel: string }
> = {
  info: { primary: "知道了", cancel: "关闭" },
  confirm: { primary: "确定", secondary: "次要操作", cancel: "取消" },
  warning: { primary: "确认删除", cancel: "取消" },
  form: { primary: "提交", cancel: "取消" },
};

/* -------------------------------------------------------------------------- */
/* Provider                                                                   */
/* -------------------------------------------------------------------------- */

export function ModalProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = React.useState<ModalRequest | null>(null);

  /*
    退场期间这一位保持真：先以 `open=false` 播完退场，再让 request 清掉。

    为什么需要它。此前 settle 直接 `setRequest(null)`，节点**当场**卸载 —— 退场动画
    连一帧都没有机会跑，用户看到的是一闪即逝。而入场是正常的，所以症状很有迷惑性：
    打开的过程看得见，关闭的过程看不见，容易以为是「关闭本来就该是瞬间的」。

    这与整屏选图弹层当初需要 `ModalPresence` 是同一个原因（见那个文件的说明）：
    条件渲染的浮层，卸载时机必须比状态晚一步。
  */
  const [closing, setClosing] = React.useState(false);

  // The pending promise's resolver, held in a ref so the dialog's callbacks
  // can settle it without re-creating them on every render.
  const resolveRef = React.useRef<((result: ModalResult) => void) | null>(null);
  const closeTimer = React.useRef<number | null>(null);

  // 定时器要收干净：provider 在退场途中被卸载的话，那一下会打到已卸载的组件上。
  React.useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const open = React.useCallback(
    (options: ModalOptions) =>
      new Promise<ModalResult>((resolve) => {
        // 上一个还在退场就把它按掉，别让两段动画叠在一起。
        if (closeTimer.current !== null) {
          window.clearTimeout(closeTimer.current);
          closeTimer.current = null;
        }
        setClosing(false);

        // Settle any modal that is somehow still open, so its caller is not
        // left awaiting a promise that will never resolve.
        resolveRef.current?.({ action: "cancel" });

        resolveRef.current = resolve;
        setRequest(options);
      }),
    [],
  );

  /*
    ⚠️ 一次只有一个弹窗 —— 由此推出一条容易踩的规矩：

    **不要在 `onPrimary` / `onSecondary` 里开第二个弹窗。**

    那两条回调是 `ModalDialog.handlePrimary` 在 `await` 之后接着调
    `onSettle({ action: "primary" })` 的地方。而 `onSettle` 结算的是
    `resolveRef.current` —— 你在回调里开的新弹窗**已经把它换成自己了**。
    于是新弹窗会被那句 `primary` 立刻结算掉：一闪而过。

    症状很难归因：第一个弹窗正常关闭、第二个弹窗「有时候看到有时候看不到」，
    而没有任何报错。

    要连着弹两个时，把第二次 `await modal.open(...)` 写在**第一个的 await 之后**，
    而不是写进它的回调里。`identity-clients.tsx` 的 `confirmRotate` 就是那么写的。
  */

  const settle = React.useCallback((result: ModalResult) => {
    /*
      已经结算过就直接返回。一次关闭可能从两条路走回这里 —— 关闭按钮（或 Escape、
      遮罩）自己那条，以及 Base UI 随后的 `onOpenChange` 通知；两条都跑的话，
      退场定时器会被重置一遍，表现为「关闭比打开慢一倍」。
    */
    if (resolveRef.current === null) return;

    resolveRef.current(result);
    resolveRef.current = null;

    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setRequest(null);
      setClosing(false);
    }, motionDurationMs("--modal-duration", 300));
  }, []);

  const value = React.useMemo<ModalContextValue>(
    () => ({
      open,
      confirm: async (options) => (await open(options)).action === "primary",
    }),
    [open],
  );

  return (
    <ModalContext.Provider value={value}>
      {children}

      {request ? (
        <ModalDialog
          request={request}
          open={!closing}
          onSettle={settle}
        />
      ) : null}
    </ModalContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

function ModalDialog({
  request,
  open,
  onSettle,
}: {
  request: ModalRequest;
  /* 退场期间为假 —— 见 ModalProvider 里 `closing` 的说明。 */
  open: boolean;
  onSettle: (result: ModalResult) => void;
}) {
  const {
    size = "sm",
    variant = "info",
    dismissable = true,
    title,
    description,
    content,
    poster,
    fields,
    primaryLabel,
    secondaryLabel,
    cancelLabel,
    // 与 `onSecondary` 同一套语义，见 `handlePrimary` 的说明。这里取出来是因为
    // `handlePrimary` 里要用，而不是像 `request.onSecondary` 那样只在 JSX 里出现一次。
    onPrimary,
  } = request;

  const [submitting, setSubmitting] = React.useState(false);
  const reduceMotion = useReducedMotion();

  /*
    窗体高度跟随内容。

    0.40 要求：弹窗内容（骨架换真内容、图片加载完成）改变窗体高度时，需要一段尺寸
    动画，而非一帧跳变。CSS 的 `transition: height` 对 `auto` 不生效，因此该逻辑
    交给 Motion 测量后执行 —— 见 `ui/auto-height-motion.ts`。
  */
  const popupRef = useAutoHeightMotion<HTMLDivElement>();

  /*
    遮罩模糊时长：与弹窗本体同档（`--modal-duration`）。本层由 Motion 驱动，
    不再使用静态 `backdrop-blur` 与 CSS 过渡 —— 静态模糊出现即为最终值，观感为闪动
    一下；减弱动效下时长为 0、模糊取消。
  */
  const scrimSeconds = reduceMotion
    ? 0
    : motionDurationMs("--modal-duration", 300) / 1000;

  const labels = DEFAULT_LABELS[variant];
  const isPoster = size === "lg" && Boolean(poster);

  // The description is what screen readers announce alongside the title; in
  // poster mode there is none, so the title alone has to carry it.
  const showHeader = !isPoster;
  const showFooter = true;

  /*
    主体里到底有没有东西。三个条件都算好放在这里，是因为下面有两处要问同一个问题：
    渲染哪几块，以及滚动容器要不要留出下边距。分开各写一遍的话，两处迟早会不一致 ——
    表现是某一种弹窗的下边距凭空消失或凭空出现。
  */
  const showContent = Boolean(content) && size !== "sm" && !isPoster;
  const isForm = variant === "form" && Boolean(fields?.length);
  const hasBody = showContent || isForm;

  const [liveValues, setLiveValues] = React.useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const field of fields ?? []) {
      if ("defaultValue" in field && field.defaultValue !== undefined) {
        init[field.name] = field.defaultValue;
      } else if (field.type === "select") {
        init[field.name] = field.options[0]?.value ?? "";
      } else if (field.type === "switch") {
        init[field.name] = "false";
      } else {
        init[field.name] = "";
      }
    }
    return init;
  });

  const handleFieldValueChange = React.useCallback((name: string, value: string) => {
    setLiveValues((prev) => (prev[name] === value ? prev : { ...prev, [name]: value }));
  }, []);

  /*
    主按钮按下之后做什么。

    `onPrimary` 是给「主体自己就是一张表单」的弹窗准备的 —— 那种情况下要提交的东西在
    `content` 里，而这个组件看不见它，只能由调用方自己处理。它的返回值与 `onSecondary`
    同一套语义：**返回 `false` 表示先别关**（校验没过、或者保存失败了，弹窗得留着让人改）。

    没有 `onPrimary` 时维持原来的行为：直接关闭。`variant: "form"` 那条路径也照旧，
    只是现在会把「正在提交」的状态一并算进去。
  */
  async function handlePrimary() {
    const needsWork = Boolean(onPrimary) || variant === "form";
    if (needsWork) setSubmitting(true);

    try {
      if (onPrimary) {
        const result = await onPrimary();
        if (result === false) return;
      }

      onSettle(
        variant === "form"
          ? { action: "primary", values: readFormValues() }
          : { action: "primary" },
      );
    } finally {
      if (needsWork) setSubmitting(false);
    }
  }

  const formId = React.useId();

  /** Reads the form's current values by name, for the promise result. */
  function readFormValues(): Record<string, string> | undefined {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return undefined;

    const data = new FormData(form);
    const values: Record<string, string> = {};
    for (const [key, value] of data.entries()) {
      if (typeof value === "string") values[key] = value;
    }
    return values;
  }

  return (
    <DialogPrimitive.Root
      open={open}
      /*
        Two separate mechanisms, because Base UI treats them separately.

        `disablePointerDismissal` handles the backdrop press — it is a prop on
        the Root, and there is no equivalent prop for the keyboard, so Escape
        has to be caught in the change handler instead. Doing only one of the
        two leaves a modal that looks locked but closes the moment someone
        presses Esc, which is exactly the kind of half-measure that gets
        discovered in production.

        `cancel()` (rather than simply ignoring the callback) is what makes the
        Escape path work: the dialog is controlled via a constant `open`, but
        Base UI still runs its own teardown unless the event is cancelled. Just
        returning early would let the popup unmount while our promise stayed
        pending forever.
      */
      disablePointerDismissal={!dismissable}
      onOpenChange={(next, eventDetails) => {
        if (next) return;

        if (!dismissable) {
          eventDetails.cancel();
          return;
        }

        // Dismissing by Escape, backdrop, or the close button is a cancel.
        onSettle({ action: "cancel" });
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          className={cn(
            "surface-scrim fixed inset-0 z-[110] bg-black/40",
            "transition-opacity",
            "data-[starting-style]:opacity-0 data-[ending-style]:opacity-0",
          )}
        >
          {/*
            遮罩模糊由 Motion 从 0 过渡到最终值（0.40）：静态的 `backdrop-blur-*`
            会让模糊在一帧里出现，那一下正是「遮罩没有动画」的观感来源。
            退场时 `open` 变假，这里同步过渡回 0。
          */}
          <motion.div
            aria-hidden
            className="absolute inset-0"
            initial={{ backdropFilter: "blur(0px)" }}
            animate={{
              backdropFilter: reduceMotion ? "blur(0px)" : "blur(6px)",
            }}
            transition={{ duration: scrimSeconds, ease: EASE.standard }}
          />
        </DialogPrimitive.Backdrop>

        <DialogPrimitive.Viewport className="fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto p-4">
          <DialogPrimitive.Popup
            ref={popupRef}
            /*
              高度上限 —— 见下面 `POPUP_MAX_HEIGHT` 的说明。

              做成 `flex flex-col` 是为了让**主体**单独滚动：标题与按钮留在原位，只有中间
              那段内容滚。整块弹窗一起滚的话，读到一半会发现关闭按钮跟着滑走了。
            */
            style={{ maxHeight: POPUP_MAX_HEIGHT }}
            /*
              进出场的形状与速率由 `.modal-motion` 一处给（src/styles/motion.css 第五节）：
              固定时长、从大到小、进出同速。这里只声明「要过渡」，不再写具体的缩放值 ——
              三个模态弹层共用同一个定义，改手感只改那一处。
            */
            className={cn(
              "modal-motion relative flex w-full flex-col overflow-hidden rounded-2xl border border-border/70 bg-popover shadow-2xl",
              /*
                仅过渡进出场涉及的两个属性。原先使用 `transition-all`，该写法会将
                height 纳入 CSS 过渡——而高度现由 Motion 逐帧驱动（内容变化时的
                尺寸自适应），两者叠加会互相拉扯。
              */
              "transition-[opacity,scale]",
              SIZE_CLASSES[size],
            )}
          >
            {/*
              Hidden — not just visually — when the modal is not dismissable.
              Base UI's own docs ask for a `Close` inside the popup so touch
              screen readers have a way out of a modal dialog; dropping it is
              the accessibility cost of `dismissable: false`, paid knowingly.
            */}
            {dismissable ? (
              <DialogPrimitive.Close
                render={
                  <button
                    type="button"
                    aria-label="关闭"
                    className="absolute right-3 top-3 z-10 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <XIcon className="size-4" />
                  </button>
                }
              />
            ) : null}

            {isPoster ? (
              <>
                {/* Poster mode: image only, no text header. */}
                <div className="overflow-hidden rounded-2xl">
                  {/* eslint-disable-next-line @next/next/no-img-element -- the
                      source is supplied by the caller at runtime. */}
                  <img
                    src={poster!.src}
                    alt={poster!.alt ?? ""}
                    /* 60 而不是 70：海报下面还可能有说明文字，两者加起来不该超过弹窗上限。 */
                    className="max-h-[60dvh] w-full object-cover"
                  />
                </div>
                {poster!.caption ? (
                  <div className="px-6 py-4">{poster!.caption}</div>
                ) : null}
              </>
            ) : null}

            {showHeader ? (
              <div className={cn("shrink-0 px-6 pt-6", showFooter ? "" : "pb-6")}>
                <DialogPrimitive.Title className="pr-8 text-base font-semibold tracking-tight">
                  {title}
                </DialogPrimitive.Title>

                {description ? (
                  <DialogPrimitive.Description className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {description}
                  </DialogPrimitive.Description>
                ) : null}
              </div>
            ) : null}

            {/*
              可滚动的主体：内容区与表单字段一起。

              `min-h-0` 是必须的，不是冗余 —— flex 子项默认的 `min-height` 是 `auto`，
              也就是「不小于内容高度」，那样这个容器永远不会真的收缩，`overflow-y-auto`
              也就永远不会触发。这是 flex 布局里最常踩的一个坑。

              标题与页脚留在它外面：滚动时它们不动，关闭按钮和「保存」始终在屏幕上。

              `pb-5` 加在这里而不是某一块内容上：页脚顶上有一条分割线，主体若贴着它结束，
              最后一个输入框就与那条线挨在一起 —— 分隔线看起来成了输入框的下边框。
              这一层是每一块内容的共同祖先，加在这里就不必逐个内容块去想自己的下边距。
              主体为空时不加，那时页脚直接跟着标题，多留一段空白反而突兀。
            */}
            <div className={cn("min-h-0 flex-1 overflow-y-auto", hasBody ? "pb-5" : "pb-1")}>
              {/* Rich content: only from `md` up, and never in poster mode. */}
              {showContent ? (
                <div className="px-6 pt-4">
                  <div className="rounded-xl border border-border/70 bg-muted/40 p-4 text-sm leading-relaxed">
                    <ContentBody content={content} />
                  </div>
                </div>
              ) : null}

              {/* Form fields. */}
              {isForm ? (
                <form
                  id={formId}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handlePrimary();
                  }}
                  className="space-y-4 px-6 pt-4"
                >
                  {fields!.map((field) => {
                    if (field.visibleWhen && !field.visibleWhen(liveValues)) {
                      return null;
                    }
                    return (
                      <ModalFieldControl
                        key={field.name}
                        field={field}
                        onValueChange={handleFieldValueChange}
                      />
                    );
                  })}
                </form>
              ) : null}
            </div>

            {showFooter ? (
              <div className="shrink-0 border-t border-border/75 bg-card/80 px-6 py-4 backdrop-blur-xl max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5 [&>button]:max-sm:w-full [&>button:only-child]:max-sm:col-span-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end sm:gap-2">
                {/* Cancel is the escape hatch `dismissable: false` removes —
                    see the option's comment. Use `onSecondary` for a "later". */}
                {dismissable && variant !== "info" ? (
                  <Button
                    variant="ghost"
                    onClick={() => onSettle({ action: "cancel" })}
                  >
                    {cancelLabel ?? labels.cancel}
                  </Button>
                ) : null}

                {request.onSecondary ? (
                  <Button
                    variant={request.secondaryVariant ?? "outline"}
                    onClick={async () => {
                      const result = await request.onSecondary?.();
                      // `false` explicitly keeps the modal open.
                      if (result === false) return;
                      onSettle({ action: "secondary" });
                    }}
                  >
                    {secondaryLabel ?? labels.secondary}
                  </Button>
                ) : null}

                <Button
                  type={variant === "form" ? "submit" : "button"}
                  form={variant === "form" ? formId : undefined}
                  onClick={variant === "form" ? undefined : handlePrimary}
                  disabled={submitting}
                  variant={variant === "warning" ? "destructive" : "default"}
                >
                  {primaryLabel ?? labels.primary}
                </Button>
              </div>
            ) : null}
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * Renders rich content, preserving line breaks in plain strings so callers can
 * pass a multi-line summary without reaching for JSX. Anything else (images,
 * custom markup) is rendered as-is — it comes from application code, never
 * from user input.
 */
function ContentBody({ content }: { content: React.ReactNode }) {
  if (typeof content === "string") {
    return <p className="whitespace-pre-line text-muted-foreground">{content}</p>;
  }

  return <>{content}</>;
}

function ModalFieldControl({
  field,
  onValueChange,
}: {
  field: ModalField;
  onValueChange: (name: string, value: string) => void;
}) {
  const id = `modal-field-${field.name}`;

  /*
    带按钮的那一档要受控（理由见下面那一段），其余各档仍然走非受控 —— 所以这个状态
    在大多数字段上空转，而它只是一个字符串，代价可以忽略。放在这里而不是某个子组件
    里，是因为 hooks 不能在分支里调用。
  */
  const [actionValue, setActionValue] = React.useState(
    "defaultValue" in field ? (field.defaultValue ?? "") : "",
  );
  const [switchChecked, setSwitchChecked] = React.useState(
    field.type === "switch" && field.defaultValue === "true",
  );

  /* 字段级即时校验的结果。未声明校验的字段恒为 null。 */
  const problem =
    "validate" in field && field.validate ? field.validate(actionValue) : null;

  if (field.type === "switch") {
    return (
      <div className="flex items-start justify-between gap-3 rounded-lg border border-border/70 px-3 py-2.5">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={id}>{field.label}</Label>
          {field.description ? (
            <p id={`${id}-description`} className="text-xs leading-relaxed text-muted-foreground">
              {field.description}
            </p>
          ) : null}
        </div>
        <input
          type="hidden"
          name={field.name}
          value={switchChecked ? "true" : "false"}
        />
        <Switch
          id={id}
          checked={switchChecked}
          aria-describedby={field.description ? `${id}-description` : undefined}
          onCheckedChange={(checked) => {
            setSwitchChecked(checked);
            onValueChange(field.name, checked ? "true" : "false");
          }}
        />
      </div>
    );
  }

  const describedBy =
    [
      field.description ? `${id}-description` : null,
      problem ? `${id}-error` : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <FormField
      id={id}
      description={field.description}
      error={problem ?? undefined}
      multiline={field.type === "textarea"}
      width={field.type === "select" || field.type === "number" ? "compact" : "fill"}
      label={
        <>
          {field.label}
          {"required" in field && field.required && <span className="text-destructive" aria-hidden>*</span>}
        </>
      }
    >
      {field.type === "textarea" ? (
        <Textarea
          id={id}
          name={field.name}
          defaultValue={field.defaultValue}
          placeholder={field.placeholder}
          required={field.required}
          rows={field.rows ?? 4}
          aria-describedby={describedBy}
          onChange={(event) => onValueChange(field.name, event.target.value)}
        />
      ) : field.type === "color" ? (
        <ModalColorField id={id} field={field} />
      ) : field.type === "select" ? (
        <select
          id={id}
          name={field.name}
          defaultValue={field.defaultValue ?? field.options[0]?.value}
          required={field.required}
          aria-describedby={describedBy}
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        >
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : field.type === "secret" ? (
        <Input
          id={id}
          name={field.name}
          type="password"
          /*
            ⚠️ 三样都要：

            - `type="password"` —— 输入时不可见，这是这一档的全部意义
            - `autoComplete="off"` —— 浏览器不该去猜、也不该自动填
            - `data-1p-ignore` —— 密码管理器**不该把站点密钥当成登录口令存下来**
              （与设置系统的 `SecretField` 同一个处理）

            没有 `defaultValue`：这一档**永远不回显**。已经有值时只由 `stored`
            换个占位符说明，让「有没有配过」这件事可见、而值本身不可见。
          */
          autoComplete="off"
          data-1p-ignore
          aria-describedby={describedBy}
          placeholder={
            field.placeholder ??
            (field.stored ? "已设置（留空表示不修改）" : undefined)
          }
          required={field.required}
          onChange={(event) => onValueChange(field.name, event.target.value)}
        />
      ) : "validate" in field && field.validate ? (
        /*
          本支受控：校验读的是当前值，而非受控的输入框在 React 侧读不到。
          name 照旧保留，提交仍走 FormData。

          错误态交给 Input 自带的 aria-invalid 样式（红边与红环），不另写一份，
          免得两处的判定标准分叉。
        */
        <Input
          id={id}
          name={field.name}
          type={field.type}
          value={actionValue}
          placeholder={field.placeholder}
          required={field.required}
          aria-invalid={problem !== null}
          aria-describedby={describedBy}
          onChange={(event) => {
            setActionValue(event.target.value);
            onValueChange(field.name, event.target.value);
          }}
        />
      ) : "action" in field && field.action ? (
        /*
          ⚠️ 这一支**受控**，与下面那个普通输入不同。

          按钮把挑中的值写进来之后，它必须出现在输入框里。非受控的话按钮只能去
          `document.getElementById` 上写 `value` —— 那是一次绕过 React 的改动，
          而 React 在同一个节点上再渲染一次就会把它抹掉。

          `name` 照旧挂着，所以提交仍然走 `FormData` 那一套，不受影响。
        */
        <div className="flex items-center gap-2">
          <Input
            id={id}
            name={field.name}
            type={field.type}
            value={actionValue}
            placeholder={field.placeholder}
            required={field.required}
            aria-describedby={describedBy}
            className="min-w-0 flex-1"
            onChange={(event) => {
              setActionValue(event.target.value);
              onValueChange(field.name, event.target.value);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            // 它旁边就是输入框，按下去不该把整张表单提交掉。
            onClick={() => {
              void (async () => {
                const picked = await field.action!.run();

                if (picked !== null) setActionValue(picked);
              })();
            }}
          >
            {field.action.label}
          </Button>
        </div>
      ) : (
        <Input
          id={id}
          name={field.name}
          type={field.type}
          defaultValue={field.defaultValue}
          placeholder={field.placeholder}
          required={field.required}
          aria-describedby={describedBy}
          onChange={(event) => onValueChange(field.name, event.target.value)}
        />
      )}

    </FormField>
  );
}

/* -------------------------------------------------------------------------- */
/* 颜色字段                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 颜色 + 不透明度。
 *
 * 该字段必须为有状态组件，不能如其他字段一般依靠 `defaultValue`：
 * 提交值为 `rgb(12 34 56 / 0.8)` 形状，而调色板输出十六进制。两者之间需要一次
 * 换算，隐藏域的值必须随选色实时更新——否则症状为「选色完成，保存的仍是原值」。
 */
function ModalColorField({
  id,
  field,
}: {
  id: string;
  field: Extract<ModalField, { type: "color" }>;
}) {
  const initial = parseCssColor(field.defaultValue ?? "");

  const [rgb, setRgb] = React.useState(initial.rgb);
  const [alpha, setAlpha] = React.useState(initial.alpha);

  const value = toCssColor(rgb, alpha);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <ColorPickerButton
          id={id}
          value={joinHexAlpha(rgb, alpha)}
          onChange={(next) => {
            const split = splitHexAlpha(next);
            if (!split) return;
            setRgb(split.rgb);
            setAlpha(split.alpha);
          }}
          label={`${field.label}调色板`}
        />

        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {value}
        </span>
      </div>

      {/* 真正提交出去的那一个值。两个控件都是它的输入。 */}
      <input type="hidden" name={field.name} value={value} />

      <p className="text-xs text-muted-foreground">
        {(field.description ? `${field.description} ` : "") + `当前值：${value}`}
      </p>
    </div>
  );
}

/** 十六进制 + 不透明度 转 调色板单值（不透明度为 1 时省略后两位）。 */
function joinHexAlpha(rgb: string, alpha: number): string {
  if (alpha >= 1) return rgb;

  const part = clampByte(Math.round(alpha * 255))
    .toString(16)
    .padStart(2, "0");

  return `${rgb}${part}`;
}

/** 反向换算：调色板单值 转 十六进制 + 不透明度。无法识别时返回 null。 */
function splitHexAlpha(value: string): { rgb: string; alpha: number } | null {
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value.trim());
  if (!match) return null;

  return {
    rgb: `#${match[1].toLowerCase()}`,
    alpha: match[2] ? Number.parseInt(match[2], 16) / 255 : 1,
  };
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, value));
}

/**
 * 把一条颜色读成「十六进制 + 不透明度」。认不出来时给一个中性默认值。
 *
 * 支持三种写法：
 *   `#rrggbb` / `#rgb` / `#rrggbbaa`   取色器原生写法与手填的十六进制；
 *   `R G B` / `R G B / A`              Linker 的卡片色格式（前台申请表与友链卡片都按
 *                                      该格式读写，见 `lib/db/schema.ts` 的 accent_color）；
 *   `rgb(R G B / A)`                   早期后台颜色控件写出的旧格式，仍要能读回来。
 *
 * 第二种是本次补上的：卡片色此前只能在编辑表单里显示成中性灰，等于已存值预填不进来，
 * 保存一次还会将原值改写成旧格式、前台随之读不出色相。认不出的写法仍给中性灰 ——
 * 猜错的表现是「打开编辑器一看，颜色变了」，比显示灰色更糟。
 */
function parseCssColor(value: string): { rgb: string; alpha: number } {
  const fallback = { rgb: "#888888", alpha: 1 };

  const trimmed = value.trim();
  if (trimmed === "") return fallback;

  const shortHex = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(trimmed);
  if (shortHex) {
    const [, red, green, blue] = shortHex;
    return { rgb: `#${red}${red}${green}${green}${blue}${blue}`.toLowerCase(), alpha: 1 };
  }

  const hexAlpha = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(trimmed);
  if (hexAlpha) {
    return {
      rgb: `#${hexAlpha[1]!.toLowerCase()}`,
      alpha: hexAlpha[2] ? Number.parseInt(hexAlpha[2], 16) / 255 : 1,
    };
  }

  const channels =
    /^(?:rgb\(\s*)?(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*(?:\/\s*([\d.]+)\s*)?\)?$/i.exec(
      trimmed,
    );

  if (!channels) return fallback;

  const [, red, green, blue, rawAlpha] = channels;

  const toHex = (part: string) =>
    Math.min(255, Number(part)).toString(16).padStart(2, "0");

  const alpha = rawAlpha === undefined ? 1 : Number(rawAlpha);

  return {
    rgb: `#${toHex(red)}${toHex(green)}${toHex(blue)}`,
    alpha: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1,
  };
}

/**
 * 反过来：十六进制 + 不透明度转成一条颜色。
 *
 * 写出 `R G B / A` 而不是 `rgb(…)`：Linker 的卡片色按该格式被前台读取
 * （`components/site/linker-card.tsx` 的 `hueFromAccent`），后台写出的值必须与
 * 申请表同形，否则站主在后台设的颜色在前台不生效。
 */
function toCssColor(rgb: string, alpha: number): string {
  const hex = rgb.replace("#", "");

  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);

  // 不透明度取两位小数 —— 再多没有意义，而它让存下来的值短得多。
  return `${red} ${green} ${blue} / ${Number(alpha.toFixed(2))}`;
}
