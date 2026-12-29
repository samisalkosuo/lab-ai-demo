"use client";

/**
 * RagChat — reusable RAG chat view (document detail tab + list-page side panel).
 *
 * State ownership
 *  - Uncontrolled (simplest): `<RagChat scope=… scopeLabel=… />` keeps its own
 *    conversation; it is lost when the component unmounts.
 *  - Controlled: the parent calls `useRagChat()` once and passes the result as
 *    `chat`. The conversation then lives in the parent and survives the view
 *    being unmounted (e.g. a closed side panel).
 *
 * `scope` and `scopeLabel` are read when a question is sent, so the parent may
 * change them between questions; each answer remembers the label it used.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  WarningAlt,
  Bot,
  Checkmark,
  Copy,
  Chip,
  Information,
  Layers,
  Chat,
  Send,
  Settings,
  Stop,
  TrashCan,
  UserAvatar,
} from "@carbon/icons-react";
import { Button, TextInput, SkeletonText } from "@carbon/react";
import { isSingleDocumentScope, type RagScope, type RagSource } from "@/lib/rag/types";
import { RagMarkdown } from "./rag/RagMarkdown";
import { RetrievedContextPanel, SourceChips } from "./rag/SourcesPanel";
import { ScopeBadge, StepIndicator } from "./rag/Indicators";
import {
  MAX_ANALYZE_MAX_DOCS,
  MAX_TOP_K,
  MIN_ANALYZE_MAX_DOCS,
  MIN_TOP_K,
  useRagChat,
  type RagChatController,
  type RagChatMessage,
} from "./rag/useRagChat";

export { useRagChat } from "./rag/useRagChat";
export type { RagChatController, RagChatMessage } from "./rag/useRagChat";

export interface RagChatProps {
  /** What to search: one document, or a document type + filters + free text. */
  scope: RagScope;
  /** Human-readable scope for the badge, e.g. "Building Inspections · Municipality: Ranua". */
  scopeLabel: string;
  /**
   * Number of documents in the current scope (all-docs chat). Needed by the
   * "Auto" analyze mode to know whether the whole scope fits in "Max documents".
   */
  scopeCount?: number;

  /**
   * Document type slug (e.g. "building-inspection"). Used to look up the
   * suggested example questions in DOCUMENT_TYPES. Optional.
   */
  documentTypeSlug?: string;
  /** Overrides the config-driven suggested questions. */
  suggestedQuestions?: string[];
  /**
   * When set, clicking a source does this instead of opening the document in a
   * new tab (used by the document's own chat to jump within the PDF viewer).
   */
  onSourceClick?: (source: RagSource) => void;
  /** Optional externally owned conversation (see header comment). */
  chat?: RagChatController;
  className?: string;
}

export function RagChat({ chat, ...props }: RagChatProps) {
  // Hooks cannot be conditional, so the uncontrolled case is a separate wrapper.
  return chat ? <RagChatView chat={chat} {...props} /> : <OwnedRagChat {...props} />;
}

function OwnedRagChat(props: Omit<RagChatProps, "chat">) {
  const chat = useRagChat();
  return <RagChatView chat={chat} {...props} />;
}

// ─── View ─────────────────────────────────────────────────────────────────────

function RagChatView({
  chat,
  scope,
  scopeLabel,
  scopeCount,
  documentTypeSlug,
  suggestedQuestions,
  onSourceClick,
  className,
}: RagChatProps & { chat: RagChatController }) {
  const {
    messages,
    isStreaming,
    topK,
    setTopK,
    analyzeSettings,
    setAnalyzeSettings,
    modelInfo,
    draft: input,
    setDraft: setInput,
    send,
    stop,
    clear,
  } = chat;
  const [showSettings, setShowSettings] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const tDocs = useTranslations("documents");
  const t = useTranslations("rag");

  const singleDoc = isSingleDocumentScope(scope);
  // Suggested questions are translated message arrays keyed by document type slug
  // (documents.suggestedQuestions.<slug> and <slug>-single).
  const questionsFor = (key: string): string[] | undefined => {
    const msgKey = `suggestedQuestions.${key}` as Parameters<typeof tDocs>[0];
    return documentTypeSlug && tDocs.has(msgKey) ? (tDocs.raw(msgKey) as string[]) : undefined;
  };
  const suggestions =
    suggestedQuestions ??
    (singleDoc
      ? questionsFor(`${documentTypeSlug}-single`) ?? questionsFor(`${documentTypeSlug}`)
      : questionsFor(`${documentTypeSlug}`)) ??
    [];

  const lastContent = messages[messages.length - 1]?.content;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length, lastContent]);

  function ask(question: string) {
    if (!question.trim() || isStreaming) return;
    setInput("");
    void send(question, scope, scopeLabel, scopeCount);
  }

  // What will the next question do? (mirrors shouldAnalyze() in the route)
  const { mode, maxDocs } = analyzeSettings;
  const willAnalyze =
    !singleDoc &&
    (mode === "on" ||
      (mode === "auto" && scopeCount !== undefined && scopeCount > 0 && scopeCount <= maxDocs));

  return (
    <div style={{ display: "flex", height: "100%", minHeight: 0, flexDirection: "column" }} className={className ?? ""}>
      {/* Header: scope, model, settings */}
      <div style={{ flexShrink: 0, borderBottom: "1px solid var(--cds-border-subtle)", padding: "0.75rem 1rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <ScopeBadge label={scopeLabel} className="min-w-0" />
          <div style={{ marginLeft: "auto", display: "flex", flexShrink: 0, alignItems: "center", gap: "0.25rem" }}>
            <Button
              kind="ghost"
              size="sm"
              hasIconOnly
              renderIcon={Settings}
              iconDescription={t("chatSettings")}
              onClick={() => setShowSettings((v) => !v)}
              aria-expanded={showSettings}
            />
          </div>
        </div>

        <div style={{ display: "flex", height: "1rem", alignItems: "center", fontSize: "0.75rem", color: "var(--cds-text-secondary)", marginTop: "0.25rem" }}>
          {(modelInfo === null || modelInfo === "error") && (
            <span>{t("groundedDescription")}</span>
          )}
          {modelInfo && modelInfo !== "error" && (
            <span style={{ display: "flex", minWidth: 0, alignItems: "center", gap: "0.375rem" }}>
              <Chip size={12} style={{ flexShrink: 0 }} />
              <span>{modelInfo.provider}</span>
              <span style={{ color: "var(--cds-text-placeholder)" }}>·</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{modelInfo.model}</span>
            </span>
          )}
        </div>

        {showSettings && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem", borderRadius: "0.375rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-layer-01)", padding: "0.625rem", fontSize: "0.75rem", marginTop: "0.5rem" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <span title={t("topKTooltip")}>
                Top-K
              </span>
              <input
                type="range"
                min={MIN_TOP_K}
                max={MAX_TOP_K}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                style={{ width: "7rem", accentColor: "var(--cds-interactive)" }}
                aria-label="Top-K"
              />
              <span style={{ width: "1.25rem", fontVariantNumeric: "tabular-nums" }}>{topK}</span>
            </label>

            {!singleDoc && (
              <div style={{ width: "100%", borderTop: "1px solid var(--cds-border-subtle)", paddingTop: "0.5rem" }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
                  <span
                    style={{ display: "flex", alignItems: "center", gap: "0.25rem", fontWeight: 500 }}
                    title={t("analyzeScopeTooltip")}
                  >
                    <Layers size={12} /> {t("analyzeScope")}
                  </span>
                  <div style={{ display: "inline-flex", overflow: "hidden", borderRadius: "0.375rem", border: "1px solid var(--cds-border-subtle)" }} role="group" aria-label={t("analyzeScope")}>
                    {(["off", "on", "auto"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setAnalyzeSettings({ mode: m })}
                        aria-pressed={mode === m}
                        style={{
                          padding: "0.25rem 0.625rem",
                          textTransform: "capitalize",
                          background: mode === m ? "var(--cds-interactive)" : "var(--cds-background)",
                          color: mode === m ? "var(--cds-text-on-color)" : "var(--cds-text-primary)",
                          border: "none",
                          cursor: "pointer",
                        }}
                      >
                        {t(`modes.${m}` as Parameters<typeof t>[0])}
                      </button>
                    ))}
                  </div>
                </div>
                <p style={{ fontSize: "0.6875rem", lineHeight: "1.3", color: "var(--cds-text-secondary)", marginTop: "0.25rem" }}>
                  {t(`analyzeHelp.${mode}` as Parameters<typeof t>[0])}
                </p>

                {mode !== "off" && (
                  <div style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: "0.5rem 0.25rem", marginTop: "0.5rem" }}>
                    <span>{t("maxDocuments")}</span>
                    <input
                      type="range"
                      min={MIN_ANALYZE_MAX_DOCS}
                      max={MAX_ANALYZE_MAX_DOCS}
                      value={analyzeSettings.maxDocs}
                      onChange={(e) => setAnalyzeSettings({ maxDocs: Number(e.target.value) })}
                      style={{ accentColor: "var(--cds-interactive)" }}
                      aria-label={t("maxDocuments")}
                    />
                    <span style={{ width: "1.75rem", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{analyzeSettings.maxDocs}</span>

                    <span>{t("detail")}</span>
                    <select
                      value={analyzeSettings.detail}
                      onChange={(e) =>
                        setAnalyzeSettings({
                          detail: e.target.value as typeof analyzeSettings.detail,
                        })
                      }
                      style={{ gridColumn: "span 2", borderRadius: "0.375rem", border: "1px solid var(--cds-border-strong)", background: "var(--cds-background)", padding: "0.25rem 0.5rem" }}
                      aria-label={t("detail")}
                    >
                      <option value="auto">{t("details.auto")}</option>
                      <option value="summary">{t("details.summary")}</option>
                      <option value="full">{t("details.full")}</option>
                    </select>

                    {analyzeSettings.detail === "auto" && (
                      <>
                        <span title={t("fullTextLimitTooltip")}>
                          {t("fullTextUpTo")}
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={MAX_ANALYZE_MAX_DOCS}
                          value={analyzeSettings.fullTextLimit}
                          onChange={(e) =>
                            setAnalyzeSettings({ fullTextLimit: Number(e.target.value) })
                          }
                          style={{ width: "5rem", borderRadius: "0.375rem", border: "1px solid var(--cds-border-strong)", background: "var(--cds-background)", padding: "0.25rem 0.5rem" }}
                          aria-label={t("fullTextLimit")}
                        />
                        <span style={{ color: "var(--cds-text-secondary)" }}>{t("docsSuffix")}</span>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            <Button
              kind="secondary"
              size="sm"
              renderIcon={TrashCan}
              style={{ marginLeft: "auto" }}
              onClick={clear}
              disabled={messages.length === 0}
            >
              {t("clearConversation")}
            </Button>
          </div>
        )}
      </div>

      {/* Messages */}
      <div style={{ minHeight: 0, flex: 1, overflowY: "auto", padding: "1rem" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {messages.length === 0 && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "2rem 0", textAlign: "center", color: "var(--cds-text-secondary)" }}>
              <Chat size={32} style={{ marginBottom: "0.75rem", opacity: 0.2 }} />
              <p style={{ fontSize: "0.875rem" }}>
                {singleDoc
                  ? t("emptySingleDoc")
                  : t("emptyMultiDocs")}
              </p>
              {suggestions.length > 0 && (
                <div style={{ marginTop: "1rem", display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0.5rem" }}>
                  {suggestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => ask(q)}
                      style={{ borderRadius: "9999px", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-background)", padding: "0.375rem 0.75rem", fontSize: "0.75rem", color: "var(--cds-text-primary)", cursor: "pointer" }}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {messages.map((m) => (
            <MessageItem key={m.id} message={m} onSourceClick={onSourceClick} />
          ))}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Input */}
      <div style={{ flexShrink: 0, borderTop: "1px solid var(--cds-border-subtle)", padding: "0.75rem 1rem" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          style={{ display: "flex", alignItems: "flex-end", gap: "0.5rem" }}
        >
          <div style={{ flex: 1 }}>
            <TextInput
              id="rag-chat-input"
              labelText=""
              hideLabel
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={singleDoc ? t("inputPlaceholderSingle") : t("inputPlaceholderMulti")}
              disabled={isStreaming}
            />
          </div>
          {isStreaming ? (
            <Button kind="secondary" size="md" hasIconOnly renderIcon={Stop} iconDescription={t("stop")} onClick={stop} />
          ) : (
            <Button kind="primary" size="md" type="submit" hasIconOnly renderIcon={Send} iconDescription={t("send")} disabled={!input.trim()} />
          )}
        </form>
        {!singleDoc && (
          <p style={{ display: "flex", alignItems: "flex-start", gap: "0.25rem", fontSize: "0.6875rem", lineHeight: "1.3", color: "var(--cds-text-secondary)", marginTop: "0.375rem" }}>
            <Information size={12} style={{ marginTop: "0.125rem", flexShrink: 0 }} />
            {willAnalyze
              ? scopeCount !== undefined && scopeCount > maxDocs
                ? t("infoAnalyzeSample", { maxDocs, scopeCount })
                : t("infoAnalyze", { maxDocs })
              : mode === "auto"
                ? t("infoAutoFallback", { maxDocs, topK })
                : t("infoStandard", { topK })}
          </p>
        )}
      </div>
    </div>
  );
}

// ─── One message ──────────────────────────────────────────────────────────────

function MessageItem({
  message: m,
  onSourceClick,
}: {
  message: RagChatMessage;
  onSourceClick?: (source: RagSource) => void;
}) {
  const t = useTranslations("rag");
  const tCommon = useTranslations("common");
  const [copied, setCopied] = useState(false);

  function handleCopy(content: string) {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (m.role === "user") {
    return (
      <div style={{ display: "flex", flexDirection: "row-reverse", alignItems: "flex-start", gap: "0.75rem" }}>
        <div style={{ display: "flex", height: "1.75rem", width: "1.75rem", flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: "50%", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-background-selected)" }}>
          <UserAvatar size={14} />
        </div>
        <div style={{ display: "flex", flexDirection: "row-reverse", alignItems: "flex-start", gap: "0.375rem" }}>
          <div style={{ maxWidth: "85%", whiteSpace: "pre-wrap", wordBreak: "break-word", borderRadius: "0.5rem", background: "var(--cds-background-selected)", padding: "0.625rem 1rem", fontSize: "0.875rem", lineHeight: 1.6 }}>
            {m.content}
          </div>
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            renderIcon={copied ? Checkmark : Copy}
            iconDescription={copied ? tCommon("copied") : tCommon("copy")}
            style={{ marginTop: "0.25rem", flexShrink: 0 }}
            onClick={() => handleCopy(m.content)}
          />
        </div>
      </div>
    );
  }

  const sources = m.sources;
  const noMatches = sources !== undefined && sources.length === 0;
  const waiting = m.status === "streaming" && !m.content;

  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem" }}>
      <div style={{ display: "flex", height: "1.75rem", width: "1.75rem", flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: "50%", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-background)" }}>
        <Bot size={14} />
      </div>
      <div style={{ minWidth: 0, maxWidth: "90%", flex: 1, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        <StepIndicator message={m} />

        {m.analysis && (
          <p style={{ display: "flex", alignItems: "flex-start", gap: "0.375rem", borderRadius: "0.375rem", border: "1px dashed var(--cds-border-subtle)", padding: "0.5rem 0.75rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
            <Layers size={12} style={{ marginTop: "0.125rem", flexShrink: 0 }} />
            <span>
              {m.analysis.total !== null && m.analysis.read >= m.analysis.total
                ? t("analysisAll", { count: m.analysis.read })
                : m.analysis.total !== null
                  ? t("analysisSample", { read: m.analysis.read, total: m.analysis.total })
                  : t("analysisUnknown", { read: m.analysis.read })}
              {" · "}
              {m.analysis.detail === "full" ? t("analysisDetailFull") : t("analysisDetailSummary")}
              {" · "}
              {t("analysisTokens", { tokens: Math.round(m.analysis.approx_tokens / 1000) })}
            </span>
          </p>
        )}

        {noMatches && (
          <p style={{ borderRadius: "0.375rem", border: "1px dashed var(--cds-border-subtle)", padding: "0.5rem 0.75rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
            {m.scopeLabel
              ? t("noMatchesScope", { scopeLabel: m.scopeLabel })
              : t("noMatches")}
          </p>
        )}

        {waiting ? (
          <div style={{ borderRadius: "0.5rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-layer-01)", padding: "0.75rem 1rem" }}>
            <SkeletonText />
          </div>
        ) : (
          m.content && (
            <div style={{ display: "flex", alignItems: "flex-start", gap: "0.375rem" }}>
              <div style={{ borderRadius: "0.5rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-layer-01)", padding: "0.625rem 1rem", fontSize: "0.875rem", lineHeight: 1.6 }}>
                <RagMarkdown text={m.content} sources={sources} onSourceClick={onSourceClick} />
                {m.status === "stopped" && (
                  <p style={{ marginTop: "0.5rem", fontSize: "0.75rem", fontStyle: "italic", color: "var(--cds-text-secondary)" }}>{t("stopped")}</p>
                )}
              </div>
              <Button
                kind="ghost"
                size="sm"
                hasIconOnly
                renderIcon={copied ? Checkmark : Copy}
                iconDescription={copied ? tCommon("copied") : tCommon("copy")}
                style={{ marginTop: "0.25rem", flexShrink: 0 }}
                onClick={() => handleCopy(m.content)}
              />
            </div>
          )
        )}

        {!m.content && m.status === "stopped" && (
          <p style={{ fontSize: "0.75rem", fontStyle: "italic", color: "var(--cds-text-secondary)" }}>{t("stopped")}</p>
        )}

        {m.status === "error" && (
          <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem", borderRadius: "0.5rem", border: "1px solid var(--cds-support-error)", background: "var(--cds-support-error-inverse)", padding: "0.5rem 0.75rem", fontSize: "0.875rem", color: "var(--cds-support-error)" }}>
            <WarningAlt size={16} style={{ marginTop: "0.125rem", flexShrink: 0 }} />
            <span style={{ wordBreak: "break-word" }}>{m.error || t("answerFailed")}</span>
          </div>
        )}

        {sources && sources.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <SourceChips sources={sources} onSourceClick={onSourceClick} />
            <RetrievedContextPanel sources={sources} onSourceClick={onSourceClick} />
          </div>
        )}

        {m.status === "done" && (m.model || m.scopeLabel) && (
          <p style={{ fontSize: "0.625rem", color: "var(--cds-text-secondary)" }}>
            {[m.scopeLabel, m.model].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}
