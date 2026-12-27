import type { AppChannel } from "@/lib/channel";

import { INSIDER_STEPS } from "./steps-insider";
import { PRODUCTION_STEPS } from "./steps-production";

/*
  初始化向导（OOBE）的类型、纯判据与选表。

  本文件只能 import 同样纯净的数据模块。与 lib/nav.ts、lib/account-nav.ts、
  lib/sso-entry.ts 同一条约定：

    客户端组件要读本文件（向导渲染每一步的标题与说明），拖进 @/lib/db 就等于把
    数据库拖进浏览器边界。
    探针要读本文件（scripts/probe-oobe.ts 钉住步骤总数、锁定节点、顺序），而探针
    不能 import 一个 "use client" 的组件，也不能 import 需要 DATABASE_URL 的服务层。

  服务端的事（进度落库、每一步的写入）在 lib/services/oobe.ts 与
  lib/actions/oobe.ts。本文件里没有一个数据库调用。

  本文件 import 的 lib/brand 与 lib/channel 都是纯数据（同一个约束）。判据是
  「该模块能不能在一个没有 DATABASE_URL、没有 React 的 Node 进程里加载」，
  不是「有没有 import 语句」。

  步骤表分两份，本文件只放两张表共用的部分：

    steps-production.ts   正式版 13 步，顺序冻着，别动
    steps-insider.ts      内部测试版，步骤更多、顺序不同

  两张表互相不 import，共用的只有本文件：类型、stepAt / canGoBackTo /
  lockBeforeFor 三个纯函数，以及 selectSteps()。管理员 2026-09-20 的原话是
  「代码解耦，不要和正式版的混在一起，导致以后难以维护」，因此任何按通道分岔的
  写法都不许出现在两张表里。

  selectSteps() 显式收通道，不是多此一举：lib/channel.ts 的 APP_CHANNEL 是构建期
  常量，而探针用 tsx 直接跑、没有 Next 构建、读不到（会退回 stable）。只吃模块级
  常量的话，探针永远只测得到正式版一张表，另一张一路没有人管。收参之后探针可以
  两张各跑一遍。

  「进度锁定」的准确含义（站主 2026-09-13 亲手纠正过一次）：

  不是「过了某个节点之后就禁止返回」。定义是：

    过了某个节点之后，不能再回到该节点及其更早。

  站主给的例子（照抄，因为该例子就是判据本身）：

    过了「激活」之后，可以从「连接到数据库」返回到「快速开始」，
    但不能再向上返回到「激活」。

  用本文件的记号写出来就是：锁定节点是第 5 步，lockBefore = 5，
  canGoBackTo(6, 5) === true，而 canGoBackTo(5, 5) === false。

  为什么存在：站主的意思是避免核心数据被重复创建。重新激活一次、重复建一个管理员、
  重复开一次蝴蝶锁，重复执行第二次不会「什么都没发生」，而是会留下一个与第一次不
  一致的状态（典型的是新密钥生效而旧密钥仍在被引用）。

  锁定节点共三处，位置如下：

    激活          一次性的状态写入
    创建管理员     重复跑会造出第二个管理员账号
    启用蝴蝶锁     重复跑会重新下发恢复密钥，把上一枚换掉

  两张表的锁定节点都是同样的三处，但位置不同（内测版的激活更靠前）。因此判据里
  不许写死序号，只能按 id 找，scripts/probe-oobe.ts 两张表都钉。

  判据只有「已通过的锁定节点里序号最大者」一个来源。不要另外记一个 canGoBack
  布尔：两个来源迟早会不一致，而症状是「某些情况下能退回去重复建管理员」，
  正是该机制要防的事。
*/

/**
 * 每一步的标识。
 *
 * 该字段是持久化的（system.oobe.progress 里存的是 step 序号，但排错时人要看名字）。
  * 因此改字符串等于改一份存档的格式：加步骤可以，重命名要三思。
 *
  * 本类型是两张表的并集，不是某一表的：服务端 action 按 id 找步号，而两张表的
 * 步号不同（见 routing.ts 的 stepNumber()）。
 */
export type OobeStepId =
  | "welcome"
  | "locale"
  | "terms"
  | "network"
  | "activation"
  | "quickstart"
  | "database"
  | "systemKey"
  | "identity"
  | "admin"
  | "butterfly"
  | "siteInfo"
  | "appearance"
  /* 以下三步只在内测版表里，见 steps-insider.ts。 */
  | "nda"
  | "insiderProgram"
  | "crossBorderTransfer";

export type OobeStep = {
  id: OobeStepId;
  /** 步骤指示器与页面标题上用的短名。 */
  title: string;
  /**
   * 一句话说明该步在做什么。
   *
   * 文案规范（站主 2026-09-13 定，长期有效）：书面语风，参考 Apple Support 与
   * Microsoft Learn，陈述式、准确、可操作，不寒暄、不劝告、禁止口语化；禁止
   * Emoji，需要图标的地方用 lucide-react 的图标组件。仓库内另有一份
   * docs/copy-style.md（禁用清单 / 术语表 / 长度），两份一起遵守。
   */
  description: string;
  /**
   * 该步是不是锁定节点。
   *
   * 加本字段之前先读文件头「进度锁定」一节：判据是「该步会不会创建不能重复创建的
   * 东西」，不是「该步重不重要」。
   */
  locksBefore?: true;
};

/**
 * 按通道取步骤表。
 *
 * 见文件头：必须显式收参，好让探针把两张表各跑一遍。
 */
export function selectSteps(channel: AppChannel): readonly OobeStep[] {
  switch (channel) {
    case "stable":
      return PRODUCTION_STEPS;
    case "insider":
      return INSIDER_STEPS;
  }
}

/** 本产物该走的表。 */
export const OOBE_STEPS: readonly OobeStep[] = PRODUCTION_STEPS;

/** 本产物所属表的步数。向导与探针都用本值，不要在两处各写一遍。 */
export const OOBE_STEP_COUNT = OOBE_STEPS.length;

/**
 * 取某一张表的某一步（1 起）。越界返回 undefined。
 *
  * 序号从 1 开始，不是 0。该选择不是随意的：进度存在数据库里，0 与「没有值」在 JSON、
 * 在数据库、在一个 if (progress) 判断里全都难以区分，而「第一步」与「还没有进度」
 * 在几处必须分得开。1 起就绕开了整类空值问题。
 *
 * steps 是必填的，不给默认值。给了默认值，下一个调用方会默默漏掉，而漏掉的后果是
 * 「拿内测版的序号去查正式版的表」：不报错，只是从错的一格读。
 */
export function stepAt(
  step: number,
  steps: readonly OobeStep[],
): OobeStep | undefined {
  return steps[step - 1];
}

/**
 * 锁定判据本身。lockBefore 是已通过的锁定节点里序号最大者（一个都没过就是 0）。
 *
 * 判据是 step > lockBefore，读作「要返回的步骤必须位于锁定节点之后」。
 *
 * 本函数与表无关（两个数比大小），因此不必收 steps。
 */
export function canGoBackTo(step: number, lockBefore: number): boolean {
  return step > lockBefore;
}

/**
 * 从「已经走到过第几步」算出 lockBefore。
 *
 * 传进来的应当是走到过的最远一步，不是当前停留的步骤：用户退回去看了一眼前面，
 * 不该把已经建立的锁解开。调用方（服务层）负责取较远的值。
 *
 * 返回值只取决于 furthest 与步骤表：走过了第 N 步，就意味着第 N 步之前（含 N）
 * 那些锁定节点都已经通过了。
 *
 * steps 同 stepAt，必填。
 */
export function lockBeforeFor(
  furthest: number,
  steps: readonly OobeStep[],
): number {
  let lock = 0;

  for (let index = 1; index <= Math.min(furthest, steps.length); index += 1) {
    if (stepAt(index, steps)?.locksBefore) lock = index;
  }

  return lock;
}
