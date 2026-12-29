import { notFound } from "next/navigation";
import {
  getKnowledgeBaseConfig,
  knowledgeBaseConfigFromApi,
} from "@/lib/knowledge-bases/types";
import { listKnowledgeBases } from "@/lib/ingestion/client";
import { KnowledgeBaseStatsClient } from "./StatsClient";

interface Props {
  params: Promise<{ slug: string }>;
}

export default async function KnowledgeBaseStatsPage({ params }: Props) {
  const { slug } = await params;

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

  return <KnowledgeBaseStatsClient config={config} />;
}
