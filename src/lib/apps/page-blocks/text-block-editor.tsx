import { RichTextEditor } from "@/components/editor/rich-text-editor";

import type { PageTextBlock } from "./contract";

export function TextBlockEditor({
  block,
  onChange,
}: {
  block: PageTextBlock;
  onChange: (next: PageTextBlock) => void;
}) {
  return (
    <RichTextEditor
      value={block.content}
      onChange={(content) => onChange({ ...block, content })}
      placeholder="在此撰写块内容"
      ariaLabel="正文块"
      heightClassName="min-h-56"
    />
  );
}
