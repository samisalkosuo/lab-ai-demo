/**
 * Server-side configuration — all values come from environment variables.
 * This module must never be imported in client components (it accesses process.env).
 */

function optional(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

function optionalInt(name: string, fallback: number): number {
  const val = process.env[name];
  if (val === undefined || val === "") return fallback;
  const parsed = parseInt(val, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

// ─── Ingestion API ────────────────────────────────────────────────────────────
export const INGESTION_API_URL = optional("INGESTION_API_URL", "http://localhost:8000");

// ─── LLM Provider ─────────────────────────────────────────────────────────────
export type LLMProviderName = "watsonx" | "ollama" | "openai" | "rhai";
export const LLM_PROVIDER = optional("LLM_PROVIDER", "watsonx") as LLMProviderName;

// ─── watsonx.ai ───────────────────────────────────────────────────────────────
export const WATSONX_URL = optional("WATSONX_URL", "");
export const WATSONX_API_KEY = optional("WATSONX_API_KEY", "");
export const WATSONX_PROJECT_ID = optional("WATSONX_PROJECT_ID", "");
export const WATSONX_MODEL_ID = optional("WATSONX_MODEL_ID", "ibm/granite-3-3-8b-instruct");

// ─── Ollama ───────────────────────────────────────────────────────────────────
export const OLLAMA_URL = optional("OLLAMA_URL", "http://localhost:8080");
export const OLLAMA_AUTH = optional("OLLAMA_AUTH", "");

// ─── Red Hat AI Inference (RHAI) ──────────────────────────────────────────────
export const RHAI_API_KEY = optional("RHAI_API_KEY", "");
export const RHAI_PROJECT_ID = optional("RHAI_PROJECT_ID", "");
/**
 * Full inference base URL including project ID:
 * https://us-east.rhai.ibm.com/v1/projects/{PROJECT_ID}/inference
 * If not set explicitly, derived at runtime from RHAI_PROJECT_ID.
 */
export const RHAI_ENDPOINT = optional("RHAI_ENDPOINT", "");

// ─── OpenAI ───────────────────────────────────────────────────────────────────
export const OPENAI_API_KEY = optional("OPENAI_API_KEY", "");
export const OPENAI_MODEL = optional("OPENAI_MODEL", "gpt-4o-mini");

// ─── LLM Context Budget ───────────────────────────────────────────────────────
// 0 = unlimited/use-all for all these variables.
export const LLM_EXTRACT_MAX_CHUNKS = optionalInt("LLM_EXTRACT_MAX_CHUNKS", 0);
export const LLM_EXTRACT_MAX_CHARS  = optionalInt("LLM_EXTRACT_MAX_CHARS",  8000);
export const LLM_TRANSLATE_MAX_CHARS = optionalInt("LLM_TRANSLATE_MAX_CHARS", 100_000);
export const LLM_RAG_TOP_K_DEFAULT       = optionalInt("LLM_RAG_TOP_K_DEFAULT",       10);
export const LLM_RAG_TOP_K_MAX           = optionalInt("LLM_RAG_TOP_K_MAX",           20);
export const LLM_RAG_ANALYZE_MAX_DOCS    = optionalInt("LLM_RAG_ANALYZE_MAX_DOCS",    50);
export const LLM_RAG_ANSWER_MAX_TOKENS   = optionalInt("LLM_RAG_ANSWER_MAX_TOKENS",   1024);
export const LLM_RAG_ANALYZE_MAX_TOKENS  = optionalInt("LLM_RAG_ANALYZE_MAX_TOKENS",  2500);

// ─── Upload Limits ────────────────────────────────────────────────────────────
export const MAX_UPLOAD_SIZE_MB = optionalInt("MAX_UPLOAD_SIZE_MB", 500);

// ─── Sample documents ─────────────────────────────────────────────────────────
// When true (default), the UI ingests the bundled sample documents into the five
// built-in Knowledge Bases on startup if all of them are empty.
export const SEED_SAMPLE_DOCUMENTS =
  optional("SEED_SAMPLE_DOCUMENTS", "true").trim().toLowerCase() !== "false";

// ─── UI ───────────────────────────────────────────────────────────────────────
// NEXT_PUBLIC_ prefix makes this available to the browser too
// but we also re-export it here for completeness
export const APP_TITLE = optional("NEXT_PUBLIC_APP_TITLE", "AI Demo");

// ─── LDAP / Auth ──────────────────────────────────────────────────────────────
// Admin bind DN is fixed inside the container image — not overridable at runtime.
export const LDAP_ADMIN_DN = "cn=admin,dc=sirius,dc=com";
// All other values can be overridden via environment variables if needed.
export const LDAP_URL            = optional("LDAP_URL",           "ldap://openldap-demo:1389");
export const LDAP_BASE_DN        = optional("LDAP_BASE_DN",       "dc=sirius,dc=com");
export const LDAP_ADMIN_PASSWORD = optional("LDAP_ADMIN_PASSWORD","passw0rd");
export const LDAP_USERS_OU       = optional("LDAP_USERS_OU",      "ou=users");
export const LDAP_WRITERS_GROUP  = optional("LDAP_WRITERS_GROUP", "cn=admins,ou=groups,dc=sirius,dc=com");
export const LDAP_READERS_GROUP  = optional("LDAP_READERS_GROUP", "cn=users,ou=groups,dc=sirius,dc=com");

// ─── Unified LLM config ───────────────────────────────────────────────────────
/**
 * All LLM calls share a single provider configuration.
 * Per-request model overrides are handled at the API route level (the client
 * sends `model` in the request body, resolved from the browser cookie).
 */
export interface LLMConfig {
  provider: LLMProviderName;
  // Ollama
  ollamaUrl: string;
  ollamaModel: string;
  ollamaAuth: string;
  // watsonx.ai
  watsonxModelId: string;
  // Red Hat AI Inference
  rhaiApiKey: string;
  rhaiProjectId: string;
  rhaiEndpoint: string;
  rhaiModel: string;
  // OpenAI
  openAiModel: string;
}

export function getLLMConfig(): LLMConfig {
  return {
    provider: LLM_PROVIDER,
    ollamaUrl: OLLAMA_URL,
    ollamaModel: "",
    ollamaAuth: OLLAMA_AUTH,
    watsonxModelId: WATSONX_MODEL_ID,
    rhaiApiKey: RHAI_API_KEY,
    rhaiProjectId: RHAI_PROJECT_ID,
    rhaiEndpoint: RHAI_ENDPOINT,
    rhaiModel: "",
    openAiModel: OPENAI_MODEL,
  };
}
