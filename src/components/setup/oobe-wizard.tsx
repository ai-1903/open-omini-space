"use client";

import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  Loader2Icon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useActionState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { useToast } from "@/components/feedback/toast";
import { IdentityBetaNotice } from "@/components/identity/identity-beta-notice";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandColorPicker } from "@/components/settings/brand-colors";
import { SiteIconEditor } from "@/components/settings/site-icon-editor";
import { Switch } from "@/components/ui/switch";
import { verifyRecoveryKeyAction } from "@/lib/actions/butterfly-lock";
import { initializeAction } from "@/lib/actions/setup";
import { EASE, motionDurationMs } from "@/lib/motion";
import {
  acceptOobeDocumentAction,
  finishOobeAction,
  saveOobeAppearanceAction,
  saveOobeIdentityAction,
  saveOobeSiteInfoAction,
  saveOobeSiteUrlAction,
  saveOobeStepAction,
  type OobeAcceptedDocument,
} from "@/lib/actions/oobe";
import { IDENTITY_NAME, PROJECT_NAME } from "@/lib/brand";
import { COUNTRY_ENTRIES, TIME_ZONES } from "@/lib/oobe/client-data";
import {
  canGoBackTo,
  lockBeforeFor,
  OOBE_STEPS,
  type OobeStepId,
} from "@/lib/oobe/steps";
import type { OobeProgress } from "@/lib/services/oobe";
import { cn } from "@/lib/utils";

/*
  初始化向导。

  ══════════════════════════════════════════════════════════════════════════
  步骤与顺序都从 `lib/oobe/steps.ts` 来，这里**一个数字都不写**
  ══════════════════════════════════════════════════════════════════════════
  加一步、挪一步只改那一份数据。这里按 `step.id` 分发到各步的表单 ——
  写 `case 5:` 那种分支的话，插入一步就会让后面所有分支静默错位。

  ── 「返回」的可用性由锁决定 ────────────────────────────────────────────
  判据是 `canGoBackTo(step - 1, lockBefore)`，而 `lockBefore` 由**走到过的
  最远那一步**算出（不是当前这一步）—— 用户退回去看了一眼前面几步，
  不该把他已经建立的锁解开。

  ── 每一步自己保存自己 ──────────────────────────────────────────────────
  没有「最后一次性提交」：进度落库、每一步各自写它那一部分。这样中途刷新、
  关掉浏览器、按第 7 步的指引去重启容器，回来都接得上。
*/

export type OobeWizardData = {
  progress: OobeProgress;
  /** 服务端识别出的访问地址，预填到第 4 步。 */
  detectedOrigin: string;
  /** 已经存过的值（重来时预填）。 */
  siteUrl: string;
  timeZone: string;
  siteTitle: string;
  siteDescription: string;
  indexable: boolean;
  themeMode: "system" | "light" | "dark";
  brandLight: string;
  brandDark: string;
  /** 「同调品牌色」的存量值 —— 重进向导时要显示成用户上次选的样子。 */
  brandLinked: boolean;
  /** 站点图标（`site.icons` 那条设置的原值）。 */
  icons: unknown;
  /** 第 7 步：当前数据库能不能连上。 */
  databaseReachable: boolean;
  /** 第 8 步：SYSTEM_KEY 配没配。 */
  hasSystemKey: boolean;
  /**
   * 第 9 步要不要显示那条「测试功能」提示。
   *
   * ⚠️ **由服务端算好传进来，向导自己不去读** —— 这一层是客户端组件，
   * 而读取层（`lib/identity/beta.ts`）挂着 `server-only`。判定与后台那一层
   * 用的是**同一个函数**，所以两边不会出现一个显示、一个不显示。
   */
  identityBeta: boolean;
};

/**
 * 向导里要展示的云端文稿，由服务端渲染成节点再传进来。
 *
 * 传节点而不是传正文：读取层带 server-only，向导自己读不了；而把字符串交给向导
 * 在客户端渲染，会把 Markdown 整套拽进 OOBE 的客户端 chunk。
 *
 * 取不到的一份是 undefined，由用到该份的步骤自己显示重试，而不是由本组件提前决定。
 */
export type OobeWizardDocuments = {
  /** 用户许可证。正式版与内测版都读该份。 */
  license?: React.ReactNode;
  /** 内测许可协议。只有内测版会传下来。 */
  nda?: React.ReactNode;
};

/**
 * 各份文稿的 revision，服务端算的正文 SHA-256。
 *
 * 与正文分开传：正文是渲染好的节点，而 revision 要原样交给回执接口。两者由同一次
 * 取数得到（服务端现算，不落库），所以不会出现「看的是一版、报的是另一版」。
 *
 * 取不到时留空 —— 回执照发，只是没有版本可报。该栏在服务端的表里可空。
 */
export type OobeWizardRevisions = {
  license?: string;
  nda?: string;
};

/** 当前登录者是不是管理员 —— 决定第 10 步之后能不能写。 */
export type OobeWizardProps = {
  data: OobeWizardData;
  /** 站点名（第 9 步 provision 三件套要用），服务端给的兜底值。 */
  fallbackSiteName: string;
  /** 要展示的云端文稿。见 OobeWizardDocuments。 */
  documents: OobeWizardDocuments;
  /** 各份文稿的版本标识。见 OobeWizardRevisions。 */
  revisions: OobeWizardRevisions;
};

/*
 * 换步的进出场参数。跟着 token 走，不写死数字 —— 理由同 lib/motion.ts 那段。
 *
 * 退场比入场快一档（与 motion.css 的规矩一致：离场不需要被看清）。两段加起来约 300ms，
 * 是「看得出换了一页」与「连点十几下也不烦」之间的位置。
 */
const STEP_ENTER_S = motionDurationMs("--duration-base", 200) / 1000;
const STEP_EXIT_S = motionDurationMs("--duration-instant", 100) / 1000;

/** 进出场横向偏移的像素数。24 够看出方向，又不至于让整块卡片横穿。 */
const STEP_SHIFT_PX = 24;

export function OobeWizard({
  data,
  fallbackSiteName,
  documents,
  revisions,
}: OobeWizardProps) {
  const [step, setStep] = React.useState(data.progress.step);
  const [busy, setBusy] = React.useState(false);

  /**
   * 换步的方向：1 前进、-1 退回。**只给动画看**，不参与任何判断 —— 所以它不进
   * `advance` / `back` 的依赖数组，也不影响落库的那个 step。
   */
  const [direction, setDirection] = React.useState<1 | -1>(1);

  /* 减弱动效：不进位、不淡入，直接换。CSS 那把压时长的开关管不到 JS 交给 motion 的时间。 */
  const reduceMotion = useReducedMotion();

  /*
    ⚠️ 「完成」不是一个步骤，是一个**终态**。

    做成第 14 步的话 `stepAt(14)` 会返回 `undefined`（步骤表只有 13 项），
    而那正是 `stepAt` 用来越界保护的东西 —— 拿它当正常流程走会把「越界」
    变成一个合法的状态。所以用一个独立的布尔量。

    走到这里时 `finishOobeAction` 已经写过 `system.initialized`，
    `/oobe` 下次渲染就会跳走 —— 所以这一屏是**这一次渲染里**才看得到的，
    刷新之后人已经在后台了。那是有意的：完成页不是可以回来的地方。
  */
  const [done, setDone] = React.useState(false);
  const toast = useToast();

  /*
    锁按本产物所属的表算（`OOBE_STEPS`）：两张表的锁定节点位置不同，拿错一张会让
    「能不能退回上一步」判错，而症状只是「某几步退不回去」，看起来像按钮坏了。
    `probe-oobe.ts` 对两张表各钉一遍。
  */
  const lockBefore = lockBeforeFor(data.progress.furthest, OOBE_STEPS);
  const current = OOBE_STEPS[step - 1];
  const total = OOBE_STEPS.length;

  const canBack = step > 1 && canGoBackTo(step - 1, lockBefore);

  const isLast = step >= total;

  /*
    前进到下一步；已经在最后一步时收尾。

    收尾由向导做，而不是放进「排在最后一步」的组件里。放进去的话，哪一个步骤在末尾就成了
    组件要知道的事，而该判断会随步骤表变 —— 2026-09-20 连撞两次：

      · 外观一步写死了「保存完就收尾」。外观在正式版表里确实排在最后，而内测版后面
        还有两步，于是内测版走到外观就跳去了主页；
      · 反方向：内测版真正的最后一步（同意个人数据跨境传输）只会调 advance()，而
        advance 到此处已经把步号压回原处，按钮按下去没有任何反应。

    两处是同一条根因的两面：位置只有步骤表知道。因此由向导判、由向导收尾，步骤组件
    只管「把本步存好，然后 advance」。

    收尾失败要说出来：`finishOobeAction` 写的是 `system.initialized`，写不进去就
    真的没走完，静默留在原地会让人以为按钮坏了。
  */
  const advance = React.useCallback(async () => {
    setBusy(true);

    try {
      if (isLast) {
        const finished = await finishOobeAction();

        if (!finished.ok) {
          toast.error(finished.message);
          return;
        }

        setDone(true);
        return;
      }

      const next = step + 1;
      setDirection(1);
      await saveOobeStepAction(next);
      setStep(next);
    } finally {
      setBusy(false);
    }
  }, [isLast, step, toast]);

  /** 退回上一步。**锁只由 `advance` 抬高**，这里不会把锁解开。 */
  const back = React.useCallback(async () => {
    if (!canBack) return;
    const previous = step - 1;
    setDirection(-1);
    setBusy(true);
    try {
      await saveOobeStepAction(previous);
      setStep(previous);
    } finally {
      setBusy(false);
    }
  }, [canBack, step]);

  /*
    ⚠️ 这个早返回必须在**所有 Hook 之后** —— 放到上面会让下面两个 useCallback
    变成条件调用，而 React 要求 Hook 每次渲染的调用顺序完全一致。
    症状是「进了完成页之后组件直接崩」，而根因在一个看起来无关的 return 位置上。
  */
  if (done) return <DoneScreen />;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-4 py-12">
      <div className="mb-8">
        <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          首次运行
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">初始化站点</h1>
      </div>

      <Stepper step={step} />

      {/*
        换步的进出场。

        此前 `setStep` 直接换掉中间那块、没有任何动画 —— 而首屏（问候语轮换）与末屏
        （完成页）都精心做了，13 步的中间反而最生硬，正是最常被点到的地方。

        `mode="wait"`：旧的退完、新的再进。两段叠在一起会糊，而这里要的正是「换了一页」
        这个感觉。`initial={false}`：首次进入这一页不播动画 —— 那是一次加载，不是切换。

        方向跟着前进／退回走，所以「上一步」看起来是往回翻，而不是又一次往前。
      */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step}
          initial={{ opacity: 0, x: reduceMotion ? 0 : direction * STEP_SHIFT_PX }}
          animate={{
            opacity: 1,
            x: 0,
            transition: {
              duration: reduceMotion ? 0 : STEP_ENTER_S,
              ease: EASE.entrance,
            },
          }}
          exit={{
            opacity: 0,
            x: reduceMotion ? 0 : direction * -STEP_SHIFT_PX,
            transition: {
              duration: reduceMotion ? 0 : STEP_EXIT_S,
              ease: EASE.exit,
            },
          }}
        >
          <Card>
            <CardHeader>
              <CardTitle>{current.title}</CardTitle>
              <CardDescription>{current.description}</CardDescription>
            </CardHeader>
            <CardContent>
              <StepBody
                id={current.id}
                data={data}
                fallbackSiteName={fallbackSiteName}
                documents={documents}
                revisions={revisions}
                busy={busy}
                advance={advance}
                back={back}
                canBack={canBack}
              />
            </CardContent>
          </Card>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 步骤指示器                                                                   */
/* -------------------------------------------------------------------------- */

function Stepper({ step }: { step: number }) {
  return (
    <ol className="mb-6 flex items-center gap-2">
      {OOBE_STEPS.map((item, index) => {
        const done = index + 1 < step;
        const active = index + 1 === step;

        return (
          <li key={item.id} className="flex flex-1 items-center gap-2">
            <span
              aria-current={active ? "step" : undefined}
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full text-xs transition-colors",
                done
                  ? "bg-foreground text-background"
                  : active
                    ? "border-2 border-foreground text-foreground"
                    : "border border-border text-muted-foreground",
              )}
            >
              {done ? <CheckIcon className="size-3.5" /> : index + 1}
            </span>
            {index < OOBE_STEPS.length - 1 ? (
              <span className="h-px flex-1 bg-border" aria-hidden />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/* -------------------------------------------------------------------------- */
/* 底部按钮                                                                     */
/* -------------------------------------------------------------------------- */

function StepFooter({
  onBack,
  canBack,
  onNext,
  nextLabel = "继续",
  busy,
  disabled,
}: {
  onBack: () => void;
  canBack: boolean;
  onNext: () => void;
  nextLabel?: string;
  busy: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="flex gap-2 pt-1">
      {canBack ? (
        <Button type="button" variant="outline" onClick={onBack} disabled={busy}>
          <ArrowLeftIcon data-icon="inline-start" />
          返回
        </Button>
      ) : null}

      <Button
        type="button"
        className="ml-auto"
        onClick={onNext}
        disabled={busy || disabled}
      >
        {busy ? (
          <Loader2Icon className="animate-spin" data-icon="inline-start" />
        ) : null}
        {nextLabel}
        <ArrowRightIcon data-icon="inline-end" />
      </Button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 各步的正文                                                                   */
/* -------------------------------------------------------------------------- */

type BodyProps = {
  data: OobeWizardData;
  fallbackSiteName: string;
  documents: OobeWizardDocuments;
  revisions: OobeWizardRevisions;
  busy: boolean;
  advance: () => Promise<void>;
  back: () => Promise<void>;
  canBack: boolean;
};

function StepBody({ id, ...props }: BodyProps & { id: OobeStepId }) {
  switch (id) {
    case "welcome":
      return <WelcomeStep {...props} />;
    case "locale":
      return <LocaleStep {...props} />;
    case "terms":
      return <TermsStep {...props} />;
    case "network":
      return <NetworkStep {...props} />;
    case "activation":
    case "nda":
    case "insiderProgram":
    case "crossBorderTransfer":
      return null;
    case "quickstart":
      return <QuickStartStep {...props} />;
    case "database":
      return <DatabaseStep {...props} />;
    case "systemKey":
      return <SystemKeyStep {...props} />;
    case "identity":
      return <IdentityStep {...props} />;
    case "admin":
      return <AdminStep {...props} />;
    case "butterfly":
      return <ButterflyStep {...props} />;
    case "siteInfo":
      return <SiteInfoStep {...props} />;
    case "appearance":
      return <AppearanceStep {...props} />;
    /* 以下三步只在内测版表里出现，见 lib/oobe/steps-insider.ts。 */
  }
}

/* ---- 第 1 步 · 欢迎 ------------------------------------------------------- */

/** 八种「你好」。站主定：**不检测浏览器语言**，定时渐隐渐现地轮换。 */
const GREETINGS = [
  "你好",
  "Hello",
  "Bonjour",
  "Привет",
  "こんにちは",
  "안녕하세요",
  "Hola",
  "مرحبا",
] as const;

function WelcomeStep({ advance, back, canBack, busy }: BodyProps) {
  /*
    ⚠️ 轮换用 CSS 动画（`animation-delay` 错开 + 同一条 keyframes），
    不用 `setInterval` 改 state —— 后者在标签页被切回来时会堆叠、
    并且每次渲染都重启一轮。零状态、零依赖。

    ⚠️ `aria-hidden`：这段文字是装饰，屏读器不该跟着念八遍。
    页面标题已经说明了这一步在做什么。
  */
  return (
    <div className="space-y-6">
      <div
        aria-hidden
        className="grid h-28 place-items-center overflow-hidden [--greet-count:8]"
      >
        <div className="relative h-12 w-full">
          {GREETINGS.map((word, index) => (
            <span
              key={word}
              className="absolute inset-0 grid place-items-center text-3xl font-medium tracking-tight opacity-0 motion-safe:animate-[oobe-greet_16s_linear_infinite]"
              style={{ animationDelay: `${index * 2}s` }}
            >
              {word}
            </span>
          ))}
        </div>
      </div>

      <StepFooter
        onBack={back}
        canBack={canBack}
        onNext={advance}
        busy={busy}
        nextLabel="开始"
      />
    </div>
  );
}

/* ---- 第 2 步 · 国家或地区 → 时区 ------------------------------------------ */

function LocaleStep({ data, advance, back, canBack }: BodyProps) {
  const [country, setCountry] = React.useState("");
  const [timeZone, setTimeZone] = React.useState(data.timeZone);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  /** 输入国家代码即带出主时区。 */
  function matchCountry(raw: string) {
    setCountry(raw);
    const hit = COUNTRY_ENTRIES.find(
      (entry) => entry.code === raw.trim().toUpperCase(),
    );
    if (hit) setTimeZone(hit.timeZone);
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const { saveOobeLocaleAction } = await import("@/lib/actions/oobe");
      const result = await saveOobeLocaleAction({
        countryCode: country,
        timeZone,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await advance();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="oobe-country">国家或地区代码</Label>
        <Input
          id="oobe-country"
          value={country}
          onChange={(event) => matchCountry(event.target.value)}
          placeholder="CN"
          maxLength={2}
          spellCheck={false}
          className="uppercase"
        />
        <p className="text-xs text-muted-foreground">
          两字母代码。填入后会自动选择对应的主时区，可再手动调整。
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="oobe-timezone">时区</Label>
        <Input
          id="oobe-timezone"
          value={timeZone}
          onChange={(event) => setTimeZone(event.target.value)}
          list="oobe-timezones"
          placeholder="Asia/Shanghai"
          spellCheck={false}
        />
        <datalist id="oobe-timezones">
          {TIME_ZONES.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
        <p className="text-xs text-muted-foreground">
          当前时区：{timeZone || "未选择"}
          {timeZone ? `　本地时间 ${localTimeIn(timeZone)}` : ""}
        </p>
      </div>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <StepFooter
        onBack={back}
        canBack={canBack}
        onNext={() => void save()}
        busy={saving}
        disabled={timeZone.trim().length === 0}
      />
    </div>
  );
}

/** 在指定时区的当前时间（客户端算，免得服务端与浏览器的时区不一致）。 */
function localTimeIn(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());
  } catch {
    return "无法识别该时区";
  }
}

/* 「读到底并同意」的两步：用户许可证与内测许可协议 */

/**
 * 读一份文稿并同意。用户许可证与内测许可协议共用本组件。
 *
 * 正文来自激活服务器下发的文稿，由服务端渲染成节点传进来（见 OobeWizardDocuments）。
 * 必须把正文拉到底才能勾选（管理员 2026-09-20 定）。
 *
 * 三条边界条件：
 *
 *   一、正文短到不需要滚动时直接算作到底，否则短文稿会变成死锁。
 *   二、滚动容器本身可聚焦，键盘用户不必用鼠标也能把正文滚完。否则「勾选框是灰的、
 *       而看全文只能用滚轮」对键盘用户等于走不通。
 *   三、取不到正文时不放行，同时给一个重新获取的出口。同意是一个门，宁可挡住也不能
 *       让人在没看过内容的情况下勾过去；而挡住的出路必须明摆着。
 *
 * 四、同意后记录向导进度。
 */
function ConsentStep({
  documentId,
  body,
  regionLabel,
  agreeLabel,
  onAccept,
  advance,
  back,
  canBack,
}: BodyProps & {
  documentId: OobeAcceptedDocument;
  body: React.ReactNode;
  /** 正文区域的无障碍名称。 */
  regionLabel: string;
  /** 勾选框旁的文字。 */
  agreeLabel: string;
  /**
   * 同意之后做什么。返回 null 表示通过，可以往下走；返回一句话表示没通过，
   * 停在原地把该句显示出来。
   *
   * 不传时按「记一个进度」处置，走 acceptOobeDocumentAction —— 用户许可证是
   * 该条，不上传任何东西。
   */
  onAccept?: () => Promise<string | null>;
}) {
  const [accepted, setAccepted] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [atBottom, setAtBottom] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  /** 到底了没有。留 8px 容差：缩放与子像素舍入会让 scrollTop 差上一两个像素。 */
  const measure = React.useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;

    const remaining =
      element.scrollHeight - element.scrollTop - element.clientHeight;

    setAtBottom(remaining <= 8);
  }, []);

  React.useEffect(() => {
    /* 挂载时先量一次，不需要滚动的正文直接判成到底。 */
    measure();
    window.addEventListener("resize", measure);

    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  async function save() {
    setSaving(true);
    setError(null);

    try {
      let message: string | null;

      if (onAccept) {
        message = await onAccept();
      } else {
        await acceptOobeDocumentAction(documentId);
        message = null;
      }

      if (message !== null) {
        setError(message);
        return;
      }

      await advance();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {body ? (
        <div
          ref={scrollRef}
          onScroll={measure}
          tabIndex={0}
          role="region"
          aria-label={regionLabel}
          className="max-h-64 overflow-y-auto rounded-lg border border-border/70 bg-muted/20 p-4 text-xs leading-relaxed text-muted-foreground"
        >
          {body}
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            未能加载社区版许可正文。
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => window.location.reload()}
          >
            重新获取
          </Button>
        </div>
      )}

      <label className="flex items-start gap-2.5 rounded-lg border border-border/70 p-3">
        <input
          type="checkbox"
          checked={accepted}
          disabled={!atBottom}
          onChange={(event) => setAccepted(event.target.checked)}
          className="mt-0.5 size-4 accent-primary disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span className="text-xs leading-relaxed">
          {body === undefined
            ? "尚未取得正文，暂时无法继续。"
            : atBottom
              ? agreeLabel
              : "请先阅读到底部，然后勾选。"}
        </span>
      </label>

      {error ? (
        <p role="alert" className="text-xs leading-relaxed text-destructive">
          {error}
        </p>
      ) : null}

      <StepFooter
        onBack={back}
        canBack={canBack}
        onNext={() => void save()}
        busy={saving}
        disabled={!accepted}
      />
    </div>
  );
}

/** 社区版随构建分发的许可证。 */
function TermsStep(props: BodyProps) {
  return (
    <ConsentStep
      {...props}
      documentId="license"
      body={props.documents.license}
      regionLabel="用户许可证正文"
      agreeLabel="我已阅读并同意上述用户许可证。"
    />
  );
}

function NetworkStep({ data, advance, back, canBack }: BodyProps) {
  const [siteUrl, setSiteUrl] = React.useState(
    data.siteUrl || data.detectedOrigin,
  );
  const [state, submit, pending] = useActionState(saveOobeSiteUrlAction, null);

  const handled = React.useRef(state);
  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (state?.ok) void advance();
  }, [state, advance]);

  const fieldErrors =
    state && !state.ok ? state.fieldErrors?.siteUrl : undefined;

  return (
    <form action={submit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="oobe-site-url">站点地址</Label>
        <Input
          id="oobe-site-url"
          name="siteUrl"
          value={siteUrl}
          onChange={(event) => setSiteUrl(event.target.value)}
          placeholder="https://example.com"
          spellCheck={false}
          aria-invalid={Boolean(fieldErrors?.length)}
          required
        />
        {fieldErrors?.length ? (
          <p role="alert" className="text-xs text-destructive">
            {fieldErrors[0]}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            已按当前访问地址预填。部署在反向代理后面时，请填写用户实际访问的地址。
          </p>
        )}
      </div>

      {state && !state.ok && !fieldErrors?.length ? (
        <p role="alert" className="text-xs text-destructive">
          {state.message}
        </p>
      ) : null}

      {/*
        ⚠️ 这一步的「继续」必须是 `type="submit"` —— 它要提交上面那个表单。
        用 `StepFooter` 的话按钮是 `type="button"`，点了什么都不会发生
        （而界面上看起来完全正常）。
      */}
      <div className="flex gap-2 pt-1">
        {canBack ? (
          <Button type="button" variant="outline" onClick={back} disabled={pending}>
            <ArrowLeftIcon data-icon="inline-start" />
            返回
          </Button>
        ) : null}
        <Button type="submit" className="ml-auto" disabled={pending}>
          {pending ? (
            <Loader2Icon className="animate-spin" data-icon="inline-start" />
          ) : null}
          继续
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </form>
  );
}

/* 快速开始 */

function QuickStartStep({ advance }: BodyProps) {
  /*
    ⚠️ 站主要的「自动跳过」：进这一屏就立刻前进，用户看不到停留。
    但仍然**占一格** —— 将来真做站点迁移时，那件事有地方可放，
    而不用重排后面所有步骤的序号。
  */
  const jumped = React.useRef(false);
  React.useEffect(() => {
    if (jumped.current) return;
    jumped.current = true;
    void advance();
  }, [advance]);

  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2Icon className="size-4 animate-spin" aria-hidden />
      正在继续。
    </div>
  );
}

/* ---- 第 7 步 · 数据库 ------------------------------------------------------ */

function DatabaseStep({ data, advance, back, canBack }: BodyProps) {
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState({
    host: "",
    port: "5432",
    database: "",
    user: "",
    password: "",
  });
  const [copied, setCopied] = React.useState(false);

  const connectionString = form.host
    ? `postgresql://${form.user}:${form.password}@${form.host}:${form.port}/${form.database}`
    : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(`DATABASE_URL=${connectionString}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border/70 bg-muted/30 p-3">
        <p className="text-sm font-medium">
          {data.databaseReachable ? "数据库连接正常" : "数据库不可访问"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {data.databaseReachable
            ? "应用已连接到数据库，数据表可读。"
            : "应用无法访问数据库。若刚完成安装，请先执行数据库迁移。"}
        </p>
      </div>

      {open ? (
        <div className="space-y-3 rounded-lg border border-border/70 p-3">
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="主机"
              value={form.host}
              onChange={(v) => setForm({ ...form, host: v })}
              placeholder="db.example.com"
            />
            <Field
              label="端口"
              value={form.port}
              onChange={(v) => setForm({ ...form, port: v })}
              placeholder="5432"
            />
            <Field
              label="数据库"
              value={form.database}
              onChange={(v) => setForm({ ...form, database: v })}
              placeholder="icerya_space"
            />
            <Field
              label="用户"
              value={form.user}
              onChange={(v) => setForm({ ...form, user: v })}
              placeholder="icerya"
            />
          </div>

          <Field
            label="密码"
            value={form.password}
            onChange={(v) => setForm({ ...form, password: v })}
            type="password"
          />

          {connectionString ? (
            <div className="space-y-2">
              <Label>环境变量</Label>
              <pre className="max-h-40 overflow-auto rounded-md border border-border/70 bg-muted/40 p-3 text-xs">
                {`DATABASE_URL=${connectionString}`}
              </pre>
              <p className="text-xs leading-relaxed text-muted-foreground">
                此文本包含数据库密码。请勿张贴到公开位置。将上述行写入部署目录下的
                .env 文件，替换其中已有的 DATABASE_URL。若该文件中没有该行，请追加到文件末尾。
                保存文件后，在部署目录中依次执行 docker compose stop app、docker compose up -d app
                以重启应用容器。重启完成前，应用将持续使用原有数据库连接。
              </p>
              <Button type="button" variant="outline" onClick={() => void copy()}>
                {copied ? "已复制" : "复制"}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          添加远程数据库
        </Button>
      )}

      <StepFooter
        onBack={back}
        canBack={canBack}
        onNext={advance}
        busy={false}
      />
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        spellCheck={false}
      />
    </div>
  );
}

/* ---- 第 8 步 · 系统密钥 ---------------------------------------------------- */

function SystemKeyStep({ data, advance, back, canBack }: BodyProps) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border/70 bg-muted/30 p-3">
        <p className="text-sm font-medium">
          {data.hasSystemKey ? "主密钥已配置" : "主密钥未配置"}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {data.hasSystemKey
            ? "站点可对敏感数据加密。"
            : `缺少主密钥时，站点仍可运行，但依赖加密的功能不可用，例如${IDENTITY_NAME}的凭据保管与数据保护。`}
        </p>
      </div>

      {data.hasSystemKey ? null : (
        <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
          <p>
            主密钥保存在部署目录的 .env 文件中，由部署主机上的部署者生成并写入。
            该步骤幂等，已有主密钥时不会改动其值。
          </p>
          <p>
            从源码部署时，在部署目录执行 pnpm identity:key。用安装包部署时，安装程序已经
            写入该行；若 .env 中缺少该行，在安装目录执行
            docker compose -f docker-compose.install.yml run --rm --no-deps app keygen，
            把输出写回 .env。
          </p>
          <p>
            以上操作须在部署主机上执行，不能在本页面完成：容器内的进程无法修改 .env 文件，
            且主密钥写入镜像层会导致其随镜像分发。
          </p>
        </div>
      )}

      <StepFooter onBack={back} canBack={canBack} onNext={advance} busy={false} />
    </div>
  );
}

/* ---- 第 9 步 · 统一身份中心 ------------------------------------------------ */

/** 第 9 步的三个选项 —— 三选一，不是一个开关加两个选项。 */
const IDENTITY_OPTIONS = [
  {
    value: "off",
    label: "不启用",
    hint: "本站点不提供统一登录，账号仅在本站点使用。",
  },
  {
    value: "hub",
    label: "主站",
    hint: "本站点作为身份提供方，可向其他应用签发身份。",
  },
  {
    value: "spoke",
    label: "从站",
    hint: "本站点接入另一台统一身份提供方，由其验证账号。",
  },
] as const;

function IdentityStep({
  data,
  advance,
  back,
  canBack,
  fallbackSiteName,
}: BodyProps) {
  const [mode, setMode] = React.useState<"off" | "hub" | "spoke">("off");
  const [remote, setRemote] = React.useState({
    issuer: "",
    clientId: "",
    clientSecret: "",
  });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const canSubmit =
    mode !== "spoke" ||
    (remote.issuer.trim() !== "" &&
      remote.clientId.trim() !== "" &&
      remote.clientSecret.trim() !== "");

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const result = await saveOobeIdentityAction({
        mode,
        siteName: fallbackSiteName,
        remote: mode === "spoke" ? remote : undefined,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await advance();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/*
        站主 2026-09-13：「所有（包括 OOBE）统一身份中心的页面」都要有这条提示。
        向导这一步是他**真正决定要不要开**的地方，所以它比后台任何一页都更需要
        这句话 —— 那三个选项没有一个提示「这是测试功能」。

        ⚠️ 位置在三选一**之前**，不是之后：它要影响的是下面这个选择本身。
      */}
      {data.identityBeta ? <IdentityBetaNotice /> : null}

      <div className="space-y-2">
        {IDENTITY_OPTIONS.map((option) => (
          <label
            key={option.value}
            className={cn(
              "flex items-start gap-2.5 rounded-lg border p-3 transition-colors",
              mode === option.value
                ? "border-foreground/40 bg-muted/40"
                : "border-border/70",
            )}
          >
            <input
              type="radio"
              name="oobe-identity-mode"
              checked={mode === option.value}
              onChange={() => setMode(option.value)}
              className="mt-0.5 size-4 accent-primary"
            />
            <span className="text-xs leading-relaxed">
              <span className="font-medium">{option.label}</span>
              <span className="mt-0.5 block text-muted-foreground">
                {option.hint}
              </span>
            </span>
          </label>
        ))}
      </div>

      {/*
        ⚠️ 从站需要**远端那台身份中心的登记信息** —— 那是一次普通的 OAuth
        客户端注册，只不过本站是客户端那一方。上一版这里没有给填的地方，
        所以选了从站等于没得选（站主 2026-09-13 报的正是这个）。
      */}
      {mode === "spoke" ? (
        <div className="space-y-3 rounded-lg border border-border/70 p-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            以下信息由目标{IDENTITY_NAME}提供。应用标识与应用密钥需要在该站点的后台中先行创建。
          </p>
          <Field
            label={`${IDENTITY_NAME}地址`}
            value={remote.issuer}
            onChange={(v) => setRemote({ ...remote, issuer: v })}
            placeholder="https://id.example.com"
          />
          <Field
            label="应用标识"
            value={remote.clientId}
            onChange={(v) => setRemote({ ...remote, clientId: v })}
            placeholder="ice_..."
          />
          <Field
            label="应用密钥"
            type="password"
            value={remote.clientSecret}
            onChange={(v) => setRemote({ ...remote, clientSecret: v })}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            连接前请先在该站点登记本站点的回调地址：本站点地址后加
            /api/identity/federation/callback。
          </p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <StepFooter
        onBack={back}
        canBack={canBack}
        onNext={() => void save()}
        busy={saving}
        disabled={!canSubmit}
      />
    </div>
  );
}

/* ---- 第 10 步 · 管理员账号 -------------------------------------------------- */

function AdminStep({ data, advance }: BodyProps) {
  const toast = useToast();
  const [state, submit, pending] = useActionState(initializeAction, null);

  const handled = React.useRef(state);
  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (state?.ok) {
      toast.success("管理员已创建");
      /*
        ⚠️ **必须 `advance()`，不能只 `router.refresh()`**（2026-09-13 站主实测）。

        上一版这里只 refresh。于是：表格清空、提示「创建成功」，而**向导原地不动**
        —— 进度没推进，人还停在第 10 步；再填一次提交，就撞上 `initializeAction`
        那道 `hasAdmin()` 门，报「系统已完成初始化，无法重复执行」。

        而那句报错还特别容易误导：站点**并没有**初始化完，只是管理员已经建出来了。

        `advance()` 会调 `saveOobeStepAction(11)` 并把这一步推进到第 11 步。
        它走的是 `requireOobeOrEditor()` —— 管理员刚建出来、后台会话也已经签发，
        所以两道门里后者放行。
      */
      void advance();
    }
  }, [state, toast, advance]);

  const errors = state && !state.ok ? state.fieldErrors : undefined;

  return (
    <form action={submit} className="space-y-4">
      {/*
        ⚠️ `acceptTerms` 与 `siteUrl` 是**代填**的：
        用户在 第 3 步已经同意过、在第 4 步已经填过地址。那两个值都有单一来源
        （进度本身与服务层），这里只是把它们交给 initializeAction，
        免得它因为缺参数而拒掉一次本来合法的初始化。
      */}
      <input type="hidden" name="acceptTerms" value="on" />
      <input type="hidden" name="siteUrl" value={data.siteUrl} />

      <div className="space-y-1.5">
        <Label htmlFor="oobe-username">用户名</Label>
        <Input id="oobe-username" name="username" autoComplete="username" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="oobe-nickname">昵称</Label>
        <Input id="oobe-nickname" name="nickname" autoComplete="nickname" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="oobe-email">邮箱</Label>
        <Input id="oobe-email" name="email" type="email" autoComplete="email" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="oobe-password">密码</Label>
        <Input
          id="oobe-password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="oobe-confirm-password">确认密码</Label>
        <Input
          id="oobe-confirm-password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
        />
      </div>

      {errors ? (
        <ul className="space-y-1 text-xs text-destructive">
          {Object.entries(errors).map(([field, messages]) => (
            <li key={field}>{messages?.[0]}</li>
          ))}
        </ul>
      ) : null}

      {state && !state.ok && !errors ? (
        <p role="alert" className="text-xs text-destructive">
          {state.message}
        </p>
      ) : null}

      <div className="flex">
        <Button type="submit" className="ml-auto" disabled={pending}>
          {pending ? "创建中" : "创建管理员"}
        </Button>
      </div>
    </form>
  );
}

/* ---- 第 11 步 · 数据保护 --------------------------------------------------- */

function ButterflyStep({ data, advance, back, canBack }: BodyProps) {
  const [recoveryKey, setRecoveryKey] = React.useState<string | null>(null);
  const [confirmed, setConfirmed] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /*
    拿到密钥之后是两屏：先看住密钥，再凭记忆敲一遍。第二屏不是安全边界（用户手上就是
    同一枚密钥），挡的是「手一滑就点继续」：密钥只显示一次，丢掉之后无法找回。
  */
  const [phase, setPhase] = React.useState<"show" | "confirm">("show");
  const [typed, setTyped] = React.useState("");
  const [checking, setChecking] = React.useState(false);
  const [keyProblem, setKeyProblem] = React.useState<string | null>(null);

  /*
    核对第二遍输入的恢复密钥。

    校验走服务端的只读原语（`canOpenWithRecoveryKey`）：试解成功即真，不写缓存、
    不改保护级别。两处要点：输入不进日志、不进地址栏、不进错误消息；「不一致」与
    「请求出错」用不同的字，前者是预期结果，后者才要人查会话。
  */
  async function confirmKey() {
    setChecking(true);
    setKeyProblem(null);

    try {
      const result = await verifyRecoveryKeyAction({ recoveryKey: typed.trim() });

      if (!result.ok) {
        setKeyProblem(result.message);
        return;
      }

      if (!result.data.matches) {
        setKeyProblem("与刚才显示的不一致，请重新输入。");
        return;
      }
    } catch {
      setKeyProblem("核对失败，请重试。");
      return;
    } finally {
      setChecking(false);
    }

    /*
      推进放在核对之外：校验通过之后 advance() 万一失败（保存进度出错），提示不该说成
      「核对失败」，否则用户会重敲一枚已经核对过的密钥。
    */
    await advance();
  }

  if (recoveryKey && phase === "confirm") {
    return (
      <div className="space-y-4">
        <p className="text-sm leading-relaxed">
          请再输入一次刚才那枚恢复密钥，确认已经保存妥当。
        </p>

        <Field
          label="恢复密钥"
          value={typed}
          onChange={setTyped}
          placeholder="粘贴或逐字输入，与上一屏一致"
        />

        {keyProblem ? (
          <p role="alert" className="text-xs text-destructive">
            {keyProblem}
          </p>
        ) : null}

        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={checking}
            onClick={() => {
              setPhase("show");
              setTyped("");
              setKeyProblem(null);
            }}
          >
            <ArrowLeftIcon data-icon="inline-start" />
            返回查看密钥
          </Button>
          <Button
            type="button"
            className="ml-auto"
            disabled={checking || typed.trim() === ""}
            onClick={() => void confirmKey()}
          >
            {checking ? "核对中" : "继续"}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        </div>
      </div>
    );
  }

  /*
    ⚠️ 开启之后要**先看住那枚恢复密钥**才允许继续。
    它是整个向导里唯一一个「不照做就会永久丢数据」的地方 ——
    密钥只显示这一次，丢了就没有第二条路进得去。
  */
  if (recoveryKey) {
    return (
      <div className="space-y-4">
        <p className="text-sm leading-relaxed">
          请立即保存以下恢复密钥。它只显示这一次，丢失后无法找回。
        </p>
        <pre className="max-h-40 overflow-auto rounded-md border border-border/70 bg-muted/40 p-3 text-xs">
          {recoveryKey}
        </pre>
        <label className="flex items-start gap-2.5 rounded-lg border border-border/70 p-3">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            className="mt-0.5 size-4 accent-primary"
          />
          <span className="text-xs leading-relaxed">
            我已将恢复密钥保存在安全的位置。
          </span>
        </label>
        <div className="flex">
          <Button
            type="button"
            className="ml-auto"
            disabled={!confirmed}
            onClick={() => setPhase("confirm")}
          >
            继续
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        </div>
      </div>
    );
  }

  async function enable() {
    setSaving(true);
    setError(null);
    try {
      const { enableAdvancedProtectionAction } = await import(
        "@/lib/actions/butterfly-lock"
      );
      const result = await enableAdvancedProtectionAction();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setRecoveryKey(result.data.recoveryKey);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-muted-foreground">
        本步骤将数据密钥改由恢复密钥保管。开启后，解锁站点需要出示该恢复密钥。
      </p>

      {data.hasSystemKey ? null : (
        <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs leading-relaxed text-muted-foreground">
          主密钥尚未配置，本步骤不可用。可在配置主密钥后，于后台「安全 → 加密」中开启。
        </p>
      )}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex gap-2">
        {canBack ? (
          <Button type="button" variant="outline" onClick={back} disabled={saving}>
            <ArrowLeftIcon data-icon="inline-start" />
            返回
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="ml-auto"
          onClick={advance}
          disabled={saving}
        >
          暂不开启
        </Button>
        <Button
          type="button"
          onClick={() => void enable()}
          disabled={saving || !data.hasSystemKey}
        >
          {saving ? "处理中" : "开启"}
        </Button>
      </div>
    </div>
  );
}

/* ---- 第 12 步 · 站点信息 --------------------------------------------------- */

function SiteInfoStep({ data, advance, back, canBack }: BodyProps) {
  const [title, setTitle] = React.useState(data.siteTitle);
  const [description, setDescription] = React.useState(data.siteDescription);
  const [indexable, setIndexable] = React.useState(data.indexable);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const result = await saveOobeSiteInfoAction({ title, description, indexable });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await advance();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <Field label="站点名称" value={title} onChange={setTitle} />
      <div className="space-y-1.5">
        <Label htmlFor="oobe-description">站点描述</Label>
        <textarea
          id="oobe-description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={3}
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
        />
        <p className="text-xs text-muted-foreground">
          用于搜索结果与分享预览。
        </p>
      </div>

      {/*
        ⚠️ 用 `Switch` 而不是原生 checkbox（站主 2026-09-13 定）。
        后台「设置 → 常规 → 搜索引擎收录」那一条的控件是 `boolean` → `Switch`，
        两处说的是同一件事，控件也该是同一个 —— 否则站长在向导里见到的是一个东西、
        在后台见到的是另一个。
      */}
      <div className="flex items-start justify-between gap-4 rounded-lg border border-border/70 p-3">
        <div className="min-w-0">
          <Label htmlFor="oobe-indexable">允许搜索引擎索引本站点</Label>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            停用后，页面将请求搜索引擎不予收录。已收录的页面不会立即消失。
          </p>
        </div>

        <Switch
          id="oobe-indexable"
          checked={indexable}
          onCheckedChange={setIndexable}
          className="mt-0.5"
        />
      </div>

      <div className="space-y-3 border-t border-border/60 pt-4">
        <div>
          <Label>站点图标</Label>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            浏览器标签页、导航栏与页脚所使用的图标。上传后立即生效。
          </p>
        </div>

        {/*
          ⚠️ **复用后台那个编辑器，不另写一套。** 它是自带保存的表单
          （`StructuredSettingForm` + `settingKey="site.icons"`），走的是
          `saveSettingsAction` —— 那需要编辑权限，而第 12 步在第 10 步
          （建管理员）之后，**那时已经有后台会话**，所以直接可用。

          这正好是站主把「创建管理员」挪到前面的又一个好处：后面三步
          不必再为「上传」这类需要鉴权的功能开后门。
        */}
        <SiteIconEditor value={data.icons} />
      </div>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <StepFooter
        onBack={back}
        canBack={canBack}
        onNext={() => void save()}
        busy={saving}
      />
    </div>
  );
}

/* ---- 第 13 步 · 外观 ------------------------------------------------------- */

function AppearanceStep({ data, back, canBack, advance }: BodyProps) {
  const [themeMode, setThemeMode] = React.useState(data.themeMode);
  /*
    ⚠️ 三个值放在**同一个 state** 里，而不是三个 `useState`。

    色卡的一次操作会同时改多个：点一个预设要同时写浅色与深色，并关掉「同调」。
    拆成三个 state 时那几个 `setX` 会在同一批里排队，渲染出来的中间态（比如
    「浅色已是新预设、深色还是旧的」）虽然最终会被下一次渲染覆盖，但
    `presetForBrand()` 正是拿这两个值去比对选中哪一格 —— 中间态下它会答「彩虹」，
    色卡闪一下。
  */
  const [brand, setBrand] = React.useState({
    light: data.brandLight,
    dark: data.brandDark,
    linked: data.brandLinked,
  });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveOobeAppearanceAction({
        themeMode,
        brandLight: brand.light,
        brandDark: brand.dark,
        brandLinked: brand.linked,
      });
      if (!saved.ok) {
        setError(saved.message);
        return;
      }

      /*
        只管存好本步，收尾交给向导（见该处 advance 的注释）。本一步不再知道自己在
        第几位 —— 两张表的长度不同，而外观在正式版里在末尾、在内测版里不在。
      */
      await advance();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label>默认显示模式</Label>
        <div className="flex gap-2">
          {(["system", "light", "dark"] as const).map((value) => (
            <Button
              key={value}
              type="button"
              variant={themeMode === value ? "default" : "outline"}
              size="sm"
              onClick={() => setThemeMode(value)}
            >
              {value === "system" ? "跟随系统" : value === "light" ? "浅色" : "深色"}
            </Button>
          ))}
        </div>
      </div>

      {/*
        ⚠️ **与后台「设置 → 外观 → 色彩」是同一个组件**，不在这里另写一份。
        色卡那一套规矩（预设同时写深浅两个值、只有彩虹才展开取色器、同调开关在
        深色取色器上方）有四个分支，写两遍必然分叉。
      */}
      <BrandColorPicker
        light={brand.light}
        dark={brand.dark}
        linked={brand.linked}
        onChange={setBrand}
      />

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <StepFooter
        onBack={back}
        canBack={canBack}
        onNext={() => void submit()}
        busy={saving}
      />
    </div>
  );
}



/* -------------------------------------------------------------------------- */
/* 完成页                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 初始化结束时的一屏收尾。
 *
 * 本屏是收尾，不是一步：不占步骤表里的一格，也不参与锁 —— 两张表的长度不同，而
 * 结束页对所有版本是同一个。收尾因此交给向导而不是交给「排在最后一步」，理由
 * 见 `advance` 的注释。
 *
 * 站主 2026-09-13：「显示一个类似 iOS OOBE 结尾那样的完成页」——
 * 一行问候、下面是项目名，居中，别的什么都没有。
 *
 * ⚠️ 项目名取自 `lib/brand.ts` 的 `PROJECT_NAME`，**不在这里写字面量**。
 * 那个常量的注释里写着站主的原话（「这个名字……以后可能会变，方便集中变更」），
 * 散在组件里的字符串改一次要 grep 一整轮，而且总会漏掉一处。
 *
 * ⚠️ 这一屏**没有按钮**。它是终态：`system.initialized` 已经写下了，
 * 刷新会直接进后台。加一个「进入站点」的按钮只会让人多想一步 ——
 * 而 iOS 那一屏也没有。
 */
function DoneScreen() {
  const router = useRouter();

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col items-center justify-center px-4 py-12 text-center">
      <p className="motion-safe:animate-[oobe-done_900ms_ease-out_both] text-sm text-muted-foreground">
        欢迎使用
      </p>
      <h1 className="motion-safe:animate-[oobe-done_900ms_ease-out_200ms_both] mt-3 text-4xl font-semibold tracking-tight">
        {PROJECT_NAME}
      </h1>

      {/*
        走客户端路由而不是整页跳转：收尾那一步的 action 里已经 `revalidatePath("/",
        "layout")`，所以这一次 push 取到的就是按新状态渲染的那一份。
      */}
      <Button
        type="button"
        className="motion-safe:animate-[oobe-done_900ms_ease-out_400ms_both] mt-10"
        onClick={() => router.push("/")}
      >
        开始使用
      </Button>
    </div>
  );
}
