package lab.aidemo.ingestion.model;

import jakarta.json.bind.annotation.JsonbProperty;

/**
 * HTTP response body returned after successful ingestion of a document.
 */
public record IngestResponse(
        @JsonbProperty("document_id")  String documentId,
        @JsonbProperty("filename")     String filename,
        @JsonbProperty("category")     String category,
        @JsonbProperty("chunk_count")  int chunkCount
) {}
