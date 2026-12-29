package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;
import java.util.Map;

/**
 * Request body for POST /search/semantic.
 *
 * <p>Deserialized by JSON-B (the JAX-RS provider in this server), so snake_case names
 * must be declared with {@link JsonbProperty}; Jackson annotations are ignored here.</p>
 *
 * <ul>
 *   <li>{@code query}       – the natural-language search query (required)</li>
 *   <li>{@code top_k}       – maximum number of results (default 5, clamped 1–50)</li>
 *   <li>{@code category}    – optional category filter (e.g. "building_inspection")</li>
 *   <li>{@code document_id} – optional; restrict results to a single document</li>
 *   <li>{@code filters}     – optional map of whitelisted metadata key → value;
 *                             applies case-insensitive "contains" matching against the
 *                             typed DOC_* table for the given category.
 *                             Requires {@code category} to be set.</li>
 *   <li>{@code text}        – optional free-text scope filter; case-insensitive "contains"
 *                             over the typed table's TITLE, SUMMARY and DOCUMENT_NAME.
 *                             Requires {@code category} to be set.</li>
 * </ul>
 */
public record SemanticSearchRequest(
        String query,
        @JsonbProperty("top_k")       Integer topK,
        String category,
        @JsonbProperty("document_id") String documentId,
        Map<String, String> filters,
        String text
) {}
