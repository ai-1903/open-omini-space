"use client";

import {
  ClockIcon,
  ConstructionIcon,
  HammerIcon,
  Loader2Icon,
  RocketIcon,
  SaveIcon,
  ServerOffIcon,
  SettingsIcon,
  WrenchIcon,
} from "lucide-react";
import * as React from "react";
import { useActionState } from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button"
import { DateField } from "@/components/ui/date-picker";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  saveMaintenanceAction,
  setDevModeAction,
  type DevModeTransition,
  type MaintenanceFormState,
} from "@/lib/actions/maintenance";
import type { SiteSetting } from "@/lib/db/schema";
import {
  MAINTENANCE_ICONS,
  maintenanceIconValue,
  maintenanceScheduleValue,
  maintenanceWindowAt,
  type MaintenanceIcon,
  type MaintenanceSchedule,
} from "@/lib/settings/content";
import type { TimeContext } from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * 开发者选项 → 维护和开发。
 *
 * ── 这一页为什么是专门写的 ──────────────────────────────────────────────
 * 两件事通用表单表达不了：一个「日期 + 时分秒」的区间，和一个不能靠改一个布尔值来
 * 表达的开关（开发模式要连带拍快照、删快照）。其余字段（标题、图标、文案）本来可以
 * 交给通用渲染器，但它们与那两件事同属一张表单 —— 一半通用一半专用地拼起来，只会
 * 得到两个各自需要知道自己缺了哪一半的东西。
 *
 * ── 时间输入用 datetime-local ───────────────────────────────────────────
 * 值以本地时间字符串保存（见 `MaintenanceSchedule` 的说明）：站主想说的是「晚上十点
 * 开始」，而不是「UTC 14:00 开始」。用带时区的输入会让他在换一个时区查看时看到一个
 * 不是自己填的钟点。
 */

/** 图标取值 → 组件。这张表是「图标名字」与「图标实现」之间唯一的连接处。 */
const ICONS: Record<MaintenanceIcon, typeof WrenchIcon> = {
  wrench: WrenchIcon,
  hammer: HammerIcon,
  construction: ConstructionIcon,
  settings: SettingsIcon,
  clock: ClockIcon,
  "server-off": ServerOffIcon,
};

export function MaintenancePanel({
  settings,
  devMode,
  time,
}: {
  settings: readonly SiteSetting[];
  /** 当前是否处于开发模式，以及那期间改了多少项。没有快照时是 null。 */
  devMode: { changed: number; createdBy: string | null } | null;
  /**
   * 时间上下文（含站点时区）。
   *
   * 排期那几个输入框收的是**墙上时间**，而它按站点时区解释 —— 与服务端用的是同一个
   * 时区，所以这里的预览与服务端的判定必然一致。
   */
  time: TimeContext;
}) {
  const toast = useToast();

  const valueOf = (key: string) =>
    settings.find((setting) => setting.key === key)?.value;

  const [schedule, setSchedule] = React.useState<MaintenanceSchedule>(() =>
    maintenanceScheduleValue(valueOf("maintenance.schedule")),
  );

  const [icon, setIcon] = React.useState<MaintenanceIcon>(() =>
    maintenanceIconValue(valueOf("maintenance.icon")),
  );

  /*
    维护模式的开关也提成状态。

    它原本是非受控的（`defaultChecked`），而保存成功后这一页会重新取数 —— 那个「初值」
    跟着变，落在已经挂载的组件上就是那句 Base UI 警告。受控之后初值只在挂载时读一次，
    此后以站主的操作为准。见 `ToggleRow` 的说明。
  */
  const [enabled, setEnabled] = React.useState(
    () => valueOf("maintenance.enabled") === true,
  );

  const [errors, setErrors] = React.useState<Record<string, string[]>>({});

  const [state, formAction, pending] = useActionState(
    React.useCallback(
      async (prev: MaintenanceFormState, formData: FormData) => {
        const result = await saveMaintenanceAction(prev, formData);

        if (result?.ok) {
          setErrors({});
          toast.success("维护设置已保存");
        } else if (result) {
          setErrors(result.fieldErrors ?? {});
          toast.error("保存失败", result.message);
        }

        return result;
      },
      [toast],
    ),
    null,
  );

  const error = (key: string) => errors[key]?.[0];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>维护模式</CardTitle>
          <CardDescription>
            启用后访客呈现维护页面，管理员照常访问。
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form action={formAction} className="space-y-5">
            {/*
              排期对象由一个隐藏字段整体提交。它是这一页唯一一个「不是一个字符串」
              的值，而服务端那边解析的也是同一个形状 —— 两半各自校验的话，「开始时间
              合法、结束时间非法」这种状态会出现两种判断。
            */}
            <input
              type="hidden"
              name="maintenance.schedule"
              value={JSON.stringify(schedule)}
            />

            <ToggleRow
              id="maintenance-enabled"
              name="maintenance.enabled"
              label="启用维护模式"
              description="立即生效，可随时停用。"
              checked={enabled}
              onCheckedChange={setEnabled}
            />

            <div className="space-y-3 rounded-lg bg-muted/40 p-4">
              <ToggleRow
                id="maintenance-schedule-enabled"
                label="定期开启维护模式"
                description="启用后，设定时段内自动进入维护。"
                checked={schedule.enabled}
                onCheckedChange={(next) =>
                  setSchedule((current) => ({ ...current, enabled: next }))
                }
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <DateField
                  id="maintenance-start"
                  label="开始"
                  withTime
                  value={schedule.start}
                  onChange={(value) =>
                    setSchedule((current) => ({ ...current, start: value }))
                  }
                  disabled={!schedule.enabled}
                />

                <DateField
                  id="maintenance-end"
                  label="结束"
                  withTime
                  value={schedule.end}
                  onChange={(value) =>
                    setSchedule((current) => ({ ...current, end: value }))
                  }
                  disabled={!schedule.enabled}
                />
              </div>

              <SchedulePreview schedule={schedule} time={time} />

              <FieldError message={error("maintenance.schedule")} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="maintenance-title">维护模式标题</Label>
              <Input
                id="maintenance-title"
                name="maintenance.title"
                defaultValue={String(valueOf("maintenance.title") ?? "")}
                aria-invalid={Boolean(error("maintenance.title"))}
              />
              <FieldError message={error("maintenance.title")} />
            </div>

            <div className="space-y-2">
              {/*
                这一组不是单个输入框，而是一排按钮，所以没有一个可指向的 `htmlFor`
                —— 用 `role="group"` 配 `aria-label` 交给读屏软件。
              */}
              <p id="maintenance-icon" className="text-sm font-medium">
                维护模式图标
              </p>
              {/*
                图标是个受控的视觉选择（一排方块），而表单要的是那个字符串。用一个
                隐藏字段承载它，与排期同一套做法 —— 提交上去的形状与通用渲染器给的
                完全一致，服务端不必知道这边是怎么画的。
              */}
              <input type="hidden" name="maintenance.icon" value={icon} readOnly />
              <IconPicker value={icon} onChange={setIcon} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="maintenance-message">
                维护模式文案
                <span className="ml-1 font-normal text-muted-foreground">
                  可选
                </span>
              </Label>
              <Textarea
                id="maintenance-message"
                name="maintenance.message"
                rows={3}
                defaultValue={String(valueOf("maintenance.message") ?? "")}
                aria-invalid={Boolean(error("maintenance.message"))}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                留空时不呈现。
              </p>
              <FieldError message={error("maintenance.message")} />
            </div>

            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? (
                <Loader2Icon className="animate-spin" data-icon="inline-start" />
              ) : (
                <SaveIcon data-icon="inline-start" />
              )}
              {pending ? "保存中…" : "保存"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <DevModeCard devMode={devMode} />

      {/*
        这个变量只是为了让 `state` 被读到 —— `useActionState` 的第一个返回值是最近一次
        的结果，而它在上面那个包装函数里已经被消费掉了。`data-action-state` 便于排查时
        看出最后一次提交落在哪一步，比一个空占位更有用。
      */}
      <span hidden data-action-state={state?.ok ? "ok" : "idle"} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 开发模式                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 开发模式那一块。
 *
 * ── 退出有两条路，而且它们正相反 ────────────────────────────────────────
 * 快照在就是在开发模式（见 `services/dev-mode.ts`），所以退出只有删掉快照这一条路。
 * 但删之前有两种做法：把工作副本推给所有人（应用），或者把工作副本倒回快照（放弃）。
 *
 * 只给「应用」是不够的 —— 那意味着一旦进了这个模式，改错的东西就只能推出去，没有
 * 回头路。而开发模式存在的理由本身就是「先试着改」，试错的成本不该是一次不可撤销的
 * 发布。
 *
 * 放弃是**不可撤销**的（倒回去之后工作副本就没了），所以它排在次要位置并且用
 * destructive 样式：它和「取消」都得是描边按钮的话，一个丢数据的按钮会看起来什么
 * 都不做。
 */
function DevModeCard({
  devMode,
}: {
  devMode: { changed: number; createdBy: string | null } | null;
}) {
  const toast = useToast();
  const modal = useModal();
  const [pending, setPending] = React.useState(false);

  /*
    拨动开关之后、服务端回应之前，开关停在哪一边。

    checked 平时由服务端状态决定，而在服务端确认之前该值不会变 —— 于是拨一下开关会
    弹回原位，看起来像没反应。此处记下意图，请求一结束就清空，让开关先把位置移过去。
  */
  const [intent, setIntent] = React.useState<boolean | null>(null);

  const active = devMode !== null;
  const changed = devMode?.changed ?? 0;
  const shown = intent ?? active;

  async function run(transition: DevModeTransition, success: string) {
    setPending(true);

    try {
      const result = await setDevModeAction(transition);

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      toast.success(success, `共 ${result.data.changed} 项`);
      const released = result.data.releasedPage;
      if (released?.renamed) {
        toast.warning(
          "原首页路径冲突已重命名",
          `页面「${released.title}」原路径 /${released.oldSlug} 已被占用，已自动调整为 /${released.newSlug}。`,
        );
      }
    } finally {
      setPending(false);
      setIntent(null);
    }
  }

  async function enter() {
    setIntent(true);
    await run("enter", "已进入开发模式");
  }

  /** 退出：先问是推出去还是丢掉。 */
  async function exit() {
    const chosen = await modal.open({
      /*
        `confirm` 而不是 `warning`：这里的主要动作是「应用」，它把改动推给所有人 ——
        那是一次发布，不是一次破坏。`warning` 会把主要按钮画成危险色，等于给一个正常
        操作贴上警告标签。

        「放弃」是次要按钮，样式与「取消」一致。两者的区别由描述里的那句话承担：
        一个按钮丢数据、一个按钮什么都不做，而它们长得一样 —— 那就必须用文字说清楚，
        不能指望颜色。
      */
      variant: "confirm",
      title: "退出开发模式",
      description: `${changed} 项改动尚未发布。「应用」将改动推送至所有访客；「放弃」丢弃改动，恢复至启用开发模式之前的状态。`,
      primaryLabel: "应用",
      secondaryLabel: "放弃",
      cancelLabel: "取消",
      /*
        次要按钮必须给一个回调才会渲染出来。这里不用它做判断 —— 分支在下面的
        `chosen.action` 上，两个按钮走同一条返回路径，比在两个回调里各写一遍
        toast 与 pending 清楚。
      */
      onSecondary: () => undefined,
    });

    if (chosen.action === "primary") {
      setIntent(false);
      await run("apply", "已应用开发项");
    } else if (chosen.action === "secondary") {
      setIntent(false);
      await run("discard", "已放弃开发项");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>开发模式</CardTitle>
        <CardDescription>
          启用后，改动仅对管理员生效，访客看到的仍是已发布的版本。
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <ToggleRow
          id="dev-mode-enabled"
          label="启用开发模式"
          description={
            pending
              ? "正在切换…"
              : active
                ? `已启用，${changed} 项改动待发布。`
                : "启用后，改动仅对管理员生效。"
          }
          checked={shown}
          disabled={pending}
          onCheckedChange={(next) => void (next ? enter() : exit())}
        />

        <Button
          type="button"
          variant="outline"
          disabled={!active || pending}
          onClick={() => void exit()}
        >
          {pending ? (
            <Loader2Icon className="animate-spin" data-icon="inline-start" />
          ) : (
            <RocketIcon data-icon="inline-start" />
          )}
          应用开发项
        </Button>
      </CardContent>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* 零件                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一行「标题 + 说明 + 右侧开关」。
 *
 * 整行可点是刻意的：说明文字本身就有两行长，让站主去瞄准右边那个小方块没有道理。
 * 用 `<label>` 包住，所以点文字和点开关是同一件事。
 *
 * ── 只支持受控，没有 `defaultChecked` 这条路 ────────────────────────────
 * 一开始两种都支持，而那个「都支持」正是问题所在：`maintenance.enabled` 走了非受控
 * 那一支，保存成功之后页面重新取数，`defaultChecked` 变了 —— Base UI 于是警告
 * 「A component is changing the default checked state of an uncontrolled Switch after
 * being initialized」。那条警告说的是一件真事：非受控的初值只该用来**初始化**，
 * 而这里的初值来自会变的服务端数据。
 *
 * 与其在调用方记得「别传会变的值进去」，不如把这个组件收成只有一条路 —— 受控。
 * 初值由调用方在 `useState` 的惰性初始化里给一次，此后归它自己管。
 */
function ToggleRow({
  id,
  name,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  /** 给了就参与表单提交（`Switch` 会带一个同名的隐藏字段）。 */
  name?: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer space-y-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </label>

      <Switch
        id={id}
        name={name}
        value="true"
        uncheckedValue="false"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

/**
 * 图标选择。
 *
 * 画成两列的可点方块，而不是一个下拉：图标这种东西，看到形状比读到名字快得多，而
 * 下拉框里只能放名字。
 */
function IconPicker({
  value,
  onChange,
}: {
  value: MaintenanceIcon;
  onChange: (next: MaintenanceIcon) => void;
}) {
  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="维护模式图标"
        className="grid grid-cols-3 gap-2 sm:grid-cols-6"
      >
        {MAINTENANCE_ICONS.map((entry) => {
          const Icon = ICONS[entry.value];
          const selected = entry.value === value;

          return (
            <button
              key={entry.value}
              type="button"
              onClick={() => onChange(entry.value)}
              aria-pressed={selected}
              title={entry.label}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-lg px-2 py-3 transition-colors",
                selected
                  ? "bg-muted text-foreground ring-2 ring-ring"
                  : "bg-muted/40 text-muted-foreground hover:bg-muted/70",
              )}
            >
              <Icon className="size-5" />
              <span className="text-[10px] leading-none">{entry.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 排期的一句话预览，外加它所依据的时区。
 *
 * ── 为什么必须写出时区 ──────────────────────────────────────────────────
 * 日期时间控件交上来的是一串不带时区的墙上时间，而服务端按站点时区解释。原始输入
 * 与解释结果之间的差异原本不可见，于是「排期设了却不生效」无从查起；更糟的情况是
 * 下方预览运行在浏览器里，采用访客时区，提示「当前处于维护时段」而服务端给出否定
 * 结果，两边都能自证。
 *
 * 站点时区由 `TZ` 环境变量定（见 docker-compose.yml 里那段说明）。写在这里，是为了
 * 让两边不一致的时候至少是**看得见**的。
 *
 * ── 跨午夜为什么要专门说一句 ────────────────────────────────────────────
 * 「22:00 到 02:00」是跨过午夜还是空区间，从两个输入框上看不出来。这是唯一能把结果
 * 说出来的地方。
 */
function SchedulePreview({
  schedule,
  time,
}: {
  schedule: MaintenanceSchedule;
  time: TimeContext;
}) {
  if (!schedule.enabled || schedule.start === "" || schedule.end === "") {
    return (
      <p className="text-xs leading-relaxed text-muted-foreground">
        设定开始与结束时间后生效。时间按站点时区解释。
      </p>
    );
  }

  /*
    窗口用**站点时区**解析，与服务端同一套。

    这里原来直接 `new Date(schedule.start)` —— 那是浏览器的时区，而服务端用的是容器
    的。于是一份「现在应该在维护」的排期，预览说在、服务端的判定说不在，两边都觉得自己
    对。改成同一个时区之后，预览就是一个可信的预告。
  */
  const window = maintenanceWindowAt(schedule, time.zone);
  const now = new Date();

  const crossesMidnight = window !== null && window.end > window.start && schedule.end <= schedule.start;
  const inside =
    window !== null && now >= window.start && now <= window.end;

  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      时间按站点时区（{time.zone}）解释。
      {crossesMidnight ? "区间跨过午夜，以结束时间为次日。" : ""}
      {inside ? "当前处于维护时段。" : "当前不在维护时段。"}
    </p>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;

  return (
    <p className="text-xs text-destructive" role="alert">
      {message}
    </p>
  );
}
