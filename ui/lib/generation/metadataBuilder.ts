/**
 * LLM completion of generated-document metadata.
 * completeMetadata() asks the LLM, in one call, only for the fields still missing plus the
 * summary. It never overwrites known values and never throws.
 *
 * Server-side only. Never import this in client components (the LLM layer reads process.env).
 */

import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import { LLM_EXTRACT_MAX_CHARS } from "@/lib/config";
import {
  buildKnownMetadata,
  getMissingFields,
  isValidIsoDate,
  pad2,
  toIsoDate,
  type FieldSpec,
  type MetadataValue,
  type ReportMetadata,
} from "./metadataMapping";
import type { ReportRequest } from "./reportTypes";

function buildExtractionPrompt(missing: readonly FieldSpec[], text: string): string {
  const lines = missing.map(
    (f) => `  "${f.name}": ${f.kind === "integer" ? "integer" : "string"} or null, // ${f.hint}`
  );
  lines.push('  "summary": "2-4 sentence abstract of the document" or null');
  return `Extract metadata from the following document text. Return ONLY a valid JSON object with no extra text, explanation or markdown fences.
Use only information that is explicitly written in the document. If a value is not stated, use null. Do NOT invent values.

Return this exact JSON structure:
{
${lines.join("\n")}
}

Document text:
${text}`;
}

/** Parse the first JSON object in an LLM reply. Returns null when there is none. */
function parseJsonObject(content: string): Record<string, unknown> | null {
  let raw = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  raw = raw.slice(start, end + 1);
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Coerce an LLM value to the field's type. Returns null when it is unusable. */
function coerceValue(spec: Pick<FieldSpec, "name" | "kind">, value: unknown): MetadataValue {
  if (value === null || value === undefined) return null;
  switch (spec.kind) {
    case "integer": {
      const n = typeof value === "number" ? value : typeof value === "string" ? parseFloat(value) : NaN;
      if (!Number.isFinite(n)) return null;
      const rounded = Math.round(n);
      return spec.name === "percentage_complete" ? Math.min(100, Math.max(0, rounded)) : rounded;
    }
    case "date": {
      if (typeof value !== "string") return null;
      const trimmed = value.trim();
      return isValidIsoDate(trimmed) ? trimmed : toIsoDate(trimmed);
    }
    case "time": {
      if (typeof value !== "string") return null;
      const m = /^(\d{1,2}):(\d{2})/.exec(value.trim());
      if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
      return `${pad2(Number(m[1]))}:${m[2]}`;
    }
    default: {
      if (typeof value !== "string" && typeof value !== "number") return null;
      const s = String(value).trim();
      return s === "" || s.toLowerCase() === "null" ? null : s;
    }
  }
}

/**
 * Fill the fields that the parameters could not supply, plus `summary`, with one LLM call
 * on the generated text. Known (non-null) values are never overwritten. On any failure the
 * known metadata is returned unchanged (missing fields stay null); this function never throws.
 *
 * @param model Model name from the SELECTED_MODEL_{PROVIDER} cookie; the default provider is used when omitted.
 */
export async function completeMetadata(
  request: ReportRequest,
  known: ReportMetadata,
  text: string,
  model?: string
): Promise<ReportMetadata> {
  const result: ReportMetadata = { ...known };
  try {
    const missing = getMissingFields(request.reportType, known);
    const trimmed =
      LLM_EXTRACT_MAX_CHARS > 0 && text.length > LLM_EXTRACT_MAX_CHARS
        ? text.slice(0, LLM_EXTRACT_MAX_CHARS)
        : text;

    const provider = model ? getLLMProviderForModel(model) : getLLMProvider();
    const response = await provider.chat([
      {
        role: "system",
        content:
          "You are a precise metadata extraction assistant. You extract structured information from documents. You return only valid JSON with no explanations, preamble, or markdown fences.",
      },
      { role: "user", content: buildExtractionPrompt(missing, trimmed) },
    ]);

    const parsed = parseJsonObject(response.content);
    if (!parsed) {
      console.warn("[metadataBuilder] LLM reply contained no JSON object");
      return result;
    }

    for (const spec of missing) {
      const value = coerceValue(spec, parsed[spec.name]);
      if (value !== null) result[spec.name] = value;
    }
    if (result.summary === null || result.summary === undefined) {
      const summary = coerceValue({ name: "summary", kind: "string" }, parsed.summary);
      if (summary !== null) result.summary = summary;
    }
  } catch (err) {
    console.warn("[metadataBuilder] Metadata completion failed:", err);
  }
  return result;
}

/**
 * Convenience: buildKnownMetadata() followed by completeMetadata().
 * Never throws for LLM failures (missing fields stay null).
 */
export async function buildMetadata(
  request: ReportRequest,
  filename: string,
  text: string,
  model?: string
): Promise<ReportMetadata> {
  return completeMetadata(request, buildKnownMetadata(request, filename), text, model);
}
