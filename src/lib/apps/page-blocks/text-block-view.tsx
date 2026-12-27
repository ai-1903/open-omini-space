import { ContentBody } from "@/components/site/content-body";

import type { PageTextBlock } from "./contract";

export function TextBlockView({ block }: { block: PageTextBlock }) {
  if (block.content.trim() === "") return null;

  return (
    <div className="reading-font">
      <ContentBody document={block.content} />
    </div>
  );
}
