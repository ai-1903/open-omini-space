import "server-only";

import { asc, desc } from "drizzle-orm";

import { getOrSet } from "@/lib/cache/store";
import { STORAGE_TARGETS_TAG } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { storageBackends } from "@/lib/db/schema";
import { openValue } from "@/lib/keyring";

/**
 * 一个可用于建后端的存储目标。密钥已解开，因此本层的东西不进日志、不进响应。
 *
 * 与 `StorageBackend` 的区别：后者是会发请求的实现，本类型是配置数据。分开是为了
 * 避免循环依赖 —— 本模块不认识 `services/storage.ts`，而后者认识本模块。
 */
export type StorageTarget = {
  id: string;
  label: string;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathPrefix: string;
  /** 公开文件链接的 CDN 基址。空串表示直接使用服务地址。 */
  cdnUrl: string;
  access: "private" | "public-read";
  /**
   * 是否参与写入的选取。管不到读取与删除 —— 见 `listStorageTargets` 的说明。
   */
  enabled: boolean;
};

/**
 * 缓存键。
 *
 * 存储操作很频繁，而目标是「读一次库加解一次密」才拿得到的东西 —— 每取一张图都做
 * 一遍是浪费。TTL 取 30 秒，与设置的缓存同一量级；一致性靠写入侧失效，TTL 只是
 * 兜底，不是机制。
 */
const CACHE_KEY = "storage:targets";

const TTL_SECONDS = 30;

/**
 * 全部存储目标，停用的也在内，启用的排在前面。
 *
 * 为什么停用的也必须返回：2026-09-25 的探针照出来的 —— 读取路径只问启用目标时，
 * 停用一个目标会让其中对象既读不到也删不掉。而「换一个桶，旧桶里的对象就再无配置
 * 指向」正是把配置做成一张表要解决的问题；管理员换桶时最自然的动作就是停用旧的目标，
 * 等于把旧内容全部变成 404。
 *
 * 判据：enabled 只管写入的选取（`writeBackend` 按此过滤），读取与删除不看。
 *
 * 排序把启用的放前面是一种性能取向：对象多半在当前在用的目标里，先问时命中率高。
 * 仅在未命中时才查到停用的目标上，而到达该步时本来也要走完链。
 *
 * 配置不完整的行跳过，与 `docs/air-data.md` 第 4.4.3 节的口径一致：完整性由保存动作
 * 在写入侧拦下，存储层只做兜底。跳过而不是抛错，理由见该节 —— 抛错会让全站媒体在
 * 「站主填了一半」的中间态下当场打不开。
 *
 * 密钥解不开时抛，不跳过。成因是蝴蝶锁锁定或钥匙被换过，属于「机器现在读不出数据」
 * 而不是「某项配置没填完」，两者不该折成同一种表现。
 */
export async function listStorageTargets(): Promise<StorageTarget[]> {
  return getOrSet(
    CACHE_KEY,
    { ttlSeconds: TTL_SECONDS, tags: [STORAGE_TARGETS_TAG] },
    async () => {
      const rows = await db
        .select()
        .from(storageBackends)
        .orderBy(
          desc(storageBackends.enabled),
          asc(storageBackends.sortOrder),
          asc(storageBackends.createdAt),
        );

      const targets: StorageTarget[] = [];

      for (const row of rows) {
        if (
          row.endpoint === "" ||
          row.bucket === "" ||
          row.accessKeyId === "" ||
          row.secretAccessKey === ""
        ) {
          continue;
        }

        targets.push({
          id: row.id,
          label: row.label,
          // 两端斜杠在读出侧统一去掉：拼地址的地方不该再各判一次。
          endpoint: row.endpoint.replace(/\/+$/, ""),
          bucket: row.bucket,
          region: row.region === "" ? "auto" : row.region,
          accessKeyId: row.accessKeyId,
          secretAccessKey: await openValue(row.secretAccessKey),
          pathPrefix: row.pathPrefix.replace(/^\/+|\/+$/g, ""),
          // 同样在读出侧收尾斜杠，避免拼接方各自判断。
          cdnUrl: row.cdnUrl.replace(/\/+$/, ""),
          access: row.access,
          enabled: row.enabled,
        });
      }

      return targets;
    },
  );
}
