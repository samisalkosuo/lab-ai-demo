import { notFound } from "next/navigation";
import {
  getKnowledgeBaseConfig,
  knowledgeBaseConfigFromApi,
  KNOWLEDGE_BASES,
} from "@/lib/knowledge-bases/types";
import { listKnowledgeBases } from "@/lib/ingestion/client";
import { auth } from "@/auth";
import { DocumentsWithChat } from "@/components/documents/DocumentsWithChat";

interface Props {
  params: Promise<{ slug: string }>;
}

export default async function KnowledgeBasePage({ params }: Props) {
  const { slug } = await params;

  // 1. Try the static seeded config first
  let config = getKnowledgeBaseConfig(slug);

  // 2. Fall back to the ingestion backend directly for custom (non-seeded) KBs.
  //    Do NOT self-call /api/knowledge-bases — server components must not make
  //    HTTP requests back to their own Next.js app routes.
  if (!config) {
    try {
      const session = await auth();
      const username = session?.user?.name ?? undefined;
      const kbs = await listKnowledgeBases({ user: username });
      const found = kbs.find((kb) => kb.slug === slug);
      if (found) {
        config = knowledgeBaseConfigFromApi(found);
      }
    } catch {
      // Ingestion API unreachable — fall through to notFound()
    }
  }

  if (!config) notFound();

  return <DocumentsWithChat config={config} />;
}

export function generateStaticParams() {
  return KNOWLEDGE_BASES.map((kb) => ({ slug: kb.slug }));
}
