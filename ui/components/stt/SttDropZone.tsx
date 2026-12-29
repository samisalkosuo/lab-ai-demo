"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  FileUploaderDropContainer,
  InlineLoading,
  InlineNotification,
  Select,
  SelectItem,
} from "@carbon/react";
import { locales } from "@/i18n/config";
import styles from "./SpeechToTextPage.module.scss";

export const STT_ACCEPTED_EXTENSIONS = [
  ".mp3",
  ".wav",
  ".m4a",
  ".ogg",
  ".flac",
  ".mp4",
  ".webm",
  ".mkv",
];

interface SttDropZoneProps {
  onFileSelected: (file: File, language?: string) => void;
  uploading?: boolean;
  error?: string | null;
  onClearError?: () => void;
  disabled?: boolean;
}

export function SttDropZone({
  onFileSelected,
  uploading = false,
  error = null,
  onClearError,
  disabled = false,
}: SttDropZoneProps) {
  const t = useTranslations("stt");
  const [selectedLanguage, setSelectedLanguage] = useState<string>("auto");

  return (
    <div className={styles.dropZoneWrapper}>
      <div className={styles.languageSelectRow}>
        <Select
          id="stt-source-language-select"
          labelText={t("languageHintLabel")}
          value={selectedLanguage}
          onChange={(e) => setSelectedLanguage(e.target.value)}
          disabled={disabled || uploading}
          size="sm"
        >
          <SelectItem value="auto" text={t("autoDetect")} />
          {locales.map((l) => (
            <SelectItem key={l.code} value={l.code} text={l.nativeName} />
          ))}
        </Select>
      </div>

      <section className={styles.dropZone} aria-label={t("dropZoneAriaLabel")}>
        <FileUploaderDropContainer
          accept={STT_ACCEPTED_EXTENSIONS}
          labelText={t("dropZoneLabel")}
          multiple={false}
          name="stt-media-file"
          disabled={disabled || uploading}
          onAddFiles={(_evt, { addedFiles }) => {
            if (addedFiles && addedFiles.length > 0) {
              onFileSelected(addedFiles[0], selectedLanguage);
            }
          }}
        />

        {uploading && (
          <div className={styles.dropZoneProgress}>
            <InlineLoading status="active" description={t("transcribing")} />
          </div>
        )}

        {error && (
          <div className={styles.dropZoneError}>
            <InlineNotification
              kind="error"
              title={t("transcribeError")}
              subtitle={error}
              onCloseButtonClick={onClearError}
              lowContrast
            />
          </div>
        )}

        {!uploading && !error && (
          <p className={`cds--body-short-01 ${styles.dropZoneHint}`}>
            {t("dropZoneHint")}
          </p>
        )}
      </section>
    </div>
  );
}
