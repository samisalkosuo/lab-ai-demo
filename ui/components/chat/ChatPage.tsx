"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { usePersistentState } from "@/lib/usePersistentState";
import { Send, Chat, Bot, UserAvatar, Copy, Checkmark } from "@carbon/icons-react";
import { Button, TextInput, SkeletonText } from "@carbon/react";
import { useModelSelector } from "@/lib/context/ModelContext";

interface Message {
  role: "user" | "assistant";
  content: string;
}

function parseMessages(raw: unknown): Message[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter(
    (m): m is Message =>
      !!m &&
      typeof m === "object" &&
      (m.role === "user" || m.role === "assistant") &&
      typeof m.content === "string"
  );
}

function parseString(raw: unknown): string | undefined {
  return typeof raw === "string" ? raw : undefined;
}

export function ChatPage() {
  const t = useTranslations("chat");
  // Conversation and unsent draft are remembered per browser tab (sessionStorage).
  const [messages, setMessages] = usePersistentState<Message[]>("chat:general:messages", [], parseMessages);
  const [input, setInput] = usePersistentState<string>("chat:general:draft", "", parseString);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const tCommon = useTranslations("common");
  const bottomRef = useRef<HTMLDivElement>(null);
  const { selectedModel } = useModelSelector();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    const userMessage: Message = { role: "user", content: trimmed };
    const nextMessages = [...messages, userMessage];

    setMessages(nextMessages);
    setInput("");
    setLoading(true);
    setError(null);

    try {
      const body: Record<string, unknown> = { messages: nextMessages };
      if (selectedModel) body.model = selectedModel;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error ?? t("requestFailed", { status: res.status }));
      }

      const assistantMessage: Message = {
        role: "assistant",
        content: data.content ?? "",
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function handleCopy(content: string, index: number) {
    navigator.clipboard.writeText(content);
    setCopiedId(index);
    setTimeout(() => setCopiedId((prev) => (prev === index ? null : prev)), 2000);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Header */}
      <div style={{ padding: "1.25rem 1.5rem", borderBottom: "1px solid var(--cds-border-subtle)", flexShrink: 0 }}>
        <h1 className="cds--productive-heading-04">{t("title")}</h1>
        <p className="cds--body-short-01" style={{ marginTop: "0.25rem", color: "var(--cds-text-secondary)" }}>
          {t("defaultModelDescription")}
        </p>
      </div>

      {/* Message list */}
      <div style={{ flex: 1, overflowY: "auto", padding: "1rem 1.5rem" }}>
        <div style={{ maxWidth: "48rem", margin: "0 auto" }}>
          {messages.length === 0 && !loading && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "5rem 0", textAlign: "center", color: "var(--cds-text-secondary)" }}>
              <Chat size={40} style={{ marginBottom: "1rem", opacity: 0.2 }} />
              <p className="cds--body-short-01">{t("emptyState")}</p>
            </div>
          )}

          {messages.map((msg, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "0.75rem",
                flexDirection: msg.role === "user" ? "row-reverse" : "row",
                marginBottom: "1rem",
              }}
            >
              {/* Avatar */}
              <div
                style={{
                  display: "flex",
                  height: "1.75rem",
                  width: "1.75rem",
                  flexShrink: 0,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "50%",
                  border: "1px solid var(--cds-border-subtle)",
                  background: msg.role === "user" ? "var(--cds-background-selected)" : "var(--cds-background)",
                }}
              >
                {msg.role === "user" ? (
                  <UserAvatar size={14} />
                ) : (
                  <Bot size={14} />
                )}
              </div>

              {/* Bubble + copy button */}
              <div style={{ display: "flex", alignItems: "flex-start", gap: "0.375rem", flexDirection: msg.role === "user" ? "row-reverse" : "row" }}>
                <div
                  style={{
                    borderRadius: "0.5rem",
                    padding: "0.625rem 1rem",
                    fontSize: "0.875rem",
                    maxWidth: "75%",
                    whiteSpace: "pre-wrap",
                    lineHeight: 1.6,
                    background: msg.role === "user" ? "var(--cds-background-selected)" : "var(--cds-layer-01)",
                    border: msg.role === "assistant" ? "1px solid var(--cds-border-subtle)" : "none",
                  }}
                >
                  {msg.content}
                </div>
                <Button
                  kind="ghost"
                  size="sm"
                  hasIconOnly
                  renderIcon={copiedId === i ? Checkmark : Copy}
                  iconDescription={copiedId === i ? tCommon("copied") : tCommon("copy")}
                  onClick={() => handleCopy(msg.content, i)}
                  style={{ marginTop: "0.25rem", flexShrink: 0 }}
                />
              </div>
            </div>
          ))}

          {/* Loading bubble */}
          {loading && (
            <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem", marginBottom: "1rem" }}>
              <div style={{ display: "flex", height: "1.75rem", width: "1.75rem", flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: "50%", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-background)" }}>
                <Bot size={14} />
              </div>
              <div style={{ borderRadius: "0.5rem", border: "1px solid var(--cds-border-subtle)", background: "var(--cds-layer-01)", padding: "0.75rem 1rem", maxWidth: "75%" }}>
                <SkeletonText />
              </div>
            </div>
          )}

          {/* Error message */}
          {error && (
            <div style={{ borderRadius: "0.5rem", border: "1px solid var(--cds-support-error)", background: "var(--cds-support-error-inverse)", padding: "0.625rem 1rem", fontSize: "0.875rem", color: "var(--cds-support-error)", marginBottom: "1rem" }}>
              {error}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Input bar */}
      <div style={{ flexShrink: 0, borderTop: "1px solid var(--cds-border-subtle)", padding: "1rem 1.5rem" }}>
        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", alignItems: "flex-end", gap: "0.5rem", maxWidth: "48rem", margin: "0 auto" }}
        >
          <div style={{ flex: 1 }}>
            <TextInput
              id="chat-input"
              labelText=""
              hideLabel
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t("inputPlaceholder")}
              disabled={loading}
              autoFocus
            />
          </div>
          <Button
            type="submit"
            kind="primary"
            size="md"
            hasIconOnly
            renderIcon={Send}
            iconDescription={t("send")}
            disabled={loading || !input.trim()}
          />
        </form>
      </div>
    </div>
  );
}
