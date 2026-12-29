"use client";

import { useTranslations } from "next-intl";
import { Search, InProgress, Checkmark } from "@carbon/icons-react";
import { Tag } from "@carbon/react";
import type { RagChatMessage } from "./useRagChat";

// ─── Scope badge ──────────────────────────────────────────────────────────────

/** Shows what the chat is searching, e.g. "Building Inspections · Municipality: Ranua". */
export function ScopeBadge({ label, className }: { label: string; className?: string }) {
  const t = useTranslations("rag");
  return (
    <Tag
      type="blue"
      title={t("searchingScopeTooltip", { label })}
      className={className}
      style={{ maxWidth: "100%", whiteSpace: "normal" }}
    >
      <Search size={12} style={{ marginRight: "0.25rem" }} aria-hidden="true" />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
    </Tag>
  );
}

// ─── Step indicator ───────────────────────────────────────────────────────────

/**
 * Pipeline progress for one assistant answer. While streaming, the last seen
 * step is "current" (spinner); earlier steps and all steps of a finished
 * answer show a check mark.
 */
export function StepIndicator({ message }: { message: RagChatMessage }) {
  const t = useTranslations("rag");
  const steps = message.steps ?? [];
  if (steps.length === 0) {
    return message.status === "streaming" ? (
      <p style={{ display: "flex", alignItems: "center", gap: "0.375rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
        <InProgress size={12} /> {t("starting")}
      </p>
    ) : null;
  }

  // Collapse repeated steps to the latest occurrence.
  const unique = steps.filter((s, i) => steps.findIndex((x) => x.step === s.step) === i);
  const streaming = message.status === "streaming";

  return (
    <ol style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem 0.25rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)", listStyle: "none", padding: 0, margin: 0 }}>
      {unique.map((s, i) => {
        const current = streaming && i === unique.length - 1;
        const found =
          s.step === "searching" && message.sources
            ? ` · ${t("stepFound", { count: message.sources.length })}`
            : s.step === "reading" && message.analysis
              ? ` · ${t("stepReadingInfo", {
                  count: message.analysis.read,
                  detail:
                    message.analysis.detail === "full"
                      ? t("analysisDetailFull")
                      : t("analysisDetailSummary"),
                })}`
              : "";
        return (
          <li key={s.step} style={{ display: "flex", alignItems: "center", gap: "0.25rem" }} title={s.detail}>
            {current ? (
              <InProgress size={12} />
            ) : (
              <Checkmark size={12} />
            )}
            <span style={current ? { color: "var(--cds-text-primary)" } : undefined}>
              {t(`steps.${s.step}` as Parameters<typeof t>[0])}
              {found}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
