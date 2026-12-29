/**
 * Browser-side (sessionStorage) caching of Explore Document translations.
 *
 * Stored per document and target language code under the logged-in user's namespace.
 * Only language codes and raw translated markdown text are stored, never UI strings.
 */

import { locales, type Locale } from "@/i18n/config";
import { readSession, removeSession, storageKey, writeSession } from "@/lib/session-store";

export function exploreTranslationStorageKey(
  username: string,
  documentId: string,
  langCode: string
): string {
  return storageKey(username, `explore:doc:${documentId}:trans:${langCode}`);
}

export function getExploreTranslation(
  username: string,
  documentId: string,
  langCode: string
): string | null {
  const val = readSession(exploreTranslationStorageKey(username, documentId, langCode));
  return typeof val === "string" && val.trim().length > 0 ? val : null;
}

export function setExploreTranslation(
  username: string,
  documentId: string,
  langCode: string,
  content: string
): void {
  const fullKey = exploreTranslationStorageKey(username, documentId, langCode);
  writeSession(fullKey, content);
}

export function removeExploreTranslation(
  username: string,
  documentId: string,
  langCode: string
): void {
  const fullKey = exploreTranslationStorageKey(username, documentId, langCode);
  removeSession(fullKey);
}

/**
 * Returns all locale codes that have a cached translation for this document in sessionStorage.
 */
export function getExploreCachedLanguages(username: string, documentId: string): Locale[] {
  const cached: Locale[] = [];
  for (const locale of locales) {
    if (getExploreTranslation(username, documentId, locale.code) !== null) {
      cached.push(locale.code);
    }
  }
  return cached;
}

/** Forget all stored translations of a document (called when the document is deleted). */
export function clearExploreTranslationState(username: string, documentId: string): void {
  for (const locale of locales) {
    removeExploreTranslation(username, documentId, locale.code);
  }
}
