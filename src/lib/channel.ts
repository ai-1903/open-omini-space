/*
  发行通道（channel）。

  通道与 edition 是两件事，不要混：

    channel  编译期定，焊进产物。回答「产物属于哪条线」。
    edition  运行时定，来自令牌。回答「站的授权档位」。

  管理员 2026-09-17 定的判据，不要放宽：

    「代码在不在产物里」 -> channel
    「同一份代码开不开」 -> edition

  edition 归 lib/activation/edition.ts 管：值由服务端下发，含 beta（内部测试版）。
  本文件只管 channel。

  本文件是构建期常量，不是运行时设置。值由 next.config.ts 的 env 段注入，
  构建时原地替换成字面量。注入通道与 NEXT_PUBLIC_ 前缀无关，因此客户端 bundle
  里同样被替换，"use client" 组件可以安全读取。lib/version.ts 的常量同理，
  该文件刻意不 import "server-only" 正是出于同一考虑。

  两条必须记住的限制：

    一、换了通道要重新构建。想在同一个产物里切「内测 / 正式」做不到，
        正是「代码在不在产物里」判据本身的意思。
    二、探针读不到。tsx 直接跑的脚本没有 Next 构建，process.env.APP_CHANNEL
        是 undefined，于是落到默认的正式版。因此任何「按通道选一份东西」的函数
        都要显式收通道参数，不能只吃模块级常量，否则探针永远只测得到正式版一份。
        先例见 lib/oobe/steps.ts 的 selectSteps()。

  本文件不许放任何密钥：注入的值会原样进浏览器的 JS bundle。

  按通道分岔的判断集中在本文件，别处只引用具名常量。管理员的判据是
  「grep 一下，输出一屏看得完」：散落的分支不会报错，只会让半年后的某次改动
  漏掉一边。

  src/components/dashboard/update-view.tsx 里的一处 channel 比较与本文件无关：
  更新通道（稳定版 / 开发者测试版 / 公开测试版）是用户可以自助选的下载线，
  与「产物属于哪条线」不是一回事。
*/

/**
 * 全部通道。
 *
 * stable 正式版，insider 内部测试版。
 */
export const CHANNELS = ["stable", "insider"] as const;

export type AppChannel = (typeof CHANNELS)[number];

/**
 * 把一个来路不明的值收成合法通道。
 *
 * 认不出的一律退回 stable。一律退回属于安全侧的默认值：一个拼错的通道名应当
 * 表现得像正式版，而不是意外打开只有内测才该走的几条路。与后台读
 * appearance.themeMode 时认不出就退回「跟随系统」是同一条判断。
 */
function coerceChannel(raw: string | undefined): AppChannel {
  return raw === "insider" ? "insider" : "stable";
}

/**
 * 本产物属于哪条通道。
 *
 * process.env.APP_CHANNEL 必须逐字写在下面的声明处：构建时是靠匹配该字面表达式
 * 来替换的，写成 process.env[name] 就替换不到，于是永远拿到 undefined、永远退回
 * 正式版，而且不报错。
 */
export const APP_CHANNEL: AppChannel = coerceChannel(process.env.APP_CHANNEL);

/** 本产物是不是内部测试版。 */
export const IS_INSIDER = APP_CHANNEL === "insider";

/**
 * 本产物是否携带 AI 模块。
 *
 * 构建期常量，取值由 `next.config.ts` 的 env 段注入：开发服务器与
 * `APP_CHANNEL=insider` 默认携带，`AI_MODULE=0` 可显式关闭，`AI_MODULE=1` 可显式
 * 携带，正式构建默认不携带。与 `APP_CHANNEL` 同一判据：入口在不在产物里，由构建
 * 决定。
 *
 * 关闭时剔除四处入口与四个服务端动作，清单见
 * `scripts/check-ai-module.ts`。动作在产物里恒返回 NOT_FOUND，界面入口不渲染。
 *
 * `process.env.AI_MODULE` 必须逐字写在声明处：构建时按字面表达式替换，
 * 写成 `process.env[name]` 取不到注入值，且不报错。
 */
export const AI_MODULE = process.env.AI_MODULE === "1";
