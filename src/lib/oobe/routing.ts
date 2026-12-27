import { OOBE_STEPS, type OobeStep, type OobeStepId } from "./steps";

/*
  步骤标识到序号（1 起）的映射。

  为什么要有本文件，而不是在各处直接写 5、11：

  每一步的 action 需要在结束时把进度记成「第几步」。写 saveOobeProgress(5) 的问题
  不是难看，是改步骤顺序时会静默错位：插入或移动一步之后，写死的字面量不会报错、
  也不会变红，只会把进度记到错的一格上。症状是「向导有时从奇怪的步骤开始」，
  而没人会去查一个数字。

  因此序号从步骤表派生，只在步骤表一处定义顺序。

  两张表的序号不一样，而且各自的表里都可能没有某个 id：

    steps-production.ts   13 步
    steps-insider.ts      16 步，多出 nda / insiderProgram / crossBorderTransfer 三步

  「许可与同意」步骤在两张表里都叫 terms（读的也是同一份文稿），所以两张表共有
  的标识占多数；派生出来的映射仍然写成 Partial：将来任一张表少了某个标识，在表里
  查不到的返回就是 undefined，不是 0，也不会报错。
  调用方按返回判，见 lib/actions/oobe.ts 的 markStepDone()：该函数把「某一步不在
  本通道里」处理成一次空操作，而不是把 undefined 当步号写进进度。

  与 lib/oobe/steps.ts 一样，本文件不许 import 带副作用的东西：客户端组件与服务端
  action 都要读。
*/

/**
 * 一张表的「id 到序号」映射（1 起）。
 *
 * 本函数是 STEP_NUMBER 的工厂。探针与测试对哪张表都可以现算一份，不必依赖
  * 「本产物是哪条通道」，正是探针能把两张表各跑一遍的原因。
 */
export function stepNumbersFor(
  steps: readonly OobeStep[],
): Partial<Record<OobeStepId, number>> {
  return Object.fromEntries(steps.map((step, index) => [step.id, index + 1]));
}

/**
 * 本产物所属表的映射。
 *
 * 值是 number 或 undefined：某个 id 不在本通道的表里时就是 undefined。不要加断言
 * 当成完整映射用，一个查不到的 id 会变成一个看着像数字的 undefined，随后被写进
 * 进度里。要取步号请走 stepNumber()。
 */
export const STEP_NUMBER: Partial<Record<OobeStepId, number>> =
  stepNumbersFor(OOBE_STEPS);

/** 本产物所属表里，某一步是第几步。某一步不在本通道里就是 undefined。 */
export function stepNumber(id: OobeStepId): number | undefined {
  return STEP_NUMBER[id];
}
