import type { Metadata } from "next";

import type { LiveTextDraft } from "@/components/dashboard/live-text-editor";
import { LiveTextTable } from "@/components/dashboard/live-text-table";
import {
  getLiveTextForAdmin,
  listLiveTextsForAdmin,
} from "@/lib/live-text/service";

export const metadata: Metadata = { title: "一言 · Live Text" };

/**
 * 一言的列表。
 *
 * ⚠️ **含草稿** —— 这一页读的是 `listLiveTextsForAdmin()`，不是契约层那两个集合
 * （它们带着公开可见性，查不到草稿）。后台要看的就是全部。
 */
export default async function LiveTextListPage() {
  const texts = await listLiveTextsForAdmin();

  /*
    列表页同时把每条详情草稿取好，供「编辑」在列表下方就地展开。
    一言是个人站的小集合（几十条以内），此处的有界 N+1 与旅闻列表同一取舍；
    每条的详情只在点「编辑」时才用得到，但后台页面本来就要秒开表单。
  */
  const entries = await Promise.all(
    texts.map(async (text) => {
      const detail = await getLiveTextForAdmin(text.id);

      return detail === null
        ? null
        : ([text.id, toDraft(detail)] as const);
    }),
  );

  const drafts = Object.fromEntries(
    entries.filter((entry): entry is readonly [string, LiveTextDraft] => entry !== null),
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div>
        <h1 className="text-xl font-medium">一言</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          共 {texts.length} 条。新建与编辑都在列表下方展开；独立编辑页仍可按地址访问。
        </p>
      </div>

      <LiveTextTable texts={texts} drafts={drafts} />
    </div>
  );
}

/** 后台详情转成编辑器草稿；与 `/texts/[id]` 页里的映射同一形状。 */
function toDraft(detail: {
  text: {
    content: string;
    status: LiveTextDraft["status"];
    source: string | null;
    author: string | null;
    authorAvatarUrl: string | null;
    defaultAvatarUrl: string | null;
    tailImageUrl: string | null;
    sortOrder: number;
  };
  speakers: Array<{
    id: string;
    name: string;
    avatarUrl: string | null;
    isSender: boolean;
  }>;
  parts: Array<{
    kind: "markdown" | "chat";
    content: string;
    messages: Array<{
      speakerId: string | null;
      kind: "text" | "img";
      content: string;
    }>;
  }>;
}): LiveTextDraft {
  return {
    content: detail.text.content,
    status: detail.text.status,
    source: detail.text.source ?? "",
    author: detail.text.author ?? "",
    authorAvatarUrl: detail.text.authorAvatarUrl ?? "",
    defaultAvatarUrl: detail.text.defaultAvatarUrl ?? "",
    tailImageUrl: detail.text.tailImageUrl ?? "",
    sortOrder: detail.text.sortOrder,
    speakers: detail.speakers.map((speaker) => ({
      key: speaker.id,
      name: speaker.name,
      avatarUrl: speaker.avatarUrl ?? "",
      isSender: speaker.isSender,
    })),
    parts: detail.parts.map((part) => ({
      kind: part.kind,
      content: part.content,
      messages: part.messages.map((message) => ({
        speakerKey: message.speakerId,
        kind: message.kind,
        content: message.content,
      })),
    })),
  };
}
