package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;
import java.util.Map;

/**
 * A single item in a search result list.
 *
 * <p>{@code title} and {@code typed_metadata} are populated when a {@code category}
 * is provided in the search request, allowing callers to render citations without
 * issuing additional lookups.</p>
 */
public record SearchResultItem(
        @JsonbProperty("chunk_id")       String chunkId,
        @JsonbProperty("document_id")    String documentId,
        Double score,        // null for keyword-only results
        String content,
        Map<String, Object> metadata,
        String title,
        @JsonbProperty("typed_metadata") Map<String, Object> typedMetadata
) {
    /** Convenience constructor for results without citation enrichment. */
    public SearchResultItem(
            String chunkId, String documentId,
            Double score, String content,
            Map<String, Object> metadata) {
        this(chunkId, documentId, score, content, metadata, null, null);
    }
}
