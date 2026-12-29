package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;
import java.util.Map;

/**
 * HTTP response body representing detailed information of a document chunk.
 */
public record ChunkDetailResponse(
        @JsonbProperty("chunk_id")    String chunkId,
        @JsonbProperty("document_id") String documentId,
        @JsonbProperty("content")     String content,
        @JsonbProperty("metadata")    Map<String, Object> metadata,
        @JsonbProperty("created_at")  String createdAt
) {}
