package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;
import java.util.List;

/**
 * HTTP response body representing a summary of a document chunk.
 */
public record ChunkSummaryResponse(
        @JsonbProperty("chunk_id")        String chunkId,
        @JsonbProperty("chunk_index")     int chunkIndex,
        @JsonbProperty("pages")           List<Integer> pages,
        @JsonbProperty("headings")        List<String> headings,
        @JsonbProperty("content_preview") String contentPreview,
        @JsonbProperty("content")         String content,
        @JsonbProperty("created_at")      String createdAt
) {}
