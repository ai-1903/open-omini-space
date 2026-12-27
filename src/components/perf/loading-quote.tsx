import { Suspense } from "react";

import { FullscreenLoader } from "@/components/perf/brand-loader";
import { listRecentPublishedQuotes } from "@/lib/live-text/service";
import { DEFAULT_QUOTE_MAX_LENGTH } from "@/lib/settings/loading";
import { getCommittedSettingValue } from "@/lib/services/settings";

const POOL_SIZE = 60;

async function getLoadingQuote() {
  try {
    const maxLength = await getCommittedSettingValue(
      "appearance.loadingQuoteMaxLength",
      DEFAULT_QUOTE_MAX_LENGTH,
    );
    const rows = await listRecentPublishedQuotes(POOL_SIZE);
    const short = rows.filter((row) => [...row.content].length <= maxLength);
    return short[Math.floor(Math.random() * short.length)] ?? null;
  } catch {
    // 取句失败时继续显示基础加载动画。
    console.warn("[loading-quote] Unable to load a published quote.");
    return null;
  }
}

export function PageLoading({ label }: { label?: string }) {
  return (
    <Suspense fallback={<FullscreenLoader label={label} />}>
      <QuoteLoader label={label} />
    </Suspense>
  );
}

async function QuoteLoader({ label }: { label?: string }) {
  const quote = await getLoadingQuote();
  return <FullscreenLoader quote={quote} label={label} />;
}
