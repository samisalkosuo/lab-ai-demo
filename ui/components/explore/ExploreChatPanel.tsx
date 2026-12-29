"use client";

import { useTranslations } from "next-intl";
import { Button, TextInput } from "@carbon/react";
import { Chat, Send } from "@carbon/icons-react";
import { RagChat, useRagChat } from "@/components/chat/RagChat";
import { exploreChatPersistKey } from "@/lib/explore/chat-state";
import type { ExploreDocument } from "@/lib/explore/types";
import type { RagSource } from "@/lib/rag/types";
import styles from "./ExplorePage.module.scss";

interface ExploreChatPanelProps {
  /** The open document, or null when none is open. */
  doc: ExploreDocument | null;
  /** Called when the user clicks a source or a [n] citation in an answer. */
  onSourceClick?: (source: RagSource) => void;
}

/**
 * Chat pane for the open document. Without a document it shows an empty state and a
 * disabled input; with one it shows that document's own conversation.
 */
export function ExploreChatPanel({ doc, onSourceClick }: ExploreChatPanelProps) {
  const t = useTranslations("explore");

  return (
    <aside className={styles.chatPane} aria-label={t("chatAriaLabel")}>
      <div className={styles.chatHeader}>
        <h2 className="cds--productive-heading-03">{t("chatTitle")}</h2>
      </div>

      {doc ? (
        // `key` gives every document its own hook instance: switching or closing a document
        // aborts a running answer and loads that document's stored conversation.
        <ExploreChat key={doc.document_id} doc={doc} onSourceClick={onSourceClick} />
      ) : (
        <>
          <div className={styles.chatMessages}>
            <div className={styles.chatEmpty}>
              <Chat size={32} aria-hidden="true" />
              <p className="cds--body-short-01">{t("chatEmpty")}</p>
            </div>
          </div>

          <form className={styles.chatInputBar} onSubmit={(e) => e.preventDefault()}>
            <div className={styles.chatInput}>
              <TextInput
                id="explore-chat-input"
                labelText={t("chatInputLabel")}
                hideLabel
                placeholder={t("chatInputPlaceholder")}
                disabled
              />
            </div>
            <Button
              type="submit"
              kind="primary"
              size="md"
              hasIconOnly
              renderIcon={Send}
              iconDescription={t("chatSend")}
              disabled
            />
          </form>
        </>
      )}
    </aside>
  );
}

/** Streamed, document-only chat. Reuses the RAG chat hook and view with the explore route. */
function ExploreChat({
  doc,
  onSourceClick,
}: {
  doc: ExploreDocument;
  onSourceClick?: (source: RagSource) => void;
}) {
  const t = useTranslations("explore");
  const chat = useRagChat(exploreChatPersistKey(doc.document_id), "explore");
  const suggestions = [t("suggestedSummary"), t("suggestedKeyPoints")];

  return (
    <div className={styles.chatBody}>
      <RagChat
        chat={chat}
        scope={{ documentId: doc.document_id }}
        scopeLabel={doc.filename}
        suggestedQuestions={suggestions}
        onSourceClick={onSourceClick}
      />
    </div>
  );
}
