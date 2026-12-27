import { z } from "zod";

import {
  DEFAULT_HERO,
  heroBackdropIds,
  heroFormIds,
  heroMediaTypeIds,
  type Hero,
} from "@/lib/settings/hero";
import { imageSrcSchema, mediaSrcSchema } from "./links";

/**
 * `appearance.hero` 的校验。
 *
 * 形状与默认值在 `@/lib/settings/hero`（纯数据，注册表要加载它）；这里只加校验。
 *
 * ── 为什么不做逐字段宽容 ────────────────────────────────────────────────
 * 社交链接那份 schema 有一层「坏条目丢掉、好的留下」的补救，因为它是**列表**：一条
 * 不合法不该带走另外七条。Hero 是一个对象，几个字段合起来描述同一个东西（形态决定
 * 哪些字段有意义），半份配置没有意义 —— 一个「全屏海报但没有媒体地址」的 Hero 不是
 * 降级，是坏掉。所以这里一律整份回退到默认值。
 */

const heroMediaSchema = z
  .object({
    type: z.enum(heroMediaTypeIds).default("image"),
    src: mediaSrcSchema.default(DEFAULT_HERO.media.src),
    /** 空串表示没有封面。见 `SocialEntry.icon` 上关于「为什么不用 optional」的说明。 */
    poster: z.string().trim().default(""),
  })
  .superRefine((media, ctx) => {
    if (media.poster === "") return;

    // 封面只可能是图片 —— 它要在视频就绪前显示，用另一个视频当封面没有意义。
    const parsed = imageSrcSchema.safeParse(media.poster);

    if (!parsed.success) {
      ctx.addIssue({
        code: "custom",
        path: ["poster"],
        message: `视频封面${parsed.error.issues[0]?.message ?? "地址不合法。"}`,
      });
    }
  });

export const heroSchema = z.object({
  form: z.enum(heroFormIds).default("banner"),
  // 默认值走函数：Zod 每次重新求值，于是每个解析结果拿到的是新对象，不会与
  // `DEFAULT_HERO` 共享引用。理由同 `navSchema.links`。
  media: heroMediaSchema.default(() => ({ ...DEFAULT_HERO.media })),
  backdrop: z.enum(heroBackdropIds).default(DEFAULT_HERO.backdrop),
  backdropColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "底色需要是 #rrggbb 形式的色值。")
    .default(DEFAULT_HERO.backdropColor),
  title: z.string().trim().max(80, "标题最多 80 个字符。").default(""),
  subtitle: z.string().trim().max(160, "副标题最多 160 个字符。").default(""),
  avatar: imageSrcSchema.default(DEFAULT_HERO.avatar),
});

/**
 * 从配置里安全地解析出 Hero 设置。
 *
 * 解析失败回退到默认值而不是抛错 —— Hero 在首页最显眼的位置，一个坏掉的配置不该让
 * 整个首页白屏。这与 `parseBackground` 是同一条原则。
 *
 * 返回值手写在 `hero.ts`，下面的赋值就是它与 schema 之间的一致性检查：哪一边改了而
 * 另一边没跟上，tsc 会在这一行报错。
 */
export function parseHero(value: unknown): Hero {
  const parsed = heroSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_HERO;
}
