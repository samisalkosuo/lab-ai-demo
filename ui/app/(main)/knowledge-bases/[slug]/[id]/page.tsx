import { notFound } from "next/navigation";
import { DocumentDetail } from "@/components/documents/DocumentDetail";
import {
  getKnowledgeBaseConfig,
  knowledgeBaseConfigFromApi,
} from "@/lib/knowledge-bases/types";
import { listDocuments, listKnowledgeBases, getDocumentFileUrl } from "@/lib/ingestion/client";
import type { Document } from "@/lib/documents/types";

interface Props {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ chunk?: string | string[] }>;
}

export default async function KnowledgeBaseDocumentDetailPage({ params, searchParams }: Props) {
  const { slug, id } = await params;
  const { chunk } = await searchParams;
  const initialChunkId = Array.isArray(chunk) ? chunk[0] : chunk;

  // Try static seeded config first, then fall back to ingestion API for custom KBs
  let config = getKnowledgeBaseConfig(slug);
  if (!config) {
    try {
      const kbs = await listKnowledgeBases();
      const found = kbs.find((kb) => kb.slug === slug);
      if (found) config = knowledgeBaseConfigFromApi(found);
    } catch {
      // Ingestion API unreachable — fall through to notFound()
    }
  }
  if (!config) notFound();

  let doc: Document | undefined;
  try {
    const docs = await listDocuments();
    doc = docs.find((d) => d.document_id === id);
  } catch {
    // handled below
  }

  if (!doc) notFound();

  const fileUrl = getDocumentFileUrl(id);

  return (
    <div style={{ padding: "1.5rem" }}>
      <DocumentDetail doc={doc} config={config} fileUrl={fileUrl} initialChunkId={initialChunkId} />
    </div>
  );
}
