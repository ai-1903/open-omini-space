import type { Metadata } from "next";
import { notFound } from "next/navigation";

import {
  EMPTY_DRAFT,
  LiveTextEditor,
  type LiveTextDraft,
} from "@/components/dashboard/live-text-editor";
import { getLiveTextForAdmin } from "@/lib/live-text/service";

export const metadata: Metadata = { title: "编辑一言 · Live Text" };

/** 新建走的那一个 id。⚠️ 它不能与 uuid 撞 —— 这一点由 uuid 的形状保证。 */
const NEW_ID = "new";

/**
 * 一条一言的编辑器。
 *
 * ⚠️ **它读的是 `getLiveTextForAdmin()`，含草稿**，与契约层那两个集合不同 ——
 * 后台编辑的正是还没发布的那些。
 *
 * 📌 新建与编辑是**同一页**，只是 `id` 为 `new` 时不给初值。分成两页会让「新建」
 * 那一半迟早与「编辑」那一半长出不同的字段。保存成功之后由编辑器自己 `replace`
 * 到这个 id 上，所以再点一次保存不会又建一条。
 */
export default async function LiveTextEditPage(props: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await props.params;

  if (id === NEW_ID) {
    return (
      <Shell title="新建一言">
        <LiveTextEditor id={null} initial={EMPTY_DRAFT} />
      </Shell>
    );
  }

  const data = await getLiveTextForAdmin(id);

  if (!data) notFound();

  /*
    ⚠️ 已有数据的 `speakerId` **直接当草稿里的键用**。服务端那个键只承诺
    「在本次提交里唯一」，而库里出来的 id 天然唯一。新加的对话人另发一个临时键，
    两者不会撞。
  */
  const draft: LiveTextDraft = {
    content: data.text.content,
    status: data.text.status,
    source: data.text.source ?? "",
    author: data.text.author ?? "",
    authorAvatarUrl: data.text.authorAvatarUrl ?? "",
    defaultAvatarUrl: data.text.defaultAvatarUrl ?? "",
    tailImageUrl: data.text.tailImageUrl ?? "",
    sortOrder: data.text.sortOrder,
    speakers: data.speakers.map((speaker) => ({
      key: speaker.id,
      name: speaker.name,
      avatarUrl: speaker.avatarUrl ?? "",
      isSender: speaker.isSender,
    })),
    parts: data.parts.map((part) => ({
      kind: part.kind,
      content: part.content,
      messages: part.messages.map((message) => ({
        speakerKey: message.speakerId,
        kind: message.kind,
        content: message.content,
      })),
    })),
  };

  return (
    <Shell title="编辑一言">
      <LiveTextEditor id={id} initial={draft} />
    </Shell>
  );
}

function Shell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <h1 className="text-xl font-medium">{title}</h1>
      {children}
    </div>
  );
}
