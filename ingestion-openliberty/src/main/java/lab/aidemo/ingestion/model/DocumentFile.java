package lab.aidemo.ingestion.model;

/**
 * Data model for a stored source document file.
 */
public record DocumentFile(
        String documentId,
        String filename,
        String mimeType,
        long fileSize,
        byte[] content
) {}
