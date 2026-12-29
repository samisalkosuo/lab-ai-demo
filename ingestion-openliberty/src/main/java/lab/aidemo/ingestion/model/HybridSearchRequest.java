package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Request body for POST /search/hybrid.
 */
public record HybridSearchRequest(
        String query,
        @JsonProperty("top_k") Integer topK,
        String category,
        String mode
) {}
