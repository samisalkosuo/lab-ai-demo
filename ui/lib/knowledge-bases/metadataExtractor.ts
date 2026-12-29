/**
 * Server-side metadata extraction using the configured LLM provider.
 * Never import this in client components — it accesses process.env via config.ts.
 */

import { getLLMProvider, getLLMProviderForModel } from "@/lib/llm";
import { LLM_EXTRACT_MAX_CHUNKS, LLM_EXTRACT_MAX_CHARS } from "@/lib/config";

export interface CustomMetadata {
  title: string | null;
  summary: string | null;
  language: string | null;
  content_date: string | null;
  end_date: string | null;
  document_type: string | null;
  author_names: string | null;
  organizations: string | null;
  location: string | null;
  reference_number: string | null;
  keywords: string | null;
  persons_mentioned: string | null;
}

const EMPTY_METADATA: CustomMetadata = {
  title: null,
  summary: null,
  language: null,
  content_date: null,
  end_date: null,
  document_type: null,
  author_names: null,
  organizations: null,
  location: null,
  reference_number: null,
  keywords: null,
  persons_mentioned: null,
};

const EXTRACTION_PROMPT = `Extract metadata from the following document text. Return ONLY a valid JSON object with no extra text, explanation or markdown fences.
For any field you cannot find explicitly stated in the document, use null.
Do NOT invent, infer, or guess values. Only extract what is clearly written.

Return this exact JSON structure:
{
  "title": string or null,
  "summary": "2-4 sentence abstract" or null,
  "language": "ISO 639-1 code" or null,
  "content_date": "YYYY-MM-DD or YYYY-MM" or null,
  "end_date": "YYYY-MM-DD" or null,
  "document_type": one of [report,contract,meeting_minutes,invoice,letter,certificate,form,policy,other] or null,
  "author_names": "comma-separated" or null,
  "organizations": "comma-separated, max 5" or null,
  "location": string or null,
  "reference_number": string or null,
  "keywords": "comma-separated, max 10" or null,
  "persons_mentioned": "comma-separated, max 5, not including authors" or null
}

Document text:
`;

/**
 * Extracts structured metadata from the given document text using the LLM.
 * Applies LLM_EXTRACT_MAX_CHUNKS and LLM_EXTRACT_MAX_CHARS limits before calling the LLM.
 * On any failure, logs a warning and returns all-null metadata.
 */
export async function extractCustomMetadata(
  text: string,
  model?: string
): Promise<CustomMetadata> {
  try {
    // Apply chunk limit
    let trimmed = text;
    if (LLM_EXTRACT_MAX_CHUNKS > 0) {
      trimmed = trimmed.split("\n").slice(0, LLM_EXTRACT_MAX_CHUNKS).join("\n");
    }
    // Apply character limit
    if (LLM_EXTRACT_MAX_CHARS > 0 && trimmed.length > LLM_EXTRACT_MAX_CHARS) {
      trimmed = trimmed.slice(0, LLM_EXTRACT_MAX_CHARS);
    }

    const provider = model ? getLLMProviderForModel(model) : getLLMProvider();
    const response = await provider.chat([
      {
        role: "system",
        content:
          "You are a precise metadata extraction assistant. You extract structured information from documents. You return only valid JSON with no explanations, preamble, or markdown fences.",
      },
      {
        role: "user",
        content: EXTRACTION_PROMPT + trimmed,
      },
    ]);

    // Strip markdown code fences if present
    let raw = response.content.trim();
    raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();

    const parsed = JSON.parse(raw) as CustomMetadata;
    return parsed;
  } catch (err) {
    console.warn("[metadataExtractor] Metadata extraction failed:", err);
    return { ...EMPTY_METADATA };
  }
}
