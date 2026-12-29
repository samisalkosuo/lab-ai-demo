/**
 * Per-tab session storage helpers.
 *
 * Everything lives in `window.sessionStorage`, which the browser scopes to a
 * single tab/window: other tabs, windows, browsers and machines never see it.
 * Keys are namespaced with the logged-in username (`aidemo:<user>:<key>`) and
 * the whole namespace is wiped on logout and when the login page is shown.
 *
 * All functions are no-ops on the server and swallow storage errors (private
 * mode, quota exceeded, corrupt JSON) so persistence can never break the UI.
 */

const PREFIX = "aidemo:";

export function storageKey(username: string, key: string): string {
  return `${PREFIX}${username}:${key}`;
}

export function readSession(fullKey: string): unknown | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.sessionStorage.getItem(fullKey);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function writeSession(fullKey: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(fullKey, JSON.stringify(value));
  } catch {
    /* quota exceeded or storage unavailable — ignore */
  }
}

export function removeSession(fullKey: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(fullKey);
  } catch {
    /* ignore */
  }
}

export function activeDocStorageKey(username: string, slug: string): string {
  return storageKey(username, `docs:${slug}:activeDocId`);
}

export function getActiveDocId(username: string, slug: string): string | null {
  const val = readSession(activeDocStorageKey(username, slug));
  return typeof val === "string" && val.trim().length > 0 ? val : null;
}

export function setActiveDocId(username: string, slug: string, docId: string | null): void {
  const fullKey = activeDocStorageKey(username, slug);
  if (docId) {
    writeSession(fullKey, docId);
  } else {
    removeSession(fullKey);
  }
}

/** Remove every key written by this app from the current tab. */
export function clearAllSessionState(): void {
  if (typeof window === "undefined") return;
  try {
    const storage = window.sessionStorage;
    for (let i = storage.length - 1; i >= 0; i--) {
      const k = storage.key(i);
      if (k && k.startsWith(PREFIX)) storage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}
