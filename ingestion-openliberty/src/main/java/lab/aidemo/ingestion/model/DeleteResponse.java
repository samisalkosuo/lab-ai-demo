package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;

/**
 * HTTP response body returned after deleting a document and its chunks.
 */
public record DeleteResponse(
        @JsonbProperty("document_id")    String documentId,
        @JsonbProperty("deleted_chunks") int deletedChunks
) {}
