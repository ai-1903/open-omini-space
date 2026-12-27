import "server-only";

import { sql } from "drizzle-orm";
import { essays } from "./schema";

// 与 passwordVersion 一致，取 SHA-256 的前 12 字节并编码为 base64url。
// 仅验密操作读取完整的 privatePasswordHash。
export const essayPasswordVersion = sql<string | null>`
  translate(left(encode(sha256(convert_to(${essays.privatePasswordHash}, 'UTF8')), 'base64'), 16), '+/', '-_')
`;
