"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Modal, TextInput, Toggle } from "@carbon/react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

export function CreateKnowledgeBaseDialog({ open, onOpenChange, onCreated }: Props) {
  const t = useTranslations("knowledgeBases");
  const te = useTranslations("errors");
  const router = useRouter();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugManual, setSlugManual] = useState(false);
  const [description, setDescription] = useState("");
  const [isShared, setIsShared] = useState(false);
  const [nameError, setNameError] = useState("");
  const [slugError, setSlugError] = useState("");
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState("");

  // Reset form when dialog opens
  useEffect(() => {
    if (open) {
      setName("");
      setSlug("");
      setSlugManual(false);
      setDescription("");
      setIsShared(false);
      setNameError("");
      setSlugError("");
      setApiError("");
      setLoading(false);
    }
  }, [open]);

  function handleNameChange(value: string) {
    setName(value);
    if (!slugManual) {
      setSlug(toSlug(value));
    }
    if (nameError) setNameError("");
  }

  function handleSlugChange(value: string) {
    setSlug(value);
    setSlugManual(true);
    if (slugError) setSlugError("");
  }

  async function handleSubmit() {
    setNameError("");
    setSlugError("");
    setApiError("");

    let valid = true;
    if (!name.trim()) {
      setNameError(te("kbNameRequired"));
      valid = false;
    }
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
      setSlugError(te("kbSlugInvalid"));
      valid = false;
    }
    if (!valid) return;

    setLoading(true);
    try {
      const res = await fetch("/api/knowledge-bases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), slug, description: description.trim() || undefined, isShared }),
      });

      if (res.status === 409) {
        setSlugError(te("kbSlugTaken"));
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setApiError(body?.error ?? `HTTP ${res.status}`);
        return;
      }

      onCreated();
      window.dispatchEvent(new CustomEvent("kb-changed"));
      onOpenChange(false);
      router.push(`/knowledge-bases/${slug}`);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      open={open}
      onRequestClose={() => onOpenChange(false)}
      onRequestSubmit={handleSubmit}
      modalHeading={t("createTitle")}
      primaryButtonText={loading ? t("creating") : t("createSubmit")}
      primaryButtonDisabled={loading}
      secondaryButtonText={t("cancel")}
    >
      <p style={{ marginBottom: "1rem" }}>{t("createDescription")}</p>

      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        {/* Name */}
        <TextInput
          id="kb-name"
          labelText={t("fieldName")}
          value={name}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder={t("fieldNamePlaceholder")}
          disabled={loading}
          invalid={!!nameError}
          invalidText={nameError}
          autoFocus
        />

        {/* Slug */}
        <TextInput
          id="kb-slug"
          labelText={t("fieldSlug")}
          value={slug}
          onChange={(e) => handleSlugChange(e.target.value)}
          disabled={loading}
          invalid={!!slugError}
          invalidText={slugError}
          helperText={t("fieldSlugHint")}
        />

        {/* Description */}
        <div>
          <label htmlFor="kb-description" className="cds--label">
            {t("fieldDescription")}
          </label>
          <textarea
            id="kb-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("fieldDescriptionPlaceholder")}
            disabled={loading}
            rows={3}
            style={{ width: "100%", border: "1px solid var(--cds-border-strong)", background: "var(--cds-field-01)", color: "var(--cds-text-primary)", padding: "0.5rem", fontSize: "0.875rem", resize: "none", boxSizing: "border-box" }}
          />
        </div>

        {/* Share with team */}
        <Toggle
          id="kb-is-shared"
          labelText={t("fieldShared")}
          labelA="Off"
          labelB="On"
          toggled={isShared}
          onToggle={(checked: boolean) => setIsShared(checked)}
          disabled={loading}
        />

        {apiError && <p style={{ fontSize: "0.75rem", color: "var(--cds-support-error)" }}>{apiError}</p>}
      </div>
    </Modal>
  );
}
