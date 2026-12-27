import { IDENTITY_NAME, LOCK_NAME } from "@/lib/brand";

import type { OobeStep } from "./steps";

export const INSIDER_STEPS: readonly OobeStep[] = [
  {
    id: "welcome",
    title: "欢迎",
    description: "正在准备本站点。",
  },
  {
    id: "network",
    title: "站点地址",
    description: "本站点对外使用的完整地址。",
  },
  {
    id: "locale",
    title: "国家或地区",
    description: "用于确定本站点使用的时区。",
  },
  {
    id: "terms",
    title: "用户许可证",
    description: "需要阅读并同意用户许可证后方可继续。",
  },
  {
    id: "quickstart",
    title: "快速开始",
    description: "本步骤无操作，将自动继续。",
  },
  {
    id: "database",
    title: "数据库连接",
    description: "确认数据库可访问，或取得远程数据库的配置。",
  },
  {
    id: "systemKey",
    title: "系统密钥",
    description: "检查主密钥是否已配置。",
  },
  {
    id: "identity",
    title: IDENTITY_NAME,
    description: "确定本站点是否作为统一身份提供方。",
  },
  {
    id: "admin",
    title: "管理员账号",
    description: "创建用于管理本站点的第一个账号。此步骤完成后不可返回。",
    locksBefore: true,
  },
  {
    id: "butterfly",
    /* 品牌词走 LOCK_NAME，理由与正式版表相同。 */
    title: LOCK_NAME,
    description: `开启${LOCK_NAME}，将数据密钥改由恢复密钥保管。此步骤完成后不可返回。`,
    locksBefore: true,
  },
  {
    id: "siteInfo",
    title: "站点信息",
    description: "站点名称、描述与搜索引擎索引设置。",
  },
  {
    id: "appearance",
    title: "外观",
    description: "品牌色与默认显示模式。",
  },
  {
    id: "insiderProgram",
    title: "内部测试体验",
    description: "内部测试期间的日志上报说明。",
  },
  {
    id: "crossBorderTransfer",
    title: "同意个人数据跨境传输",
    description: "个人数据跨境传输的告知。",
  },
];
