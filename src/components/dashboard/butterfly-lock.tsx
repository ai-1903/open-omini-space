"use client";

import { useState, useTransition } from "react";
import {
  EyeOffIcon,
  KeyRoundIcon,
  LinkIcon,
  LockIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "lucide-react";

import {
  LOCK_NAME,
  PROJECT_NAME,
  PROJECT_SHORT_NAME,
} from "@/lib/brand";

import {
  disableAdvancedProtectionAction,
  enableAdvancedProtectionAction,
  reencryptStaleValuesAction,
  removeRetiredGenerationAction,
  rotateDataKeyAction,
  verifyRecoveryKeyAction,
} from "@/lib/actions/butterfly-lock";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * 「蝴蝶锁」那一页 —— **换钥匙的保管方式**。
 *
 * ⚠️ **「蝴蝶锁」是这个功能的专有名词**（站主 2026-09-12 定），凡是给人看的文案
 * 一律用它。代码里的标识符仍然叫 `encryption` —— 理由见 `registry.ts` 里
 * `SECTIONS.security` 那一段（键名是接口，改名等于把库里的值作废）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这一页在 2026-09-12 换过一次语义，两组词别混
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   ✗ 「已加密 / 未加密」 —— 旧语义。放在今天是**自相矛盾**的：关掉了，但数据
 *     还是加密的。所以这一页不该再出现这两个词。
 *   ✓ 「高级数据保护 / 一般保护」 —— 现在的两种状态（**面向用户的词**，
 *     站主 2026-09-12 定的），描述的都是**钥匙由谁保管**：
 *
 *        一般保护     —— 站点自己保管（SYSTEM_KEY 包着）。重启**自动**恢复。
 *        高级数据保护 —— **只**由你的恢复密钥保管。⚠️ 重启后要人工解锁。
 *
 * ⚠️ **代码内部仍然说「标准 / 高级」**（`state.level` 是 `"standard" | "advanced"`、
 * 服务层的函数名、设计文档里那一整套）。产品名与标识符分开是有意的，与
 * 「蝴蝶锁 vs encryption」同一条规矩：**产品可以改名，数据不必迁移。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页为什么不是一张设置表单
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 转成高级与转回标准都**不是一个字段的取值**，而是两次带副作用的操作：
 *
 *   转成高级 —— 生成一枚恢复密钥，**当场交给你，而且只显示这一次**。
 *   转回标准 —— **先验证恢复密钥**，然后那枚密钥当场失效。
 *
 * 通用表单能表达的只有「改一个值、点保存」。硬套过去会得到两个后果：
 * 恢复密钥没有任何地方显示，以及「转回标准」被做成一个不起眼的开关 ——
 * 而那一步会让站长手上那枚救命的密钥**失灵**。
 *
 * ⚠️ 所以这一页**没有**「保存设置」按钮：每一次点击各自是一次独立的、要确认的动作。
 */

/** 服务端读好的状态。刻意在这里声明形状，不从 `server-only` 的模块里引类型。 */
export type ButterflyLockState = {
  level: "standard" | "advanced";
  sealedCount: number;
  /**
   * 受保护的数据类型目录，由服务端的受保护字段注册表投影而来。
   *
   * 客户端不写死该清单：服务端多保护了一类值而界面未跟上时，界面上看不出来，
   * 也无任何报错。注册表在 `lib/services/settings-encryption.ts` 的
   * `PROTECTED_FIELDS`，服务端经 `protectedFieldCatalog()` 投影成本形状。
   */
  protectedFields: {
    id: string;
    label: string;
    description: string;
    icon: "shield" | "link" | "key" | "cloud" | "lock" | "user";
  }[];
  /**
   * 数据钥匙的轮换状态。
   *
   * ⚠️ 客户端的形状**刻意与服务端不同**：那边传的是「每一代各挂着几个值」的完整
   * 列表，而这里只收下**这一页真的会显示的两样**（当前第几代、有几个值还没搬）。
   * 把服务端的对象整份透给客户端，换来的是「改一下服务端结构就得回来改前端」，
   * 而多出来的那些字段没有一个会出现在屏幕上。
   */
  rotation: {
    /** 当前在用的那一代。第几代是给人看的，所以只传编号。 */
    currentGeneration: number;
    /** 还没搬到当前这一代上的值有几个。 */
    staleCount: number;
    /** 所有受保护的值的总数 —— 用来给出「搬完了」的判据。 */
    totalSealed: number;
    /** 已退役、还在库里的那些代。搬空之后才删得掉。 */
    retired: { generation: number; valueCount: number }[];
  };
};

/**
 * 本页展示的受保护范围。
 *
 * 条目是产品层面的归类，不是服务端注册表的逐项投影：注册表仍在
 * `lib/services/settings-encryption.ts`，负责清点、重写与轮换；此处只回答
 * 「哪些东西被保护」，每一项不带说明。
 */
const PROTECTED_CATEGORIES = [
  { label: "应用与集成密钥", icon: KeyRoundIcon },
  { label: "统一身份中心", icon: LinkIcon },
  { label: "双重验证", icon: ShieldCheckIcon },
  { label: "数据加密", icon: LockIcon },
  { label: "私密访问", icon: EyeOffIcon },
  { label: "更多功能……", icon: SparklesIcon },
] as const;

export function ButterflyLock({ state }: { state: ButterflyLockState }) {
  const [pending, startTransition] = useTransition();

  /** 刚转成高级时拿到的那枚恢复密钥 —— **只存在于这个页面的内存里**，刷新即失效。 */
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  /*
    拿到密钥之后是两屏：先看住密钥，再凭记忆敲一遍。第二屏不是安全边界，挡的是「手一滑
    就点完成」：密钥只显示一次，丢掉之后无法找回。
  */
  const [keyPhase, setKeyPhase] = useState<"show" | "confirm">("show");
  const [typedKey, setTypedKey] = useState("");
  const [checkingKey, setCheckingKey] = useState(false);
  const [keyProblem, setKeyProblem] = useState<string | null>(null);

  const [disableOpen, setDisableOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const advanced = state.level === "advanced";

  function enable() {
    setError(null);

    startTransition(async () => {
      const result = await enableAdvancedProtectionAction();

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setIssuedKey(result.data.recoveryKey);
      setAcknowledged(false);
    });
  }

  function submitDisable(formData: FormData) {
    setError(null);

    startTransition(async () => {
      const result = await disableAdvancedProtectionAction(formData);

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setDisableOpen(false);

      /*
        ⚠️ **这里刻意什么也不提示** —— 站主 2026-09-12 定的。

        曾经有一句「刚才那枚恢复密钥已经失效，可以把它作废了」。删掉的理由是
        那句文案**又口语又多余**：用户不需要被通知「你手上那串东西没用了」——
        状态卡从「高级数据保护」翻回「一般保护」本身就已经把这件事说完了。

        ⚠️ 别再把它加回来。要提示也该提示**变化本身**，不是提示「你手上那份作废了」。
      */
    });
  }

  /* ---- 轮换 -------------------------------------------------------------- */

  /**
   * 上一次重写搬了几个值。
   *
   * ⚠️ 它是一个**一次性的回执**，不是状态栏：搬完 0 个与「本来就没有要搬的」
   * 在服务端是同一件事，而站长按下按钮之后需要看到的差别恰恰在这里 ——
   * 「这次搬了 3 个」与「已经没有要搬的了」要做的事不一样。
   */
  const [reencrypted, setReencrypted] = useState<number | null>(null);

  /** 正在确认删除的代次。与「关闭高级数据保护」同一个形状：先问，再动手。 */
  const [removing, setRemoving] = useState<number | null>(null);

  function rotate() {
    setError(null);
    setReencrypted(null);

    startTransition(async () => {
      const result = await rotateDataKeyAction();

      if (!result.ok) setError(result.message);
    });
  }

  function reencrypt() {
    setError(null);
    setReencrypted(null);

    startTransition(async () => {
      const result = await reencryptStaleValuesAction();

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setReencrypted(result.data.rewritten);
    });
  }

  function submitRemove(formData: FormData) {
    setError(null);

    startTransition(async () => {
      const result = await removeRetiredGenerationAction(formData);

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setRemoving(null);
    });
  }

  /* ---------------------------------------------------------------------- */
  /* 刚转成高级：把恢复密钥交出去                                            */
  /* ---------------------------------------------------------------------- */

  /**
   * 核对第二遍输入的恢复密钥。
   *
   * 校验走服务端的只读原语（`canOpenWithRecoveryKey`）：试解成功即真，不写缓存、
   * 不改保护级别。
   *
   * 输入不进日志、不进地址栏、不进错误消息；「不一致」与「请求出错」用不同的字。
   */
  async function confirmIssuedKey() {
    setCheckingKey(true);
    setKeyProblem(null);

    try {
      const result = await verifyRecoveryKeyAction({ recoveryKey: typedKey.trim() });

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
      setCheckingKey(false);
    }

    /*
      收起密钥屏放在核对之外：校验通过之后万一收起动作失败，提示不该说成「核对失败」，
      否则用户会重敲一枚已经核对过的密钥。
    */
    setIssuedKey(null);
  }

  if (issuedKey && keyPhase === "confirm") {
    return (
      <section className="space-y-4 rounded-xl bg-card p-6">
        <header className="space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheckIcon className="size-4 text-primary" />
            确认已保存恢复密钥
          </h2>
          <p className="text-sm text-muted-foreground">
            请再输入一次刚才那枚恢复密钥，确认已经保存妥当。
          </p>
        </header>

        <div className="space-y-1.5">
          <Label htmlFor="issued-key-confirm">恢复密钥</Label>
          <Input
            id="issued-key-confirm"
            value={typedKey}
            onChange={(event) => setTypedKey(event.target.value)}
            placeholder="粘贴或逐字输入，与上一屏一致"
          />
        </div>

        {keyProblem ? (
          <p role="alert" className="text-xs text-destructive">
            {keyProblem}
          </p>
        ) : null}

        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={checkingKey}
            onClick={() => {
              setKeyPhase("show");
              setTypedKey("");
              setKeyProblem(null);
            }}
          >
            返回查看密钥
          </Button>
          <Button
            type="button"
            className="ml-auto"
            disabled={checkingKey || typedKey.trim() === ""}
            onClick={() => void confirmIssuedKey()}
          >
            {checkingKey ? "核对中" : "完成"}
          </Button>
        </div>
      </section>
    );
  }

  if (issuedKey) {
    return (
      <section className="space-y-4 rounded-xl bg-card p-6">
        <header className="space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheckIcon className="size-4 text-primary" />
            {LOCK_NAME}已转为「高级数据保护」
          </h2>
          <p className="text-sm text-muted-foreground">
            恢复密钥如下。<strong>仅显示一次。</strong>
          </p>
        </header>

        <div className="flex items-center gap-2 rounded-lg bg-muted/40 p-3">
          <code className="flex-1 font-mono text-sm tracking-wider select-all">
            {issuedKey}
          </code>
          <CopyButton value={issuedKey} label="复制恢复密钥" withText />
        </div>

        <ul className="space-y-1.5 text-sm text-muted-foreground">
          <li>
            · 记录并保存至<strong>离线</strong>位置（密码管理器、纸质记录均可）。
          </li>
          <li>
            · 服务端所持钥匙<strong>已无法解开数据</strong>。此密钥为
            重启后<strong>唯一</strong>可用于解锁本站的凭据。密钥丢失后，相关数据将无法恢复。
          </li>
          <li>· 关闭高级数据保护时同样需要此密钥。</li>
        </ul>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
            className="mt-0.5 size-4 shrink-0"
          />
          <span>已保存至安全位置</span>
        </label>

        <Button
          type="button"
          disabled={!acknowledged}
          onClick={() => setKeyPhase("confirm")}
        >
          完成
        </Button>
      </section>
    );
  }

  /* ---------------------------------------------------------------------- */
  /* 常态                                                                    */
  /* ---------------------------------------------------------------------- */

  return (
    <section className="space-y-5 rounded-xl bg-card p-6">
      <header className="space-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <LockIcon className="size-4" />
          {LOCK_NAME}
        </h2>
        <p className="text-sm text-muted-foreground">
          {PROJECT_NAME} 对站点数据加密存储。
        </p>
      </header>

      <div className="rounded-lg bg-muted/40 p-4">
        <p className="text-xs text-muted-foreground">受保护的数据类型</p>

        {/*
          两列在任何宽度都保持：六项短名称在窄屏两列仍放得下，单列会把外框
          拉得过长。单项用省略号截断并以 title 提供全文，避免窄屏换行错位。
        */}
        <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">
          {PROTECTED_CATEGORIES.map((category) => {
            const Icon = category.icon;

            return (
              <li
                key={category.label}
                className="flex min-w-0 items-center gap-2 px-2.5 py-2"
              >
                <Icon
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span
                  className="min-w-0 flex-1 truncate font-medium"
                  title={category.label}
                >
                  {category.label}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {/*
        ══════════════════════════════════════════════════════════════════════
          这一页只说一件事：**钥匙现在由谁保管**
        ══════════════════════════════════════════════════════════════════════

        ⚠️ 与上一版相比，这里**去掉了两个警告框**（「钥匙缺了一半」那两条）。

        它们在那个语义下是必要的：那时「开关开着、钥匙却不在」是一种真的坏状态，
        而站长除了这一页没有别的地方能知道。现在**那种状态不存在了** ——
        「保护级别」就是从钥匙本身读出来的（见 `services/settings-encryption.ts`
        的 `getProtectionState`），所以「级别说高级、钥匙却是标准」不可能发生。

        把一条已经不可能发生的警告留在界面上，换来的只有「我是不是搞坏了什么」。
        **界面上的警告要么指向一个真会发生的事，要么就该删掉。**
      */}
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg bg-muted/40 p-3">
          <dt className="text-xs text-muted-foreground">状态</dt>
          <dd className="mt-0.5 font-medium">
            {advanced ? "高级数据保护" : "一般保护"}
          </dd>
        </div>

        <div className="rounded-lg bg-muted/40 p-3">
          <dt className="text-xs text-muted-foreground">已加密</dt>
          <dd className="mt-0.5 font-medium">{state.sealedCount} 个</dd>
        </div>
      </dl>

      <p className="rounded-lg bg-muted/40 p-3 text-sm">
        {advanced ? (
          <>
            「高级数据保护」需管理员恢复密钥方可打开。每次服务重启后，{LOCK_NAME}将
            处于锁定状态；在 /dashboard 解锁后，{PROJECT_NAME} 方可访问站点数据。
          </>
        ) : (
          <>
            「一般保护」下，钥匙由站点保管。每次服务重启后，
            {PROJECT_NAME} 将直接访问站点数据，无需人工干预。
          </>
        )}
      </p>

      {error && (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {/* ---- 转回标准：先验证恢复密钥 ------------------------------------ */}

      {disableOpen ? (
        <form action={submitDisable} className="space-y-3 border-t border-border pt-5">
          <div className="space-y-2">
            <Label htmlFor="recoveryKey">恢复密钥</Label>
            <Input
              id="recoveryKey"
              name="recoveryKey"
              autoComplete="off"
              spellCheck={false}
              placeholder="a1b2-c3d4-e5f6-0718-293a"
              className="font-mono"
              required
            />
            <p className="text-xs text-muted-foreground">
              大小写、空格、分隔符均不影响识别。关闭高级数据保护后，
              <strong>此恢复密钥即作废</strong>。
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending ? "处理中…" : "确认关闭高级数据保护"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDisableOpen(false);
                setError(null);
              }}
              disabled={pending}
            >
              取消
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex items-center gap-2 border-t border-border pt-5">
          {advanced ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setDisableOpen(true)}
              disabled={pending}
            >
              关闭高级数据保护
            </Button>
          ) : (
            <Button type="button" onClick={enable} disabled={pending}>
              {pending ? "处理中…" : "启用「高级数据保护」"}
            </Button>
          )}
        </div>
      )}

      <p className="border-t border-border pt-5 text-xs text-muted-foreground">
        {advanced ? (
          <>
            启用「高级数据保护」后，服务端数据仅可由管理员恢复密钥管理与查看。
            恢复密钥丢失后，{PROJECT_SHORT_NAME} 亦无法解开{LOCK_NAME}。
          </>
        ) : (
          <>
            「一般保护」下，服务端持有打开数据的钥匙。重启后自动恢复，
            但<strong>数据库被单独取走时，数据可被解开</strong>。
            启用「高级数据保护」可改变此状态，且现有数据不受影响。
          </>
        )}
      </p>

      {/* ---- 数据钥匙轮换 ------------------------------------------------ */}

      {/*
        ══════════════════════════════════════════════════════════════════
          ⚠️ 这一节把三件事**分成三个按钮**，不合成一个「一键轮换」
        ══════════════════════════════════════════════════════════════════

        它们的分量差了两个数量级：

          换一代      O(1)，不动数据 —— 反悔就再换一代。
          重写值      O(数据量)，幂等 —— 可以反复点。
          删掉一代    ⚠️ **唯一会丢东西的一步。**

        捆成一个按钮，等于让站长在「只是换一代」的时候顺手把旧钥匙删了。
        而删除在服务层还有一道计数闸（`removeGenerationIfEmpty` 现算一次），
        这一节只是把那个闸**露出来** —— 它不是闸本身。
      */}
      <div className="space-y-4 border-t border-border pt-5">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">数据钥匙</h3>
          <p className="text-xs text-muted-foreground">
            当前为第 {state.rotation.currentGeneration} 代。轮换后，新保存的值使用新钥匙，
            <strong>已有值不受影响</strong>。每个值记录其所属代，读取时按该代选取对应钥匙。
          </p>
        </div>

        {state.rotation.staleCount > 0 && (
          <p className="rounded-lg bg-muted/40 p-3 text-sm">
            仍有 <strong>{state.rotation.staleCount}</strong> 个值以旧钥匙加密。
            以旧钥匙加密的值可正常读取；<strong>迁移完成之前，旧钥匙无法删除</strong>。
          </p>
        )}

        {reencrypted !== null && (
          <p className="rounded-lg bg-muted/40 p-3 text-sm">
            {reencrypted > 0
              ? `已将 ${reencrypted} 个值迁移至第 ${state.rotation.currentGeneration} 代。`
              : "没有需要迁移的值，全部已在当前代。"}
          </p>
        )}

        {state.rotation.retired.length > 0 && (
          <ul className="space-y-2">
            {state.rotation.retired.map((entry) => (
              <li
                key={entry.generation}
                className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 p-3 text-sm"
              >
                <span className="text-muted-foreground">
                  第 {entry.generation} 代
                  {entry.valueCount > 0
                    ? ` · 尚有 ${entry.valueCount} 个值未迁移`
                    : " · 已全部迁移"}
                </span>

                {entry.valueCount > 0 ? null : removing === entry.generation ? (
                  <form action={submitRemove} className="flex items-center gap-2">
                    <input
                      type="hidden"
                      name="generation"
                      value={entry.generation}
                    />
                    <Button
                      type="submit"
                      variant="destructive"
                      size="sm"
                      disabled={pending}
                    >
                      {pending ? "处理中…" : "确认删除"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setRemoving(null)}
                      disabled={pending}
                    >
                      取消
                    </Button>
                  </form>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRemoving(entry.generation)}
                    disabled={pending}
                  >
                    删除
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={rotate} disabled={pending}>
            {pending ? "处理中…" : "轮换数据钥匙"}
          </Button>

          {state.rotation.staleCount > 0 && (
            <Button type="button" onClick={reencrypt} disabled={pending}>
              {pending ? "处理中…" : "重新加密尚未迁移的值"}
            </Button>
          )}
        </div>

        {/*
          ⚠️ 这里刻意**不提示**「删掉之后旧钥匙就没了」那句 ——
          站主要的是一次确认，不是一段说明。分量由按钮的 `destructive` 变体和
          「确认删除 / 取消」这一对表达，不由文案表达。
        */}
      </div>
    </section>
  );
}
