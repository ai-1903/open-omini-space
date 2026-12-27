/**
 * 页面模板与 Rosetta 迁移声明的生成产物。
 *
 * 由 `scripts/gen-app-templates.ts` 生成，不要手改。
 * 重新生成：`pnpm gen:templates`（`pnpm build` 会先执行一次）。
 * 只校验不写文件：`pnpm gen:templates -- --check`。
 *
 * `yaml` 是文件原文，`hash` 是同一段原文的 SHA-256 摘要；运行时按该原文复核摘要，
 * 因此两者不会分叉。
 */

import type { GeneratedTemplate } from "./template-schema";

export type { GeneratedTemplate };

/** 生成时 package.json 的 version。未随包分发模板的 App 也用同一份版本号。 */
export const TEMPLATE_BUNDLE_APP_VERSION = "0.60.0-rc.1";

/** 生成时间（ISO 8601）。 */
export const TEMPLATE_BUNDLE_GENERATED_AT = "2026-12-17T11:20:02.338Z";

export const PAGE_TEMPLATE_BUNDLE: GeneratedTemplate[] = [
  {
    "appId": "system",
    "appVersion": "0.60.0-rc.1",
    "templates": [
      {
        "id": "system.blank",
        "label": "空白",
        "description": "不渲染页头与页脚，适合独立活动页。",
        "version": 1,
        "hash": "sha256:8326a2af1b4a98fb77b98c9cf1ec223dd3855c166b101fbaee8e9c5875fad71e",
        "yaml": "schema: icerya.page-template/v1\nid: system.blank\nlabel: 空白\nowner: system\nversion: 1\ndescription: 不渲染页头与页脚，适合独立活动页。\nbody: TOP\nchrome:\n  siteChrome: false\n  width: content\n  toc: false\nblocks: []\n"
      },
      {
        "id": "system.blocks",
        "label": "块页面",
        "description": "以块为单位排布内容，正文由块列表渲染。",
        "version": 1,
        "hash": "sha256:ea1ce956027ef691eeceacd1219ed972748cde9f61b0b217522eb35d7849c3de",
        "yaml": "schema: icerya.page-template/v1\nid: system.blocks\nlabel: 块页面\nowner: system\nversion: 1\ndescription: 以块为单位排布内容，正文由块列表渲染。\nallowAsHomepage: true\nbody: HIDE\nchrome:\n  siteChrome: true\n  width: article\n  toc: true\nforms:\n  blocks:\n    route: system.blocks\n    label: 页面内容\n    display: form\n    empty: hidden\nblocks:\n  - type: form\n    id: blocks\n"
      },
      {
        "id": "system.default",
        "label": "默认",
        "description": "页头、正文与页脚，版心与站点其他页面一致。",
        "version": 1,
        "hash": "sha256:738a7e84f04388b9ea892191fe32143ab0174e761ea64ba0782bce3575785da7",
        "yaml": "schema: icerya.page-template/v1\nid: system.default\nlabel: 默认\nowner: system\nversion: 1\ndescription: 页头、正文与页脚，版心与站点其他页面一致。\nbody: TOP\nchrome:\n  siteChrome: true\n  width: content\n  toc: false\nblocks: []\n"
      },
      {
        "id": "system.full-width",
        "label": "全宽",
        "description": "保留页头页脚，正文取消版心宽度限制。",
        "version": 1,
        "hash": "sha256:9ad84966fe3ddca9645cd39eb8b7be72daa96bd5f0ec33f5bc998d7ec6c71d86",
        "yaml": "schema: icerya.page-template/v1\nid: system.full-width\nlabel: 全宽\nowner: system\nversion: 1\ndescription: 保留页头页脚，正文取消版心宽度限制。\nbody: TOP\nchrome:\n  siteChrome: true\n  width: wide\n  toc: false\nblocks: []\n"
      }
    ],
    "rosetta": []
  },
  {
    "appId": "linker",
    "appVersion": "0.60.0-rc.1",
    "templates": [
      {
        "id": "linker.apply",
        "label": "友链申请",
        "description": "展示本站资料与友链申请规范，并接收友链申请。",
        "version": 1,
        "hash": "sha256:54286dcfb73af6d02aa4f4ae90a1067f009a16c9078d1d49e1cc516f49d01d8f",
        "yaml": "schema: icerya.page-template/v1\nid: linker.apply\nlabel: 友链申请\nowner: linker\nversion: 1\ndescription: 展示本站资料与友链申请规范，并接收友链申请。\nbody: HIDE\nchrome:\n  siteChrome: true\n  width: content\n  toc: false\nblocks:\n  - type: component\n    id: linker.apply\n    slots:\n      rules: rules\nforms:\n  rules:\n    route: linker.form.rules\n    label: 友链申请规范\n    display: list\n    empty: hidden\n"
      },
      {
        "id": "linker.index",
        "label": "友情链接",
        "description": "展示本站收录的友情链接。",
        "version": 1,
        "hash": "sha256:6497025e2c3c0a2046f98249e28ac9c25407662372d069369a68130ff66d3987",
        "yaml": "schema: icerya.page-template/v1\nid: linker.index\nlabel: 友情链接\nowner: linker\nversion: 1\ndescription: 展示本站收录的友情链接。\nbody: HIDE\nchrome:\n  siteChrome: true\n  width: content\n  toc: false\nblocks:\n  - type: component\n    id: linker.index\n"
      }
    ],
    "rosetta": [
      {
        "id": "linker.pages-v1",
        "owner": "linker",
        "version": 1,
        "hash": "sha256:853214978217aa5255fc9872562c45ed262b59f5dd93aef72701fc8f2deeef82",
        "yaml": "# Linker 的页面迁移声明。\n#\n# 旧版本把「友链页」与「友链申请页」挂在两个地址槽位上（`linker.path.index`、\n# `linker.path.apply`），页面本身由代码渲染。新版本改为页面记录 + 模板渲染，\n# 因此这一份声明做两件事：按旧设置里配好的地址建出两个已发布页面，再删掉两条\n# 旧设置行。删设置放在最后一步 —— 前面的步骤失败时重试才有地址可读。\nschema: icerya.rosetta/v1\nid: linker.pages-v1\nowner: linker\nversion: 1\nsteps:\n  - action: create-page-from-setting\n    setting: linker.path.index\n    defaultPath: /links\n    template: linker.index\n    title: 友情链接\n    # 旧版友链页的副标题取站点描述；设置值里可能是站点变量，运行时展开。\n    subtitleSetting: linker.self.description\n    status: published\n  - action: create-page-from-setting\n    setting: linker.path.apply\n    defaultPath: /links/apply\n    template: linker.apply\n    title: 友链申请\n    subtitle: null\n    status: published\n  - action: delete-settings\n    settings: [linker.path.index, linker.path.apply]\n"
      }
    ]
  },
  {
    "appId": "sitenotes",
    "plugin": true,
    "appVersion": "0.60.0-rc.1",
    "templates": [
      {
        "id": "sitenotes.index",
        "label": "站点说明",
        "description": "发布站点介绍、联系说明或公告。",
        "version": 1,
        "hash": "sha256:e4ca5fd696652b7def966cc5d278db4a25cbed3dd58d4e4d597e0a03065d6f37",
        "yaml": "schema: icerya.page-template/v1\nid: sitenotes.index\nlabel: 站点说明\nowner: sitenotes\nversion: 1\ndescription: 发布站点介绍、联系说明或公告。\nbody: TOP\nchrome:\n  siteChrome: true\n  width: content\n  toc: false\n"
      },
      {
        "id": "sitenotes.policy",
        "label": "使用规则",
        "description": "发布站点规则或常见问题，长文可按目录阅读。",
        "version": 1,
        "hash": "sha256:7838e804dba65716e192365f112e3cb22dd3a5e823ba8509ec91891c430cac03",
        "yaml": "schema: icerya.page-template/v1\nid: sitenotes.policy\nlabel: 使用规则\nowner: sitenotes\nversion: 1\ndescription: 发布站点规则或常见问题，长文可按目录阅读。\nbody: TOP\nchrome:\n  siteChrome: true\n  width: article\n  toc: true\n"
      }
    ],
    "rosetta": []
  }
];
