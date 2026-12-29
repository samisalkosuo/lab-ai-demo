"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { useTranslations } from "next-intl";
import {
  Button,
  InlineLoading,
  InlineNotification,
  Select,
  SelectItem,
  SkeletonText,
} from "@carbon/react";
import {
  ArrowsHorizontal,
  Checkmark,
  Copy,
  Download,
  TrashCan,
  Translate,
} from "@carbon/icons-react";
import { locales } from "@/i18n/config";
import { useModelSelector } from "@/lib/context/ModelContext";
import { RagMarkdown } from "@/components/chat/rag/RagMarkdown";
import styles from "./TranslatePage.module.scss";

export function TranslatePage() {
  const t = useTranslations("translateTool");
  const { selectedModel } = useModelSelector();

  const [inputText, setInputText] = useState("");
  const [sourceLanguage, setSourceLanguage] = useState("auto");
  const [targetLanguage, setTargetLanguage] = useState("fi");
  const [outputText, setOutputText] = useState("");
  const [isTranslating, setIsTranslating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  // Clean up running abort controller on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const isSameLanguage = sourceLanguage !== "auto" && sourceLanguage === targetLanguage;
  const isInputEmpty = !inputText.trim();
  const canTranslate = !isTranslating && !isInputEmpty && !isSameLanguage;

  const handleTranslate = useCallback(async () => {
    if (!inputText.trim() || isSameLanguage) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsTranslating(true);
    setError(null);

    try {
      const res = await fetch("/api/explore/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: inputText,
          targetLanguage,
          sourceLanguage,
          ...(selectedModel ? { model: selectedModel } : {}),
        }),
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data?.error ?? `HTTP ${res.status}`);
      } else if (typeof data.content === "string") {
        setOutputText(data.content);
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setError(t("translationCancelled"));
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsTranslating(false);
    }
  }, [inputText, isSameLanguage, targetLanguage, sourceLanguage, selectedModel, t]);

  const handleCancel = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleClear = useCallback(() => {
    handleCancel();
    setInputText("");
    setOutputText("");
    setError(null);
  }, [handleCancel]);

  const handleSwap = useCallback(() => {
    if (sourceLanguage === "auto") return;
    const oldSource = sourceLanguage;
    setSourceLanguage(targetLanguage);
    setTargetLanguage(oldSource);
    if (outputText && !isTranslating) {
      setInputText(outputText);
      setOutputText(inputText);
    }
  }, [sourceLanguage, targetLanguage, outputText, inputText, isTranslating]);

  const handleCopy = useCallback(() => {
    if (!outputText) return;
    navigator.clipboard.writeText(outputText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [outputText]);

  const handleDownload = useCallback(() => {
    if (!outputText) return;
    const blob = new Blob([outputText], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `translation-${targetLanguage}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [outputText, targetLanguage]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t("title")}</h1>
        <p className={styles.description}>{t("description")}</p>
      </header>

      <div className={styles.controlsBar}>
        <div className={styles.languageSelectors}>
          <div className={styles.selectWrapper}>
            <Select
              id="translate-source-lang"
              labelText={t("sourceLanguageLabel")}
              hideLabel
              value={sourceLanguage}
              onChange={(e) => setSourceLanguage(e.target.value)}
              disabled={isTranslating}
              aria-label={t("sourceLanguageLabel")}
            >
              <SelectItem value="auto" text={t("autoDetect")} />
              {locales.map((loc) => (
                <SelectItem key={loc.code} value={loc.code} text={loc.nativeName} />
              ))}
            </Select>
          </div>

          <Button
            kind="ghost"
            size="md"
            hasIconOnly
            renderIcon={ArrowsHorizontal}
            iconDescription={t("swapLanguages")}
            tooltipPosition="bottom"
            onClick={handleSwap}
            disabled={sourceLanguage === "auto" || isTranslating}
            aria-label={t("swapLanguages")}
          />

          <div className={styles.selectWrapper}>
            <Select
              id="translate-target-lang"
              labelText={t("targetLanguageLabel")}
              hideLabel
              value={targetLanguage}
              onChange={(e) => setTargetLanguage(e.target.value)}
              disabled={isTranslating}
              aria-label={t("targetLanguageLabel")}
            >
              {locales.map((loc) => (
                <SelectItem key={loc.code} value={loc.code} text={loc.nativeName} />
              ))}
            </Select>
          </div>
        </div>

        <div className={styles.actionButtons}>
          <Button
            kind="ghost"
            size="md"
            renderIcon={TrashCan}
            onClick={handleClear}
            disabled={!inputText && !outputText && !error && !isTranslating}
            aria-label={t("clearButton")}
          >
            {t("clearButton")}
          </Button>

          {isTranslating ? (
            <Button
              kind="secondary"
              size="md"
              onClick={handleCancel}
              aria-label={t("cancelButton")}
            >
              {t("cancelButton")}
            </Button>
          ) : (
            <Button
              kind="primary"
              size="md"
              renderIcon={Translate}
              onClick={handleTranslate}
              disabled={!canTranslate}
              aria-label={t("translateButton")}
            >
              {t("translateButton")}
            </Button>
          )}
        </div>
      </div>

      <div className={styles.panes}>
        {/* Input Pane */}
        <section className={styles.pane} aria-label={t("inputAriaLabel")}>
          <div className={styles.paneHeader}>
            <span className={styles.paneTitle}>{t("inputTitle")}</span>
            <span className={styles.charCount}>
              {t("characterCount", { count: inputText.length })}
            </span>
          </div>
          <textarea
            className={styles.inputArea}
            placeholder={t("inputPlaceholder")}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            disabled={isTranslating}
            aria-label={t("inputTitle")}
            spellCheck="false"
          />
        </section>

        {/* Output Pane */}
        <section className={styles.pane} aria-label={t("outputAriaLabel")}>
          <div className={styles.paneHeader}>
            <span className={styles.paneTitle}>{t("outputTitle")}</span>
            <div className={styles.paneActions}>
              {outputText && !isTranslating && (
                <>
                  <Button
                    kind="ghost"
                    size="sm"
                    hasIconOnly
                    renderIcon={copied ? Checkmark : Copy}
                    iconDescription={copied ? t("copiedButton") : t("copyButton")}
                    tooltipPosition="left"
                    onClick={handleCopy}
                    aria-label={copied ? t("copiedButton") : t("copyButton")}
                  />
                  <Button
                    kind="ghost"
                    size="sm"
                    hasIconOnly
                    renderIcon={Download}
                    iconDescription={t("downloadButton")}
                    tooltipPosition="left"
                    onClick={handleDownload}
                    aria-label={t("downloadButton")}
                  />
                </>
              )}
            </div>
          </div>

          <div className={styles.outputArea}>
            {isTranslating ? (
              <div className={styles.loadingContainer}>
                <InlineLoading description={t("translatingStatus")} />
                <p className={styles.longTextNotice}>{t("longTextNotice")}</p>
                <SkeletonText paragraph lineCount={4} />
              </div>
            ) : error ? (
              <div className={styles.errorContainer}>
                <InlineNotification
                  kind="error"
                  lowContrast
                  hideCloseButton
                  title={t("errorTitle")}
                  subtitle={error}
                />
                <Button kind="tertiary" size="sm" onClick={handleTranslate} disabled={!canTranslate}>
                  {t("retryButton")}
                </Button>
              </div>
            ) : outputText ? (
              <RagMarkdown text={outputText} />
            ) : (
              <div className={styles.outputEmpty}>
                <p>{t("outputEmpty")}</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
