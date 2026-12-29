package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.Map;

/**
 * HTTP response body representing a summary of a document.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DocumentSummaryResponse(
        @JsonbProperty("document_id")       String documentId,
        @JsonbProperty("filename")          String filename,
        @JsonbProperty("category")          String category,
        @JsonbProperty("chunk_count")       int chunkCount,
        @JsonbProperty("created_at")        String createdAt,
        @JsonbProperty("mime_type")         String mimeType,
        @JsonbProperty("file_size")         Long fileSize,
        @JsonbProperty("title")             String title,
        @JsonbProperty("summary")           String summary,
        @JsonbProperty("typed_metadata")    Map<String, Object> typedMetadata
) {
    public DocumentSummaryResponse(String documentId, String filename, String category, int chunkCount, String createdAt) {
        this(documentId, filename, category, chunkCount, createdAt, null, null, null, null, null);
    }

    public DocumentSummaryResponse(String documentId, String filename, String category, int chunkCount, String createdAt, String mimeType, Long fileSize) {
        this(documentId, filename, category, chunkCount, createdAt, mimeType, fileSize, null, null, null);
    }
}
