package lab.aidemo.ingestion.model;

import java.util.List;
import java.util.Map;

/**
 * Internal model representing a chunk with its embedding and metadata ready to be inserted.
 */
public record ChunkRecord(
        String documentId,
        String content,
        List<Double> embedding,
        Map<String, Object> metadata
) {}
