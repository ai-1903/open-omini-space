import type { ReactNode } from "react";

export type LiveTextMessageView = {
  id: string;
  speaker: string;
  avatarUrl: string | null;
  align: "left" | "right";
  kind: "text" | "img";
  content: string;
};

// Markdown 在服务端渲染，对话使用结构化数据。
export type LiveTextPartView =
  | { kind: "markdown"; node: ReactNode }
  | { kind: "chat"; messages: LiveTextMessageView[] };

export type LiveTextDetailView = {
  content: string;
  publishedAt: string | null;
  source: string | null;
  author: string | null;
  authorAvatarUrl: string | null;
  parts: LiveTextPartView[];
  tailImageUrl: string | null;
};
