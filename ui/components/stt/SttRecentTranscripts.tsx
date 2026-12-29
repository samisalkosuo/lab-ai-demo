"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Button, SkeletonText, Tag } from "@carbon/react";
import { Time, TrashCan, Microphone } from "@carbon/icons-react";
import type { TranscriptRecord } from "@/lib/ingestion/client";
import styles from "./SpeechToTextPage.module.scss";

interface SttRecentTranscriptsProps {
  transcripts: TranscriptRecord[];
  loading?: boolean;
  onOpenTranscript: (transcript: TranscriptRecord) => void;
  onDeleteTranscript: (transcript: TranscriptRecord) => void;
}

function formatBytes(bytes: number, format: ReturnType<typeof useFormatter>): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    return `${format.number(Math.round(bytes / 102.4) / 10, { maximumFractionDigits: 1 })} KB`;
  }
  return `${format.number(Math.round(bytes / (102.4 * 1024)) / 10, { maximumFractionDigits: 1 })} MB`;
}

function formatDuration(seconds: number | null): string {
  if (seconds == null || seconds <= 0) return "";
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function SttRecentTranscripts({
  transcripts,
  loading = false,
  onOpenTranscript,
  onDeleteTranscript,
}: SttRecentTranscriptsProps) {
  const t = useTranslations("stt");
  const format = useFormatter();

  return (
    <section className={styles.recent} aria-labelledby="stt-recent-heading">
      <h2
        id="stt-recent-heading"
        className={`cds--productive-heading-03 ${styles.sectionHeading}`}
      >
        {t("recentTitle")}
      </h2>

      {loading && transcripts.length === 0 ? (
        <div className={styles.recentLoading}>
          <SkeletonText paragraph lineCount={3} />
        </div>
      ) : transcripts.length === 0 ? (
        <div className={styles.emptyBox}>
          <Time size={32} aria-hidden="true" />
          <p className="cds--body-short-01">{t("recentEmpty")}</p>
        </div>
      ) : (
        <ul className={styles.recentList} aria-label={t("recentTitle")}>
          {transcripts.map((item) => {
            const openedDate = new Date(item.last_opened_at);
            const durationStr = formatDuration(item.duration_seconds);

            return (
              <li key={item.transcript_id} className={styles.recentItem}>
                <button
                  type="button"
                  className={styles.recentItemMain}
                  onClick={() => onOpenTranscript(item)}
                >
                  <Microphone size={20} className={styles.recentIcon} aria-hidden="true" />
                  <div className={styles.recentDetails}>
                    <span className={styles.recentFilename}>{item.filename}</span>
                    <span className={styles.recentMeta}>
                      <span>{formatBytes(item.file_size, format)}</span>
                      {durationStr && <span>• {durationStr}</span>}
                      {item.language && <span>• {item.language.toUpperCase()}</span>}
                      {!Number.isNaN(openedDate.getTime()) && (
                        <span>
                          •{" "}
                          {format.dateTime(openedDate, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </span>
                      )}
                    </span>
                  </div>
                </button>

                <div className={styles.recentActions}>
                  {item.language && (
                    <Tag size="sm" type="cool-gray">
                      {item.language.toUpperCase()}
                    </Tag>
                  )}
                  {durationStr && (
                    <Tag size="sm" type="blue">
                      {durationStr}
                    </Tag>
                  )}
                  <Button
                    hasIconOnly
                    renderIcon={TrashCan}
                    iconDescription={t("deleteTranscriptAria", { filename: item.filename })}
                    kind="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteTranscript(item);
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
