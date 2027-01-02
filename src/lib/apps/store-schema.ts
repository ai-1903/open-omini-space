import { z } from "zod";
import { appIdSchema } from "./runtime-contract";

const text = z.string().trim().min(1).max(256);
const prose = z.string().max(24000);
const url = z.url({ protocol: /^https?$/ }).max(2048);
const list = z.array(text).max(100);
const count = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const poster = z.object({
  appId: appIdSchema,
  image: url,
  title: text,
  subtitle: text.optional(),
});
const channel = z.object({
  blocks: z
    .array(
      z.discriminatedUnion("type", [
        z.object({
          type: z.literal("hero-posters"),
          posters: z.array(poster).min(1).max(3),
        }),
        z.object({ type: z.literal("feature-banner"), ...poster.shape }),
        z.object({
          type: z.literal("category-pills"),
          categories: list.min(1),
        }),
        z.object({
          type: z.literal("app-shelf"),
          title: text,
          columns: count.default(3),
          compact: z.boolean().default(false),
          appIds: z.array(appIdSchema).min(1).max(100),
        }),
      ]),
    )
    .max(50),
});
export const editorialSchema = z.object({
  discover: channel,
  create: channel.optional(),
  productivity: channel.optional(),
  develop: channel.optional(),
});
const privacyData = z
  .array(
    z.object({ purpose: text, category: text, items: list, detail: prose }),
  )
  .max(100);
const compatibility = z.object({
  products: list.min(1),
  minVersion: text.optional(),
  maxVersion: text.optional(),
  compatible: z.boolean(),
});
export const tiers = {
  store: "商店",
  developer: "开发者签名",
  "trust-domain": "受信任域名",
  sideload: "侧载",
};
export const storeAppSchema = z.object({
  appId: appIdSchema,
  name: text,
  subtitle: text.optional(),
  icon: url.optional(),
  developer: z
    .object({
      displayName: text,
      verified: z.boolean(),
      website: url.optional(),
      privacyPolicyUrl: url,
    })
    .optional(),
  category: text.optional(),
  trustTier: z.enum(["store", "developer", "trust-domain", "sideload"]),
  version: text,
  build: z.number().int().nonnegative().nullish(),
  sizeBytes: z.number().int().nonnegative().optional(),
  languages: list.default([]),
  license: text.optional(),
  copyright: text.optional(),
  signingKid: text.optional(),
  summary: prose.default(""),
  releaseNotes: prose.optional(),
  updatedAt: z.iso.datetime({ offset: true }).optional(),
  versionHistory: z
    .array(
      z.object({
        version: text,
        releaseNotes: prose,
        updatedAt: z.iso.datetime({ offset: true }),
      }),
    )
    .max(100)
    .default([]),
  screenshots: z.array(url).max(32).default([]),
  privacy: z
    .object({ linkedData: privacyData, unlinkedData: privacyData })
    .optional(),
  compatibility: compatibility.optional(),
  reportUrl: url.optional(),
});
export type StoreApp = z.infer<typeof storeAppSchema>;
export type Channel = keyof z.infer<typeof editorialSchema>;
export function formatCompatibilityLine({
  products,
  minVersion: min,
  maxVersion: max,
}: z.infer<typeof compatibility>) {
  return [
    products.join("、"),
    min
      ? max
        ? `需要 ${min} 且不高于 ${max}`
        : `需要 ${min} 或更高版本`
      : max
        ? `需要不高于 ${max} 的版本`
        : "",
  ];
}
