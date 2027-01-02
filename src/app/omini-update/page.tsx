import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { Markdown } from "@/components/markdown";
import { UpdateScreenClient } from "@/components/setup/update-screen";
import { getAppearance } from "@/lib/appearance";
import { dashboardLoginHref } from "@/lib/auth/dashboard-routes";
import { requireEditor } from "@/lib/auth/guard";
import { requireInitialized } from "@/lib/auth/require-setup";
import { getLegalDocuments } from "@/lib/legal/documents";
import { noindexRobots } from "@/lib/seo/indexable";
import {
  getReleaseScreenNote,
  sanitizeUpdateNextPath,
} from "@/lib/update/release-screen";
import { APP_VERSION } from "@/lib/version";

export const metadata: Metadata = {
  title: "版本更新",
  robots: noindexRobots(),
};

export default async function OminiUpdatePage(props: {
  searchParams: Promise<{ next?: string }>;
}) {
  await connection();
  await requireInitialized();

  const auth = await requireEditor("admin");
  if (!auth.ok) redirect(dashboardLoginHref("/omini-update"));

  const { next } = await props.searchParams;
  const safeNext = sanitizeUpdateNextPath(next);
  const note = getReleaseScreenNote(APP_VERSION);

  // 当前版本未登记更新摘要时直接回到目标后台页。
  if (!note) {
    redirect(safeNext);
  }

  const [{ dashboardFont }, legal] = await Promise.all([
    getAppearance(),
    getLegalDocuments(),
  ]);

  const licenseBody = legal.cache?.documents
    .find((item) => item.id === "license")
    ?.body.trim();
  const licenseNode = licenseBody ? <Markdown content={licenseBody} /> : null;

  return (
    <div data-dashboard-font={dashboardFont}>
      <UpdateScreenClient
        note={note}
        licenseNode={licenseNode}
        nextPath={safeNext}
      />
    </div>
  );
}
