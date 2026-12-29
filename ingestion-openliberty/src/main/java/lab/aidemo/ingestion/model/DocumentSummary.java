package lab.aidemo.ingestion.model;

import java.util.Map;

/**
 * Internal model representing a summary of a stored document.
 */
public record DocumentSummary(
        String documentId,
        String filename,
        String category,
        int chunkCount,
        String createdAt,
        String mimeType,
        Long fileSize,
        String title,
        String summary,
        Map<String, Object> typedMetadata
) {
    public DocumentSummary(String documentId, String filename, String category, int chunkCount, String createdAt) {
        this(documentId, filename, category, chunkCount, createdAt, null, null, null, null, null);
    }

    public DocumentSummary(String documentId, String filename, String category, int chunkCount, String createdAt, String mimeType, Long fileSize) {
        this(documentId, filename, category, chunkCount, createdAt, mimeType, fileSize, null, null, null);
    }
}
