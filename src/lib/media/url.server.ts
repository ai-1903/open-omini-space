import "server-only";

import { getSiteConfig } from "@/lib/site-settings";

import { mediaUrl } from "./url";

/**
 * 服务端使用：按站点域名设置把相对媒体地址解析成完整地址。
 *
 * 上传动作与站内资源动作统一走本函数，保证返回客户端完整地址；库内值仍为相对
 * 路径，删除、查重等按路径工作的逻辑不受影响。
 */
export async function mediaUrlForSite(
  value: string | null | undefined,
): Promise<string> {
  const config = await getSiteConfig();
  return mediaUrl(value, config.url);
}
