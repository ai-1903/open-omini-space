import "server-only";

export type CommunityNotice = {
  id: number;
  title: string;
  category: "system" | "marketing" | "announcement" | "event";
  body: string;
  link: string | null;
  attachments: { name: string; url: string; sizeBytes: number | null }[];
  publishedAt: string;
};

export type CommunityCloudHtmlItem = {
  id: string;
  title: string;
  html: string;
};

export type NoticesCache = {
  notices: CommunityNotice[];
  noticeHtmlItems: CommunityCloudHtmlItem[];
  bannerHtmlItems: CommunityCloudHtmlItem[];
  fetchedAt: number;
  refreshAfter: number;
};

export type NoticesFeed =
  | {
      ok: true;
      notices: CommunityNotice[];
      noticeHtmlItems: CommunityCloudHtmlItem[];
      bannerHtmlItems: CommunityCloudHtmlItem[];
      refreshAfterSeconds: number | null;
    }
  | { ok: false; message: string };

/** 社区版不接入商业云控公告链路，返回空集合。 */
export function cachedNotices(): NoticesCache | null {
  return {
    notices: [],
    noticeHtmlItems: [],
    bannerHtmlItems: [],
    fetchedAt: Date.now(),
    refreshAfter: 86_400,
  };
}

export async function checkNotices(): Promise<NoticesFeed> {
  return {
    ok: true,
    notices: [],
    noticeHtmlItems: [],
    bannerHtmlItems: [],
    refreshAfterSeconds: null,
  };
}

export async function refreshNotices(): Promise<NoticesFeed> {
  return checkNotices();
}

export async function refreshNoticesIfDue(): Promise<void> {}
