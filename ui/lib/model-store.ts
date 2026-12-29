/**
 * Client-side model selection persistence via browser cookie.
 *
 * The cookie is namespaced by provider so that switching LLM_PROVIDER on the
 * server does not carry over a stale model name from the previous provider.
 *
 * Cookie name: SELECTED_MODEL_{provider}  (e.g. SELECTED_MODEL_rhai)
 * This is intentionally client-side only — no server state is involved.
 */

const COOKIE_BASE = "SELECTED_MODEL";
/** Cookie lives for 1 year. */
const MAX_AGE = 60 * 60 * 24 * 365;

function cookieName(provider: string): string {
  return `${COOKIE_BASE}_${provider.toUpperCase()}`;
}

export function getSelectedModel(provider: string): string | null {
  if (typeof document === "undefined") return null;
  const name = cookieName(provider);
  const match = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${name}=`));
  if (!match) return null;
  const value = match.slice(name.length + 1);
  return decodeURIComponent(value) || null;
}

export function setSelectedModel(provider: string, model: string): void {
  if (typeof document === "undefined") return;
  const name = cookieName(provider);
  document.cookie = `${name}=${encodeURIComponent(model)}; path=/; max-age=${MAX_AGE}; SameSite=Lax`;
}
