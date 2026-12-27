import type { Metadata } from "next";
import type { ReactNode } from "react";

import { noindexRobots } from "@/lib/seo/indexable";

export const metadata: Metadata = {
  robots: noindexRobots(),
};

export default function PrivateLayout({ children }: { children: ReactNode }) {
  return children;
}
