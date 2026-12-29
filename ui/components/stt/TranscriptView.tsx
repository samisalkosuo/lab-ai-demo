"use client";

import { useEffect, useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  Button,
  InlineLoading,
  InlineNotification,
  RadioButton,
  RadioButtonGroup,
  Select,
  SelectItem,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Tag,
} from "@carbon/react";
import { Checkmark, Close, Copy, Download, TrashCan, Translate } from "@carbon/icons-react";
import { locales } from "@/i18n/config";
import type { TranscriptRecord, TranscriptSegment } from "@/lib/ingestion/client";
import styles from "./SpeechToTextPage.module.scss";

interface TranscriptViewProps {
  transcript: TranscriptRecord;
  mediaBlobUrl?: string | null;
  onClose: () => void;
  onDelete: () => void;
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

function parseSegments(rawJson: string | null): TranscriptSegment[] {
  if (!rawJson) return [];
  try {
    const data = JSON.parse(rawJson);
    if (Array.isArray(data.segments)) {
      return data.segments.map((s: Record<string, unknown>, idx: number) => ({
        ...s,
        id: typeof s.id === "number" ? s.id : idx + 1,
        start: typeof s.start === "number" ? s.start : 0,
        end: typeof s.end === "number" ? s.end : 0,
        text: typeof s.text === "string" ? s.text.trim() : "",
      }));
    }
  } catch {
    // Non-JSON or error
  }
  return [];
}

function formatTimeRange(start: number, end: number): string {
  const f = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = Math.floor(s % 60);
    const ms = Math.floor((s % 1) * 1000);
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}.${ms.toString().padStart(3, "0")}`;
  };
  return `[${f(start)} → ${f(end)}]`;
}

function formatSrtTime(totalSeconds: number): string {
  const millisTotal = Math.round(totalSeconds * 1000);
  const hours = Math.floor(millisTotal / 3600000);
  const minutes = Math.floor((millisTotal % 3600000) / 60000);
  const seconds = Math.floor((millisTotal % 60000) / 1000);
  const millis = millisTotal % 1000;
  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")},${millis.toString().padStart(3, "0")}`;
}

function formatVttTime(totalSeconds: number): string {
  const millisTotal = Math.round(totalSeconds * 1000);
  const hours = Math.floor(millisTotal / 3600000);
  const minutes = Math.floor((millisTotal % 3600000) / 60000);
  const seconds = Math.floor((millisTotal % 60000) / 1000);
  const millis = millisTotal % 1000;
  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}.${millis.toString().padStart(3, "0")}`;
}

function buildSrtFromSegments(segs: TranscriptSegment[]): string {
  return segs
    .map((s, idx) => {
      const start = formatSrtTime(s.start);
      const end = formatSrtTime(s.end);
      return `${idx + 1}\n${start} --> ${end}\n${s.text}\n`;
    })
    .join("\n")
    .trim();
}

function buildVttFromSegments(segs: TranscriptSegment[]): string {
  const body = segs
    .map((s, idx) => {
      const start = formatVttTime(s.start);
      const end = formatVttTime(s.end);
      return `${idx + 1}\n${start} --> ${end}\n${s.text}\n`;
    })
    .join("\n")
    .trim();
  return `WEBVTT\n\n${body}`;
}

async function translateSegmentsList(
  segments: TranscriptSegment[],
  sourceLang: string,
  targetLang: string
): Promise<TranscriptSegment[]> {
  if (segments.length === 0) return [];
  const BATCH_SIZE = 25;
  const translatedSegments: TranscriptSegment[] = [];

  for (let i = 0; i < segments.length; i += BATCH_SIZE) {
    const batch = segments.slice(i, i + BATCH_SIZE);
    const lines = batch.map((s, idx) => `[#${idx + 1}] ${s.text}`);
    const promptText = lines.join("\n");

    const res = await fetch("/api/explore/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: promptText,
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error ?? `HTTP ${res.status}`);
    }

    const data = await res.json();
    const resultText = (data.content as string) || "";

    const translatedLinesMap = new Map<number, string>();
    const returnedLines = resultText.split("\n");

    for (const rLine of returnedLines) {
      const match = rLine.match(/^\[#(\d+)\]\s*(.*)$/);
      if (match) {
        const lineNum = parseInt(match[1], 10);
        translatedLinesMap.set(lineNum, match[2].trim());
      }
    }

    for (let idx = 0; idx < batch.length; idx++) {
      const seg = batch[idx];
      const translated =
        translatedLinesMap.get(idx + 1) ??
        returnedLines[idx]?.replace(/^\[#\d+\]\s*/, "")?.trim() ??
        seg.text;
      translatedSegments.push({
        ...seg,
        text: translated,
      });
    }
  }

  return translatedSegments;
}

export function TranscriptView({
  transcript,
  mediaBlobUrl,
  onClose,
  onDelete,
}: TranscriptViewProps) {
  const t = useTranslations("stt");
  const format = useFormatter();

  const [selectedTabIndex, setSelectedTabIndex] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [subtitleFormat, setSubtitleFormat] = useState<"srt" | "vtt">("srt");
  const [segmentViewMode, setSegmentViewMode] = useState<"cards" | "json">("cards");

  // Translation states
  const [targetLang, setTargetLang] = useState<string>("en");
  const [translateFormat, setTranslateFormat] = useState<"text" | "srt" | "vtt" | "json">("text");
  const [savedTranslations, setSavedTranslations] = useState<Record<string, Record<string, string>>>({});
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);

  // Load existing translations on mount or when transcript changes
  useEffect(() => {
    let active = true;
    async function loadTranslations() {
      try {
        const res = await fetch(
          `/api/explore/transcripts/${encodeURIComponent(transcript.transcript_id)}/translations`
        );
        if (!res.ok) return;
        const list = (await res.json()) as Array<{
          target_language: string;
          format: string;
          content: string;
        }>;
        if (!active || !Array.isArray(list)) return;
        const map: Record<string, Record<string, string>> = {};
        for (const item of list) {
          if (!map[item.target_language]) {
            map[item.target_language] = {};
          }
          map[item.target_language][item.format] = item.content;
        }
        setSavedTranslations(map);
      } catch {
        // Ignore
      }
    }
    loadTranslations();
    return () => {
      active = false;
    };
  }, [transcript.transcript_id]);

  const currentTranslatedText = savedTranslations[targetLang]?.[translateFormat] ?? null;

  const isVideo = transcript.mime_type.startsWith("video/") || transcript.filename.toLowerCase().endsWith(".mp4") || transcript.filename.toLowerCase().endsWith(".webm");
  const isAudio = transcript.mime_type.startsWith("audio/") || transcript.filename.toLowerCase().endsWith(".mp3") || transcript.filename.toLowerCase().endsWith(".wav") || transcript.filename.toLowerCase().endsWith(".m4a");

  // Media source url: either the session blob URL or server streaming proxy if media was stored
  const effectiveMediaUrl = useMemo(() => {
    if (mediaBlobUrl) return mediaBlobUrl;
    if (transcript.has_media_file) {
      return `/api/explore/transcripts/${encodeURIComponent(transcript.transcript_id)}/file`;
    }
    return null;
  }, [mediaBlobUrl, transcript.has_media_file, transcript.transcript_id]);

  const textContent = transcript.text ?? "";
  const srtContent = transcript.srt ?? "";
  const vttContent = transcript.vtt ?? "";
  const formattedRawJson = useMemo(() => {
    if (!transcript.raw_json) return "";
    try {
      return JSON.stringify(JSON.parse(transcript.raw_json), null, 2);
    } catch {
      return transcript.raw_json;
    }
  }, [transcript.raw_json]);

  const segments = useMemo(() => parseSegments(transcript.raw_json), [transcript.raw_json]);

  const wordCount = useMemo(() => {
    if (!textContent.trim()) return 0;
    return textContent.trim().split(/\s+/).length;
  }, [textContent]);

  const charCount = textContent.length;

  async function handleCopy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore
    }
  }

  function handleDownload(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const originalFormatContent = useMemo(() => {
    switch (translateFormat) {
      case "text":
        return textContent;
      case "srt":
        return srtContent;
      case "vtt":
        return vttContent;
      case "json":
        return formattedRawJson;
    }
  }, [translateFormat, textContent, srtContent, vttContent, formattedRawJson]);

  async function handleTranslate() {
    if (!textContent.trim()) return;
    setTranslating(true);
    setTranslateError(null);

    const srcLang = transcript.language ?? "auto";
    let result = "";

    try {
      if (translateFormat === "text") {
        const res = await fetch("/api/explore/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: textContent,
            targetLanguage: targetLang,
            sourceLanguage: srcLang,
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? `HTTP ${res.status}`);
        }

        const data = await res.json();
        result = data.content;
      } else if (translateFormat === "srt") {
        if (segments.length > 0) {
          const translatedSegs = await translateSegmentsList(segments, srcLang, targetLang);
          result = buildSrtFromSegments(translatedSegs);
        } else {
          const res = await fetch("/api/explore/translate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: srtContent,
              targetLanguage: targetLang,
              sourceLanguage: srcLang,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error ?? `HTTP ${res.status}`);
          }
          const data = await res.json();
          result = data.content;
        }
      } else if (translateFormat === "vtt") {
        if (segments.length > 0) {
          const translatedSegs = await translateSegmentsList(segments, srcLang, targetLang);
          result = buildVttFromSegments(translatedSegs);
        } else {
          const res = await fetch("/api/explore/translate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: vttContent,
              targetLanguage: targetLang,
              sourceLanguage: srcLang,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error ?? `HTTP ${res.status}`);
          }
          const data = await res.json();
          result = data.content;
        }
      } else if (translateFormat === "json") {
        if (segments.length > 0) {
          const translatedSegs = await translateSegmentsList(segments, srcLang, targetLang);
          let parsed: Record<string, unknown> = {};
          try {
            parsed = JSON.parse(transcript.raw_json ?? "{}");
          } catch {
            parsed = {};
          }
          if (Array.isArray(parsed.segments)) {
            parsed.segments = (parsed.segments as Record<string, unknown>[]).map((s, idx) => ({
              ...s,
              text: translatedSegs[idx] ? ` ${translatedSegs[idx].text}` : s.text,
            }));
          }
          parsed.text = translatedSegs.map((s) => s.text).join(" ");
          parsed.language = targetLang;
          result = JSON.stringify(parsed, null, 2);
        } else {
          const res = await fetch("/api/explore/translate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: formattedRawJson || textContent,
              targetLanguage: targetLang,
              sourceLanguage: srcLang,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error ?? `HTTP ${res.status}`);
          }
          const data = await res.json();
          result = data.content;
        }
      }

      if (result) {
        await fetch(
          `/api/explore/transcripts/${encodeURIComponent(transcript.transcript_id)}/translations`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              targetLanguage: targetLang,
              format: translateFormat,
              content: result,
            }),
          }
        ).catch(() => {
          // Ignore network error on background save
        });

        setSavedTranslations((prev) => ({
          ...prev,
          [targetLang]: {
            ...prev[targetLang],
            [translateFormat]: result,
          },
        }));
      }
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : String(err));
    } finally {
      setTranslating(false);
    }
  }

  const baseFilename = transcript.filename.replace(/\.[^/.]+$/, "");

  return (
    <div className={styles.transcriptView}>
      {/* Header */}
      <div className={styles.transcriptHeader}>
        <div className={styles.transcriptHeaderTitle}>
          <h2>{transcript.filename}</h2>
          <div className={styles.transcriptHeaderMeta}>
            {transcript.language && (
              <Tag size="sm" type="cool-gray">
                {t("languageBadge", { lang: transcript.language.toUpperCase() })}
              </Tag>
            )}
            {transcript.duration_seconds && (
              <Tag size="sm" type="blue">
                {formatDuration(transcript.duration_seconds)}
              </Tag>
            )}
            <Tag size="sm" type="cyan">
              {formatBytes(transcript.file_size, format)}
            </Tag>
          </div>
        </div>

        <div className={styles.transcriptHeaderActions}>
          <Button
            hasIconOnly
            renderIcon={TrashCan}
            iconDescription={t("deleteTranscriptAria", { filename: transcript.filename })}
            kind="ghost"
            size="sm"
            onClick={onDelete}
          />
          <Button
            hasIconOnly
            renderIcon={Close}
            iconDescription={t("closeTranscriptAria")}
            kind="ghost"
            size="sm"
            onClick={onClose}
          />
        </div>
      </div>

      {/* Media Player preview (if audio/video file is present) */}
      {effectiveMediaUrl && (
        <div className={styles.mediaPlayerWrapper}>
          {isVideo ? (
            <video controls src={effectiveMediaUrl}>
              <track kind="captions" />
            </video>
          ) : isAudio ? (
            <audio controls src={effectiveMediaUrl} />
          ) : (
            <audio controls src={effectiveMediaUrl} />
          )}
        </div>
      )}

      {/* Tabs */}
      <Tabs
        selectedIndex={selectedTabIndex}
        onChange={({ selectedIndex }: { selectedIndex: number }) =>
          setSelectedTabIndex(selectedIndex)
        }
      >
        <TabList aria-label={t("tabsAriaLabel")}>
          <Tab>{t("tabText")}</Tab>
          <Tab>{t("tabSubtitles")}</Tab>
          <Tab>{t("tabSegments")}</Tab>
          <Tab>{t("tabTranslate")}</Tab>
        </TabList>

        <TabPanels>
          {/* TAB 1: TEXT */}
          <TabPanel>
            <div className={styles.tabContent}>
              <div className={styles.tabToolbar}>
                <span className={styles.tabToolbarStats}>
                  {t("textStats", { words: wordCount, chars: charCount })}
                </span>
                <div className={styles.tabToolbarActions}>
                  <Button
                    kind="ghost"
                    size="sm"
                    renderIcon={copiedKey === "text" ? Checkmark : Copy}
                    onClick={() => handleCopy(textContent, "text")}
                  >
                    {copiedKey === "text" ? t("copied") : t("copyText")}
                  </Button>
                  <Button
                    kind="tertiary"
                    size="sm"
                    renderIcon={Download}
                    onClick={() =>
                      handleDownload(textContent, `${baseFilename}.txt`, "text/plain")
                    }
                  >
                    {t("downloadTxt")}
                  </Button>
                </div>
              </div>
              <div className={styles.textViewBox}>{textContent}</div>
            </div>
          </TabPanel>

          {/* TAB 2: SUBTITLES (SRT / VTT) */}
          <TabPanel>
            <div className={styles.tabContent}>
              <div className={styles.tabToolbar}>
                <RadioButtonGroup
                  legendText=""
                  name="sub-format-group"
                  valueSelected={subtitleFormat}
                  onChange={(val) => setSubtitleFormat(val as "srt" | "vtt")}
                  orientation="horizontal"
                >
                  <RadioButton value="srt" labelText="SRT" id="sub-format-srt" />
                  <RadioButton value="vtt" labelText="WebVTT" id="sub-format-vtt" />
                </RadioButtonGroup>

                <div className={styles.tabToolbarActions}>
                  <Button
                    kind="ghost"
                    size="sm"
                    renderIcon={copiedKey === subtitleFormat ? Checkmark : Copy}
                    onClick={() =>
                      handleCopy(
                        subtitleFormat === "srt" ? srtContent : vttContent,
                        subtitleFormat
                      )
                    }
                  >
                    {copiedKey === subtitleFormat ? t("copied") : t("copySubtitles")}
                  </Button>
                  <Button
                    kind="tertiary"
                    size="sm"
                    renderIcon={Download}
                    onClick={() =>
                      handleDownload(
                        subtitleFormat === "srt" ? srtContent : vttContent,
                        `${baseFilename}.${subtitleFormat}`,
                        subtitleFormat === "srt" ? "text/plain" : "text/vtt"
                      )
                    }
                  >
                    {t("downloadSubtitles", { format: subtitleFormat.toUpperCase() })}
                  </Button>
                </div>
              </div>
              <div className={styles.codeViewBox}>
                {subtitleFormat === "srt" ? srtContent : vttContent}
              </div>
            </div>
          </TabPanel>

          {/* TAB 3: SEGMENTS */}
          <TabPanel>
            <div className={styles.tabContent}>
              <div className={styles.tabToolbar}>
                <RadioButtonGroup
                  legendText=""
                  name="segment-view-group"
                  valueSelected={segmentViewMode}
                  onChange={(val) => setSegmentViewMode(val as "cards" | "json")}
                  orientation="horizontal"
                >
                  <RadioButton value="cards" labelText={t("viewCards")} id="seg-view-cards" />
                  <RadioButton value="json" labelText={t("viewJson")} id="seg-view-json" />
                </RadioButtonGroup>

                <div className={styles.tabToolbarActions}>
                  {segmentViewMode === "cards" ? (
                    <span className={styles.tabToolbarStats}>
                      {t("segmentCount", { count: segments.length })}
                    </span>
                  ) : (
                    <>
                      <Button
                        kind="ghost"
                        size="sm"
                        renderIcon={copiedKey === "json" ? Checkmark : Copy}
                        onClick={() => handleCopy(formattedRawJson, "json")}
                      >
                        {copiedKey === "json" ? t("copied") : t("copyJson")}
                      </Button>
                      <Button
                        kind="tertiary"
                        size="sm"
                        renderIcon={Download}
                        onClick={() =>
                          handleDownload(
                            formattedRawJson,
                            `${baseFilename}_segments.json`,
                            "application/json"
                          )
                        }
                      >
                        {t("downloadJson")}
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {segmentViewMode === "json" ? (
                <div className={styles.codeViewBox}>{formattedRawJson}</div>
              ) : segments.length > 0 ? (
                <ul className={styles.segmentsList}>
                  {segments.map((seg) => (
                    <li key={seg.id ?? `${seg.start}-${seg.end}`} className={styles.segmentItem}>
                      <span className={styles.segmentTime}>
                        {formatTimeRange(seg.start, seg.end)}
                      </span>
                      <span className={styles.segmentText}>{seg.text}</span>
                      <Button
                        hasIconOnly
                        renderIcon={copiedKey === `seg-${seg.id}` ? Checkmark : Copy}
                        iconDescription={
                          copiedKey === `seg-${seg.id}` ? t("copied") : t("copySegmentJson")
                        }
                        kind="ghost"
                        size="sm"
                        onClick={() => handleCopy(JSON.stringify(seg, null, 2), `seg-${seg.id}`)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className={styles.textViewBox}>{textContent}</div>
              )}
            </div>
          </TabPanel>

          {/* TAB 4: TRANSLATE */}
          <TabPanel>
            <div className={styles.tabContent}>
              <div className={styles.translationControls}>
                <RadioButtonGroup
                  legendText={t("translateFormatLabel")}
                  name="translate-format-group"
                  valueSelected={translateFormat}
                  onChange={(val) => {
                    setTranslateFormat(val as "text" | "srt" | "vtt" | "json");
                    setTranslateError(null);
                  }}
                  orientation="horizontal"
                >
                  <RadioButton value="text" labelText={t("formatText")} id="trans-fmt-text" />
                  <RadioButton value="srt" labelText={t("formatSrt")} id="trans-fmt-srt" />
                  <RadioButton value="vtt" labelText={t("formatVtt")} id="trans-fmt-vtt" />
                  <RadioButton value="json" labelText={t("formatJson")} id="trans-fmt-json" />
                </RadioButtonGroup>

                <div style={{ display: "flex", alignItems: "flex-end", gap: "1rem" }}>
                  <Select
                    id="stt-target-language-select"
                    labelText={t("targetLanguageLabel")}
                    value={targetLang}
                    onChange={(e) => {
                      setTargetLang(e.target.value);
                      setTranslateError(null);
                    }}
                    disabled={translating}
                    size="sm"
                  >
                    {locales.map((l) => (
                      <SelectItem key={l.code} value={l.code} text={l.nativeName} />
                    ))}
                  </Select>

                  <Button
                    kind="primary"
                    size="sm"
                    renderIcon={Translate}
                    onClick={handleTranslate}
                    disabled={translating || !textContent.trim()}
                  >
                    {t("translateAction")}
                  </Button>
                </div>

                {translating && (
                  <InlineLoading status="active" description={t("translatingStatus")} />
                )}
              </div>

              {translateError && (
                <InlineNotification
                  kind="error"
                  title={t("translationError")}
                  subtitle={translateError}
                  lowContrast
                />
              )}

              <div className={styles.translationResultGrid}>
                <div className={styles.translationPane}>
                  <div className={styles.tabToolbar}>
                    <h3>{t("originalHeading", { lang: (transcript.language ?? "auto").toUpperCase() })}</h3>
                  </div>
                  <div className={translateFormat === "text" ? styles.textViewBox : styles.codeViewBox}>
                    {originalFormatContent}
                  </div>
                </div>

                <div className={styles.translationPane}>
                  <div className={styles.tabToolbar}>
                    <h3>{t("translatedHeading", { lang: targetLang.toUpperCase() })}</h3>
                    {currentTranslatedText && (
                      <div className={styles.tabToolbarActions}>
                        <Button
                          kind="ghost"
                          size="sm"
                          renderIcon={copiedKey === "trans" ? Checkmark : Copy}
                          onClick={() => handleCopy(currentTranslatedText, "trans")}
                        >
                          {copiedKey === "trans" ? t("copied") : t("copyTranslation")}
                        </Button>
                        <Button
                          kind="tertiary"
                          size="sm"
                          renderIcon={Download}
                          onClick={() => {
                            const ext =
                              translateFormat === "text"
                                ? "txt"
                                : translateFormat === "srt"
                                  ? "srt"
                                  : translateFormat === "vtt"
                                    ? "vtt"
                                    : "json";
                            const mime =
                              translateFormat === "text" || translateFormat === "srt"
                                ? "text/plain"
                                : translateFormat === "vtt"
                                  ? "text/vtt"
                                  : "application/json";
                            handleDownload(
                              currentTranslatedText,
                              `${baseFilename}_${targetLang}.${ext}`,
                              mime
                            );
                          }}
                        >
                          {t("downloadTranslation")}
                        </Button>
                      </div>
                    )}
                  </div>
                  <div className={translateFormat === "text" ? styles.textViewBox : styles.codeViewBox}>
                    {currentTranslatedText || ""}
                  </div>
                </div>
              </div>
            </div>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </div>
  );
}
