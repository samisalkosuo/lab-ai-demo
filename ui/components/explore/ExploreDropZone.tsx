"use client";

import { useTranslations } from "next-intl";
import { FileUploaderDropContainer, InlineLoading, InlineNotification } from "@carbon/react";
import styles from "./ExplorePage.module.scss";

/** File types the Explore Document backend accepts (PDF, Markdown, plain text). */
export const EXPLORE_ACCEPTED_EXTENSIONS = [".pdf", ".md", ".txt"];

interface ExploreDropZoneProps {
  onFileSelected: (file: File) => void;
  uploading?: boolean;
  error?: string | null;
  onClearError?: () => void;
  disabled?: boolean;
}

/** Drop zone for opening a document with upload progress and error feedback. */
export function ExploreDropZone({
  onFileSelected,
  uploading = false,
  error = null,
  onClearError,
  disabled = false,
}: ExploreDropZoneProps) {
  const t = useTranslations("explore");

  return (
    <section className={styles.dropZone} aria-label={t("dropZoneAriaLabel")}>
      <FileUploaderDropContainer
        accept={EXPLORE_ACCEPTED_EXTENSIONS}
        labelText={t("dropZoneLabel")}
        multiple={false}
        name="explore-file"
        disabled={disabled || uploading}
        onAddFiles={(_evt, { addedFiles }) => {
          if (addedFiles && addedFiles.length > 0) {
            onFileSelected(addedFiles[0]);
          }
        }}
      />

      {uploading && (
        <div className={styles.dropZoneProgress}>
          <InlineLoading status="active" description={t("uploading")} />
        </div>
      )}

      {error && (
        <div className={styles.dropZoneError}>
          <InlineNotification
            kind="error"
            title={t("uploadError")}
            subtitle={error}
            onCloseButtonClick={onClearError}
            lowContrast
          />
        </div>
      )}

      {!uploading && !error && (
        <p className={`cds--body-short-01 ${styles.dropZoneHint}`}>{t("dropZoneHint")}</p>
      )}
    </section>
  );
}
