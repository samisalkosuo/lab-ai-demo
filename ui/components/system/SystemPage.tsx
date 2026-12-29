"use client";

import { useEffect, useState } from "react";
import { useTranslations, useFormatter } from "next-intl";
import {
  Chip,
  DataBase,
  CheckmarkFilled,
  WarningAlt,
  Renew,
  Book,
  Building,
  Stethoscope,
  FolderDetails,
  Group,
  Car,
  Document,
  TrashCan,
} from "@carbon/icons-react";
import { Tile, SkeletonText, Tag, Button } from "@carbon/react";
import { useModelSelector } from "@/lib/context/ModelContext";
import { useKnowledgeBases } from "@/lib/knowledge-bases/useKnowledgeBases";
import { DeleteKnowledgeBaseDialog } from "@/components/knowledge-bases/DeleteKnowledgeBaseDialog";
import type { KnowledgeBase } from "@/lib/ingestion/client";
import type { ModelInfo } from "@/lib/llm/types";

// ─── Types ─────────────────────────────────────────────────────────────────────

interface LLMInfo {
  provider: string;
  url: string;
  supportsModelListing: boolean;
}

interface SystemData {
  ingestionApiUrl: string;
  llm: LLMInfo;
}

interface HealthData {
  status: string;
  db: string;
  embedding_provider: string;
  llm_provider: string;
}

// ─── Sub-components ─────────────────────────────────────────────────────────────

function InfoRow({ label, value }: { label: string; value?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem", padding: "0.5rem 0", borderBottom: "1px solid var(--cds-border-subtle)" }}>
      <span style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)", flexShrink: 0 }}>{label}</span>
      <span style={{ fontSize: "0.875rem", textAlign: "right", wordBreak: "break-all", fontFamily: "monospace" }}>
        {value || <span style={{ color: "var(--cds-text-secondary)", fontFamily: "inherit" }}>—</span>}
      </span>
    </div>
  );
}

function SectionSkeleton() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", padding: "0.25rem 0" }}>
      {[100, 72, 88].map((w) => (
        <div key={w} style={{ width: `${w}%` }}>
          <SkeletonText />
        </div>
      ))}
    </div>
  );
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes === 0) return "—";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(0)} MB`;
}

function ModelRow({ m }: { m: ModelInfo }) {
  const t = useTranslations("system");
  const fmt = useFormatter();

  const expiresLabel = m.expiresAt
    ? t("expiresAt", {
        value: fmt.dateTime(new Date(m.expiresAt), {
          dateStyle: "short",
          timeStyle: "short",
        }),
      })
    : undefined;

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", padding: "0.375rem 0", fontSize: "0.875rem", borderBottom: "1px solid var(--cds-border-subtle)" }}>
      <span style={{ fontFamily: "monospace", fontSize: "0.75rem", wordBreak: "break-all" }}>{m.name}</span>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexShrink: 0 }}>
        {m.loaded === true && (
          <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>{formatBytes(m.sizeVram)}</span>
        )}
        {m.loaded === true && expiresLabel && (
          <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>{expiresLabel}</span>
        )}
        <Tag type={m.loaded === true ? "green" : "cool-gray"} size="sm">
          {m.loaded === true
            ? t("modelLoaded")
            : m.loaded === false
            ? t("modelUnloaded")
            : t("modelNA")}
        </Tag>
      </div>
    </div>
  );
}

// ─── LLM Card ─────────────────────────────────────────────────────────────────

function LLMCard({ info }: { info: LLMInfo | undefined }) {
  const t = useTranslations("system");
  const { models, modelDetails, loading, refresh } = useModelSelector();
  const [refreshing, setRefreshing] = useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }

  return (
    <Tile>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "1rem" }}>
        <Chip size={16} style={{ color: "var(--cds-text-secondary)" }} />
        <h3 className="cds--productive-heading-02">{t("llm")}</h3>
        {info?.supportsModelListing && (
          <Button
            kind="secondary"
            size="sm"
            renderIcon={Renew}
            style={{ marginLeft: "auto" }}
            onClick={handleRefresh}
            disabled={refreshing || loading}
          >
            {t("refreshModels")}
          </Button>
        )}
      </div>
      {!info ? (
        <SectionSkeleton />
      ) : (
        <>
          <InfoRow label={t("provider")} value={info.provider} />
          <InfoRow label={t("baseUrl")} value={info.url} />

          {/* Model listing section */}
          <div style={{ marginTop: "1rem", paddingTop: "0.5rem" }}>
            <p style={{ fontSize: "0.75rem", fontWeight: 500, color: "var(--cds-text-secondary)", marginBottom: "0.5rem", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              {t("availableModels")}
            </p>
            {!info.supportsModelListing ? (
              <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>{t("modelListingUnavailable")}</p>
            ) : loading && models.length === 0 ? (
              <SectionSkeleton />
            ) : models.length === 0 ? (
              <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>{t("noModelsAvailable")}</p>
            ) : (
              <div>
                {modelDetails.map((m) => (
                  <ModelRow key={m.name} m={m} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </Tile>
  );
}

// ─── Knowledge Bases Card ──────────────────────────────────────────────────────

const KB_ICONS: Record<string, React.ReactNode> = {
  "building-inspection": <Building size={16} style={{ color: "var(--cds-text-secondary)" }} />,
  "doctor-visit": <Stethoscope size={16} style={{ color: "var(--cds-text-secondary)" }} />,
  "project-update": <FolderDetails size={16} style={{ color: "var(--cds-text-secondary)" }} />,
  "social-services-visit": <Group size={16} style={{ color: "var(--cds-text-secondary)" }} />,
  "traffic-incident": <Car size={16} style={{ color: "var(--cds-text-secondary)" }} />,
};

function KnowledgeBasesCard() {
  const t = useTranslations("system");
  const tk = useTranslations("knowledgeBases");
  const { knowledgeBases, loading, error, reload } = useKnowledgeBases();
  const [kbToDelete, setKbToDelete] = useState<KnowledgeBase | null>(null);

  return (
    <>
      <Tile>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "1rem" }}>
          <Book size={16} style={{ color: "var(--cds-text-secondary)" }} />
          <h3 className="cds--productive-heading-02">{t("knowledgeBasesTitle")}</h3>
        </div>
        {loading && knowledgeBases.length === 0 ? (
          <SectionSkeleton />
        ) : error && knowledgeBases.length === 0 ? (
          <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>{error}</p>
        ) : knowledgeBases.length === 0 ? (
          <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>{t("noKnowledgeBases")}</p>
        ) : (
          <div>
            {knowledgeBases.map((kb) => (
              <div
                key={kb.id || kb.slug}
                style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", padding: "0.5rem 0", borderBottom: "1px solid var(--cds-border-subtle)" }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.625rem", minWidth: 0 }}>
                  {KB_ICONS[kb.slug] ?? <Document size={16} style={{ color: "var(--cds-text-secondary)" }} />}
                  <span style={{ fontSize: "0.875rem", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{kb.name}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexShrink: 0 }}>
                  <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
                    {t("documentsCount", { count: kb.document_count ?? 0 })}
                  </span>
                  {kb.is_seeded ? (
                    <Tag type="cool-gray" size="sm">
                      {t("builtIn")}
                    </Tag>
                  ) : (
                    <Button
                      kind="ghost"
                      size="sm"
                      hasIconOnly
                      renderIcon={TrashCan}
                      iconDescription={tk("deleteKnowledgeBase")}
                      onClick={() => setKbToDelete(kb)}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Tile>

      <DeleteKnowledgeBaseDialog
        kb={kbToDelete}
        open={!!kbToDelete}
        onOpenChange={(open) => {
          if (!open) setKbToDelete(null);
        }}
        onDeleted={() => {
          reload();
          window.dispatchEvent(new CustomEvent("kb-changed"));
        }}
      />
    </>
  );
}

// ─── Main component ─────────────────────────────────────────────────────────────

export function SystemPage() {
  const t = useTranslations("system");
  const tc = useTranslations("common");
  const tSidebar = useTranslations("sidebar");
  const tHeader = useTranslations("header");

  const [system, setSystem] = useState<SystemData | null>(null);
  const [health, setHealth] = useState<HealthData | null>(null);
  const [systemError, setSystemError] = useState(false);
  const [healthError, setHealthError] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/system")
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: SystemData) => setSystem(d))
        .catch(() => setSystemError(true)),

      fetch("/api/health")
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: HealthData) => setHealth(d))
        .catch(() => setHealthError(true)),
    ]);
  }, []);

  const backendOk = !healthError && health?.status === "ok";

  return (
    <div style={{ padding: "1.5rem", maxWidth: "48rem" }}>
      {/* Page header */}
      <div style={{ marginBottom: "1.5rem" }}>
        <h1 className="cds--productive-heading-04">{tSidebar("system")}</h1>
        <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)", marginTop: "0.25rem" }}>{t("description")}</p>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        {/* ── Backend / Ingestion API ── */}
        <Tile>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "1rem" }}>
            <DataBase size={16} style={{ color: "var(--cds-text-secondary)" }} />
            <h3 className="cds--productive-heading-02">{t("backendTitle")}</h3>
            {health && (
              <span style={{ marginLeft: "auto" }}>
                {backendOk ? (
                  <Tag type="green" style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                    <CheckmarkFilled size={12} />
                    {tc("connected")}
                  </Tag>
                ) : (
                  <Tag type="red" style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                    <WarningAlt size={12} />
                    {tc("disconnected")}
                  </Tag>
                )}
              </span>
            )}
          </div>
          {systemError && healthError ? (
            <p style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>{t("failedToLoad")}</p>
          ) : (
            <>
              <InfoRow
                label={t("ingestionApiUrl")}
                value={system?.ingestionApiUrl}
              />
              {!health && !healthError && <SectionSkeleton />}
              {healthError && (
                <InfoRow label={t("health")} value={tHeader("cannotReachApi")} />
              )}
              {health && (
                <>
                  <InfoRow label={t("database")} value={health.db} />
                  <InfoRow label={t("embeddingProvider")} value={health.embedding_provider} />
                  <InfoRow label={t("llmProviderIngestion")} value={health.llm_provider} />
                </>
              )}
            </>
          )}
        </Tile>

        {/* ── LLM ── */}
        <LLMCard info={systemError ? { provider: "—", url: "—", supportsModelListing: false } : system?.llm} />

        {/* ── Knowledge Bases ── */}
        <KnowledgeBasesCard />
      </div>
    </div>
  );
}
