package lab.aidemo.ingestion.model;

import java.util.Map;

/**
 * Internal model representing full details of a single chunk.
 */
public record ChunkDetail(
        String chunkId,
        String documentId,
        String content,
        Map<String, Object> metadata,
        String createdAt
) {}
