import { Markdown } from "@/components/markdown";
import { Card, CardContent } from "@/components/ui/card";
import { getLegalDocument, type LegalDocumentId } from "@/lib/legal/documents";

export async function LegalPanel({ document: id }: { document: LegalDocumentId }) {
  const { document } = await getLegalDocument(id);
  if (!document) return null;

  return (
    <Card>
      <CardContent className="space-y-4 py-6">
        <h2 className="text-lg font-semibold">{document.title}</h2>
        <Markdown content={document.body} />
      </CardContent>
    </Card>
  );
}
