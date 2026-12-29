"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { StatCard } from "@/components/charts/StatCard";
import { BarChartCard } from "@/components/charts/BarChartCard";
import { PieChartCard } from "@/components/charts/PieChartCard";
import { SkeletonPlaceholder } from "@carbon/react";
import {
  countByFileType,
  countByKnowledgeBase,
  docsInKnowledgeBases,
  storageByKnowledgeBase,
  totalFileSize,
} from "@/lib/documents/stats";
import { useKnowledgeBases } from "@/lib/knowledge-bases/useKnowledgeBases";
import type { Document } from "@/lib/documents/types";

function formatStorage(bytes: number, format: ReturnType<typeof useFormatter>): string {
  if (bytes <= 0) return `${format.number(0)} MB`;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${format.number(gb, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${format.number(mb, { maximumFractionDigits: mb >= 10 ? 0 : 1 })} MB`;
}

async function fetchAll(): Promise<Document[]> {
  const res = await fetch(`/api/documents`);
  if (!res.ok) return [];
  return res.json();
}

export default function StatsPage() {
  const t = useTranslations("stats");
  const format = useFormatter();
  const { knowledgeBases, loading: kbLoading } = useKnowledgeBases();
  const [docs, setDocs] = useState<Document[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);

  useEffect(() => {
    fetchAll().then(setDocs).finally(() => setDocsLoading(false));
  }, []);

  if (kbLoading || docsLoading) {
    return (
      <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <SkeletonPlaceholder style={{ height: "2rem", width: "10rem" }} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "1rem" }}>
          {Array.from({ length: 3 }).map((_, i) => <SkeletonPlaceholder key={i} style={{ height: "6rem", width: "100%" }} />)}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "1rem" }}>
          {Array.from({ length: 4 }).map((_, i) => <SkeletonPlaceholder key={i} style={{ height: "18rem", width: "100%" }} />)}
        </div>
      </div>
    );
  }

  const scopedDocs = docsInKnowledgeBases(docs, knowledgeBases);
  const totalBytes = totalFileSize(scopedDocs);
  const kbDocsData = countByKnowledgeBase(docs, knowledgeBases);
  const kbStorageData = storageByKnowledgeBase(docs, knowledgeBases);
  const fileTypeData = countByFileType(docs, knowledgeBases, t("unknown"));

  return (
    <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <div>
        <h2 className="cds--productive-heading-04">{t("overviewTitle")}</h2>
        <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.25rem" }}>{t("overviewDescription")}</p>
      </div>

      {/* Stat cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "1rem" }}>
        <StatCard label={t("totalDocuments")} value={format.number(scopedDocs.length)} />
        <StatCard label={t("knowledgeBases")} value={format.number(knowledgeBases.length)} />
        <StatCard label={t("totalStorage")} value={formatStorage(totalBytes, format)} />
      </div>

      {/* Charts */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "1rem" }}>
        <BarChartCard title={t("docsByKnowledgeBase")} data={kbDocsData} />
        <PieChartCard title={t("knowledgeBaseDistribution")} data={kbDocsData} />
        <BarChartCard
          title={t("storageByKnowledgeBase")}
          data={kbStorageData}
          valueLabel={t("storageUnit")}
        />
        <PieChartCard title={t("fileTypes")} data={fileTypeData} />
      </div>
    </div>
  );
}
