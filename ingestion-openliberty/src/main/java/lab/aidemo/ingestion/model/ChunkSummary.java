package lab.aidemo.ingestion.model;

import java.util.List;

/**
 * Internal model representing a summary of a single document chunk.
 */
public record ChunkSummary(
        String chunkId,
        int chunkIndex,
        List<Integer> pages,
        List<String> headings,
        String contentPreview,
        String content,
        String createdAt
) {}
