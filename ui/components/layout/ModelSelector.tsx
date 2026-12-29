"use client";

import { useTranslations } from "next-intl";
import { Select, SelectItem, Tooltip } from "@carbon/react";
import { Chip } from "@carbon/icons-react";
import { useModelSelector } from "@/lib/context/ModelContext";
import { useEffect, useState } from "react";
import styles from "./Header.module.scss";

/**
 * Header model selector.
 * Shows "<provider> · <model>" in the trigger.
 * Disabled while models are loading or the list is empty.
 */
export function ModelSelector() {
  const t = useTranslations("header");
  const { models, selectedModel, setSelectedModel, loading } = useModelSelector();
  const [providerName, setProviderName] = useState<string>("");

  // Fetch provider name from /api/system once on mount (server-only config).
  useEffect(() => {
    fetch("/api/system")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.llm?.provider) setProviderName(d.llm.provider as string);
      })
      .catch(() => {});
  }, []);

  const disabled = loading || models.length === 0;

  function handleChange(value: string) {
    if (!value || value === selectedModel) return;
    setSelectedModel(value);
  }

  return (
    <Tooltip description={t("modelSelectorTooltip")} align="bottom">
      <div className={styles.pill}>
        {providerName && (
          <>
            <span className={styles.providerName}>{providerName}</span>
            <span className={styles.providerDot}>·</span>
          </>
        )}
        <Chip size={16} aria-hidden="true" />
        <Select
          id="model-selector"
          className={styles.modelSelect}
          labelText={t("modelSelectorAriaLabel")}
          hideLabel
          inline
          size="sm"
          value={selectedModel ?? ""}
          disabled={disabled}
          onChange={(e) => handleChange(e.target.value)}
        >
          {loading || models.length === 0 || !selectedModel ? (
            <SelectItem
              value=""
              text={t("modelSelectorLoading")}
              disabled
              hidden
            />
          ) : null}
          {models.map((model) => (
            <SelectItem key={model} value={model} text={model} />
          ))}
        </Select>
      </div>
    </Tooltip>
  );
}
