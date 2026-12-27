# 图片选择器接口

接口冻结基线：2026-10-15，`icerya-space.wt-b3-mid`，分支 `b3-mid`。签名变更须先通知一言与文章编辑器等消费者。本文的构建读数是历史验证，本轮仅整理文档。

## 1. 导出

| 文件（`src/components/media/`） | 导出 | 用途 |
| --- | --- | --- |
| `image-picker-field.tsx` | `ImagePickerField`、`ImagePickerFieldProps` | 地址、预览、拖拽上传、图库选择 |
| `video-picker-field.tsx` | `VideoPickerField` | 视频地址、图库选择与上传 |
| `media-gallery-modal.tsx` | `MediaGalleryModal` | 全屏图库选择 |
| `use-picker.tsx` | `usePickerBridge`、`PickerBridge`、`PickKind` | 弹出选择器并返回结果 |
| `target-picker.tsx` | `TargetPicker` | 上传目标选择 |
| `media-source-badge.tsx` | `MediaSourceBadge` | 媒体来源角标 |

```tsx
import { ImagePickerField } from "@/components/media/image-picker-field";
```

## 2. ImagePickerField

| 属性 | 类型 | 必填 | 默认值或语义 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | DOM id，供 label 的 htmlFor 使用 |
| `label` | `string` | 否 | 省略时不渲染标签 |
| `name` | `string` | 否 | 省略时为纯受控输入 |
| `value` | `string` | 是 | 图片地址；空串表示未设置 |
| `onChange` | `(value: string) => void` | 是 | 回传地址 |
| `hint` | `string` | 否 | 输入说明 |
| `error` | `boolean` | 否 | `false`；仅影响 aria-invalid |
| `disabled` | `boolean` | 否 | `false`；禁用全部交互 |
| `kind` | `"image" \| "icon"` | 否 | `"image"`；上传通道与 accept |
| `placeholder` | `string` | 否 | `/uploads/…` 或 `https://…` |
| `collectionSlug` | `string` | 否 | 相册；图库分类筛选 |
| `className` | `string` | 否 | 外层类名 |
| `rawAddress` | `boolean` | 否 | 默认为 `false`。启用后保留输入及媒体库返回的地址，由调用方校验 |

组件提供缩略图、地址框、可点击拖拽区、图库选择、上传和清除按钮。多目标时允许选择上传目标；单目标仍显示名称。组件不包含外层 FormField，错误文字由调用方渲染。

值契约：

- `value`、`onChange` 均为字符串；有 `name` 时提交框内字面值。
- 上传地址为 `/uploads/site/<32位hex>.<ext>` 等站根绝对路径；外链保留完整输入地址，两者均原样保存。
- 清空调用 `onChange("")`。
- 需要 id、mime、alt、分级等完整 `Media` 时使用 `MediaGalleryModal.onPick`。

## 3. MediaGalleryModal

保持原签名，新增可选 `allowExternal`。

| 属性 | 类型与语义 |
| --- | --- |
| `collectionLabel` | `string`，必填 |
| `kind` | `MediaKind`：`"media" \| "file"`；省略时同时选择两类 |
| `videosOnly` | 可选 `boolean`。启用后只列出和选用视频，提供视频上传入口 |
| `collectionSlug` | 可选字符串；默认相册 |
| `accept` | `string \| null`；null 不设置 accept |
| `initialPicked` | `readonly { id: string; url: string }[]` |
| `initialItems`、`initialTotal` | `readonly Media[]`、可选 `number` |
| `maxSelection` | 可选 `number` |
| `privateAccess` | 可选 `boolean` |
| `allowExternal` | 可选 `boolean`，默认 `true`；显示外链输入与载入 |
| `onClose` | `() => void`，必填 |
| `onPick` | 单选 `(media: Media) => void`；`multiple: true` 时为 `(media: Media[]) => void` |

外链载入成功后，`Media.url` 为完整外链。私有访问的筛选、默认值与服务端校验要求见 [Air Data](air-data.md)。

## 4. usePickerBridge

- `pick(kind: PickKind): Promise<string | null>`；取消返回 null。
- 地址选择支持 `"file" | "icon" | "video"`。
- `pickMany("images", initial?: readonly Pick<Media, "id" | "url">[]): Promise<Media[] | null>`。
- `element: React.ReactNode` 渲染在选择器所在位置。

三组 kind 分别表示媒体类别（`MediaGalleryModal`）、上传通道（`ImagePickerField`）和选择用途（`PickKind`），不得互换。

## 5. MediaSourceBadge

`media_source` 枚举为 `upload | external`，非空且默认 `upload`；外链行的 source 为 `external`，`backendId` 为空。角标只按 source 判断，不按 backendId 判断。

- 导出 `MediaSourceBadge` 与 `mediaSourceOf(item)`；后者识别失败时按 `upload` 处理，以兼容来源列迁移前后的对象。
- 属性：`source: string`、`label?: string`（默认「外部链接」）、`className?: string`。
- 非 external 返回 null；external 显示右下角圆形云朵角标，左上角保留勾选与序号。
- 已记录接入点为 `media-gallery-modal.tsx` 的 `GalleryCell`、`media-library.tsx` 的 `MediaCard`；媒体详情展示属于对应界面模块。

## 6. 加载边界与历史验证

`MediaGalleryModal` 通过 React.lazy 加载；`ImagePickerField` 静态依赖界面基元和两个 Server Action 引用，设计目标是不让前台静态引用引入图库、媒体管理器和上传控件。

2026-10-15，b3-mid 的验证记录：

| 检查 | 结果与限制 |
| --- | --- |
| 容器生产构建 | `pnpm build` 退出 0 |
| 工作树直接构建 | Turbopack 拒绝根目录外 node_modules 软链，报 `Symlink is invalid`；`next dev --webpack` 路径被 `release.ts` 的 `node:child_process` 阻断 |
| chunk 影响 | 选择器标记共 3 个 chunk；`/` 加载 25 个、`/gallery` 26 个、`/posts` 25 个、`/login` 19 个，均未命中 |
| 后台正向加载 | 未取得后台会话运行读数，不能据此证明目标路由已正确加载 |

以上不替代后续签名变更的回归验收。
