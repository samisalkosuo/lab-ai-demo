/**
 * Prompt builders and context formatter for the RAG pipeline.
 *
 * Design notes:
 * - All prompts are kept in plain functions so they are easy to test in
 *   isolation and easy to swap for prompt-management tooling later.
 * - Context budget guard: each chunk is truncated to CHUNK_CHAR_LIMIT before
 *   being placed into the system message.  Total context (all chunks combined)
 *   is further capped at TOTAL_CONTEXT_CHAR_LIMIT.  Documents are ingested as a
 *   single chunk of roughly 3 000 characters, so the chunk limit must be larger
 *   than that or later sections (e.g. "Fire Safety") are cut off and the model
 *   wrongly answers "not found".
 */

import type { RagSource } from "@/lib/rag/types";

// ─── Budget constants ─────────────────────────────────────────────────────────

/** Maximum characters kept from a single chunk before inserting into the prompt. */
export const CHUNK_CHAR_LIMIT = 4_000;

/**
 * Maximum characters of combined context text inserted into the system prompt
 * in normal (focused) chat.  Roughly 4 chars/token → ~15 000 tokens.  Large
 * enough for 15 full documents of about 3 000 characters each.
 */
export const TOTAL_CONTEXT_CHAR_LIMIT = 60_000;

/**
 * Context budget in analyze mode.  Roughly 4 chars/token → ~75 000 tokens, which
 * leaves room for the system rules, the history and the answer inside the
 * 131 072-token context window of the watsonx.ai model.
 */
export const ANALYZE_CONTEXT_CHAR_LIMIT = 300_000;

/** Characters of the summary/snippet fallback when a document has no stored summary. */
const SUMMARY_FALLBACK_CHARS = 500;

/** Rough token estimate (about 4 characters per token). */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

// ─── Query rewrite prompt ─────────────────────────────────────────────────────

/**
 * Build messages for a non-streaming rewrite call.
 * Given the conversation history, the model produces a single standalone
 * search query that captures the user's intent without pronouns or back-references.
 *
 * @param history  All messages EXCEPT the last (which is the new user question).
 * @param question The new user question.
 * @returns ChatMessage array ready to pass to provider.chat().
 */
export function buildRewriteMessages(
  history: Array<{ role: string; content: string }>,
  question: string
): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const systemPrompt =
    "You are a search query rewriter. " +
    "Given a conversation history and a new user message, " +
    "rewrite the new message into a single, self-contained search query " +
    "that can be understood without any prior context. " +
    "Replace all pronouns and references (it, that, this, the previous one, etc.) " +
    "with the actual entities from the conversation. " +
    "Output ONLY the rewritten query — no explanation, no quotes, no punctuation " +
    "other than what belongs in the query.";

  // Summarise the prior turns as a compact context block
  const historyText = history
    .filter((m) => m.role !== "system")
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
    .join("\n");

  const userContent =
    "Conversation so far:\n" +
    historyText +
    "\n\nNew user message:\n" +
    question +
    "\n\nRewritten standalone search query:";

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userContent },
  ];
}

// ─── Context formatter ────────────────────────────────────────────────────────

/**
 * Format retrieved sources into a numbered context block.
 * Each source is truncated to CHUNK_CHAR_LIMIT.
 * The combined result is further truncated to TOTAL_CONTEXT_CHAR_LIMIT.
 *
 * Returns both the formatted block (for the system prompt) and the list of
 * sources that were actually included (in case some were dropped by the budget).
 */
export function formatContext(
  sources: RagSource[],
  totalLimit: number = TOTAL_CONTEXT_CHAR_LIMIT
): {
  contextBlock: string;
  includedSources: RagSource[];
} {
  const lines: string[] = [];
  const includedSources: RagSource[] = [];
  let totalChars = 0;

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    const chunkText =
      src.snippet.length > CHUNK_CHAR_LIMIT
        ? src.snippet.slice(0, CHUNK_CHAR_LIMIT) + "…"
        : src.snippet;

    // Metadata header for the chunk so the model knows what document it came from
    const metaLine = `[${i + 1}] Document: "${src.title}" (${src.category}, id: ${src.document_id})`;
    const entry = `${metaLine}\n${chunkText}`;

    if (totalChars + entry.length > totalLimit) {
      // Budget exhausted — stop adding sources
      break;
    }

    lines.push(entry);
    includedSources.push(src);
    totalChars += entry.length;
  }

  return {
    contextBlock: lines.join("\n\n---\n\n"),
    includedSources,
  };
}

// ─── Grounded answer prompt ───────────────────────────────────────────────────

/**
 * Build the full message list for the grounded answer generation.
 *
 * System prompt rules:
 *  - Answer strictly from the numbered context blocks.
 *  - Cite sources as [1], [2] etc.
 *  - State clearly if the answer is not found in the documents.
 *  - Reply in the same language as the user question.
 *
 * @param sources  Retrieved and budget-trimmed sources.
 * @param history  Full conversation history (messages before the new question).
 * @param question The (possibly rewritten) search query as the user's last turn.
 * @param originalQuestion The raw user question to display in the conversation.
 */
export function buildGroundedMessages(
  sources: RagSource[],
  history: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  originalQuestion: string
): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const { contextBlock, includedSources } = formatContext(sources);

  const noContextNote =
    includedSources.length === 0
      ? "No relevant document excerpts were found for this query."
      : "";

  const systemPrompt =
    "You are a helpful assistant that answers questions based ONLY on the document " +
    "excerpts provided below. " +
    "Rules:\n" +
    "1. Base every statement on the provided context.  Do not use prior knowledge.\n" +
    "2. Cite the source number in square brackets, e.g. [1] or [2], immediately after " +
    "   the information you reference.\n" +
    "3. If the answer cannot be found in the context, say clearly: " +
    '   "I could not find information about that in the available documents."\n' +
    "4. Answer in the same language the user used in their question.\n" +
    "5. Be concise and accurate.\n\n" +
    (noContextNote
      ? noContextNote + "\n\n"
      : "Document excerpts:\n\n" + contextBlock + "\n\n");

  // Prior conversation turns (strip any previous system message — we inject our own)
  const priorTurns = history.filter((m) => m.role !== "system");

  return [
    { role: "system", content: systemPrompt },
    ...priorTurns,
    { role: "user", content: originalQuestion },
  ];
}

// ─── Analyze-scope (overview) prompt ──────────────────────────────────────────

const ANALYZE_SKIP_META_KEYS = new Set([
  "title",
  "summary",
  "filename",
  "category",
  "document_id",
  "document_name",
]);

/** Compact "key: value; key: value" line of scalar metadata. */
function metadataLine(meta: Record<string, unknown> | undefined): string {
  if (!meta) return "";
  const parts: string[] = [];
  for (const [key, v] of Object.entries(meta)) {
    if (ANALYZE_SKIP_META_KEYS.has(key)) continue;
    if (v === null || v === undefined || typeof v === "object") continue;
    const value = String(v).trim();
    if (!value || value.length > 80) continue;
    parts.push(`${key}: ${value}`);
  }
  return parts.join("; ");
}

function summaryText(src: RagSource): string {
  const stored = (src.typed_metadata as Record<string, unknown> | undefined)?.summary;
  if (typeof stored === "string" && stored.trim()) return stored.trim();
  return src.snippet.slice(0, SUMMARY_FALLBACK_CHARS).trimEnd();
}

function analyzeEntry(src: RagSource, index: number, detail: "summary" | "full"): string {
  const meta = metadataLine(src.typed_metadata as Record<string, unknown> | undefined);
  const header = `[${index + 1}] "${src.title}"` + (meta ? ` (${meta})` : "");
  const body =
    detail === "full"
      ? src.snippet.length > CHUNK_CHAR_LIMIT
        ? src.snippet.slice(0, CHUNK_CHAR_LIMIT) + "…"
        : src.snippet
      : summaryText(src);
  return `${header}\n${body}`;
}

export interface AnalyzePromptOptions {
  /** Documents in scope when known (null = unknown). */
  total: number | null;
  /** Requested detail; "auto" = full text when at most fullTextLimit documents are sent. */
  detail: "summary" | "full" | "auto";
  fullTextLimit: number;
  /** Character budget for the document block (defaults to ANALYZE_CONTEXT_CHAR_LIMIT). */
  charLimit?: number;
}

export interface AnalyzePrompt {
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  /** Sources actually placed in the prompt (a prefix of the input, same numbering). */
  includedSources: RagSource[];
  /** Detail level that was actually used. */
  detail: "summary" | "full";
  /** Characters of the document block. */
  contextChars: number;
}

/**
 * Build the overview prompt: one compact entry per document plus a coverage
 * line, and instructions to describe themes with approximate counts.
 *
 * Budget guard: when the entries do not fit in `charLimit`, full text is
 * downgraded to summaries first; if that still does not fit, the least relevant
 * documents (end of the list) are dropped.  The prompt can therefore never
 * exceed the model context window.
 */
export function buildAnalyzeMessages(
  sources: RagSource[],
  history: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  question: string,
  opts: AnalyzePromptOptions
): AnalyzePrompt {
  const limit = opts.charLimit ?? ANALYZE_CONTEXT_CHAR_LIMIT;
  const SEPARATOR = "\n\n";

  let detail: "summary" | "full" =
    opts.detail === "auto"
      ? sources.length <= opts.fullTextLimit
        ? "full"
        : "summary"
      : opts.detail;

  const fit = (d: "summary" | "full") => {
    const entries: string[] = [];
    let chars = 0;
    for (let i = 0; i < sources.length; i++) {
      const entry = analyzeEntry(sources[i], i, d);
      const added = entry.length + (entries.length > 0 ? SEPARATOR.length : 0);
      if (chars + added > limit) break;
      entries.push(entry);
      chars += added;
    }
    return { entries, chars };
  };

  let fitted = fit(detail);
  if (fitted.entries.length < sources.length && detail === "full") {
    detail = "summary";
    fitted = fit(detail);
  }

  const read = fitted.entries.length;
  const includedSources = sources.slice(0, read);
  const total = opts.total;
  const coverage =
    total !== null && read >= total
      ? `You are given ALL ${read} documents in the current scope.`
      : total !== null
        ? `You are given ${read} of the ${total} documents in the current scope; ` +
          `this is a SAMPLE, so say so and do not present counts as totals for the whole scope.`
        : `You are given ${read} documents from the current scope; the total is unknown, ` +
          `so treat this as a possible SAMPLE and say so.`;

  const systemPrompt =
    "You are a helpful assistant that analyzes a set of documents and answers " +
    "questions about the set as a whole, based ONLY on the documents below.\n" +
    "Rules:\n" +
    `1. ${coverage}\n` +
    `2. Each document is ${detail === "full" ? "given in full" : "given as a short summary with key metadata"}. ` +
    "Documents are numbered [1], [2], … and listed most relevant first.\n" +
    "3. Group findings into themes or categories and give approximate counts " +
    '(for example "about 12 of the 40 documents mention …"). Be honest when a count is an estimate.\n' +
    "4. Cite representative documents with their number in square brackets, e.g. [3] [7], " +
    "immediately after the claim. Do not cite every document.\n" +
    "5. If the answer cannot be found in the documents, say so clearly.\n" +
    "6. Answer in the same language the user used in their question.\n" +
    "7. Be well structured and concise; use short lists or headings where it helps.\n\n" +
    "Documents:\n\n" +
    fitted.entries.join(`${SEPARATOR}---${SEPARATOR}`) +
    "\n\n";

  const priorTurns = history.filter((m) => m.role !== "system");

  return {
    messages: [
      { role: "system", content: systemPrompt },
      ...priorTurns,
      { role: "user", content: question },
    ],
    includedSources,
    detail,
    contextChars: fitted.chars,
  };
}

