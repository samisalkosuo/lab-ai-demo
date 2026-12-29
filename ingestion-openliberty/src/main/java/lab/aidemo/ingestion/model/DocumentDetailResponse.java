package lab.aidemo.ingestion.model;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.json.bind.annotation.JsonbProperty;
import java.util.Map;

/**
 * Full metadata response for a single document, combining fields from
 * DOCUMENT_CHUNKS, DOCUMENT_FILES, and the typed DOC_* table.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DocumentDetailResponse(
        @JsonbProperty("document_id")       String documentId,
        @JsonbProperty("filename")          String filename,
        @JsonbProperty("category")          String category,
        @JsonbProperty("chunk_count")       int chunkCount,
        @JsonbProperty("created_at")        String createdAt,

        // From DOCUMENT_FILES
        @JsonbProperty("mime_type")         String mimeType,
        @JsonbProperty("file_size")         Long fileSize,
        @JsonbProperty("file_created_at")   String fileCreatedAt,

        // From typed DOC_* table — null when not applicable
        @JsonbProperty("typed_metadata")    Map<String, Object> typedMetadata
) {}
