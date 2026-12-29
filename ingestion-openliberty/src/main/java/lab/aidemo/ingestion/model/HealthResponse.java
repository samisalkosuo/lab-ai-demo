package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * JSON response body returned by {@code GET /health}.
 */
public record HealthResponse(
        @JsonProperty("status")  String status,
        @JsonProperty("db")      String db,
        @JsonProperty("embedding_provider") String embeddingProvider,
        @JsonProperty("llm_provider")       String llmProvider
) {
    /** Convenience factory for the degraded/startup state. */
    public static HealthResponse degraded() {
        return new HealthResponse("degraded", "unknown", "unknown", "unknown");
    }
}
