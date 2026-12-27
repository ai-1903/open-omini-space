import { fail, ok } from "@/lib/errors";
import { fetchLinkCard } from "@/lib/link-card/fetch";
import { isReferencedByPublishedContent } from "@/lib/services/published-content-references";

const MAX_URL_LENGTH = 2048;

// 抓取前须确认本站已发布正文引用了该地址。
export async function GET(request: Request): Promise<Response> {
  const target = new URL(request.url).searchParams.get("url") ?? "";

  if (target === "" || target.length > MAX_URL_LENGTH) {
    return notFound();
  }

  if (!(await isReferencedByPublishedContent(target))) {
    return notFound();
  }

  const card = await fetchLinkCard(target);
  if (!card) return notFound();

  return Response.json(ok(card), {
    headers: {
      "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}

function notFound(): Response {
  return Response.json(fail("NOT_FOUND", "无法获取此地址的卡片。"), {
    status: 404,
    headers: { "cache-control": "no-store" },
  });
}
