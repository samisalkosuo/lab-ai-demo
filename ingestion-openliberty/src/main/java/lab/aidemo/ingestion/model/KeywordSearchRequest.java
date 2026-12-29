package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Request body for POST /search/keyword.
 */
public record KeywordSearchRequest(
        String query,
        @JsonProperty("top_k") Integer topK,
        String category,
        String mode
) {}
