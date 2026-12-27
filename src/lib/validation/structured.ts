import type { z } from "zod";

import { footerSchema } from "./footer";
import { heroSchema } from "./hero";
import { HOMEPAGE_KEY } from "@/lib/settings/homepage";
import { homepageSchema } from "./homepage";
import { homeModulesSchema } from "./home-modules";
import { loginScreenSchema } from "./login-screen";
import { mediaExtensionsSchema } from "./media-extensions";
import { mediaPolicySchema } from "./media-policy";
import { navSchema } from "./nav";
import { profileSchema } from "./profile";
import { siteIconsSchema } from "./site-icons";
import { socialSchema } from "./social";

/**
 * 结构化设置项的注册表：设置键 → 校验 schema。
 *
 * 这些设置项的值是一个有形状的对象（数组、联合类型、嵌套字段），通用表单渲染器
 * 表达不了它们 —— 见 `lib/settings/schema.ts` 里对 `custom` 控件的说明。它们
 * 各有一个专门的编辑器，走 `saveStructuredSettingAction` 这一个统一的写入口。
 *
 * ── 为什么是一张表而不是三个 action ────────────────────────────────────
 * `appearance.background` 是最早的一个，当时为它单独写了一套 action。再照抄三
 * 份就是四份结构雷同、只差一个键名和 schema 的代码。这张表把「哪个键用哪个
 * schema」收在一处，于是 Action 只有一份。
 *
 * `appearance.background` 暂时**不在**这张表里 —— 它还在用自己那套 action，本轮
 * 不动它以缩小改动面。等 Hero 那一轮再迁进来，届时它会与这里的三项完全同构。
 */

export type StructuredSettingKey =
  | "appearance.social"
  | "appearance.footer"
  | "appearance.nav"
  | typeof HOMEPAGE_KEY
  | "appearance.hero"
  | "appearance.profile"
  /*
    首页多功能区。一份有序模块列表，见 `lib/settings/home-modules.ts`。
  */
  | "appearance.homeModules"
  /*
    独立登录页。整页只有该键，值是排版、开关与背景的联合类型。
  */
  | "appearance.loginScreen"
  | "site.icons"
  /*
    「文件 → 媒体管理」（2026-09-12，桃子）。

    它整页只有这一个键，值是六个上传通道的配置 + 两个全局开关 —— 形状是嵌套对象，
    通用渲染器表达不了（尤其「一键应用全部配置」打开时要把其余通道整块藏起来）。
    与 `site.icons` 同一个做法：一个 JSON 值 + 一个专门的编辑器。
  */
  | "files.mediaPolicy"
  /*
    「文件 → 媒体扩展」。

    与上面那一条同一套做法（一个 JSON 值 + 一个专门的编辑器），但它管的是**另一条
    轴**：那一条按 MIME 管媒体，这一条按**扩展名**管媒体以外的一切。理由写在
    `lib/settings/extensions.ts` 的文件头。
  */
  | "files.mediaExtensions";

/*
 * 编辑器表单里承载「哪个设置项」与「值是什么」的字段名。
 *
 * 放在这里而不是 `lib/actions/structured.ts` 里，是因为后者带 `"use server"` ——
 * 那种模块只允许导出 async 函数，导出一个运行时常量会让整个模块编译失败。两端
 * 都需要这两个名字（编辑器负责写、action 负责读），所以它们住在双方都能引用的
 * 普通模块里，顺带也避免了两边各写一份字面量拼错。
 */
export const STRUCTURED_KEY_FIELD = "__key";
export const STRUCTURED_VALUE_FIELD = "value";

/**
 * 上传表单里承载文件的那个字段名。
 *
 * 图片与视频共用同一个名字：接收端按调用的 Action 区分类型，不需要靠字段名再分一次。
 * 两处各写一份字面量的话，某一边改名而另一边没跟上，症状是「上传了一个空文件」——
 * 一个读起来完全指错方向的错误。
 */
export const UPLOAD_FIELD = "file";

type StructuredEntry = {
  /** 整个值一次性校验，不做逐字段校验。 */
  schema: z.ZodType;
  /** 校验失败时给用户看的话。schema 自己的 issue message 更精确时会优先用它。 */
  message: string;
};

export const STRUCTURED_SETTINGS: Record<StructuredSettingKey, StructuredEntry> =
  {
    "appearance.social": {
      schema: socialSchema,
      message: "社交链接配置有误，请检查平台、地址与图标。",
    },
    "appearance.footer": {
      schema: footerSchema,
      message: "页脚配置有误。",
    },
    "appearance.nav": {
      schema: navSchema,
      message: "导航栏配置有误。",
    },
    [HOMEPAGE_KEY]: {
      schema: homepageSchema,
      message: "请选择有效的首页模式和页面。",
    },
    "appearance.hero": {
      schema: heroSchema,
      message: "首页 Hero 配置有误，请检查形态、媒体地址与文字。",
    },
    "appearance.profile": {
      schema: profileSchema,
      message: "站长信息有误，请检查名称、链接与指示灯。",
    },
    "appearance.homeModules": {
      schema: homeModulesSchema,
      message: "首页模块配置有误，请检查模块类型与各自的字段。",
    },
    "appearance.loginScreen": {
      schema: loginScreenSchema,
      message: "登录屏幕配置有误，请检查排版、图标与背景。",
    },
    "site.icons": {
      schema: siteIconsSchema,
      message: "站点图标配置有误，请检查各位置的图片地址。",
    },
    "files.mediaPolicy": {
      schema: mediaPolicySchema,
      message: "上传策略的格式不对，请刷新这一页重新配置。",
    },
    "files.mediaExtensions": {
      schema: mediaExtensionsSchema,
      message: "扩展名名单的格式不对，请刷新这一页重新配置。",
    },
  };

/** 这个键是不是一个已登记的结构化设置项。 */
export function isStructuredSettingKey(
  key: string,
): key is StructuredSettingKey {
  // 首页需要在专用动作中同时更新页面标记。
  return key !== HOMEPAGE_KEY && Object.hasOwn(STRUCTURED_SETTINGS, key);
}
