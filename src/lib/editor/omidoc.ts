import { z } from "zod";

/**
 * `.omidoc`（`omini.doc/v1`）文件格式的纯函数层。
 *
 * 导出与导入共享同一份格式定义、校验、序列化、反序列化、图片地址扫描与批量替换，
 * 避免两端漂移。本模块为纯函数，不引入 `server-only`、Node 内置模块或 React，
 * 客户端与服务端均可直接调用；所有输入按不可信数据处理，反序列化时执行结构与深度校验。
 */

/** 当前唯一的文件格式标识。 */
export const OMIDOC_SCHEMA = "omini.doc/v1" as const;

/** 文件扩展名（含点），供下载与上传 accept 共用。 */
export const OMIDOC_EXTENSION = ".omidoc" as const;

/** 元信息长度上限：只拦明显不合理的值，不是业务判断。 */
export const OMIDOC_TITLE_MAX_LENGTH = 500;
export const OMIDOC_EXCERPT_MAX_LENGTH = 5000;

/** 递归校验 Lexical JSON 时的上限，防止畸形深嵌套把调用栈打爆。 */
const MAX_LEXICAL_DEPTH = 100;
const MAX_LEXICAL_NODES = 200_000;

/** 扫描 JSON 树时的深度上限（与 Lexical 自身深度分开，覆盖嵌套文档等结构）。 */
const MAX_SCAN_DEPTH = 500;

/**
 * Lexical 序列化后的节点。
 *
 * 只用 `type` 做判别，其余字段（`children`、`text`、自定义节点属性、`$` NodeState）
 * 原样保留，避免导出/导入时丢掉未知节点的数据。
 */
export type LexicalSerializedNode = {
  type: string;
  [key: string]: unknown;
};

/** Lexical 序列化后的编辑器状态：`{ root: { type: "root", children: [...] } }`。 */
export type LexicalSerializedState = {
  root: LexicalSerializedNode;
  [key: string]: unknown;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 校验一个值是否为结构完整的 Lexical 序列化状态。
 *
 * 用显式栈遍历而不是递归：恶意构造的深层 JSON 不该让校验本身成为栈溢出的入口。
 * 检查项是结构性的（root 类型、children 数组、节点 type 字符串、text 类型、
 * 引用环与节点数上限），不限制未知节点类型——自定义节点就是靠额外字段存数据的。
 */
export function isLexicalSerializedState(
  value: unknown,
): value is LexicalSerializedState {
  if (!isPlainObject(value)) return false;

  const root = value.root;
  if (!isPlainObject(root)) return false;
  if (root.type !== "root") return false;
  if (!Array.isArray(root.children)) return false;

  const seen = new WeakSet<object>();
  const stack: Array<{ node: unknown; depth: number }> = [];
  let count = 0;

  const pushChildren = (node: Record<string, unknown>, depth: number): boolean => {
    if (node.children === undefined) return true;
    if (!Array.isArray(node.children)) return false;

    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: node.children[index], depth: depth + 1 });
    }

    return true;
  };

  if (!pushChildren(root, 0)) return false;

  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry === undefined) break;

    const { node, depth } = entry;

    if (depth > MAX_LEXICAL_DEPTH) return false;
    if (!isPlainObject(node)) return false;
    if (seen.has(node)) return false;
    seen.add(node);

    count += 1;
    if (count > MAX_LEXICAL_NODES) return false;

    if (typeof node.type !== "string" || node.type.trim() === "") return false;
    if (node.text !== undefined && typeof node.text !== "string") return false;
    if (!pushChildren(node, depth)) return false;
  }

  return true;
}

const exportedAtSchema = z
  .string()
  .trim()
  .min(1, "exportedAt 不能为空。")
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "exportedAt 必须是可解析的时间字符串。",
  });

/**
 * `.omidoc` 文件的信封校验。
 *
 * `content` 保留完整 Lexical JSON；`title` / `excerpt` / `exportedAt` 是导出时的
 * 元信息。信封上未登记的键会被丢弃（不进入文档对象），避免把随手写进去的字段带进
 * 下一次导出。
 */
export const omidocSchema = z.object({
  schema: z.literal(OMIDOC_SCHEMA),
  title: z.string().max(OMIDOC_TITLE_MAX_LENGTH).default(""),
  excerpt: z.string().max(OMIDOC_EXCERPT_MAX_LENGTH).default(""),
  exportedAt: exportedAtSchema,
  content: z.custom<LexicalSerializedState>(isLexicalSerializedState, {
    message:
      "content 必须是完整的 Lexical JSON（root.type 为 root 且 children 为节点数组）。",
  }),
});

export type OmidocDocument = z.infer<typeof omidocSchema>;

/** 序列化入参：元信息缺省时给出稳定的默认值。 */
export type OmidocSerializeInput = {
  content: unknown;
  title?: string;
  excerpt?: string;
  /** 缺省为当前时间的 ISO 字符串；测试或回放时可显式传入。 */
  exportedAt?: string | Date;
};

function toExportedAt(value: string | Date | undefined): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

/**
 * 构造并校验一份 `.omidoc` 文档对象。
 *
 * 校验失败抛 `ZodError`——调用方手里是编辑器导出的状态，传进非法内容属于程序
 * 缺陷而不是用户输入，不应静默生成一个坏文件。
 */
export function createOmidoc(input: OmidocSerializeInput): OmidocDocument {
  return omidocSchema.parse({
    schema: OMIDOC_SCHEMA,
    title: input.title ?? "",
    excerpt: input.excerpt ?? "",
    exportedAt: toExportedAt(input.exportedAt),
    content: input.content,
  });
}

/** 把文档序列化为 `.omidoc` 文件文本（缩进 2 格的 JSON）。 */
export function serializeOmidoc(input: OmidocSerializeInput): string {
  return JSON.stringify(createOmidoc(input), null, 2);
}

export type OmidocParseResult =
  | { ok: true; document: OmidocDocument }
  | { ok: false; message: string; issues: string[] };

/**
 * 解析并校验 `.omidoc` 文本或对象。
 *
 * 失败以返回值表达（`ok: false` 带可展示的 message 与逐项 issues），不抛异常——
 * 文件来自用户选择，格式不对是预期内的结果。
 */
export function parseOmidoc(input: string | unknown): OmidocParseResult {
  let raw: unknown;

  if (typeof input === "string") {
    try {
      raw = JSON.parse(input) as unknown;
    } catch {
      return {
        ok: false,
        message: "文件不是合法的 JSON。",
        issues: ["无法解析文件内容。"],
      };
    }
  } else {
    raw = input;
  }

  const parsed = omidocSchema.safeParse(raw);

  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "(根)"}：${issue.message}`,
    );

    return {
      ok: false,
      message: `文件格式不符合 ${OMIDOC_SCHEMA} 规范。`,
      issues,
    };
  }

  return { ok: true, document: parsed.data };
}

/** `parseOmidoc` 的别名，语义上对应导出/反序列化。 */
export function deserializeOmidoc(input: string | unknown): OmidocParseResult {
  return parseOmidoc(input);
}

/** 加密导出的 PBKDF2 迭代次数与派生参数（格式固定值，不随文件变化）。 */
export const OMIDOC_KDF_ITERATIONS = 210_000 as const;
export const OMIDOC_KDF_ALGORITHM = "PBKDF2-SHA256" as const;
export const OMIDOC_CIPHER_ALGORITHM = "AES-256-GCM" as const;

/** 加密导出用的随机参数长度（字节）。 */
const OMIDOC_SALT_BYTES = 16;
const OMIDOC_IV_BYTES = 12;
const OMIDOC_SECRET_KEY_BYTES = 32;

/** 加密导出所需的身份凭据：派生密钥绑定 `normalize(adminUsername) + ":" + secretKey`。 */
export type OmidocEncryptionCredentials = {
  adminUsername: string;
  secretKey: string;
};

/** 加密信封：与明文文档共用 `schema`，用 `encrypted: true` 区分。 */
export type OmidocEncryptedEnvelope = {
  schema: typeof OMIDOC_SCHEMA;
  encrypted: true;
  kdf: {
    alg: typeof OMIDOC_KDF_ALGORITHM;
    iterations: typeof OMIDOC_KDF_ITERATIONS;
    salt: string;
  };
  cipher: {
    alg: typeof OMIDOC_CIPHER_ALGORITHM;
    iv: string;
    ciphertext: string;
  };
};

const base64Schema = z
  .string()
  .min(1, "不能为空。")
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, "必须是合法的 Base64 字符串。");

const omidocEncryptedEnvelopeSchema = z.object({
  schema: z.literal(OMIDOC_SCHEMA),
  encrypted: z.literal(true),
  kdf: z.object({
    alg: z.literal(OMIDOC_KDF_ALGORITHM),
    iterations: z.literal(OMIDOC_KDF_ITERATIONS),
    salt: base64Schema.refine(
      (value) => decodeBase64(value)?.byteLength === OMIDOC_SALT_BYTES,
      { message: "salt 长度不正确。" },
    ),
  }),
  cipher: z.object({
    alg: z.literal(OMIDOC_CIPHER_ALGORITHM),
    iv: base64Schema.refine(
      (value) => decodeBase64(value)?.byteLength === OMIDOC_IV_BYTES,
      { message: "iv 长度不正确。" },
    ),
    ciphertext: base64Schema,
  }),
});

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] ?? 0);
  }
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    return null;
  }

  try {
    const binary = atob(value);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** 管理员用户名的规范化口径：去首尾空白、Unicode NFKC、统一小写。 */
function normalizeAdminUsername(value: string): string {
  return value.trim().normalize("NFKC").toLowerCase();
}

async function deriveOmidocKey(
  credentials: OmidocEncryptionCredentials,
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const password = `${normalizeAdminUsername(credentials.adminUsername)}:${credentials.secretKey}`;
  const material = await globalThis.crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: OMIDOC_KDF_ITERATIONS,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function parseInput(input: string | unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof input !== "string") return { ok: true, value: input };

  try {
    return { ok: true, value: JSON.parse(input) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * 判断输入是否为加密的 `.omidoc` 文件（字符串或已解析对象）。
 *
 * 只认信封标记 `schema === "omini.doc/v1"` 且 `encrypted === true`，不校验密文完整性；
 * 完整性在 `decryptOmidoc` 解密时由 AES-GCM 认证标签校验。
 */
export function isEncryptedOmidoc(input: string | unknown): boolean {
  const parsed = parseInput(input);
  if (!parsed.ok) return false;

  const value = parsed.value;
  if (!isPlainObject(value)) return false;

  return value.schema === OMIDOC_SCHEMA && value.encrypted === true;
}

/** 生成一个新的随机密钥（32 字节，Base64URL 无填充），供加密导出时展示给管理员保存。 */
export function generateOmidocSecretKey(): string {
  return bytesToBase64(randomBytes(OMIDOC_SECRET_KEY_BYTES))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/**
 * 把文档加密序列化为 `.omidoc` 文件文本。
 *
 * 使用 Web Crypto（浏览器与 Node 24 通用）：PBKDF2-SHA256 派生 256 位密钥，
 * AES-256-GCM 加密明文信封，GCM 认证标签附在密文末尾。密钥绑定
 * `normalize(adminUsername) + ":" + secretKey`，更换用户名或密钥都无法解密。
 */
export async function encryptOmidoc(
  doc: OmidocSerializeInput,
  credentials: OmidocEncryptionCredentials,
): Promise<string> {
  if (normalizeAdminUsername(credentials.adminUsername) === "") {
    throw new Error("加密导出需要管理员用户名。");
  }
  if (credentials.secretKey === "") {
    throw new Error("加密导出需要密钥。");
  }

  const plaintext = JSON.stringify(createOmidoc(doc));
  const salt = randomBytes(OMIDOC_SALT_BYTES);
  const iv = randomBytes(OMIDOC_IV_BYTES);
  const key = await deriveOmidocKey(credentials, salt);
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    textEncoder.encode(plaintext),
  );

  const envelope: OmidocEncryptedEnvelope = {
    schema: OMIDOC_SCHEMA,
    encrypted: true,
    kdf: {
      alg: OMIDOC_KDF_ALGORITHM,
      iterations: OMIDOC_KDF_ITERATIONS,
      salt: bytesToBase64(salt),
    },
    cipher: {
      alg: OMIDOC_CIPHER_ALGORITHM,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    },
  };

  return JSON.stringify(envelope, null, 2);
}

/**
 * 解密并校验加密的 `.omidoc` 文件；明文文件直接按 `parseOmidoc` 处理。
 *
 * 用户名或密钥错误与密文被篡改在 GCM 下表现为同一种认证失败，统一返回明确的
 * 中文错误信息，不抛异常。
 */
export async function decryptOmidoc(
  input: string | unknown,
  credentials: OmidocEncryptionCredentials,
): Promise<OmidocParseResult> {
  const parsedInput = parseInput(input);
  if (!parsedInput.ok) {
    return {
      ok: false,
      message: "文件不是合法的 JSON。",
      issues: ["无法解析文件内容。"],
    };
  }

  const raw = parsedInput.value;
  if (!isEncryptedOmidoc(raw)) return parseOmidoc(raw);

  const envelope = omidocEncryptedEnvelopeSchema.safeParse(raw);
  if (!envelope.success) {
    const issues = envelope.error.issues.map(
      (issue) => `${issue.path.join(".") || "(根)"}：${issue.message}`,
    );
    return {
      ok: false,
      message: `加密文件格式不符合 ${OMIDOC_SCHEMA} 规范。`,
      issues,
    };
  }

  if (
    normalizeAdminUsername(credentials.adminUsername) === "" ||
    credentials.secretKey === ""
  ) {
    return {
      ok: false,
      message: "解密需要管理员用户名和密钥。",
      issues: ["管理员用户名或密钥为空。"],
    };
  }

  const salt = decodeBase64(envelope.data.kdf.salt);
  const iv = decodeBase64(envelope.data.cipher.iv);
  const ciphertext = decodeBase64(envelope.data.cipher.ciphertext);
  if (salt === null || iv === null || ciphertext === null) {
    return {
      ok: false,
      message: "加密文件格式不符合规范。",
      issues: ["Base64 字段无法解码。"],
    };
  }

  let plaintext: string;
  try {
    const key = await deriveOmidocKey(credentials, salt);
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext,
    );
    plaintext = textDecoder.decode(decrypted);
  } catch {
    return {
      ok: false,
      message: "解密失败：管理员用户名或密钥不正确，或文件已被篡改。",
      issues: ["AES-GCM 认证失败，无法还原文件内容。"],
    };
  }

  return parseOmidoc(plaintext);
}

/* 图片地址：扫描与批量替换。 */

/**
 * 判断地址是否为待转存的外链图片地址。
 *
 * 判据为绝对 `http(s)` 地址；站内 `/uploads/...`、`data:`、`blob:` 均排除。
 */
export function isExternalImageUrl(value: string): boolean {
  const trimmed = value.trim();

  if (!/^https?:\/\//i.test(trimmed)) return false;

  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname !== ""
    );
  } catch {
    return false;
  }
}

/**
 * 遍历 JSON 树，按文档顺序访问每个对象。
 *
 * `images` 数组中的元素亦会被访问，因其不含 `type: "image"` 标记而不会重复收集。
 * 带环对象由 `seen` 拦截，递归深度设上限。
 */
function visitObjects(
  value: unknown,
  visitor: (record: Record<string, unknown>) => void,
  depth = 0,
  seen: WeakSet<object> = new WeakSet<object>(),
): void {
  if (depth > MAX_SCAN_DEPTH) return;

  if (Array.isArray(value)) {
    for (const item of value) visitObjects(item, visitor, depth + 1, seen);
    return;
  }

  if (!isPlainObject(value)) return;
  if (seen.has(value)) return;
  seen.add(value);

  visitor(value);

  for (const key of Object.keys(value)) {
    visitObjects(value[key], visitor, depth + 1, seen);
  }
}

function addUrlIfExternal(out: string[], seen: Set<string>, raw: unknown): void {
  if (typeof raw !== "string") return;

  const candidate = raw.trim();
  if (!isExternalImageUrl(candidate)) return;
  if (seen.has(candidate)) return;

  seen.add(candidate);
  out.push(candidate);
}

/**
 * 扫描 Lexical JSON 中所有外链图片 URL（image 与 gallery 节点）。
 *
 * - `image` 节点：`src`
 * - `gallery` 节点：`images[].url`
 *
 * 返回去重后的地址列表，顺序为文档中首次出现的顺序。输入可以是对象，也可以是
 * 存储的 JSON 字符串（解析失败返回空数组）。
 */
export function extractExternalImageUrls(input: unknown): string[] {
  let content: unknown = input;

  if (typeof input === "string") {
    try {
      content = JSON.parse(input) as unknown;
    } catch {
      return [];
    }
  }

  const found: string[] = [];
  const seen = new Set<string>();

  visitObjects(content, (record) => {
    if (record.type === "image") {
      addUrlIfExternal(found, seen, record.src);
      return;
    }

    if (record.type === "gallery" && Array.isArray(record.images)) {
      for (const image of record.images) {
        if (isPlainObject(image)) addUrlIfExternal(found, seen, image.url);
      }
    }
  });

  return found;
}

/** 图片 URL 映射：旧外链对应站内新地址。支持 `Map` 与普通对象两种形态。 */
export type ImageUrlMapping =
  | ReadonlyMap<string, string>
  | Readonly<Record<string, string>>;

function isReadonlyMap(
  mapping: ImageUrlMapping,
): mapping is ReadonlyMap<string, string> {
  // 两种形态的判别靠运行期是否带 get 方法；断言只用于读取该方法是否存在。
  return typeof (mapping as { get?: unknown }).get === "function";
}

function lookupReplacement(
  mapping: ImageUrlMapping,
  rawUrl: string,
): string | null {
  const candidates = [rawUrl];
  const trimmed = rawUrl.trim();
  if (trimmed !== rawUrl) candidates.push(trimmed);

  for (const candidate of candidates) {
    const next = isReadonlyMap(mapping)
      ? mapping.get(candidate)
      : Object.prototype.hasOwnProperty.call(mapping, candidate)
        ? mapping[candidate]
        : undefined;

    if (typeof next === "string" && next.trim() !== "") {
      return next.trim();
    }
  }

  return null;
}

function cloneReplacing(
  value: unknown,
  mapping: ImageUrlMapping,
  depth = 0,
): unknown {
  if (depth > MAX_SCAN_DEPTH) return value;

  if (Array.isArray(value)) {
    return value.map((item) => cloneReplacing(item, mapping, depth + 1));
  }

  if (!isPlainObject(value)) return value;

  const type = value.type;
  const out: Record<string, unknown> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (type === "image" && key === "src" && typeof entry === "string") {
      out[key] = lookupReplacement(mapping, entry) ?? entry;
      continue;
    }

    if (type === "gallery" && key === "images" && Array.isArray(entry)) {
      out[key] = entry.map((image) => {
        if (!isPlainObject(image)) return cloneReplacing(image, mapping, depth + 1);

        const next: Record<string, unknown> = {};
        for (const [imageKey, imageValue] of Object.entries(image)) {
          if (imageKey === "url" && typeof imageValue === "string") {
            next[imageKey] = lookupReplacement(mapping, imageValue) ?? imageValue;
          } else {
            next[imageKey] = cloneReplacing(imageValue, mapping, depth + 1);
          }
        }
        return next;
      });
      continue;
    }

    out[key] = cloneReplacing(entry, mapping, depth + 1);
  }

  return out;
}

/**
 * 按映射表批量替换 Lexical JSON 中的图片地址，返回新对象，不修改入参。
 *
 * 只改 `image.src` 与 `gallery.images[].url`——其它字段（包括未知节点属性、`$`
 * NodeState）完整保留。映射里找不到的地址保持原样；映射值为空串时视为无效，不替换。
 */
export function replaceImageUrls<T extends LexicalSerializedState>(
  content: T,
  mapping: ImageUrlMapping,
): T {
  // 克隆过程逐层保留原对象的形状，只替换字符串字段，输出与入参同型。
  return cloneReplacing(content, mapping) as T;
}
