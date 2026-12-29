/**
 * Browser-side (sessionStorage) state of the Explore Document chat.
 *
 * One conversation per document. `useRagChat(persistKey)` stores `<persistKey>:messages`,
 * `:draft`, `:topK` and `:analyze` under the logged-in user's namespace. Only keys, codes,
 * ids and user/model text are stored, never translated UI strings.
 */

import { removeSession, storageKey } from "@/lib/session-store";

const CHAT_STATE_SUFFIXES = ["messages", "draft", "topK", "analyze"] as const;

/** Persist key passed to `useRagChat` for the chat of one explore document. */
export function exploreChatPersistKey(documentId: string): string {
  return `explore:doc:${documentId}`;
}

/** Forget the stored conversation of a document (called when the document is deleted). */
export function clearExploreChatState(username: string, documentId: string): void {
  const base = exploreChatPersistKey(documentId);
  for (const suffix of CHAT_STATE_SUFFIXES) {
    removeSession(storageKey(username, `${base}:${suffix}`));
  }
}
