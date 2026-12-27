import type { UpdateChannel } from "@/lib/update/channels";

/**
 * 更新通道选择界面（桌面 Modal / 移动子页）的统一文案。
 * 键仍是现有通道键，不改协议与写库值。
 */
export const UPDATE_CHANNEL_UI_LABELS: Record<UpdateChannel, string> = {
  stable: "关闭",
  developer: "Developer Beta",
  public_beta: "Public Beta",
};

export const UPDATE_CHANNEL_UI_TITLE = "Beta 版更新";
export const UPDATE_CHANNEL_UI_DESCRIPTION = "获取 Omini Space 的 Beta 版更新。";
