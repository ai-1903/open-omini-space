import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { DreamerEditorClient } from "@/components/editor/dreamer-editor-client";
import { Button } from "@/components/ui/button";
import { dashboardLoginHref } from "@/lib/auth/dashboard-routes";
import { requireEditor } from "@/lib/auth/guard";
import { noindexRobots } from "@/lib/seo/indexable";
import { getDreamerSession } from "@/lib/services/dreamer-editor-session";

export const metadata: Metadata = {
  title: "DreamerEditor",
  robots: noindexRobots(),
};

export default async function DreamerEditorPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();

  const { token } = await params;
  const auth = await requireEditor("admin");
  if (!auth.ok) {
    redirect(dashboardLoginHref(`/dreamereditor/${encodeURIComponent(token)}`));
  }

  const session = await getDreamerSession({
    token,
    adminId: auth.data.id,
  });

  if (!session.ok) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-card px-6 text-center text-foreground dark:bg-background">
        <div className="max-w-md space-y-4">
          <h1 className="text-lg font-semibold">
            {session.code === "expired" ? "编辑会话已过期" : "无法打开该编辑会话"}
          </h1>
          <p className="text-sm text-muted-foreground">{session.message}</p>
          <Button
            nativeButton={false}
            render={<Link href="/dashboard/pages" />}
          >
            返回页面管理
          </Button>
        </div>
      </main>
    );
  }

  return (
    <DreamerEditorClient
      token={token}
      initialContent={session.data.content}
      initialRevision={session.data.revision}
      expiresAt={session.data.expiresAt}
    />
  );
}
