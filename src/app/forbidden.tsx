import type { Metadata } from "next";

import { noindexRobots } from "@/lib/seo/indexable";

export const metadata: Metadata = {
  title: "无权访问",
  robots: noindexRobots(),
};

export default function Forbidden() {
  return (
    <main className="grid min-h-screen place-content-center gap-2 px-6 text-center">
      <h1 className="text-2xl font-semibold">无权访问</h1>
      <p className="text-muted-foreground">你没有访问此页面的权限。</p>
    </main>
  );
}
