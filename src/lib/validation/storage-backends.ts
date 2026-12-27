import { z } from "zod";

/**
 * 存储目标的字段校验。
 *
 * 纯规则，既不访问数据库也不访问密钥环。判断「该目标中是否仍有照片」「该桶是否可达」
 * 需要读库或发起请求，归属 `lib/services/storage-backends.ts`。本文件只回答
 * 「提交上来的字符串是否合法」。
 *
 * 键名与列名一致。后台表单的字段名、`fieldErrors` 的键名、`storage_backends` 的列名
 * 共用同一套名字：界面把 `fieldErrors` 落到输入框时无需维护对照表，而对照表会漂移，
 * 漏改一处会让错误消息落到别的输入框上，读起来像校验写错了。
 */

export const MAX_STORAGE_LABEL_LENGTH = 60;
export const MAX_STORAGE_ENDPOINT_LENGTH = 300;
export const MAX_STORAGE_BUCKET_LENGTH = 120;
export const MAX_STORAGE_REGION_LENGTH = 60;
export const MAX_STORAGE_PATH_PREFIX_LENGTH = 200;
/**
 * CDN 基址的长度上限。
 *
 * 与 endpoint 同一量级：两者都是「一个地址」，差别只在用途。上限只拦明显不合理的
 * 粘贴内容，不是安全判断。
 */
export const MAX_STORAGE_CDN_URL_LENGTH = 300;

/**
 * Access Key ID 与密钥的长度上限。
 *
 * 两个上限不是安全判断，用途是拦截误操作：两个字段容易被贴进整段 JSON 或整份配置
 * 文本，而此类值在保存时一切正常，直到首次请求桶时以 403 出现，排查方向会偏向
 * 「凭据是否正确」，而不是「粘贴时是否多带了内容」。上限比任何一家的实际长度都宽，
 * 只拦截量级明显不合理的输入。
 */
export const MAX_STORAGE_ACCESS_KEY_ID_LENGTH = 200;
export const MAX_STORAGE_SECRET_LENGTH = 500;

/** 访问形态。与 `storage_access` 枚举同一套取值。 */
export const storageAccessSchema = z.enum(["private", "public-read"]);

/**
 * endpoint 需要是 http 或 https 的完整地址。
 *
 * 允许 http 是为自建 MinIO：该服务常部署于内网且不带证书。本函数不判断对端是否可达，
 * 连通性属于另一项功能，尚未实现（`docs/air-data.md` 第 10.1 节 D3）。校验只回答
 * 「是否为形如地址的字符串」。
 */
function isHttpUrl(value: string): boolean {
  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  return parsed.protocol === "http:" || parsed.protocol === "https:";
}

/** 去空白。所有文本字段都过一遍：从表格粘贴最常见的脏字符是首尾空格。 */
const text = () => z.string().trim();

/**
 * 路径前缀允许的形状。
 *
 * 字符取地址里用起来不会出事的一批：字母、数字，以及 - _ . ~。不含空格、问号、
 * 井号、百分号，也不含中文 —— 前几个在 URL 里各有分工，落进键名会让拼接出来的
 * 地址被截断或被解析成别的东西；中文则要看各家的编码处理，而桶与 CDN 对中文的
 * 态度并不一致。
 *
 * 每段非空，因此该形状本身就不含双斜杠与首尾斜杠。
 */
const PATH_SHAPE = /^[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/;

/**
 * 一个可用的路径前缀。
 *
 * 空串合法，表示桶根，是该字段最常见的取值。
 *
 * 首尾的斜杠先去掉再判：读出侧本来就会统一去掉（见 storage-targets.ts），填
 * /ABC/123/ 与填 ABC/123 得到同一个结果，因此两种写法都该收下。
 *
 * 双斜杠在去斜杠之前就拦。连续斜杠出现在中间时不会被读出侧折叠，会原样拼进对象
 * 地址，而此类地址取不到东西、症状又像「文件丢了」。首尾两端的连续斜杠同样拦下：
 * 与其解释「//ABC 会被吃成 ABC」，不如当场说该值不对。
 */
export function isUsablePathPrefix(value: string): boolean {
  if (value === "") return true;
  if (value.includes("//")) return false;

  return PATH_SHAPE.test(value.replace(/^\/+|\/+$/g, ""));
}

export const storageBackendInputSchema = z.object({
  label: text()
    .min(1, "请填写名称。")
    .max(
      MAX_STORAGE_LABEL_LENGTH,
      `名称最多 ${MAX_STORAGE_LABEL_LENGTH} 个字符。`,
    ),

  endpoint: text()
    .min(1, "请填写服务地址。")
    .max(
      MAX_STORAGE_ENDPOINT_LENGTH,
      `服务地址最多 ${MAX_STORAGE_ENDPOINT_LENGTH} 个字符。`,
    )
    .refine(isHttpUrl, "服务地址要以 http:// 或 https:// 开头。"),

  bucket: text()
    .min(1, "请填写存储桶名称。")
    .max(
      MAX_STORAGE_BUCKET_LENGTH,
      `存储桶名称最多 ${MAX_STORAGE_BUCKET_LENGTH} 个字符。`,
    ),

  /*
    region 允许为空，空值由服务层存成 auto。

    本项不是宽松，是 R2 的形状决定的：该服务的 region 恒为 auto，站主照着一份只写了
    endpoint 与 bucket 的文档填表时，region 一格本就不该填任何东西。在界面上标成必填、
    再预填一个 auto，会让「此步必须由站主完成」看起来更像真的，而实际上无需任何决定。
  */
  region: text().max(
    MAX_STORAGE_REGION_LENGTH,
    `区域最多 ${MAX_STORAGE_REGION_LENGTH} 个字符。`,
  ),

  accessKeyId: text()
    .min(1, "请填写 Access Key ID。")
    .max(
      MAX_STORAGE_ACCESS_KEY_ID_LENGTH,
      `Access Key ID 最多 ${MAX_STORAGE_ACCESS_KEY_ID_LENGTH} 个字符。`,
    ),

  /*
    密钥允许为空：编辑时留空表示保留原密文。

    必填与否在服务层判断，因为本层分不出新建与编辑。新建时为空需要拒绝，编辑时为空
    是正常的「不更换密钥」。判据见 `lib/services/storage-backends.ts`。
  */
  secretAccessKey: text().max(
    MAX_STORAGE_SECRET_LENGTH,
    `访问密钥最多 ${MAX_STORAGE_SECRET_LENGTH} 个字符。`,
  ),

  pathPrefix: text()
    .max(
      MAX_STORAGE_PATH_PREFIX_LENGTH,
      `路径前缀最多 ${MAX_STORAGE_PATH_PREFIX_LENGTH} 个字符。`,
    )
    .refine(isUsablePathPrefix, "输入值存在错误。"),

  /*
    公开文件链接的 CDN 基址。空值表示直接使用服务地址，与本列出现之前的行为一致。

    只接受 http 或 https：本列的用途是把对象路径交给浏览器直接取用，站内路径与其它
    协议都不成立。允许带路径段（例如 https://cdn.example.com/assets），拼接规则见
    `services/storage.ts` 的 `publicObjectUrlFor`。
  */
  cdnUrl: text()
    .max(
      MAX_STORAGE_CDN_URL_LENGTH,
      `CDN 地址最多 ${MAX_STORAGE_CDN_URL_LENGTH} 个字符。`,
    )
    .refine(
      (value) => value === "" || isHttpUrl(value),
      "CDN 地址要以 http:// 或 https:// 开头；不用 CDN 时留空。",
    )
    .optional(),

  access: storageAccessSchema,

  enabled: z.boolean(),
});

export type StorageBackendInput = z.infer<typeof storageBackendInputSchema>;
