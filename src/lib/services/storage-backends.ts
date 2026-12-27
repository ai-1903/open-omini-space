import "server-only";

import { and, asc, eq, ne, notLike, sql } from "drizzle-orm";

import { invalidateTag } from "@/lib/cache/store";
import { STORAGE_TARGETS_TAG } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { galleryPhotos, media, storageBackends } from "@/lib/db/schema";
import { openValue, sealValue } from "@/lib/keyring";
import { looksSealedData, readKeyId } from "@/lib/keyring/seal";
import { objectStorageBackend, StorageError } from "@/lib/services/storage";
import type { StorageTargetOption } from "@/lib/validation/media";
import {
  storageBackendInputSchema,
  type StorageBackendInput,
} from "@/lib/validation/storage-backends";

export type { StorageTargetOption };

/**
 * 存储目标（Air Data）的后台读入口与写入口。
 *
 * 与 `services/storage-targets.ts` 的分工。后者是存储层的读路径：只返回启用的、四项
 * 齐全的行，并且把密钥解开了，服务的是「当前该往何处写入一份字节」。本模块服务的是
 * 后台配置页：需要含已停用的行，否则停用之后该行再无入口点回来；同时绝不可把明文密钥
 * 交出去。两者形状几乎相反，所以写成两个模块而不是一个带开关的函数 —— 一个函数靠参数
 * 决定「本次是否返回密钥」的话，哪天有人多传一个参数，密钥就从浏览器出去了，而如此构造的
 * 改动在 diff 里只有一行。
 *
 * 判据见 `docs/air-data.md` 第 5.4 节：凭据不得出现在任何返回给浏览器的响应里。
 *
 * 缓存。每个写动作末尾都要清 `STORAGE_TARGETS_TAG`。存储层读的是该份缓存，刷新依靠
 * 写入侧失效，TTL 只是兜底。清在本模块而不是在 action 里，因为本模块才是唯一的写路径；
 * 清在 action 里的话，将来多一个写入侧（探针、迁移脚本）就多一次漏掉的机会。
 * 2026-09-22 的「改完设置紧接着读回来、读到旧值」正源于此处。
 */

/**
 * 后台列表里的一行。
 *
 * 无 `secretAccessKey`，只有 `hasSecret`。见文件头：本项不是省字段，是本层的判据。
 */
export type StorageBackendRow = {
  id: string;
  label: string;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  pathPrefix: string;
  /** 公开文件链接的 CDN 基址。空串表示直接使用服务地址。 */
  cdnUrl: string;
  access: "private" | "public-read";
  enabled: boolean;
  sortOrder: number;
  /** 已经存过密钥。界面据此显示「已保存」，而不必请站主重填一次。 */
  hasSecret: boolean;
};

export type StorageBackendWriteResult =
  | { ok: true; id: string }
  | {
      ok: false;
      message: string;
      fieldErrors?: Record<string, string[]>;
    };

/** 结果区间的列集合。显式列出而不是 `select()` 全表：少选的正是密钥一列。 */
const ROW_COLUMNS = {
  id: storageBackends.id,
  label: storageBackends.label,
  endpoint: storageBackends.endpoint,
  bucket: storageBackends.bucket,
  region: storageBackends.region,
  accessKeyId: storageBackends.accessKeyId,
  pathPrefix: storageBackends.pathPrefix,
  cdnUrl: storageBackends.cdnUrl,
  access: storageBackends.access,
  enabled: storageBackends.enabled,
  sortOrder: storageBackends.sortOrder,
  /*
    只取「密钥是否为空」的布尔值。

    写 `sql<boolean>` 而不是把整列取回来再由 JS 判空：后者会让密文进入本进程的返回
    对象，而本函数的结果是要递给浏览器的。少走一步，就少一个把密文带出去的地方。
  */
  hasSecret: sql<boolean>`(${storageBackends.secretAccessKey} <> '')`,
};

/**
 * 后台列表用。返回全部行，含已停用的，按读写顺序排。
 *
 * 已停用的行必须出现在结果中：停用是本层唯一的「拿走」动作（无删除入口），列表里看不到
 * 的话就再无入口把该行启回来。
 */
export async function listStorageBackendsForAdmin(): Promise<
  StorageBackendRow[]
> {
  return db
    .select(ROW_COLUMNS)
    .from(storageBackends)
    .orderBy(asc(storageBackends.sortOrder), asc(storageBackends.createdAt));
}

/**
 * 存储目标的 id 与名称，供界面说明一个文件落在哪个目标上。
 *
 * 与 `listStorageBackendsForAdmin` 分开写：本函数的结果要递给客户端组件，因此只取
 * 展示需要的两列。endpoint、bucket 与密钥的有无都不跟着过去。
 */
export async function listStorageTargetLabels(): Promise<
  readonly { id: string; label: string }[]
> {
  return db
    .select({ id: storageBackends.id, label: storageBackends.label })
    .from(storageBackends)
    .orderBy(asc(storageBackends.sortOrder), asc(storageBackends.createdAt));
}

/**
 * 启用中的存储目标，只有 id 与名称。
 *
 * 与上面两支分开：本函数服务的是「从已配置并启用的目标里选一个」的界面（DEAR AI
 * 数据页的转存目标）。停用的目标不出现在结果里 —— 停用的语义是不接新对象。
 * 后台只提供停用、不提供删除，因此「已配置」在停用之后不再成立。
 */
export async function listEnabledStorageTargetLabels(): Promise<
  readonly { id: string; label: string }[]
> {
  return db
    .select({ id: storageBackends.id, label: storageBackends.label })
    .from(storageBackends)
    .where(eq(storageBackends.enabled, true))
    .orderBy(asc(storageBackends.sortOrder), asc(storageBackends.createdAt));
}

/** endpoint 的主机名。解析不出来时原样返回，界面至少能显示点东西。 */
function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/**
 * 站主可以选择用来放新文件的位置，供上传前的选择界面使用。
 *
 * 与 listStorageTargetLabels 分开：后者供详情显示，包含已停用的目标，因为历史文件
 * 可能落在停用目标上；本函数供上传选取，只列启用的目标，再加上本机存储一项。本机
 * 不在 storage_backends 表里，却始终可写、始终私有。
 *
 * 本机排在最后：配过对象存储的站主多半要用对象存储，本机是兜底而不是首选。
 */
export async function listStorageTargetOptions(): Promise<
  readonly StorageTargetOption[]
> {
  const rows = await db
    .select({
      id: storageBackends.id,
      label: storageBackends.label,
      access: storageBackends.access,
      endpoint: storageBackends.endpoint,
      enabled: storageBackends.enabled,
    })
    .from(storageBackends)
    .orderBy(asc(storageBackends.sortOrder), asc(storageBackends.createdAt));

  return [
    ...rows
      .filter((row) => row.enabled)
      .map((row) => ({
        id: row.id,
        label: row.label,
        access: row.access,
        host: hostOf(row.endpoint),
      })),
    { id: null, label: "本机存储", access: "private" as const, host: "" },
  ];
}

/** 单行。不存在时是 null。 */
export async function getStorageBackend(
  id: string,
): Promise<StorageBackendRow | null> {
  const [row] = await db
    .select(ROW_COLUMNS)
    .from(storageBackends)
    .where(eq(storageBackends.id, id))
    .limit(1);

  return row ?? null;
}

/**
 * 一个存储目标中有多少张被相册引用的照片。
 *
 * 相册的照片经 `gallery_photos.media_id` 指向媒体行，而媒体行记录字节落在哪个目标上
 * （`media.backend_id`）。所以本查询是两者的一次连接，而不是「逐个询问桶里是否存在」——
 * 后者要发 N 次请求，而且判不出「该条媒体是否被相册引用」。
 *
 * 用途只有一处：把仍有照片的目标改成公有读之前，先问一次。
 */
export async function countPhotosInBackend(id: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(galleryPhotos)
    .innerJoin(media, eq(media.id, galleryPhotos.mediaId))
    .where(eq(media.backendId, id));

  return row?.count ?? 0;
}

/**
 * 该目标的访问形态是不是私有读写。
 *
 * 相册入库时用该函数挡来源对象，见 `services/gallery.ts`。判定与图片选择器的过滤条件
 * （`services/media.ts` 的 `privateAccessCondition`）同义：空值即本地、私有目标放行、
 * 公有读目标拒绝。
 *
 * 不看 `enabled`。停用一个目标不改变桶是否私有，凭据仍然要，所以已经收进相册的照片
 * 不该因为站主停用了目标而在校验上突然变得不合格。
 *
 * 查不到该行时返回假。外键是 restrict，正常路径下不存在悬空的 id；真出现时按不合格
 * 处理，因为失败的方向应当朝向拒绝。
 */
export async function isPrivateStorageTarget(id: string): Promise<boolean> {
  const [row] = await db
    .select({ access: storageBackends.access })
    .from(storageBackends)
    .where(eq(storageBackends.id, id))
    .limit(1);

  return row?.access === "private";
}

/**
 * 把提交上来的字段过一遍规则，返回按字段分的错误。
 *
 * 空对象表示通过。返回 `FieldErrors` 而不是抛出，因为后台要把每一条消息落到对应的
 * 输入框上，而抛出只能带出一条消息。
 */
function collectFieldErrors(
  input: StorageBackendInput,
  options: { existingSecret: string },
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};

  const parsed = storageBackendInputSchema.safeParse(input);

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      (fieldErrors[key] ??= []).push(issue.message);
    }
  }

  /*
    密钥的必填判断在 schema 之外进行，因为需要结合库中该行才判得出来：
    编辑时留空是「保留原密文」，新建时留空是「未填」。

    `existingSecret` 传空串表示一次新建。
  */
  if (
    input.secretAccessKey.trim() === "" &&
    options.existingSecret === "" &&
    !fieldErrors.secretAccessKey
  ) {
    fieldErrors.secretAccessKey = ["请填写访问密钥。"];
  }

  return fieldErrors;
}

/**
 * 把校验过的输入归一成入库形状。
 *
 * 三处归一，目的都是让下游少判一次。
 *
 * `region` 空值存成 `auto` 而不是留空：R2 必须为该值，而空值与 `us-east-1` 会别名
 * 过去。别名是可用的，所以一个留空的 region 会在很久以后才以「某次请求到了另一个区域」
 * 的形式暴露。
 *
 * `endpoint` 去掉尾部斜杠、`pathPrefix` 去掉首尾斜杠。存储层读出时也会归一
 * （见 `services/storage-targets.ts`），此处再做一遍不是重复：库中存着一份带斜杠的地址，
 * 任何不经过读取函数的地方（后台列表、将来的导出、人工查库）看到的都是该值。
 */
function normalize(input: StorageBackendInput) {
  return {
    label: input.label.trim(),
    endpoint: input.endpoint.trim().replace(/\/+$/, ""),
    bucket: input.bucket.trim(),
    region: input.region.trim() === "" ? "auto" : input.region.trim(),
    accessKeyId: input.accessKeyId.trim(),
    pathPrefix: input.pathPrefix.trim().replace(/^\/+|\/+$/g, ""),
    /*
      CDN 基址去掉尾部斜杠。拼接时统一补一个斜杠，两处各判一次迟早会拼出双斜杠，
      而该形状在部分 CDN 上会被折叠、在另一些上直接 404。
    */
    cdnUrl: (input.cdnUrl ?? "").trim().replace(/\/+$/, ""),
    access: input.access,
    enabled: input.enabled,
  };
}

/**
 * 新建一个存储目标。
 *
 * `sort_order` 排在末尾：新加的目标默认最后才被问到。界面上无此项，次序由排序动作负责
 * （尚未实现，见 `docs/air-data.md` 第 10.1 节）。
 */
export async function createStorageBackend(
  input: StorageBackendInput,
): Promise<StorageBackendWriteResult> {
  const fieldErrors = collectFieldErrors(input, { existingSecret: "" });

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, message: "有几项还需要填写。", fieldErrors };
  }

  const values = normalize(input);

  const [last] = await db
    .select({ sortOrder: storageBackends.sortOrder })
    .from(storageBackends)
    .orderBy(sql`${storageBackends.sortOrder} desc`)
    .limit(1);

  const [row] = await db
    .insert(storageBackends)
    .values({
      ...values,
      /*
        密钥在此封存。用密钥环直接封（`sealValue("data", …)`），不走设置项的
        `secret` 控件的机制：后者要求值是字符串且以设置项为形状，而本处是表中的一列。
        封印用的仍是蝴蝶锁所管的同一把 `data` 钥匙，因此保护级别与锁定行为完全一致。
        见 `docs/air-data.md` 第 4.4.2 节。

        验收判据：库中该列以 `enc:v2:` 开头。
      */
      secretAccessKey: await sealValue("data", input.secretAccessKey.trim()),
      sortOrder: (last?.sortOrder ?? -1) + 1,
    })
    .returning({ id: storageBackends.id });

  invalidateTag(STORAGE_TARGETS_TAG);

  return { ok: true, id: row.id };
}

/**
 * 改一个存储目标。
 *
 * `confirmPublicRead` 表示「站主已经在确认框里点过确认」。本标记只在一种情形下被读到：
 * 把一个本来不是公有读、而其中仍有相册照片的目标改成公有读。该步是唯一能把已经受保护
 * 的照片变成公开的路径，而症状是「相册中的图忽然可被任何人直接引用」，签发机制一点
 * 异常都不会出现（`docs/air-data.md` 第 5.2.3 节）。
 *
 * 界面应当先调 `countPhotosInBackend` 把张数问出来、弹框、得到确认之后带本标记提交。
 * 但服务端不依赖界面先问过：标记为假时此处再次查询。判据不依靠客户端。
 */
export async function updateStorageBackend(
  id: string,
  input: StorageBackendInput,
  options: { confirmPublicRead?: boolean } = {},
): Promise<StorageBackendWriteResult> {
  const [existing] = await db
    .select({
      access: storageBackends.access,
      secretAccessKey: storageBackends.secretAccessKey,
    })
    .from(storageBackends)
    .where(eq(storageBackends.id, id))
    .limit(1);

  if (!existing) {
    return { ok: false, message: "存储目标不存在。" };
  }

  const fieldErrors = collectFieldErrors(input, {
    existingSecret: existing.secretAccessKey,
  });

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, message: "有几项还需要填写。", fieldErrors };
  }

  const values = normalize(input);

  /*
    只在「原本不是公有读」时判。已经是公有读的目标再次保存（改名称、改前缀）不该被
    同一个框挡住：相关照片在站主第一次改成公有读时就已经公开，此时再拦一次只是让人
    无法修改别的字段。
  */
  if (
    values.access === "public-read" &&
    existing.access !== "public-read" &&
    options.confirmPublicRead !== true
  ) {
    const count = await countPhotosInBackend(id);

    if (count > 0) {
      return {
        ok: false,
        message: `该存储目标中有 ${count} 张相册照片，改为公有读之后可被任何人直接引用。`,
        fieldErrors: { access: ["确认照片可以公开之后再保存。"] },
      };
    }
  }

  await db
    .update(storageBackends)
    .set({
      ...values,
      /*
        密钥留空表示保留原密文，不重封。

        重封一次在功能上看不出差别（新旧密文都能解开同一个值），代价是每存一次表单就
        多一层历史密钥的引用，而密钥轮换时旧代密钥不能回收。判据：该列的值在「只改名称」
        的保存前后应当逐字节相同。
      */
      ...(input.secretAccessKey.trim() === ""
        ? {}
        : {
            secretAccessKey: await sealValue(
              "data",
              input.secretAccessKey.trim(),
            ),
          }),
    })
    .where(eq(storageBackends.id, id));

  invalidateTag(STORAGE_TARGETS_TAG);

  return { ok: true, id };
}

/**
 * 启用或停用一个存储目标。
 *
 * 停用而不是删除：删掉一个仍有对象的行，其中对象就此失联，而「配置改成一张表」要解决的
 * 正是该问题换个地方发生。数据库一侧 `media.backend_id` 的外键是 `restrict`，同一条约束
 * 已经钉在库上，此处不重复实现。
 *
 * 停用的语义是「不参与读写」：存储层读的 `listStorageTargets` 只取启用的行。
 */
export async function setStorageBackendEnabled(
  id: string,
  enabled: boolean,
): Promise<StorageBackendWriteResult> {
  const [row] = await db
    .select({ id: storageBackends.id })
    .from(storageBackends)
    .where(eq(storageBackends.id, id))
    .limit(1);

  if (!row) {
    return { ok: false, message: "存储目标不存在。" };
  }

  await db
    .update(storageBackends)
    .set({ enabled })
    .where(eq(storageBackends.id, id));

  invalidateTag(STORAGE_TARGETS_TAG);

  return { ok: true, id };
}

/**
 * 停用或更换存储目标之后，旧文件为何取不回来。
 *
 * 交给界面渲染，不写死在页面上。该句描述的是一条实现事实：读取路径按顺序问遍启用的
 * 目标、最后问本地，而不记录「哪个对象原先落在哪个桶里」。所以停用目标之后，其中
 * 对象不会改由本地代管 —— 本机并无对应字节。
 *
 * 「关闭对象存储」在表结构下就是「停用全部目标」，本句对两种情形都成立。
 *
 * 由服务端给而不是页面写死：将来若真的记住对象归属并逐级回退，本句同时失效，
 * 而写在页面上的副本不会跟着改。
 */
export function getStorageFallbackNotice(): string {
  return "关闭对象存储之后，此前上传到对象存储的文件在重新配置之前无法访问。";
}

/**
 * 连通性测试的结果。取值与 `StorageErrorKind` 同族，另加一个表示通过的 `ok`。
 */
export type StorageProbeResult =
  | { kind: "ok" }
  | { kind: "unreachable" | "unauthorized" | "malformed"; detail: string };

/**
 * 取一个几乎不可能存在的键。
 *
 * 单段、字符集合法（见存储层的 `isSafeKey`），不带扩展名。该键不必真的不存在 ——
 * 存在与否都不影响判定，见下。
 */
const CONNECTIVITY_PROBE_KEY = "air-data-connectivity-probe";

/**
 * 去掉可能被带出来的凭据。
 *
 * 存储层的错误消息里只有键名与服务端返回的错误码，两类都不含凭据。但底层 HTTP 库抛出的
 * 原因字符串不在本层控制之内，而该消息要递到浏览器。`docs/air-data.md` 第 5.4 节要求
 * Access Key、密钥与完整签名地址都不得出现，因此按值再剔除一遍。
 */
function sanitizeProbeDetail(message: string, secrets: readonly string[]): string {
  let safe = message;

  for (const secret of secrets) {
    if (secret !== "") safe = safe.split(secret).join("[已隐去]");
  }

  return safe.replace(
    /([?&](?:X-Amz-Signature|Signature|AWSAccessKeyId|X-Amz-Credential)=)[^&\s]+/gi,
    "$1[已隐去]",
  );
}

/**
 * 探一次某个目标能不能用。
 *
 * 判据是「用库中凭据签一个请求发出去，看对端怎么回答」。实现复用存储层的
 * `objectStorageBackend` 与 `StorageError`，不另写一套判定 —— 两套判定迟早分叉，
 * 而分叉的后果是「测试说没问题、上传却失败」。
 *
 * 对一个几乎不可能存在的键做 stat。返回空值表示三件事同时成立：域名解析得到、
 * 网络通、凭据被接受 —— 正是站主想确认的一件。四类失败沿用存储层的分类，
 * 只有 `not_found` 折成通过。
 *
 * 本函数不写库、不清缓存，因此无副作用，可以随时重新运行。
 */
export async function testStorageBackend(
  id: string,
): Promise<StorageProbeResult> {
  const [row] = await db
    .select({
      endpoint: storageBackends.endpoint,
      bucket: storageBackends.bucket,
      region: storageBackends.region,
      accessKeyId: storageBackends.accessKeyId,
      secretAccessKey: storageBackends.secretAccessKey,
      pathPrefix: storageBackends.pathPrefix,
    })
    .from(storageBackends)
    .where(eq(storageBackends.id, id))
    .limit(1);

  if (!row) {
    return { kind: "malformed", detail: "存储目标不存在。" };
  }

  const secret = await openValue(row.secretAccessKey);

  const backend = objectStorageBackend({
    endpoint: row.endpoint.replace(/\/+$/, ""),
    bucket: row.bucket,
    region: row.region === "" ? "auto" : row.region,
    accessKeyId: row.accessKeyId,
    secretAccessKey: secret,
    pathPrefix: row.pathPrefix.replace(/^\/+|\/+$/g, ""),
  });

  try {
    await backend.stat(CONNECTIVITY_PROBE_KEY);
    return { kind: "ok" };
  } catch (error) {
    if (error instanceof StorageError) {
      if (error.kind === "not_found") return { kind: "ok" };

      return {
        kind: error.kind,
        detail: sanitizeProbeDetail(error.message, [secret, row.accessKeyId]),
      };
    }

    return { kind: "malformed", detail: "连接测试未能完成。" };
  }
}

/*
  轮换：本域的清点与重写。

  与设置域、身份域同一条判据：只数密文。明文与空串不属于任何一代钥匙，既不进计数，
  也不在重写范围内。

  列入受保护字段注册表（`services/settings-encryption.ts` 的 `PROTECTED_FIELDS`）
  之后，轮换的清点、重写与退役闸门都带上本域。在补上之前，本列的密文对轮换不可见 ——
  旧代钥匙因此永远删不掉。
*/

/** 本域里每个 `keyId` 各还有几个值。 */
export async function countStorageSealedByKeyId(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  const rows = await db
    .select({ secretAccessKey: storageBackends.secretAccessKey })
    .from(storageBackends);

  for (const row of rows) {
    if (!looksSealedData(row.secretAccessKey)) continue;

    const keyId = readKeyId(row.secretAccessKey);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }

  return counts;
}

/**
 * 把本域里未用当前代钥匙封存的值，逐个改写成当前代。
 *
 * 与设置域的实现同三条性质：逐条、幂等、可重复执行。只写 `secret_access_key` 列 ——
 * 端点、桶、标签一律不碰，均属站主配置。
 *
 * 表单上「密钥留空表示保留原密文」的语义不受影响：重写只认库里的密文行，
 * 与提交上来的空串不是同一条路径。
 */
export async function reencryptStorageSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  const rows = await db
    .select({
      id: storageBackends.id,
      secretAccessKey: storageBackends.secretAccessKey,
    })
    .from(storageBackends);

  for (const row of rows) {
    if (!looksSealedData(row.secretAccessKey)) continue;

    if (readKeyId(row.secretAccessKey) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    /*
      顺序与设置域一致：先解开、再重新封存，两步都成功才写回。中途抛错时该行保持原样，
      仍然由旧代锁着，而旧代的行还在。属安全的失败方向。
    */
    const plaintext = await openValue(row.secretAccessKey);

    await db
      .update(storageBackends)
      .set({ secretAccessKey: await sealValue("data", plaintext) })
      .where(eq(storageBackends.id, row.id));

    rewritten += 1;
  }

  return { rewritten, alreadyCurrent };
}

/*
  旧形态的判定与迁移。

  旧形态 = 非空且不是任何一种密文（enc:v1: 与 enc:v2: 都算已封存）。v1 排除的理由
  与身份域同一处：该代读起来抛，迁不动，不能成为进后台的门槛。

  存在性查询：limit 1。
*/
const STORAGE_PENDING = and(
  ne(storageBackends.secretAccessKey, ""),
  notLike(storageBackends.secretAccessKey, "enc:v%"),
);

/** 存储目标访问密钥域还有无旧形态的值。 */
export async function storageSecretHasPending(): Promise<boolean> {
  const [row] = await db
    .select({ id: storageBackends.id })
    .from(storageBackends)
    .where(STORAGE_PENDING)
    .limit(1);

  return row !== undefined;
}

/** 把存储目标访问密钥域里旧形态的值逐个加密。 */
export async function migrateStorageSecretPending(): Promise<number> {
  const rows = await db
    .select({
      id: storageBackends.id,
      value: storageBackends.secretAccessKey,
    })
    .from(storageBackends)
    .where(STORAGE_PENDING);

  let migrated = 0;

  for (const row of rows) {
    if (row.value === "") continue;

    await db
      .update(storageBackends)
      .set({ secretAccessKey: await sealValue("data", row.value) })
      .where(eq(storageBackends.id, row.id));

    migrated += 1;
  }

  if (migrated > 0) invalidateTag(STORAGE_TARGETS_TAG);

  return migrated;
}
